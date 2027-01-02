'use strict';
const QRCode = require('qrcode');
const db = require('../db');
const config = require('../lib/config');
const porCambios = require('../middleware/porCambios');
const { requirePermiso } = require('../middleware/auth');
const { registrar } = require('../lib/registro');
const { crearFactura } = require('../lib/facturacion');
const { prepararItems, enviarACocina } = require('../lib/venta');
const tickets = require('../lib/tickets');
const sinInternet = require('../lib/sin-internet');
const medios = require('../lib/medios');
const { urlBase } = require('../lib/red');
const { subidor, tipoImagen, enviarImagen } = require('../lib/imagenes');
const cajas = require('../lib/cajas');
const cartaPedidos = require('../lib/carta-pedidos');
const mozoEnvios = require('../lib/mozo-envios');
const agotados = require('../lib/agotados');
const permisos = require('../lib/permisos');
const { Router, HttpError, entero, numeroPositivo, texto, redondear, esUnico } = require('../lib/http');

// Mesas y pedidos. Se monta en /mesas y /api/mesas (meseros y administradores).
// Crear/editar/eliminar mesas, zonas y plano: con el permiso "Armar las mesas" (el administrador y, de entrada, el cajero).
const router = Router();
const armar = requirePermiso('mesas_armar');

// El cajero trabaja con la venta en caja, sus tickets y la entrega al cliente.
// Si el local también atiende mesas (Configuración → Forma de trabajo), además carga y cobra las mesas.
const RUTAS_CAJERO = /^\/(venta-rapida|pedidos\/\d+\/tickets|items\/\d+\/estado)$/;
router.use((req, res, next) => (!permisos.puede(req.session.user, 'mesas') && !RUTAS_CAJERO.test(req.path) ? next(new HttpError(403, 'No tenés permiso para Mesas')) : next()));

const PEDIDO_ACTIVO = `p.estado NOT IN ('cerrado','cancelado','rechazado') AND p.canal IS NULL`;   // los de teléfono / WhatsApp van por Pedidos
const ITEM_ACTIVO = `i.estado <> 'rechazado'`;
const nombreUsuario = (req) => req.session.user.nombre || req.session.user.usuario || null;

// Una mesa está "ocupada" si tiene ítems activos en un pedido abierto. Se calcula acá (una sola consulta),
// así no hay que mantener sincronizado ningún estado guardado. Solo "reservada"/"bloqueada" se guardan.
const SQL_MESAS = `
    SELECT m.id, m.numero, m.descripcion, m.sistema, m.pos_x, m.pos_y, m.forma, m.ancho, m.alto, m.zona_id, z.nombre AS zona,
           COALESCE(a.pedidos, 0) AS pedidos_abiertos,
           COALESCE(a.items, 0)   AS items_activos,
           COALESCE(a.pedido_id, ab.pid) AS pedido_id, COALESCE(NULLIF(pa.nombre, ''), a.nombre) AS nombre, COALESCE(a.total, 0) AS total,
           COALESCE(a.desde, pa.created_at) AS desde, COALESCE(pg.pagado, 0) AS pagado, pa.clave_carta AS clave,
           (SELECT COUNT(*) FROM carta_pedidos c WHERE c.pedido_id = pa.id AND c.estado = 'pendiente') AS carta_esperando,
           (SELECT COUNT(*) FROM mozo_envios e WHERE e.pedido_id = COALESCE(a.pedido_id, pa.id) AND e.estado = 'pendiente') AS mozo_esperando,
           CASE WHEN m.estado IN ('reservada','bloqueada') THEN m.estado
                WHEN COALESCE(a.items, 0) > 0 OR COALESCE(pa.nombre, '') <> ''
                     OR EXISTS (SELECT 1 FROM carta_pedidos c WHERE c.pedido_id = pa.id AND c.estado = 'pendiente') THEN 'ocupada'   -- con productos, sentados a nombre de alguien o con un pedido de la carta esperando
                ELSE 'libre' END AS estado
    FROM mesas m
    LEFT JOIN zonas z ON z.id = m.zona_id
    LEFT JOIN (
        SELECT p.mesa_id, COUNT(DISTINCT p.id) AS pedidos, COUNT(*) AS items, MAX(p.id) AS pedido_id, MAX(p.nombre) AS nombre,
               ROUND(SUM(i.subtotal), 2) AS total, MIN(COALESCE(i.enviado_at, p.created_at)) AS desde
        FROM pedidos p JOIN pedido_items i ON i.pedido_id = p.id
        WHERE ${PEDIDO_ACTIVO} AND ${ITEM_ACTIVO}
        GROUP BY p.mesa_id
    ) a ON a.mesa_id = m.id
    LEFT JOIN (SELECT p.mesa_id, MAX(p.id) AS pid FROM pedidos p WHERE ${PEDIDO_ACTIVO} GROUP BY p.mesa_id) ab ON ab.mesa_id = m.id
    LEFT JOIN pedidos pa ON pa.id = ab.pid
    LEFT JOIN (SELECT pedido_id, ROUND(SUM(monto), 2) AS pagado FROM pagos_mesa GROUP BY pedido_id) pg ON pg.pedido_id = COALESCE(a.pedido_id, ab.pid)
    WHERE m.archivada = 0
    ORDER BY m.sistema DESC, CASE WHEN m.numero GLOB '[0-9]*' THEN 0 ELSE 1 END, CAST(m.numero AS INTEGER), m.numero`;
const SQL_ZONAS = 'SELECT id, nombre, orden, foto_rev, (foto IS NOT NULL) AS tiene_foto FROM zonas ORDER BY orden, nombre COLLATE NOCASE';

function pedidoOError(id) {
    const p = db.get('SELECT id, mesa_id, estado, mesero_nombre FROM pedidos WHERE id = ?', id);
    if (!p) throw new HttpError(404, 'Pedido no encontrado');
    return p;
}

function itemOError(id) {
    const it = db.get('SELECT id, pedido_id, estado FROM pedido_items WHERE id = ?', id);
    if (!it) throw new HttpError(404, 'Item no encontrado');
    return it;
}

const listaIds = (arr) => (Array.isArray(arr) ? arr : String(arr || '').split(','))
    .map(Number).filter((n) => Number.isInteger(n) && n > 0);

// ---------------------------------------------------------------- Mesas
router.get('/', (req, res) => res.render('mesas', { mesas: listaMesas(), zonas: db.all(SQL_ZONAS), llevar: listaLlevar(), cartaPedidos: config.get().carta_pedidos ? cartaPedidos.pendientes() : [], conCarta: !!config.get().carta_pedidos, conMozo: mozoEnvios.modo() !== 'aparato' && permisos.puede(req.session.user, 'caja') ? mozoEnvios.modo() : '', mozoPedidos: mozoEnvios.modo() !== 'aparato' ? mozoEnvios.pendientes() : [], envioCosto: Number(config.get().envio_costo) || 0 }));
const listaMesas = () => { cartaPedidos.asegurarClaves(); return db.all(SQL_MESAS); };   // toda mesa ocupada tiene su clave para pedir desde la carta
router.get('/listar', (req, res, next) => { cartaPedidos.asegurarClaves(); next(); }, porCambios, (req, res) => res.json(db.all(SQL_MESAS)));   // las claves antes del 304: si no, cada consulta parecería un cambio

