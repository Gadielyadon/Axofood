'use strict';
// Pantalla de cocina: cola de pedidos, historial y movimiento de pedidos entre etapas.
const db = require('../db');
const config = require('../lib/config');
const pedidos = require('../lib/pedidos');
const porCambios = require('../middleware/porCambios');
const { requirePermiso } = require('../middleware/auth');
const permisos = require('../lib/permisos');
const { Router, HttpError, entero, esFecha } = require('../lib/http');

const router = Router();
const verCocina = (req, res, next) => next();   // ya pasó por el inicio de sesión: Mesas y Caja también consultan la cocina
// Rechazar un ítem: quien cocina (ver puedeCocinar más abajo)
const operar = (req, res, next) => (puedeCocinar(req.session.user) ? next() : next(new HttpError(403, 'No tenés permiso para esto')));

const SELECT_ITEMS = `
    SELECT i.*, p.mesa_id, p.numero_dia, p.numero_local, p.servicio, p.canal, p.entrega, p.contacto, p.hora_prometida, p.mesero_nombre, m.numero AS mesa_numero, pr.nombre AS producto_nombre
    FROM pedido_items i
    JOIN pedidos p ON p.id = i.pedido_id
    JOIN mesas m ON m.id = p.mesa_id
    JOIN productos pr ON pr.id = i.producto_id`;

// La pantalla calcula "hace X min" con estas marcas en milisegundos: no dependen de la zona horaria del navegador.
const aMs = (t) => (t ? new Date(String(t).replace(' ', 'T')).getTime() : null);
// Un pedido "para las 21:30" empieza a contar 30 minutos antes: no se pone rojo por haberlo tomado temprano.
const MARGEN_MS = 30 * 60000;
function inicioEspera(f) {
    const enviado = aMs(f.enviado_at || f.created_at);
    if (!f.hora_prometida) return enviado;
    const d = new Date(enviado);
    const [h, m] = f.hora_prometida.split(':').map(Number);
    d.setHours(h, m, 0, 0);
    if (d.getTime() < enviado - 3600000) d.setDate(d.getDate() + 1);   // tomado a la noche para después de medianoche
    return Math.max(enviado, d.getTime() - MARGEN_MS);
}
const conMarcas = (filas) => filas.map((f) => ({
    ...f,
    enviado_ms: inicioEspera(f),
    listo_ms: aMs(f.listo_at),
    servido_ms: aMs(f.servido_at),
    rechazado_ms: aMs(f.rechazado_at),
}));

const cola = () => conMarcas(db.all(`${SELECT_ITEMS} WHERE i.estado IN ('enviado','preparando','listo') ORDER BY COALESCE(i.enviado_at, i.created_at), i.id`));

// Historial por rango de fechas (columna de fecha tomada de una lista fija)
function historial(req, res, estado, columna) {
    const where = [`i.estado = '${estado}'`];
    const params = [];
    const { desde, hasta } = req.query;
    if (esFecha(desde)) { where.push(`COALESCE(i.${columna}, i.created_at) >= ?`); params.push(desde); }
    if (esFecha(hasta)) { where.push(`COALESCE(i.${columna}, i.created_at) < date(?, '+1 day')`); params.push(hasta); }
    res.json(conMarcas(db.all(`${SELECT_ITEMS} WHERE ${where.join(' AND ')} ORDER BY COALESCE(i.${columna}, i.created_at) DESC, i.id DESC LIMIT 500`, ...params)));
}

// Opciones de Configuración → Modo y tickets → Pantalla de cocina
const opcionesCocina = () => {
    const c = config.get();
    return {
        sinPantalla: !!c.cocina_sin_pantalla,
        saltearPreparando: !!c.cocina_saltear_preparando,
        alertaMin: Number(c.cocina_alerta_min) || 5,
        criticoMin: Number(c.cocina_critico_min) || 10,
    };
};

router.get('/', requirePermiso('cocina'), (req, res) => res.render('cocina', { items: cola(), cfg: opcionesCocina() }));
router.get('/cola', verCocina, porCambios, (req, res) => res.json(cola()));
router.get('/entregados', verCocina, (req, res) => historial(req, res, 'servido', 'servido_at'));
router.get('/rechazados', verCocina, (req, res) => historial(req, res, 'rechazado', 'rechazado_at'));

// ---- Mover un pedido de una etapa a otra (arrastrando el cartelito o con el botón) ----
// Se mueven todos los productos del pedido que estén en la etapa de origen.
const TRANSICIONES = { enviado: ['preparando', 'listo'], preparando: ['enviado', 'listo'], listo: ['preparando', 'enviado'] };   // "servido" no se vuelve atrás
const ACTUALIZA = {
    enviado: `estado = 'enviado', preparado_at = NULL, listo_at = NULL`,
    preparando: `estado = 'preparando', preparado_at = COALESCE(preparado_at, ahora()), listo_at = NULL`,
    listo: `estado = 'listo', preparado_at = COALESCE(preparado_at, ahora()), listo_at = ahora()`,
    servido: `estado = 'servido', servido_at = ahora()`,
};
// Cocinar (empezar, marcar listo, corregir): cocinero y administrador; el cajero o mesero solo si "la cocina no usa la pantalla".
const puedeCocinar = (u) => u.rol === 'administrador' || (permisos.puede(u, 'cocina') && (u.rol === 'cocinero' || !!config.get().cocina_sin_pantalla));
// Entregar al cliente o a la mesa
const puedeEntregar = (u) => permisos.puede(u, 'caja', 'mesas');

router.put('/pedido/:pedidoId(\\d+)/mover', verCocina, (req, res) => {
    const id = entero(req.params.pedidoId);
    const destino = String(req.body.destino || '');
    const desde = [...new Set([].concat(req.body.desde ?? []).map(String))];
    if (!ACTUALIZA[destino] || !desde.length) throw new HttpError(400, 'Movimiento inválido');

    const permitido = destino === 'servido' ? desde.every((d) => d === 'listo') : desde.every((d) => TRANSICIONES[d]?.includes(destino));
    if (!permitido) throw new HttpError(400, 'Ese movimiento no está permitido');

    const u = req.session.user;
    if (!(destino === 'servido' ? puedeEntregar(u) : puedeCocinar(u))) throw new HttpError(403, 'No tenés permiso para mover pedidos');

    if (destino === 'servido') pedidos.controlarEntregaDesdeCocina(id);
    const r = db.run(`UPDATE pedido_items SET ${ACTUALIZA[destino]} WHERE pedido_id = ? AND estado IN (${db.marcas(desde)})`, id, ...desde);
    if (!r.changes) throw new HttpError(409, 'El pedido ya cambió de etapa. Se actualizó la pantalla.');
    res.json({ message: 'Pedido movido', actualizados: r.changes });
});

router.put('/item/:id(\\d+)/rechazar', operar, (req, res) => {
    const r = db.run(`UPDATE pedido_items SET estado = 'rechazado', rechazado_at = ahora() WHERE id = ? AND estado IN ('enviado','preparando','listo')`, entero(req.params.id));
    if (!r.changes) throw new HttpError(400, 'No se pudo rechazar: item no encontrado o en estado no válido');
    res.json({ message: 'Item rechazado' });
});

module.exports = router;
