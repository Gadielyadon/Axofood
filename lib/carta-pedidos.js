'use strict';
// Pedidos desde la carta digital (QR general, sin login).
// El cliente arma su pedido, pone el número de mesa y su nombre. Si la mesa está libre, queda reservada a su nombre y
// recibe una "clave de mesa" de 3 números. Si la mesa ya está ocupada, solo puede pedir quien sabe la clave
// (el mismo celular la recuerda; el mozo la ve en la tarjeta de la mesa y sale en la cuenta impresa).
// Nada va a la cocina hasta que el cajero lo acepta en Mesas → Pedidos de la carta.
const crypto = require('crypto');
const db = require('../db');
const config = require('./config');
const { HttpError, entero, texto, redondear } = require('./http');
const { prepararItems, enviarACocina } = require('./venta');

const ACTIVA = `p.estado NOT IN ('cerrado','cancelado','rechazado') AND p.canal IS NULL`;
const MAX_PENDIENTES_POR_MESA = 3;
const nuevaClave = () => String(crypto.randomInt(0, 1000)).padStart(3, '0');

// Toda cuenta de mesa abierta tiene su clave (las que se abrieron antes de esta función también)
const SIN_CLAVE = `clave_carta IS NULL AND estado NOT IN ('cerrado','cancelado','rechazado') AND canal IS NULL AND mesa_id IN (SELECT id FROM mesas WHERE sistema = 0)`;
function asegurarClaves() {
    if (!db.get(`SELECT 1 AS x FROM pedidos WHERE ${SIN_CLAVE} LIMIT 1`)) return;   // sin escribir: las pantallas siguen recibiendo "sin cambios"
    db.run(`UPDATE pedidos SET clave_carta = printf('%03d', abs(random()) % 1000)
            WHERE ${SIN_CLAVE}`);
}

function cuentaDe(mesaId) {
    return db.get(`SELECT p.id, p.nombre, p.clave_carta,
                          (SELECT COUNT(*) FROM pedido_items i WHERE i.pedido_id = p.id AND i.estado <> 'rechazado') AS items,
                          (SELECT COUNT(*) FROM carta_pedidos c WHERE c.pedido_id = p.id AND c.estado = 'pendiente') AS esperando
                   FROM pedidos p WHERE p.mesa_id = ? AND ${ACTIVA} ORDER BY p.id DESC LIMIT 1`, mesaId);
}