// Tocar una mesa: abre su cuenta (o la crea vacía) y va a la pantalla de la mesa
router.get('/mesa/:mesaId(\\d+)', (req, res) => {
    const id = entero(req.params.mesaId);
    const pedidoId = db.tx(() => {
        const m = db.get('SELECT id FROM mesas WHERE id = ? AND archivada = 0', id);
        if (!m) throw new HttpError(404, 'Mesa no encontrada');
        const p = db.get(`SELECT p.id, p.nombre FROM pedidos p WHERE p.mesa_id = ? AND ${PEDIDO_ACTIVO} ORDER BY p.id DESC LIMIT 1`, id);
        // "¿A nombre de quién?" al sentarse (Gómez): sale en la tarjeta de la mesa, la comanda y el ticket. Al cobrar, la mesa vuelve a ser solo el número.
        const nombre = texto(req.query.nombre, 'El nombre', { max: 60 }) || null;
        if (p) { if (nombre && !p.nombre) db.run('UPDATE pedidos SET nombre = ? WHERE id = ?', nombre, p.id); return p.id; }
        return db.run('INSERT INTO pedidos (mesa_id, mesero_nombre, nombre) VALUES (?, ?, ?)', id, nombreUsuario(req), nombre).lastInsertRowid;
    });
    res.redirect(`/mesas/cuenta/${pedidoId}`);
});

// Pantalla de una mesa: los productos a la izquierda y la cuenta a la derecha (como la Caja)
router.get('/cuenta/:pedidoId(\\d+)', (req, res) => {
    const id = entero(req.params.pedidoId);
    const p = db.get(`SELECT p.id, p.estado, p.mesa_id, p.canal, p.entrega, p.contacto, p.contacto_tel, p.direccion, p.costo_envio, p.numero_dia, p.numero_local,
                             m.numero, m.sistema, z.nombre AS zona FROM pedidos p JOIN mesas m ON m.id = p.mesa_id LEFT JOIN zonas z ON z.id = m.zona_id WHERE p.id = ?`, id);
    if (!p) throw new HttpError(404, 'Pedido no encontrado');
    if (p.estado !== 'abierto') return res.redirect('/mesas');
    const c = config.get();
    res.render('mesa', {
        pedidoId: id,
        mesa: p.canal ? { id: p.mesa_id, nombre: `Pedido ${tickets.formatoNumero(p)}`, zona: p.entrega === 'envio' ? 'Envío' : 'Retira' }
            : { id: p.mesa_id, nombre: p.sistema ? 'Para llevar' : tickets.nombreMesa(p.numero), zona: p.zona },
        llevar: p.canal ? { entrega: p.entrega, contacto: p.contacto, telefono: p.contacto_tel, direccion: p.direccion, costo_envio: p.costo_envio || 0 } : null,
        productos: db.all(`SELECT id, nombre, precio_unidad, categoria, descripcion, updated_at, (imagen IS NOT NULL) AS tiene_imagen FROM productos WHERE precio_unidad > 0 AND tipo = 'producto' ORDER BY categoria IS NULL, categoria COLLATE NOCASE, nombre COLLATE NOCASE`),
        opciones: opcionesPorProducto(), medios: medios.activos(),
        ajustes: { directo: !!c.cocina_auto_listo_comanda, comanda: true, ticketCliente: !!c.ticket_cliente },
        agotados: agotados.mapa(), bloquearStock: !!c.stock_bloquear,
    });
});

function opcionesPorProducto() {
    const out = {};
    db.all('SELECT producto_padre_id AS id, nombre FROM producto_hijos_items ORDER BY orden, nombre, id').forEach((o) => { (out[o.id] ||= []).push(o.nombre); });
    return out;
}

// ---------------------------------------------------------------- Zonas (Salón, Vereda, Terraza…: las escribe el dueño)
const nombreZona = (v) => texto(v, 'El nombre de la zona', { max: 40, requerido: true });
function zonaDe(body) {
    if (body.zona_id) return entero(body.zona_id, 'zona_id');
    if (!String(body.zona || '').trim()) return null;
    const nombre = nombreZona(body.zona);
    const z = db.get('SELECT id FROM zonas WHERE nombre = ?', nombre);
    return z ? z.id : db.run('INSERT INTO zonas (nombre, orden) VALUES (?, (SELECT COALESCE(MAX(orden), 0) + 1 FROM zonas))', nombre).lastInsertRowid;
}
router.get('/zonas', (req, res) => res.json(db.all(SQL_ZONAS)));
router.post('/zonas', armar, (req, res) => {
    try {
        const nombre = nombreZona(req.body.nombre);
        if (db.get('SELECT 1 AS x FROM zonas WHERE nombre = ?', nombre)) throw new HttpError(409, 'Ya hay una zona con ese nombre');
        const id = db.tx(() => zonaDe({ zona: nombre }));
        res.status(201).json({ id });
    } catch (e) { if (esUnico(e)) throw new HttpError(409, 'Ya hay una zona con ese nombre'); throw e; }
});
router.put('/zonas/:id(\\d+)', armar, (req, res) => {
    try {
        if (!db.run('UPDATE zonas SET nombre = ? WHERE id = ?', nombreZona(req.body.nombre), entero(req.params.id)).changes) throw new HttpError(404, 'Zona no encontrada');
    } catch (e) { if (esUnico(e)) throw new HttpError(409, 'Ya hay una zona con ese nombre'); throw e; }
    res.json({ ok: true });
});
router.delete('/zonas/:id(\\d+)', armar, (req, res) => {
    const id = entero(req.params.id);
    db.tx(() => { db.run('UPDATE mesas SET zona_id = NULL WHERE zona_id = ?', id); db.run('DELETE FROM zonas WHERE id = ?', id); });
    res.json({ ok: true });
});
router.post('/zonas/:id(\\d+)/foto', armar, subidor(6).single('foto'), (req, res) => {
    if (!req.file) throw new HttpError(400, 'Elegí una foto');
    if (!db.run('UPDATE zonas SET foto = ?, foto_tipo = ?, foto_rev = foto_rev + 1 WHERE id = ?', req.file.buffer, tipoImagen(req.file), entero(req.params.id)).changes) throw new HttpError(404, 'Zona no encontrada');
    res.json({ ok: true });
});
router.delete('/zonas/:id(\\d+)/foto', armar, (req, res) => {
    db.run('UPDATE zonas SET foto = NULL, foto_tipo = NULL, foto_rev = foto_rev + 1 WHERE id = ?', entero(req.params.id));
    res.json({ ok: true });
});
router.get('/zonas/:id(\\d+)/foto', (req, res) => {
    const id = entero(req.params.id);
    const z = db.get('SELECT foto_rev, foto IS NOT NULL AS tiene FROM zonas WHERE id = ?', id);
    if (!z || !z.tiene) return res.status(404).end();
    enviarImagen(req, res, { etag: `z${id}-${z.foto_rev}`, leer: () => db.get('SELECT foto_tipo AS tipo, foto AS datos FROM zonas WHERE id = ?', id) });
});

