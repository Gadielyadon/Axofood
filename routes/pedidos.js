'use strict';
// Pedidos por teléfono y WhatsApp (administrador y cajero): tomarlos, seguirlos, cobrarlos y entregarlos.
const db = require('../db');
const config = require('../lib/config');
const medios = require('../lib/medios');
const stock = require('../lib/stock');
const tickets = require('../lib/tickets');
const sinInternet = require('../lib/sin-internet');
const pedidos = require('../lib/pedidos');
const porCambios = require('../middleware/porCambios');
const { crearFactura } = require('../lib/facturacion');
const { prepararItems, enviarACocina } = require('../lib/venta');
const { registrar } = require('../lib/registro');
const { Router, HttpError, entero, texto, redondear } = require('../lib/http');

const { requirePermiso } = require('../middleware/auth');

const router = Router();
const tablero = requirePermiso('pedidos');   // el tablero; la Caja solo toma el pedido ("Pedido") y lo imprime
const nombreDe = (req) => req.session.user.nombre || req.session.user.usuario;
const digitos = (t) => String(t || '').replace(/\D/g, '');

router.get('/', tablero, (req, res) => res.render('pedidos', { medios: medios.activos(), negocio: config.get().nombre_negocio }));
router.get('/datos', tablero, porCambios, (req, res) => res.json(pedidos.tablero()));

// Clientes ya conocidos, para no volver a escribir la dirección
router.get('/clientes', (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 3) return res.json([]);
    res.json(db.all(`SELECT id, nombre, telefono, direccion, referencia FROM clientes WHERE sistema = 0 AND (nombre LIKE ? OR replace(replace(telefono, ' ', ''), '-', '') LIKE ?) ORDER BY nombre LIMIT 5`,
        `%${q}%`, `%${digitos(q) || q}%`));
});

function datosEntrega(b, yaTomado = false) {
    const entrega = b.entrega === 'retiro' ? 'retiro' : 'envio';
    const hora = String(b.hora_prometida || '').trim();
    if (hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) throw new HttpError(400, 'La hora es inválida');
    const d = {
        entrega,
        canal: pedidos.CANALES[b.canal] ? b.canal : 'telefono',
        contacto: texto(b.contacto, 'El nombre', { max: 100, requerido: true }),
        contacto_tel: texto(b.contacto_tel, 'El teléfono', { max: 30 }),
        direccion: entrega === 'envio' ? texto(b.direccion, 'La dirección', { max: 200, requerido: true }) : null,
        referencia: entrega === 'envio' ? texto(b.referencia, 'La referencia', { max: 200 }) : null,
        hora_prometida: hora || null,
        costo_envio: entrega === 'envio' ? redondear(b.costo_envio || 0) : 0,
        medio_previsto: (yaTomado ? medios.todos().map((m) => m.clave) : medios.clavesActivas()).includes(b.medio_previsto) ? b.medio_previsto : medios.clavesActivas()[0],
        paga_con: Number(b.paga_con) > 0 ? redondear(b.paga_con) : null,
    };
    if (!Number.isFinite(d.costo_envio) || d.costo_envio < 0 || d.costo_envio > 1e7) throw new HttpError(400, 'El costo de envío es inválido');
    return d;
}

// Guarda el cliente por su teléfono: la próxima vez aparece solo
function guardarCliente(d) {
    const tel = digitos(d.contacto_tel);
    if (tel.length < 6) return null;
    const c = db.all('SELECT id, telefono FROM clientes WHERE sistema = 0 AND telefono IS NOT NULL').find((x) => digitos(x.telefono) === tel);
    if (!c) return db.run('INSERT INTO clientes (nombre, telefono, direccion, referencia) VALUES (?, ?, ?, ?)', d.contacto, d.contacto_tel, d.direccion, d.referencia).lastInsertRowid;
    if (d.direccion) db.run('UPDATE clientes SET direccion = ?, referencia = ? WHERE id = ?', d.direccion, d.referencia, c.id);
    return c.id;
}

const COLUMNAS = ['entrega', 'canal', 'contacto', 'contacto_tel', 'direccion', 'referencia', 'hora_prometida', 'costo_envio', 'medio_previsto', 'paga_con'];