// Los mensajes los lee el cliente en su celular: simples y diciendo qué hacer
function crear(body) {
    const c = config.get();
    if (!c.carta_activa || !c.carta_pedidos) throw new HttpError(403, 'Por ahora los pedidos se hacen con el mozo.');
    const numero = texto(body.mesa, 'El número de mesa', { max: 30 });
    if (!numero) throw new HttpError(400, 'Poné el número de tu mesa. Está escrito en la mesa.');
    const nombre = texto(body.nombre, 'Tu nombre', { max: 40 });
    if (!nombre) throw new HttpError(400, 'Poné tu nombre o tu apellido, así el mozo sabe de quién es.');
    const clave = String(body.clave ?? '').replace(/\D/g, '').slice(0, 3);
    const lista = Array.isArray(body.items) ? body.items.slice(0, 30) : [];
    for (const it of lista) {
        const prod = db.get(`SELECT en_carta FROM productos WHERE id = ? AND tipo = 'producto' AND precio_unidad > 0`, entero(it?.producto_id, 'producto_id'));
        if (!prod || !prod.en_carta) throw new HttpError(400, 'Uno de los productos ya no está en la carta. Actualizá la página.');
        if (Number(it.cantidad) > 20) throw new HttpError(400, 'Para más de 20 de un mismo producto, pedíselo al mozo.');
    }
    const { items, subtotal } = prepararItems(lista);
    const nombres = new Map(db.all(`SELECT id, nombre FROM productos WHERE id IN (${db.marcas(items)})`, ...items.map((i) => i.producto_id)).map((p) => [p.id, p.nombre]));

    return db.tx(() => {
        const mesa = db.get(`SELECT id, numero, estado FROM mesas WHERE numero = ? COLLATE NOCASE AND archivada = 0 AND sistema = 0`, numero);
        if (!mesa) throw new HttpError(404, `No hay ninguna mesa ${numero}. Fijate el número que está en tu mesa.`);
        if (['reservada', 'bloqueada'].includes(mesa.estado)) throw new HttpError(409, `La mesa ${mesa.numero} no está disponible. Consultá al mozo.`);
        asegurarClaves();
        let cuenta = cuentaDe(mesa.id);
        const ocupada = cuenta && (cuenta.items > 0 || cuenta.nombre || cuenta.esperando > 0);
        let abrio = 0;
        if (ocupada) {
            if (!clave) throw new HttpError(409, `La mesa ${mesa.numero} está ocupada. Si estás sentado ahí, poné la clave de mesa (pedísela a quien pidió primero o al mozo). Si no, fijate el número de tu mesa.`, { necesita_clave: true });
            if (clave !== cuenta.clave_carta) throw new HttpError(409, `La clave no es la de la mesa ${mesa.numero}. Revisala o pedísela al mozo.`, { necesita_clave: true });
        } else {
            abrio = 1;
            if (cuenta) db.run('UPDATE pedidos SET nombre = ?, clave_carta = COALESCE(clave_carta, ?) WHERE id = ?', nombre, nuevaClave(), cuenta.id);
            else db.run('INSERT INTO pedidos (mesa_id, mesero_nombre, nombre, clave_carta) VALUES (?, ?, ?, ?)', mesa.id, 'Carta QR', nombre, nuevaClave());
            cuenta = cuentaDe(mesa.id);
        }
        if (cuenta.esperando >= MAX_PENDIENTES_POR_MESA) throw new HttpError(429, 'Ya hay pedidos de tu mesa esperando. En un ratito te los confirman.');
        const guardar = items.map((i) => ({ producto_id: i.producto_id, nombre: nombres.get(i.producto_id), cantidad: i.cantidad, nota: i.nota, precio: i.precio_unitario }));
        const id = db.run('INSERT INTO carta_pedidos (pedido_id, mesa_id, nombre, items, total, abrio_cuenta) VALUES (?, ?, ?, ?, ?, ?)',
            cuenta.id, mesa.id, nombre, JSON.stringify(guardar), redondear(subtotal), abrio).lastInsertRowid;
        return { id, mesa: mesa.numero, clave: cuenta.clave_carta, total: redondear(subtotal) };
    });
}

// El celular del cliente pregunta cómo va su pedido (solo con la clave de la mesa)
function estado(id, clave) {
    const c = db.get(`SELECT c.estado, c.motivo, p.clave_carta, m.numero FROM carta_pedidos c JOIN pedidos p ON p.id = c.pedido_id JOIN mesas m ON m.id = c.mesa_id WHERE c.id = ?`, id);
    if (!c || String(clave || '') !== c.clave_carta) throw new HttpError(404, 'Pedido no encontrado');
    return { estado: c.estado, motivo: c.motivo, mesa: c.numero };
}

// "Mis pedidos" en el celular del cliente: todo lo de su mesa mientras la cuenta siga abierta (solo con la clave).
// Cuando se cobra la mesa, la cuenta se cierra y el celular deja de mostrarlo.
function miMesa(numero, clave) {
    const cerrada = { abierta: false };
    clave = String(clave || '').replace(/\D/g, '').slice(0, 3);
    const c = config.get();
    if (!c.carta_activa || !c.carta_pedidos || !numero || clave.length !== 3) return cerrada;
    const mesa = db.get(`SELECT id, numero FROM mesas WHERE numero = ? COLLATE NOCASE AND archivada = 0 AND sistema = 0`, String(numero).slice(0, 30));
    const cuenta = mesa && cuentaDe(mesa.id);
    if (!cuenta || cuenta.clave_carta !== clave) return cerrada;
    const rondas = db.all(`SELECT id, estado, motivo, items, total, created_at FROM carta_pedidos WHERE pedido_id = ? ORDER BY id`, cuenta.id)
        .map((r) => ({ id: r.id, estado: r.estado, motivo: r.motivo, total: r.total, hora: String(r.created_at || '').slice(11, 16),
            items: JSON.parse(r.items).map((i) => ({ nombre: i.nombre, cantidad: i.cantidad, nota: i.nota || '' })) }));
    // Lo que ya está en la cuenta: lo confirmado de la carta y lo que cargó el mozo
    const total = db.get(`SELECT COALESCE(SUM(subtotal), 0) AS t FROM pedido_items WHERE pedido_id = ? AND estado <> 'rechazado'`, cuenta.id).t;
    const esperando = rondas.filter((r) => r.estado === 'pendiente').reduce((s, r) => s + r.total, 0);
    return { abierta: true, mesa: mesa.numero, nombre: cuenta.nombre, rondas, total: redondear(total), esperando: redondear(esperando) };
}