router.get('/qr', armar, (req, res) => {
    res.render('mesas-qr', { mesas: db.all('SELECT id, numero, descripcion FROM mesas WHERE sistema = 0 AND archivada = 0 ORDER BY numero'), baseUrl: urlBase(req) });
});

router.get('/:mesaId(\\d+)/qr.png', armar, async (req, res) => {
    const png = await QRCode.toBuffer(`${urlBase(req)}/carta/mesa/${entero(req.params.mesaId)}`, { errorCorrectionLevel: 'M', margin: 1, width: 400 });
    res.type('png').send(png);
});

router.post('/crear', armar, (req, res) => {
    const numero = texto(req.body.numero, 'El nombre de la mesa', { max: 30, requerido: true });
    const pos = (v) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Math.round(Number(v)) : null);
    try {
        const r = db.tx(() => db.run(`INSERT INTO mesas (numero, descripcion, zona_id, pos_x, pos_y) VALUES (?, ?, ?, ?, ?)`,
            numero, texto(req.body.descripcion, 'La descripción', { max: 100 }), zonaDe(req.body), pos(req.body.pos_x), pos(req.body.pos_y)));
        registrar(req, 'mesa_creada', `Mesa ${numero}`, 'mesa', r.lastInsertRowid);
        res.status(201).json({ id: r.lastInsertRowid });
    } catch (e) {
        if (esUnico(e)) throw new HttpError(409, 'Ya existe una mesa con ese número');
        throw e;
    }
});

// Crear varias de una: "desde 1 hasta 10". Las que ya existen se saltean (no se repiten números).
router.post('/crear-varias', armar, (req, res) => {
    const desde = entero(req.body.desde, 'Desde'), hasta = entero(req.body.hasta, 'Hasta');
    if (hasta < desde) throw new HttpError(400, '"Hasta" tiene que ser mayor o igual que "Desde"');
    if (hasta - desde >= 200) throw new HttpError(400, 'Se pueden crear hasta 200 mesas por vez');
    const out = db.tx(() => {
        const zona = zonaDe(req.body);
        const creadas = [], salteadas = [];
        for (let n = desde; n <= hasta; n++) {
            if (db.get('SELECT 1 AS x FROM mesas WHERE numero = ? AND archivada = 0', String(n))) { salteadas.push(n); continue; }
            db.run('INSERT INTO mesas (numero, zona_id) VALUES (?, ?)', String(n), zona);
            creadas.push(n);
        }
        return { creadas, salteadas };
    });
    if (out.creadas.length) registrar(req, 'mesa_creada', `Mesas ${desde} a ${hasta} (${out.creadas.length} nuevas)`, 'mesa', null);
    res.status(201).json(out);
});

router.put('/:mesaId(\\d+)', armar, (req, res) => {
    const id = entero(req.params.mesaId);
    const numero = texto(req.body.numero, 'El nombre de la mesa', { max: 30, requerido: true });
    const estado = req.body.estado || null;
    if (estado && !['libre', 'ocupada', 'reservada', 'bloqueada'].includes(estado)) throw new HttpError(400, 'Estado inválido');
    const actual = db.get('SELECT sistema FROM mesas WHERE id = ?', id);
    if (!actual) throw new HttpError(404, 'Mesa no encontrada');
    if (actual.sistema) throw new HttpError(400, 'Esta mesa es del sistema y no se puede modificar');
    try {
        db.tx(() => db.run('UPDATE mesas SET numero = ?, descripcion = ?, estado = COALESCE(?, estado), zona_id = ? WHERE id = ?',
            numero, texto(req.body.descripcion, 'La descripción', { max: 100 }), estado, 'zona_id' in req.body || 'zona' in req.body ? zonaDe(req.body) : db.get('SELECT zona_id FROM mesas WHERE id = ?', id).zona_id, id));
    } catch (e) {
        if (esUnico(e)) throw new HttpError(409, 'Ya existe una mesa con ese número');
        throw e;
    }
    res.json({ message: 'Mesa actualizada' });
});

