'use strict';
// Cierre de caja: abrir el turno con un fondo, anotar ingresos y retiros de efectivo, y cerrar contando lo que hay.
// Lo usan el administrador y el cajero.
const db = require('../db');
const config = require('../lib/config');
const medios = require('../lib/medios');
const cajas = require('../lib/cajas');
const pedidos = require('../lib/pedidos');
const { registrar } = require('../lib/registro');
const { Router, HttpError, entero } = require('../lib/http');

const router = Router();
const nombreDe = (req) => req.session.user.nombre || req.session.user.usuario;
const POR_PAGINA = 20;

const nombresMedios = () => Object.fromEntries(medios.todos().map((m) => [m.clave, m.nombre]));
const plata = (n) => `$${Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;

router.get('/', (req, res) => res.render('cierre'));

router.get('/estado', (req, res) => {
    const c = cajas.actual();
    // Mesas con cuenta abierta, y efectivo ya cobrado de mesas que pagaron una parte (está en la caja pero todavía no es venta)
    const mesas = db.get(`SELECT COUNT(DISTINCT p.mesa_id) AS n FROM pedidos p JOIN mesas m ON m.id = p.mesa_id JOIN pedido_items i ON i.pedido_id = p.id
                          WHERE m.sistema = 0 AND p.estado = 'abierto' AND p.canal IS NULL AND i.estado <> 'rechazado'`).n;
    const parcial = db.get(`SELECT COALESCE(SUM(monto), 0) AS t FROM pagos_mesa WHERE metodo = 'efectivo' AND pedido_id IN (SELECT id FROM pedidos WHERE estado = 'abierto')`).t;
    res.json({ ...cajas.situacion(), pedidos_por_cobrar: pedidos.porCobrar(), mesas_abiertas: mesas, efectivo_mesas_a_medias: parcial, exigir: !!config.get().caja_exigir_apertura, resumen: c ? cajas.resumen(c.id) : null, medios: nombresMedios() });
});

router.post('/abrir', (req, res) => {
    const id = cajas.abrir({ fondo: req.body.fondo, usuario: nombreDe(req) });
    registrar(req, 'caja_abierta', `Caja N° ${id} con fondo ${plata(Number(req.body.fondo) || 0)}`, 'caja', id);
    res.status(201).json({ id });
});

router.post('/movimientos', (req, res) => {
    const id = cajas.movimiento({ tipo: req.body.tipo, monto: req.body.monto, concepto: req.body.concepto, usuario: nombreDe(req) });
    registrar(req, 'caja_movimiento', `${req.body.tipo === 'ingreso' ? 'Ingreso' : 'Retiro'} de ${plata(Number(req.body.monto))}: ${String(req.body.concepto).trim()}`, 'caja', cajas.actual()?.id);
    res.status(201).json({ id });
});

router.post('/cerrar', (req, res) => {
    const r = cajas.cerrar({ contado: req.body.contado, observaciones: req.body.observaciones, usuario: nombreDe(req) });
    const signo = r.diferencia === 0 ? 'sin diferencia' : r.diferencia > 0 ? `sobran ${plata(r.diferencia)}` : `faltan ${plata(-r.diferencia)}`;
    registrar(req, 'caja_cerrada', `Caja N° ${r.id}: esperado ${plata(r.esperado)}, contado ${plata(r.contado)} (${signo})`, 'caja', r.id);
    res.json(r);
});

router.get('/historial', (req, res) => {
    const pagina = Math.max(1, Math.floor(Number(req.query.pagina)) || 1);
    const total = db.get('SELECT COUNT(*) AS n FROM cajas WHERE cerrada_at IS NOT NULL').n;
    const filas = db.all(
        `SELECT id, abierta_at, abierta_por, cerrada_at, cerrada_por, fondo_inicial, efectivo_esperado, efectivo_contado, diferencia, observaciones, resumen
         FROM cajas WHERE cerrada_at IS NOT NULL ORDER BY id DESC LIMIT ? OFFSET ?`, POR_PAGINA, (pagina - 1) * POR_PAGINA)
        .map((c) => ({ ...c, ventas: c.resumen ? JSON.parse(c.resumen).ventas : null, resumen: undefined }));
    res.json({ filas, pagina, paginas: Math.max(1, Math.ceil(total / POR_PAGINA)) });
});

router.get('/:id(\\d+)', (req, res) => {
    const r = cajas.resumen(entero(req.params.id));
    if (!r) throw new HttpError(404, 'Caja no encontrada');
    res.json({ resumen: r, medios: nombresMedios() });
});

// Ticket de cierre (se imprime desde la misma pantalla)
router.get('/:id(\\d+)/imprimir', (req, res) => {
    const r = cajas.resumen(entero(req.params.id));
    if (!r) throw new HttpError(404, 'Caja no encontrada');
    res.render('cierre-ticket', { r, medios: nombresMedios(), config: config.get(), auto_print: req.query.auto_print === '1' });
});

module.exports = router;