router.post('/', (req, res) => {
    const d = datosEntrega(req.body, !!req.body.sin_internet);
    const pagado = req.body.pagado === true || req.body.pagado === '1';
    const usuario = nombreDe(req);
    const clave = sinInternet.claveDe(req.body);
    const off = sinInternet.leer(req.body);
    const out = sinInternet.yaGuardada(clave, off?.numero) || db.tx(() => {
        const { items, subtotal } = prepararItems(req.body.items, { cobrado: !!off });
        const fecha = off?.fecha || db.ahoraLocal();
        if (!off) stock.controlar(items);
        const clienteId = guardarCliente(d);
        const total = redondear(subtotal + d.costo_envio);
        if (!pagado && d.medio_previsto === 'efectivo' && d.paga_con && d.paga_con < total) throw new HttpError(400, 'Paga con menos que el total');
        const numero = db.siguienteNumeroDia(fecha);
        const id = db.run(
            `INSERT INTO pedidos (mesa_id, cliente_id, mesero_nombre, estado, total, numero_dia, servicio, notas, created_at, clave, numero_local, ${COLUMNAS.join(', ')})
             VALUES (?, ?, ?, 'abierto', ?, ?, 'llevar', ?, ?, ?, ?, ${db.marcas(COLUMNAS)})`,
            db.paraLlevarId, clienteId, off?.vendedor || usuario, total, numero, texto(req.body.notas, 'Las notas', { max: 300 }), fecha, clave, off?.numero ?? null, ...COLUMNAS.map((c) => d[c])).lastInsertRowid;
        enviarACocina(id, items, off?.demorada ? { fecha, estado: 'listo' } : { fecha });
        let facturaId = null;
        if (pagado) {
            facturaId = crearFactura({ pedidoId: id, clienteId, items, subtotal, envio: d.costo_envio, formaPago: d.medio_previsto, rol: req.session.user.rol, creadoPor: usuario, controlarStock: false, fecha, yaCobrado: !!off }).facturaId;
            db.run(`UPDATE pedidos SET estado = 'cerrado' WHERE id = ?`, id);
        }
        if (off) sinInternet.anotar(req, off, items, id, total);
        return { pedido_id: id, factura_id: facturaId, total, numero, numero_local: off?.numero ?? null };
    });
    res.status(201).json({ ...out, numero_texto: tickets.formatoNumero({ numero_dia: out.numero, numero_local: out.numero_local }), tickets: tickets.activos() });
});

// Corregir los datos de contacto y entrega (los productos no cambian)
router.put('/:id(\\d+)', tablero, (req, res) => {
    const p = pedidos.uno(entero(req.params.id));
    if (['entregado', 'cancelado'].includes(p.etapa)) throw new HttpError(409, 'El pedido ya está terminado');
    const d = datosEntrega(req.body);
    if (p.pagado && d.costo_envio !== p.costo_envio) throw new HttpError(409, 'Ya está cobrado: no se puede cambiar el costo de envío');
    db.tx(() => {
        guardarCliente(d);
        db.run(`UPDATE pedidos SET ${COLUMNAS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...COLUMNAS.map((c) => d[c]), p.id);
    });
    res.json({ ok: true });
});

const entregarItems = (id) => db.run(`UPDATE pedido_items SET estado = 'servido', servido_at = ahora() WHERE pedido_id = ? AND estado = 'listo'`, id);

router.post('/:id(\\d+)/salio', tablero, (req, res) => {
    const p = pedidos.uno(entero(req.params.id));
    if (p.entrega !== 'envio' || p.etapa !== 'listo') throw new HttpError(409, 'El pedido todavía no está listo para salir');
    db.tx(() => { entregarItems(p.id); db.run('UPDATE pedidos SET salio_at = ahora() WHERE id = ?', p.id); });
    res.json({ ok: true });
});

router.post('/:id(\\d+)/cobrar', tablero, (req, res) => {
    const venta = db.tx(() => pedidos.cobrar(pedidos.uno(entero(req.params.id)), { formaPago: req.body.forma_pago, pagos: req.body.pagos, rol: req.session.user.rol, usuario: nombreDe(req) }));
    res.json({ factura_id: venta.facturaId, total: venta.total });
});

// Entregar. Si falta cobrar, hay que decir con qué pagó.
router.post('/:id(\\d+)/entregar', tablero, (req, res) => {
    const out = db.tx(() => {
        const p = pedidos.uno(entero(req.params.id));
        if (p.etapa !== (p.entrega === 'envio' ? 'camino' : 'listo')) throw new HttpError(409, 'El pedido ya cambió de etapa. Se actualizó la pantalla.');
        let facturaId = p.factura_id;
        if (!p.pagado) {
            if (!req.body.forma_pago && !Array.isArray(req.body.pagos)) throw new HttpError(400, 'Falta cobrar el pedido');
            facturaId = pedidos.cobrar(p, { formaPago: req.body.forma_pago, pagos: req.body.pagos, rol: req.session.user.rol, usuario: nombreDe(req) }).facturaId;
        }
        entregarItems(p.id);
        db.run('UPDATE pedidos SET entregado_at = ahora() WHERE id = ?', p.id);
        return { factura_id: facturaId };
    });
    res.json(out);
});

router.post('/:id(\\d+)/cancelar', tablero, (req, res) => {
    const motivo = texto(req.body.motivo, 'El motivo', { max: 200, requerido: true });
    const p = pedidos.uno(entero(req.params.id));
    if (p.pagado) throw new HttpError(409, 'Ya está cobrado: el administrador tiene que anular la venta desde Ventas');
    if (['entregado', 'cancelado'].includes(p.etapa)) throw new HttpError(409, 'El pedido ya está terminado');
    db.tx(() => {
        db.run(`UPDATE pedidos SET estado = 'cancelado' WHERE id = ?`, p.id);
        db.run(`UPDATE pedido_items SET estado = 'rechazado', rechazado_at = ahora() WHERE pedido_id = ? AND estado <> 'servido'`, p.id);
        registrar(req, 'pedido_cancelado', `Pedido ${p.numero} de ${p.contacto} por $${p.total}. Motivo: ${motivo}`, 'pedido', p.id);
    });
    res.json({ ok: true });
});

module.exports = router;