router.put('/:mesaId(\\d+)/posicion', armar, (req, res) => {
    const id = entero(req.params.mesaId);
    const x = Number(req.body.pos_x);
    const y = Number(req.body.pos_y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new HttpError(400, 'pos_x y pos_y deben ser numéricos');
    const forma = ['cuadrada', 'redonda'].includes(req.body.forma) ? req.body.forma : null;
    const medida = (v) => (Number(v) > 0 ? Math.min(600, Math.round(Number(v))) : null);
    const r = db.run('UPDATE mesas SET pos_x = ?, pos_y = ?, forma = COALESCE(?, forma), ancho = COALESCE(?, ancho), alto = COALESCE(?, alto) WHERE id = ?',
        Math.round(x), Math.round(y), forma, medida(req.body.ancho), medida(req.body.alto), id);
    if (!r.changes) throw new HttpError(404, 'Mesa no encontrada');
    res.json({ message: 'Posición guardada' });
});

router.delete('/:mesaId(\\d+)', armar, (req, res) => {
    const id = entero(req.params.mesaId);
    const m = db.get('SELECT sistema FROM mesas WHERE id = ?', id);
    if (!m) throw new HttpError(404, 'Mesa no encontrada');
    if (m.sistema) throw new HttpError(400, 'Esta mesa es del sistema y no se puede eliminar');
    const numeroMesa = db.get('SELECT numero FROM mesas WHERE id = ?', id)?.numero;
    if (db.get(`SELECT 1 AS x FROM pedidos p JOIN pedido_items i ON i.pedido_id = p.id WHERE p.mesa_id = ? AND ${PEDIDO_ACTIVO} AND ${ITEM_ACTIVO} LIMIT 1`, id)) {
        throw new HttpError(400, 'La mesa tiene una cuenta abierta: cobrala o vaciala antes de borrarla');
    }
    // Con ventas viejas no se borra (los reportes las necesitan): se archiva y deja libre su nombre
    const archivada = db.tx(() => {
        db.run(`UPDATE pedidos SET estado = 'cancelado' WHERE mesa_id = ? AND estado = 'abierto' AND NOT EXISTS (SELECT 1 FROM pedido_items i WHERE i.pedido_id = pedidos.id)`, id);
        if (db.get('SELECT 1 AS x FROM pedidos WHERE mesa_id = ? LIMIT 1', id)) {
            db.run(`UPDATE mesas SET archivada = 1, numero = numero || ' · ' || id WHERE id = ?`, id);
            return true;
        }
        db.run('DELETE FROM mesas WHERE id = ?', id);
        return false;
    });
    registrar(req, 'mesa_eliminada', `${tickets.nombreMesa(numeroMesa)}${archivada ? ' (archivada: tiene ventas)' : ''}`, 'mesa', id);
    res.json({ message: 'Mesa eliminada', archivada });
});

// Libera la mesa: si solo quedan pedidos sin ítems activos, los marca como rechazados.
router.put('/:mesaId(\\d+)/liberar', (req, res) => {
    const id = entero(req.params.mesaId);
    db.tx(() => {
        const abiertos = db.all(`SELECT p.id FROM pedidos p WHERE p.mesa_id = ? AND ${PEDIDO_ACTIVO}`, id).map((p) => p.id);
        if (abiertos.length) {
            const activos = db.get(`SELECT COUNT(*) AS n FROM pedido_items i WHERE i.pedido_id IN (${db.marcas(abiertos)}) AND ${ITEM_ACTIVO}`, ...abiertos).n;
            if (activos > 0) throw new HttpError(400, 'La mesa tiene items activos, no se puede liberar');
            db.run(`UPDATE pedidos SET estado = 'rechazado' WHERE id IN (${db.marcas(abiertos)})`, ...abiertos);
        }
        db.run(`UPDATE mesas SET estado = 'libre' WHERE id = ?`, id);
    });
    res.json({ message: 'Mesa liberada' });
});

// ---------------------------------------------------------------- Pedidos para llevar desde Mesas (motito / bolsita)
// Son pedidos comunes (los mismos de la pantalla Pedidos): se ven en Mesas mientras falta cobrarlos.
const SQL_LLEVAR = `
    SELECT p.id, p.numero_dia, p.numero_local, p.entrega, p.contacto, p.nombre, p.direccion, p.costo_envio, p.created_at, p.canal, p.salio_at,
           COALESCE((SELECT SUM(i.subtotal) FROM pedido_items i WHERE i.pedido_id = p.id AND i.estado <> 'rechazado'), 0) AS subtotal,
           (SELECT COUNT(*) FROM pedido_items i WHERE i.pedido_id = p.id AND i.estado IN ('enviado','preparando')) AS en_cocina,
           (SELECT COUNT(*) FROM pedido_items i WHERE i.pedido_id = p.id AND i.estado = 'listo') AS listos,
           (SELECT COUNT(*) FROM pedido_items i WHERE i.pedido_id = p.id AND i.estado = 'pendiente') AS sin_pedir,
           COALESCE((SELECT SUM(monto) FROM pagos_mesa WHERE pedido_id = p.id), 0) AS pagado
    FROM pedidos p
    WHERE p.canal IS NOT NULL AND p.estado = 'abierto' AND NOT EXISTS (SELECT 1 FROM ventas_validas f WHERE f.pedido_id = p.id)
    ORDER BY p.id`;
const listaLlevar = () => db.all(SQL_LLEVAR).map((p) => ({ ...p, numero: tickets.formatoNumero(p), total: redondear(p.subtotal + (p.costo_envio || 0)) }));

function datosLlevar(b) {
    const entrega = b.entrega === 'retiro' ? 'retiro' : 'envio';
    const costo = entrega === 'envio' && b.costo_envio !== '' && b.costo_envio != null ? Number(b.costo_envio) : 0;
    if (!(costo >= 0 && costo <= 1e7)) throw new HttpError(400, 'El costo de envío es inválido');
    const contacto = texto(b.nombre, 'El nombre', { max: 60 });
    return { entrega, contacto, nombre: contacto, contacto_tel: texto(b.telefono, 'El teléfono', { max: 40 }), direccion: entrega === 'envio' ? texto(b.direccion, 'La dirección', { max: 200 }) : null, costo_envio: redondear(costo) };
}
router.get('/llevar', (req, res) => res.json(listaLlevar()));

// ---------------------------------------------------------------- Pedidos que llegan desde la carta (QR)
router.get('/carta', porCambios, (req, res) => res.json(cartaPedidos.pendientes()));   // lo consultan todas las pantallas cada pocos segundos: 304 si no cambió nada
router.post('/carta/:id(\\d+)/aceptar', (req, res) => {
    const out = cartaPedidos.aceptar(entero(req.params.id), nombreUsuario(req));
    registrar(req, 'carta_pedido_aceptado', `Pedido de la carta ${req.params.id} aceptado`, 'pedido', out.pedido_id);
    res.json(out);
});
router.post('/carta/:id(\\d+)/rechazar', (req, res) => {
    const out = cartaPedidos.rechazar(entero(req.params.id), nombreUsuario(req), req.body.motivo);
    registrar(req, 'carta_pedido_rechazado', `Pedido de la carta ${req.params.id} rechazado`, 'pedido', null);
    res.json(out);
});
// Pedidos de los mozos que esperan en la caja (lo consultan las pantallas de la caja cada pocos segundos)
router.get('/mozo', porCambios, (req, res) => res.json(mozoEnvios.modo() === 'aparato' ? [] : mozoEnvios.pendientes()));
router.post('/mozo/:id(\\d+)/aceptar', requirePermiso('caja'), (req, res) => {
    const out = mozoEnvios.aceptar(entero(req.params.id), nombreUsuario(req));
    res.json(out);
});
router.post('/mozo/:id(\\d+)/rechazar', requirePermiso('caja'), (req, res) => {
    const out = mozoEnvios.rechazar(entero(req.params.id), nombreUsuario(req), req.body.motivo);
    const donde = out.mesa ? tickets.nombreMesa(out.mesa) : 'Pedido';
    registrar(req, 'mozo_pedido_rechazado', `${donde}: se rechazó el pedido de ${out.mesero || 'el mozo'}. Motivo: ${req.body.motivo}`, 'pedido', out.pedido_id);
    res.json(out);
});
// En el celular del mozo: si le rechazaron un pedido, se entera
router.get('/mozo/rechazos', (req, res) => { res.set('Cache-Control', 'no-store'); res.json(mozoEnvios.rechazosDe(nombreUsuario(req))); });

router.post('/llevar', (req, res) => {
    const d = datosLlevar(req.body);
    const id = db.tx(() => db.run(
        `INSERT INTO pedidos (mesa_id, mesero_nombre, estado, numero_dia, servicio, canal, entrega, contacto, nombre, contacto_tel, direccion, costo_envio, medio_previsto)
         VALUES (?, ?, 'abierto', ?, 'llevar', 'mostrador', ?, ?, ?, ?, ?, ?, 'efectivo')`,
        db.paraLlevarId, nombreUsuario(req), db.siguienteNumeroDia(), d.entrega, d.contacto || 'Pedido', d.nombre, d.contacto_tel, d.direccion, d.costo_envio).lastInsertRowid);
    res.status(201).json({ id });
});
router.put('/llevar/:pedidoId(\\d+)', (req, res) => {
    const d = datosLlevar(req.body);
    const r = db.run(`UPDATE pedidos SET entrega = ?, contacto = ?, nombre = ?, contacto_tel = ?, direccion = ?, costo_envio = ? WHERE id = ? AND canal IS NOT NULL AND estado = 'abierto'`,
        d.entrega, d.contacto || 'Pedido', d.nombre, d.contacto_tel, d.direccion, d.costo_envio, entero(req.params.pedidoId));
    if (!r.changes) throw new HttpError(409, 'El pedido ya está cobrado o cancelado');
    res.json({ ok: true });
});
// Cancelar un pedido que no se va a hacer (primero se cancelan sus productos desde la pantalla)
router.post('/llevar/:pedidoId(\\d+)/cancelar', (req, res) => {
    const id = entero(req.params.pedidoId);
    db.tx(() => {
        const p = db.get(`SELECT id FROM pedidos WHERE id = ? AND canal IS NOT NULL AND estado = 'abierto'`, id);
        if (!p) throw new HttpError(409, 'El pedido ya está cobrado o cancelado');
        if (db.get('SELECT 1 AS x FROM pagos_mesa WHERE pedido_id = ?', id)) throw new HttpError(409, 'Ya pagó una parte: quitá los pagos primero');
        if (db.get(`SELECT 1 AS x FROM pedido_items WHERE pedido_id = ? AND estado <> 'rechazado'`, id)) throw new HttpError(400, 'Primero cancelá los productos');
        db.run(`UPDATE pedidos SET estado = 'cancelado' WHERE id = ?`, id);
    });
    registrar(req, 'pedido_cancelado', `Pedido ${id} cancelado desde Mesas`, 'pedido', id);
    res.json({ ok: true });
});

// ---------------------------------------------------------------- Pedidos
// Abre (o recupera) el pedido activo de una mesa
router.post('/abrir', (req, res) => {
    const mesaId = entero(req.body.mesa_id, 'mesa_id');
    const mesero = nombreUsuario(req);
    const c = config.get();

    const { pedido, creado } = db.tx(() => {
        if (!db.get('SELECT 1 AS x FROM mesas WHERE id = ? AND archivada = 0', mesaId)) throw new HttpError(404, 'Mesa no encontrada');
        const existente = db.get(`SELECT * FROM pedidos p WHERE p.mesa_id = ? AND ${PEDIDO_ACTIVO} LIMIT 1`, mesaId);
        if (existente) {
            if (!existente.mesero_nombre && mesero) {
                db.run('UPDATE pedidos SET mesero_nombre = ? WHERE id = ?', mesero, existente.id);
                existente.mesero_nombre = mesero;
            }
            return { pedido: existente, creado: false };
        }
        const clienteId = req.body.cliente_id ? entero(req.body.cliente_id, 'cliente_id') : null;
        const numero = mesaId === db.paraLlevarId ? db.siguienteNumeroDia() : null;
        const r = db.run(`INSERT INTO pedidos (mesa_id, cliente_id, mesero_nombre, notas, numero_dia) VALUES (?, ?, ?, ?, ?)`,
            mesaId, clienteId, mesero, texto(req.body.notas, 'Las notas', { max: 500 }), numero);
        return { pedido: db.get('SELECT * FROM pedidos WHERE id = ?', r.lastInsertRowid), creado: true };
    });

    res.status(creado ? 201 : 200).json({
        pedido,
        auto_listo_comanda: !!c.cocina_auto_listo_comanda,
        ticket_cocina: !!c.ticket_cocina,
    });
});

router.get('/pedidos/:pedidoId(\\d+)', (req, res) => {
    const id = entero(req.params.pedidoId);
    const pedido = db.get('SELECT * FROM pedidos WHERE id = ?', id);
    if (!pedido) throw new HttpError(404, 'Pedido no encontrado');
    const items = db.all(
        `SELECT i.*, pr.nombre AS producto_nombre FROM pedido_items i
         JOIN productos pr ON pr.id = i.producto_id
         WHERE i.pedido_id = ? ORDER BY i.id`, id);
    res.json({ pedido, items, pagos: pagosDe(id) });
});

// Agregar ítem: el precio SIEMPRE sale de la base de datos
router.post('/pedidos/:pedidoId(\\d+)/items', (req, res) => {
    const pedidoId = entero(req.params.pedidoId);
    const productoId = entero(req.body.producto_id, 'producto_id');
    const cantidad = numeroPositivo(req.body.cantidad, 'La cantidad', 1000);
    const nota = texto(req.body.nota, 'La nota', { max: 300 });

    const id = db.tx(() => {
        const pedido = pedidoOError(pedidoId);
        if (pedido.estado !== 'abierto') throw new HttpError(409, 'El pedido ya está cerrado');
        const prod = db.get('SELECT precio_unidad FROM productos WHERE id = ?', productoId);
        if (!prod) throw new HttpError(404, 'Producto no encontrado');
        agotados.controlar([productoId]);
        return db.run(
            `INSERT INTO pedido_items (pedido_id, producto_id, cantidad, precio_unitario, subtotal, nota) VALUES (?, ?, ?, ?, ?, ?)`,
            pedidoId, productoId, cantidad, prod.precio_unidad, redondear(cantidad * prod.precio_unidad), nota).lastInsertRowid;
    });
    res.status(201).json({ id });
});

// Editar ítem (solo mientras está pendiente)
router.put('/items/:itemId(\\d+)', (req, res) => {
    const id = entero(req.params.itemId);
    db.tx(() => {
        const it = db.get('SELECT estado, cantidad, precio_unitario, nota FROM pedido_items WHERE id = ?', id);
        if (!it) throw new HttpError(404, 'Item no encontrado');
        if (it.estado !== 'pendiente') throw new HttpError(400, 'Solo se pueden editar items pendientes (antes de enviar a cocina)');
        const cantidad = req.body.cantidad != null && req.body.cantidad !== '' ? numeroPositivo(req.body.cantidad, 'La cantidad', 1000) : it.cantidad;
        const nota = req.body.nota != null ? texto(req.body.nota, 'La nota', { max: 300 }) : it.nota;
        db.run(`UPDATE pedido_items SET cantidad = ?, subtotal = ?, nota = ? WHERE id = ?`, cantidad, redondear(cantidad * it.precio_unitario), nota, id);
    });
    res.json({ message: 'Item actualizado' });
});

router.delete('/items/:itemId(\\d+)', (req, res) => {
    const id = entero(req.params.itemId);
    const it = itemOError(id);
    if (it.estado !== 'pendiente') throw new HttpError(400, 'Solo se pueden eliminar items pendientes (antes de enviar)');
    db.run(`DELETE FROM pedido_items WHERE id = ? AND estado = 'pendiente'`, id);
    res.json({ message: 'Item eliminado' });
});


// Quitar algo ya pedido (aunque ya esté entregado): todo o algunas unidades, siempre con el motivo.
// Lo quitado queda como "rechazado" con su motivo (no se cobra) y se anota en el Registro para el control del dueño.
const MAX_MOTIVO = 200;
router.put('/items/:itemId(\\d+)/quitar', requirePermiso('quitar'), (req, res) => {
    const id = entero(req.params.itemId);
    const motivo = texto(req.body.motivo, 'El motivo', { max: MAX_MOTIVO });
    if (!motivo || motivo.length < 3) throw new HttpError(400, 'Escribí por qué se quita');
    const quien = nombreUsuario(req);
    const r = db.tx(() => {
        const it = db.get(`SELECT i.id, i.pedido_id, i.producto_id, i.cantidad, i.precio_unitario, i.estado, i.nota, i.enviado_at, i.unidad_medida,
                                  pr.nombre AS producto, p.mesa_id, p.nombre AS a_nombre, p.estado AS pedido_estado, m.numero AS mesa, m.sistema
                           FROM pedido_items i JOIN pedidos p ON p.id = i.pedido_id JOIN productos pr ON pr.id = i.producto_id JOIN mesas m ON m.id = p.mesa_id
                           WHERE i.id = ?`, id);
        if (!it) throw new HttpError(404, 'Ese producto ya no está en la cuenta');
        if (['rechazado', 'pendiente'].includes(it.estado)) throw new HttpError(400, it.estado === 'pendiente' ? 'Todavía no se pidió: quitalo con la cruz' : 'Ya estaba quitado');
        if (['cerrado', 'cancelado'].includes(it.pedido_estado)) throw new HttpError(400, 'Esa cuenta ya se cobró');
        const cuantos = req.body.cantidad != null && req.body.cantidad !== '' ? numeroPositivo(req.body.cantidad, 'La cantidad', 1000) : it.cantidad;
        if (cuantos > it.cantidad) throw new HttpError(400, `Hay ${it.cantidad} cargados: no se pueden quitar ${cuantos}`);
        if (cuantos >= it.cantidad) {
            db.run(`UPDATE pedido_items SET estado = 'rechazado', rechazado_at = ahora(), motivo = ?, quitado_por = ? WHERE id = ?`, motivo, quien, id);
        } else {   // una parte: la línea queda con lo que sigue y lo quitado va en una línea aparte, con su motivo
            const queda = redondear(it.cantidad - cuantos);
            db.run('UPDATE pedido_items SET cantidad = ?, subtotal = ? WHERE id = ?', queda, redondear(queda * it.precio_unitario), id);
            db.run(`INSERT INTO pedido_items (pedido_id, producto_id, cantidad, unidad_medida, precio_unitario, subtotal, estado, nota, enviado_at, rechazado_at, motivo, quitado_por)
                    VALUES (?, ?, ?, ?, ?, ?, 'rechazado', ?, ?, ahora(), ?, ?)`,
            it.pedido_id, it.producto_id, cuantos, it.unidad_medida || 'UND', it.precio_unitario, redondear(cuantos * it.precio_unitario), it.nota, it.enviado_at, motivo, quien);
        }
        return { ...it, cuantos };
    });
    const donde = r.sistema ? `Pedido${r.a_nombre ? ` de ${r.a_nombre}` : ''}` : `${tickets.nombreMesa(r.mesa)}${r.a_nombre ? ` (${r.a_nombre})` : ''}`;
    registrar(req, 'producto_quitado', `${donde}: quitó ${r.cuantos} × ${r.producto} (${'$' + Math.round(r.cuantos * r.precio_unitario).toLocaleString('es-AR')}). Motivo: ${motivo}`, 'pedido', r.pedido_id);
    res.json({ message: 'Quitado', quedan: redondear(r.cantidad - r.cuantos) });
});

// Cancelar un ítem ya cargado: queda "rechazado" y se ve en la pestaña Rechazados de Cocina
router.put('/items/:itemId(\\d+)/cancelar', (req, res) => {
    const id = entero(req.params.itemId);
    const it = db.get(`SELECT i.cantidad, i.pedido_id, pr.nombre AS producto, m.numero AS mesa, m.sistema FROM pedido_items i JOIN productos pr ON pr.id = i.producto_id
                       JOIN pedidos p ON p.id = i.pedido_id JOIN mesas m ON m.id = p.mesa_id WHERE i.id = ?`, id);
    const r = db.run(
        `UPDATE pedido_items SET estado = 'rechazado', rechazado_at = ahora(), quitado_por = ?
         WHERE id = ? AND estado IN ('pendiente','enviado','preparando','listo')`, nombreUsuario(req), id);
    if (!r.changes) throw new HttpError(400, 'Ya se entregó: para sacarlo usá "Quitar" y poné el motivo');
    registrar(req, 'producto_quitado', `${it.sistema ? 'Pedido' : tickets.nombreMesa(it.mesa)}: canceló ${it.cantidad} × ${it.producto} antes de que salga de la cocina`, 'pedido', it.pedido_id);
    res.json({ message: 'Item cancelado' });
});




// Cambio manual de estado. Mesero: solo "servido" y solo si estaba "listo". Administrador: cualquiera válido.
const COLUMNA_FECHA = { enviado: 'enviado_at', preparando: 'preparado_at', listo: 'listo_at', servido: 'servido_at', rechazado: 'rechazado_at' };
router.put('/items/:itemId(\\d+)/estado', (req, res) => {
    const id = entero(req.params.itemId);
    const estado = String(req.body.estado || '');
    const rol = req.session.user.rol;
    if (!['pendiente', 'enviado', 'preparando', 'listo', 'servido', 'rechazado'].includes(estado)) throw new HttpError(400, 'Estado inválido');

    if (rol !== 'administrador') {
        if (estado !== 'servido') throw new HttpError(403, 'No autorizado: solo se puede marcar como entregado');
        const r = db.run(`UPDATE pedido_items SET estado = 'servido', servido_at = ahora() WHERE id = ? AND estado = 'listo'`, id);
        if (!r.changes) throw new HttpError(400, 'Solo se puede marcar como entregado cuando el pedido está listo');
    } else {
        const col = COLUMNA_FECHA[estado];   // nombre de columna tomado de una lista fija, no del usuario
        const r = col
            ? db.run(`UPDATE pedido_items SET estado = ?, ${col} = ahora() WHERE id = ?`, estado, id)
            : db.run('UPDATE pedido_items SET estado = ? WHERE id = ?', estado, id);
        if (!r.changes) throw new HttpError(404, 'Item no encontrado');
    }
    res.json({ message: 'Estado actualizado' });
});

// "Pedir": manda a cocina todo lo nuevo de una vez. Si la cocina no usa la pantalla, queda entregado (la comanda impresa alcanza).
router.post('/pedidos/:pedidoId(\\d+)/pedir', (req, res) => {
    const id = entero(req.params.pedidoId);
    const directo = !!config.get().cocina_auto_listo_comanda;
    const mesero = nombreUsuario(req);
    const ids = db.tx(() => {
        const pedido = pedidoOError(id);
        if (pedido.estado !== 'abierto') throw new HttpError(409, 'La cuenta ya está cerrada');
        const nuevos = db.all(`SELECT id FROM pedido_items WHERE pedido_id = ? AND estado = 'pendiente'`, id).map((i) => i.id);
        if (!nuevos.length) return [];
        db.run(`UPDATE pedido_items SET estado = ?, enviado_at = ahora(), listo_at = CASE WHEN ? THEN ahora() END, servido_at = CASE WHEN ? THEN ahora() END
                WHERE id IN (${db.marcas(nuevos)})`, directo ? 'servido' : 'enviado', directo ? 1 : 0, directo ? 1 : 0, ...nuevos);
        if (mesero) db.run(`UPDATE pedidos SET mesero_nombre = COALESCE(NULLIF(mesero_nombre, ''), ?) WHERE id = ?`, mesero, id);
        return nuevos;
    });
    // Un mozo con el celular: la comanda no sale acá, se manda a la caja (Configuración → "Comanda de los mozos")
    if (ids.length && mozoEnvios.vaALaCaja(req.session.user)) {
        mozoEnvios.registrar(id, ids, mesero);
        return res.json({ item_ids: ids, directo, caja: mozoEnvios.modo() });
    }
    res.json({ item_ids: ids, directo });
});

// "A nombre de" (Familia Ibáñez): se ve en la mesa, la comanda y el ticket
router.put('/pedidos/:pedidoId(\\d+)/nombre', (req, res) => {
    const id = entero(req.params.pedidoId);
    const nombre = texto(req.body.nombre, 'El nombre', { max: 60 });
    if (!db.run(`UPDATE pedidos SET nombre = ? WHERE id = ? AND estado = 'abierto'`, nombre, id).changes) throw new HttpError(409, 'La cuenta ya está cerrada');
    if (nombre) db.run('UPDATE pedidos SET contacto = ? WHERE id = ? AND canal IS NOT NULL', nombre, id);   // en un pedido, "a nombre de" es el contacto
    res.json({ ok: true });
});

// Cobro de una mesa, todo junto o por partes. Cada parte queda anotada; cuando se completa el total se hace la venta
// con todos los pagos, y la mesa queda libre.
const totalItems = (id) => redondear(db.get(`SELECT COALESCE(SUM(subtotal), 0) AS t FROM pedido_items WHERE pedido_id = ? AND estado <> 'rechazado'`, id).t);
const totalCuenta = (id) => redondear(totalItems(id) + (db.get('SELECT costo_envio FROM pedidos WHERE id = ?', id)?.costo_envio || 0));   // los pedidos con envío suman el envío
const pagosDe = (id) => db.all('SELECT id, metodo, monto, usuario, created_at FROM pagos_mesa WHERE pedido_id = ? ORDER BY id', id);
router.post('/pedidos/:pedidoId(\\d+)/pagos', (req, res) => {
    const id = entero(req.params.pedidoId);
    const metodo = String(req.body.metodo || '').toLowerCase().trim();
    if (!medios.clavesActivas().includes(metodo)) throw new HttpError(400, 'Elegí un medio de pago');
    const usuario = nombreUsuario(req);
    const out = db.tx(() => {
        const pedido = pedidoOError(id);
        if (pedido.estado !== 'abierto') throw new HttpError(409, 'Esta cuenta ya fue cobrada');
        const total = totalCuenta(id);
        if (totalItems(id) <= 0) throw new HttpError(400, 'La cuenta está vacía');
        const antes = pagosDe(id);
        const pagado = redondear(antes.reduce((a, p) => a + p.monto, 0));
        const falta = redondear(total - pagado);
        const monto = req.body.todo ? falta : numeroPositivo(req.body.monto, 'El monto', 1e9);
        if (monto < falta - 0.009) {
            cajas.paraVender();   // si la caja tiene que estar abierta y no lo está, no se cobra ni una parte
            db.run('INSERT INTO pagos_mesa (pedido_id, metodo, monto, usuario) VALUES (?, ?, ?, ?)', id, metodo, monto, usuario);
            return { cerrada: false, total, pagado: redondear(pagado + monto), falta: redondear(falta - monto) };
        }
        if (metodo !== 'efectivo' && monto > falta + 0.009) throw new HttpError(400, `Faltan ${falta}: solo el efectivo admite vuelto`);
        const items = db.all(`SELECT producto_id, cantidad, unidad_medida, precio_unitario, subtotal FROM pedido_items WHERE pedido_id = ? AND estado <> 'rechazado'`, id);
        const venta = crearFactura({
            pedidoId: id, clienteId: req.body.cliente_id ? entero(req.body.cliente_id, 'cliente_id') : null, items, subtotal: totalItems(id), envio: redondear(total - totalItems(id)),
            pagos: [...antes.map((p) => ({ metodo: p.metodo, monto: p.monto })), { metodo, monto }], rol: req.session.user.rol,
            creadoPor: pedido.mesero_nombre || usuario,
        });
        db.run(`UPDATE pedidos SET estado = 'cerrado', total = ? WHERE id = ?`, venta.total, id);
        db.run('DELETE FROM pagos_mesa WHERE pedido_id = ?', id);
        // Pedido (envío o retira): si ya no hay nada en la cocina, cobrarlo es darlo por entregado. Si todavía se cocina, sigue en Cocina y en Pedidos.
        const conCanal = db.get('SELECT canal FROM pedidos WHERE id = ?', id).canal;
        if (conCanal && !db.get(`SELECT 1 AS x FROM pedido_items WHERE pedido_id = ? AND estado IN ('pendiente','enviado','preparando')`, id)) {
            db.run(`UPDATE pedido_items SET estado = 'servido', servido_at = ahora() WHERE pedido_id = ? AND estado = 'listo'`, id);
            db.run('UPDATE pedidos SET entregado_at = ahora() WHERE id = ? AND entregado_at IS NULL', id);
        }
        return { cerrada: true, factura_id: venta.facturaId, total: venta.total, vuelto: redondear(Math.max(0, monto - falta)) };
    });
    res.status(201).json(out);
});
// Deshacer una parte cobrada por error
router.delete('/pedidos/:pedidoId(\\d+)/pagos/:pagoId(\\d+)', (req, res) => {
    const r = db.run(`DELETE FROM pagos_mesa WHERE id = ? AND pedido_id = ? AND pedido_id IN (SELECT id FROM pedidos WHERE estado = 'abierto')`, entero(req.params.pagoId), entero(req.params.pedidoId));
    if (!r.changes) throw new HttpError(404, 'Pago no encontrado');
    registrar(req, 'pago_mesa_quitado', `Pago parcial quitado de la cuenta ${req.params.pedidoId}`, 'pedido', entero(req.params.pedidoId));
    res.json({ ok: true });
});

router.put('/pedidos/:pedidoId(\\d+)/mover', (req, res) => {
    const id = entero(req.params.pedidoId);
    const destino = entero(req.body.mesa_destino_id, 'mesa_destino_id');
    const origen = db.tx(() => {
        const pedido = pedidoOError(id);
        if (pedido.estado !== 'abierto') throw new HttpError(400, 'Solo se pueden mover pedidos abiertos');
        if (pedido.mesa_id === destino) throw new HttpError(400, 'El pedido ya está en esa mesa');
        const mesa = db.get('SELECT estado FROM mesas WHERE id = ? AND archivada = 0', destino);
        if (!mesa) throw new HttpError(404, 'Mesa destino no encontrada');
        if (mesa.estado === 'bloqueada') throw new HttpError(400, 'La mesa destino está bloqueada');
        const ocupada = db.get(`SELECT COUNT(*) AS n FROM pedido_items i JOIN pedidos p ON p.id = i.pedido_id WHERE p.mesa_id = ? AND ${PEDIDO_ACTIVO} AND ${ITEM_ACTIVO}`, destino).n;
        if (ocupada > 0) throw new HttpError(400, 'La mesa destino tiene un pedido activo');
        db.run('UPDATE pedidos SET mesa_id = ? WHERE id = ?', destino, id);
        return pedido.mesa_id;
    });
    res.json({ message: 'Pedido movido', mesa_origen_id: origen, mesa_destino_id: destino });
});


// Venta de mostrador: crea el pedido, lo manda a cocina y lo cobra, todo en un solo paso.
router.post('/venta-rapida', (req, res) => {
    const clienteId = req.body.cliente_id ? entero(req.body.cliente_id, 'cliente_id') : null;
    const mesero = nombreUsuario(req);
    const clave = sinInternet.claveDe(req.body);
    const off = sinInternet.leer(req.body);   // venta cobrada sin internet que recién ahora sube
    const servicio = req.body.servicio === 'local' ? 'local' : 'llevar';   // para llevar o para comer en el local

    const out = sinInternet.yaGuardada(clave, off?.numero) || db.tx(() => {
        const { items, subtotal } = prepararItems(req.body.items, { cobrado: !!off });
        const fecha = off?.fecha || db.ahoraLocal();
        const numero = db.siguienteNumeroDia(fecha);
        const pedidoId = db.run(`INSERT INTO pedidos (mesa_id, mesero_nombre, estado, total, numero_dia, servicio, created_at, clave, numero_local, nombre) VALUES (?, ?, 'cerrado', ?, ?, ?, ?, ?, ?, ?)`,
            db.paraLlevarId, off?.vendedor || mesero, subtotal, numero, servicio, fecha, clave, off?.numero ?? null, texto(req.body.nombre, 'El nombre', { max: 60 })).lastInsertRowid;
        enviarACocina(pedidoId, items, off?.demorada ? { fecha, estado: 'servido' } : { fecha });
        const venta = crearFactura({ pedidoId, clienteId, items, subtotal, pagos: req.body.pagos, formaPago: req.body.forma_pago,
            descuento: req.body.descuento, propina: req.body.propina, rol: req.session.user.rol, creadoPor: mesero,
            ...(off ? { fecha, yaCobrado: true, controlarStock: false } : {}) });
        db.run('UPDATE pedidos SET total = ? WHERE id = ?', venta.total, pedidoId);
        if (off) sinInternet.anotar(req, off, items, pedidoId, venta.total);
        return { pedido_id: pedidoId, factura_id: venta.facturaId, total: venta.total, descuento: venta.descuento, propina: venta.propina, numero, numero_local: off?.numero ?? null };
    });
    const numero_texto = tickets.formatoNumero({ numero_dia: out.numero, numero_local: out.numero_local });
    // Los tickets no salen solos: la Caja ofrece los que estén activos y se imprimen desde el navegador
    res.status(201).json({ ...out, numero_texto, tickets: tickets.activos() });
});

// ---------------------------------------------------------------- Comanda
// Vista de comanda (ticket de cocina) para imprimir desde el navegador. Marca los ítems como impresos.
router.get('/pedidos/:pedidoId(\\d+)/comanda', (req, res) => {
    const id = entero(req.params.pedidoId);
    const base = tickets.cargarPedido(id);
    if (!base) throw new HttpError(404, 'Pedido no encontrado');

    const ids = listaIds(req.query.item_ids);
    const incluirImpresos = req.query.incluir_impresos === '1';
    const marcar = req.query.marcar_impresos !== '0';

    const items = db.tx(() => {
        const filas = db.all(
            `SELECT i.*, pr.nombre AS producto_nombre FROM pedido_items i
             JOIN productos pr ON pr.id = i.producto_id
             WHERE i.pedido_id = ? AND i.estado IN ('enviado','preparando','listo','servido')
               ${incluirImpresos ? '' : 'AND i.comanda_impresa_at IS NULL'}
               ${ids.length ? `AND i.id IN (${db.marcas(ids)})` : ''}
             ORDER BY i.id`, id, ...ids);
        if (marcar && filas.length) {
            const idsFilas = filas.map((f) => f.id);
            db.run(`UPDATE pedido_items SET comanda_impresa_at = COALESCE(comanda_impresa_at, ahora()) WHERE id IN (${db.marcas(idsFilas)})`, ...idsFilas);
        }
        return filas;
    });
    res.render('comanda', {
        config: config.get(), items, auto_print: req.query.auto_print === '1',
        numeroTexto: tickets.formatoNumero(base.pedido), tipoTexto: tickets.tipoPedido(base.pedido),
        esLlevar: !!base.pedido.mesa_sistema, atendio: base.pedido.mesero_nombre, nombre: base.pedido.nombre,
    });
});

// Los dos tickets del pedido (cliente + cocina) en una sola pantalla de impresión.
// ?cliente=1&cocina=1 elige cuáles; sin parámetros se usan los que estén activos en Configuración.
router.get('/pedidos/:pedidoId(\\d+)/tickets', (req, res) => {
    const base = tickets.cargarPedido(entero(req.params.pedidoId));
    if (!base) throw new HttpError(404, 'Pedido no encontrado');
    const c = config.get();
    const quiere = (clave, porDefecto) => (req.query[clave] === undefined ? !!porDefecto : req.query[clave] === '1');
    const conCliente = quiere('cliente', c.ticket_cliente) && !!(base.factura || base.pedido.canal || req.query.precuenta === '1');
    const conCocina = quiere('cocina', c.ticket_cocina);
    const comun = { config: { ...c, logo_src: config.dataUrl('logo'), qr_src: config.dataUrl('qr') }, numeroTexto: tickets.formatoNumero(base.pedido), tipoTexto: tickets.tipoPedido(base.pedido), atendio: base.pedido.mesero_nombre, nombre: base.pedido.nombre };

    if (conCocina && req.query.marcar_impresos !== '0') {
        const ids = base.items.map((i) => i.id);
        if (ids.length) db.run(`UPDATE pedido_items SET comanda_impresa_at = COALESCE(comanda_impresa_at, ahora()) WHERE id IN (${db.marcas(ids)})`, ...ids);
    }
    res.render('tickets', {
        config: comun.config, numeroTexto: comun.numeroTexto, auto_print: req.query.auto_print === '1',
        cliente: conCliente ? { ...comun, esMesa: !base.pedido.mesa_sistema && !base.pedido.canal, precuenta: !base.factura && !base.pedido.canal,
            claveCarta: c.carta_pedidos && !base.factura && !base.pedido.canal ? db.get('SELECT clave_carta FROM pedidos WHERE id = ?', base.pedido.id)?.clave_carta : null, pagosParciales: base.factura ? [] : pagosDe(base.pedido.id), factura: base.factura || tickets.sinCobrar(base), entrega: tickets.entregaDe(base.pedido, base.factura), detalles: base.items, pagos: base.pagos, mostrador: c.modo_trabajo === 'mostrador' } : null,
        cocina: conCocina ? { ...comun, entrega: tickets.entregaDe(base.pedido, base.factura), esLlevar: !!base.pedido.mesa_sistema, items: base.items } : null,
    });
});

module.exports = router;
