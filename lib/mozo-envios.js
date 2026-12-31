'use strict';
// Pedidos que manda un mozo desde su celular (que no tiene impresora).
// Configuración → Forma de trabajo → "Comanda de los mozos":
//   aparato: como siempre, la comanda se imprime en el aparato que pide
//   aceptar: llega a la caja con aviso; ahí se acepta (sale la comanda) o se rechaza con el motivo
//   sola:    llega a la caja y la comanda se imprime sola, sin tocar nada
// Lo que pide alguien que cobra (permiso "caja") se imprime siempre en su propio aparato, como ahora.
const db = require('../db');
const config = require('./config');
const permisos = require('./permisos');
const { HttpError, texto } = require('./http');

const MODOS = ['aparato', 'aceptar', 'sola'];
const modo = () => (MODOS.includes(config.get().mozo_comanda) ? config.get().mozo_comanda : 'aparato');
// ¿Este pedido se manda a la caja en lugar de imprimirse acá?
const vaALaCaja = (user) => modo() !== 'aparato' && !permisos.puede(user, 'caja');

function registrar(pedidoId, itemIds, mesero) {
    return db.run('INSERT INTO mozo_envios (pedido_id, items, mesero) VALUES (?, ?, ?)', pedidoId, JSON.stringify(itemIds), mesero || null).lastInsertRowid;
}

// Lo que espera en la caja, con los productos para mostrarlos
function pendientes() {
    return db.all(`SELECT e.id, e.pedido_id, e.items, e.mesero, e.created_at, m.numero AS mesa, m.sistema, p.nombre
                   FROM mozo_envios e JOIN pedidos p ON p.id = e.pedido_id JOIN mesas m ON m.id = p.mesa_id
                   WHERE e.estado = 'pendiente' ORDER BY e.id`).map((e) => {
        const ids = JSON.parse(e.items);
        const items = ids.length ? db.all(`SELECT i.id, i.cantidad, i.nota, i.subtotal, pr.nombre FROM pedido_items i JOIN productos pr ON pr.id = i.producto_id
                                           WHERE i.id IN (${db.marcas(ids)}) AND i.estado <> 'rechazado' ORDER BY i.id`, ...ids) : [];
        return { id: e.id, pedido_id: e.pedido_id, mesa: e.mesa, llevar: !!e.sistema, nombre: e.nombre, mesero: e.mesero, created_at: e.created_at,
            items: items.map((i) => ({ nombre: i.nombre, cantidad: i.cantidad, nota: i.nota || '' })), item_ids: items.map((i) => i.id),
            total: Math.round(items.reduce((s, i) => s + i.subtotal, 0) * 100) / 100 };
    }).filter((e) => e.items.length);
}

function pendienteOError(id) {
    const e = db.get('SELECT * FROM mozo_envios WHERE id = ?', id);
    if (!e) throw new HttpError(404, 'Ese pedido ya no está');
    if (e.estado !== 'pendiente') throw new HttpError(409, e.estado === 'aceptado' ? 'Ese pedido ya se aceptó' : 'Ese pedido ya se rechazó');
    return e;
}

// Aceptar (o imprimir solo): devuelve qué imprimir. Solo una caja lo imprime aunque haya varias abiertas.
function aceptar(id, usuario) {
    return db.tx(() => {
        const e = pendienteOError(id);
        db.run(`UPDATE mozo_envios SET estado = 'aceptado', resuelto_at = ahora(), resuelto_por = ? WHERE id = ? AND estado = 'pendiente'`, usuario, id);
        const ids = JSON.parse(e.items);
        const vivos = ids.length ? db.all(`SELECT id FROM pedido_items WHERE id IN (${db.marcas(ids)}) AND estado <> 'rechazado'`, ...ids).map((i) => i.id) : [];
        return { pedido_id: e.pedido_id, item_ids: vivos };
    });
}

// Rechazar: esos productos salen de la cuenta (quedan anotados con el motivo) y el mozo lo ve en su celular
function rechazar(id, usuario, motivo) {
    motivo = texto(motivo, 'El motivo', { max: 120 });
    if (!motivo || motivo.length < 3) throw new HttpError(400, 'Escribí por qué se rechaza');
    return db.tx(() => {
        const e = pendienteOError(id);
        const ids = JSON.parse(e.items);
        if (ids.length) db.run(`UPDATE pedido_items SET estado = 'rechazado', rechazado_at = ahora(), motivo = ?, quitado_por = ? WHERE id IN (${db.marcas(ids)}) AND estado <> 'rechazado'`, `Rechazado en la caja: ${motivo}`, usuario, ...ids);
        db.run(`UPDATE mozo_envios SET estado = 'rechazado', motivo = ?, resuelto_at = ahora(), resuelto_por = ? WHERE id = ?`, motivo, usuario, id);
        const m = db.get('SELECT m.numero, m.sistema FROM pedidos p JOIN mesas m ON m.id = p.mesa_id WHERE p.id = ?', e.pedido_id);
        return { pedido_id: e.pedido_id, mesa: m && m.numero, mesero: e.mesero };
    });
}

// Para el celular del mozo: los rechazos que todavía no vio (y se marcan como vistos)
function rechazosDe(mesero) {
    if (!mesero) return [];
    const l = db.all(`SELECT e.id, e.motivo, e.resuelto_por, m.numero AS mesa, m.sistema, p.nombre FROM mozo_envios e JOIN pedidos p ON p.id = e.pedido_id JOIN mesas m ON m.id = p.mesa_id
                      WHERE e.estado = 'rechazado' AND e.visto = 0 AND e.mesero = ? ORDER BY e.id`, mesero);
    if (l.length) db.run(`UPDATE mozo_envios SET visto = 1 WHERE id IN (${db.marcas(l.map((x) => x.id))})`, ...l.map((x) => x.id));
    return l.map((x) => ({ id: x.id, mesa: x.mesa, llevar: !!x.sistema, nombre: x.nombre, motivo: x.motivo, por: x.resuelto_por }));
}

module.exports = { MODOS, modo, vaALaCaja, registrar, pendientes, aceptar, rechazar, rechazosDe };