function pendientes() {
    return db.all(`SELECT c.id, c.pedido_id, c.mesa_id, c.nombre, c.items, c.total, c.created_at, m.numero AS mesa, p.clave_carta AS clave, p.estado AS cuenta_estado
                   FROM carta_pedidos c JOIN mesas m ON m.id = c.mesa_id JOIN pedidos p ON p.id = c.pedido_id
                   WHERE c.estado = 'pendiente' ORDER BY c.id`).map((c) => ({ ...c, items: JSON.parse(c.items) }));
}

function pendienteOError(id) {
    const c = db.get(`SELECT * FROM carta_pedidos WHERE id = ?`, id);
    if (!c) throw new HttpError(404, 'Pedido no encontrado');
    if (c.estado !== 'pendiente') throw new HttpError(409, c.estado === 'aceptado' ? 'Ese pedido ya se aceptó' : 'Ese pedido ya se rechazó');
    return c;
}

// Aceptar: los productos entran a la cuenta de la mesa y van directo a la cocina (sale la comanda)
function aceptar(id, usuario) {
    return db.tx(() => {
        const c = pendienteOError(id);
        const cuenta = db.get(`SELECT id, nombre, estado FROM pedidos p WHERE p.id = ? AND ${ACTIVA}`, c.pedido_id);
        if (!cuenta) throw new HttpError(409, 'La cuenta de esa mesa ya se cerró. Rechazalo y cargalo a mano.');
        const { items } = prepararItems(JSON.parse(c.items));   // los precios se vuelven a leer de la base
        const antes = db.get('SELECT COALESCE(MAX(id), 0) AS m FROM pedido_items').m;
        enviarACocina(cuenta.id, items);   // sin pantalla de cocina, queda terminado solo (ver lib/venta.js)
        const itemIds = db.all('SELECT id FROM pedido_items WHERE pedido_id = ? AND id > ? ORDER BY id', cuenta.id, antes).map((r) => r.id);
        if (!cuenta.nombre && c.nombre) db.run('UPDATE pedidos SET nombre = ? WHERE id = ?', c.nombre, cuenta.id);
        db.run(`UPDATE carta_pedidos SET estado = 'aceptado', resuelto_at = ahora(), resuelto_por = ? WHERE id = ?`, usuario, id);
        return { pedido_id: cuenta.id, item_ids: itemIds };
    });
}

// Rechazar: si este pedido había reservado la mesa y no quedó nada más, la mesa vuelve a estar libre
function rechazar(id, usuario, motivo) {
    return db.tx(() => {
        const c = pendienteOError(id);
        db.run(`UPDATE carta_pedidos SET estado = 'rechazado', motivo = ?, resuelto_at = ahora(), resuelto_por = ? WHERE id = ?`, texto(motivo, 'El motivo', { max: 120 }), usuario, id);
        const cuenta = cuentaDe(c.mesa_id);
        let libero = false;
        if (c.abrio_cuenta && cuenta && cuenta.id === c.pedido_id && !cuenta.items && !cuenta.esperando) {
            db.run(`UPDATE pedidos SET estado = 'rechazado' WHERE id = ?`, cuenta.id);
            libero = true;
        }
        return { libero };
    });
}

module.exports = { crear, estado, miMesa, pendientes, aceptar, rechazar, asegurarClaves };
