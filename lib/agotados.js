'use strict';
// Productos agotados. Un solo estado para vender: disponible o agotado.
// Se agota de dos maneras, y las dos se ven igual en Caja, Mesas, el celular del mozo y la carta:
//   · a mano (cajero o administrador, permiso "agotados"): "hasta mañana" (vuelve solo a las 6, cuando arranca el día del local)
//     o "hasta que lo vuelva a activar". Lo agotado a mano NO se puede cargar en ningún lado.
//   · por stock: productos que cuentan unidades (gaseosas) o que se hacen con insumos (receta) y no alcanzan.
//     Esos se bloquean solo si Configuración dice "No vender si no alcanza el stock" (como siempre).
const db = require('../db');
const stock = require('./stock');
const { HttpError } = require('./http');

const MANUAL = 'manual';
// Vigente: "manual", o una fecha que todavía no llegó
const VIGENTE = `agotado_hasta IS NOT NULL AND (agotado_hasta = '${MANUAL}' OR agotado_hasta > ?)`;

// Los agotados a mano que siguen vigentes: { id: { hasta, por, desde } }
function manuales() {
    const out = {};
    db.all(`SELECT id, agotado_hasta, agotado_por, agotado_at FROM productos WHERE ${VIGENTE}`, db.ahoraLocal())
        .forEach((p) => { out[p.id] = { hasta: p.agotado_hasta, por: p.agotado_por, desde: p.agotado_at }; });
    return out;
}

// Lo que necesita cada pantalla: { id: { quedan, poco, agotado: 'manual' | 'manana' | 'stock' | undefined, hasta } }
function mapa() {
    const out = {};
    const disp = stock.disponibles();
    for (const [id, q] of Object.entries(disp)) out[id] = { quedan: q.quedan, poco: q.poco, ...(q.quedan <= 0 ? { agotado: 'stock' } : {}) };
    for (const [id, m] of Object.entries(manuales())) out[id] = { ...(out[id] || {}), agotado: m.hasta === MANUAL ? 'manual' : 'manana', hasta: m.hasta, por: m.por };
    return out;
}

// Para vender o cargar: tira error si alguno está agotado a mano
function controlar(ids) {
    const lista = [...new Set(ids.map(Number))];
    if (!lista.length) return;
    const ag = db.all(`SELECT nombre FROM productos WHERE id IN (${db.marcas(lista)}) AND ${VIGENTE}`, ...lista, db.ahoraLocal());
    if (ag.length) throw new HttpError(409, ag.length === 1 ? `${ag[0].nombre} está agotado` : `Están agotados: ${ag.map((p) => p.nombre).join(', ')}`);
}
const esta = (id) => !!db.get(`SELECT 1 FROM productos WHERE id = ? AND ${VIGENTE}`, id, db.ahoraLocal());

// "Hasta mañana": a las 6 de la mañana del próximo día del local
const manana = () => db.get(`SELECT datetime(?, '+1 day', '+${db.HORA_CORTE} hours') AS f`, db.jornada(db.ahoraLocal())).f;

function marcar(id, cuando, usuario) {
    const p = db.get(`SELECT id, nombre FROM productos WHERE id = ? AND tipo = 'producto'`, id);
    if (!p) throw new HttpError(404, 'Ese producto no existe');
    const hasta = cuando === 'manual' ? MANUAL : manana();
    db.run('UPDATE productos SET agotado_hasta = ?, agotado_por = ?, agotado_at = ahora() WHERE id = ?', hasta, usuario, id);
    return { nombre: p.nombre, hasta };
}
function activar(id) {
    const p = db.get('SELECT id, nombre, agotado_hasta FROM productos WHERE id = ?', id);
    if (!p) throw new HttpError(404, 'Ese producto no existe');
    db.run('UPDATE productos SET agotado_hasta = NULL, agotado_por = NULL, agotado_at = NULL WHERE id = ?', id);
    return { nombre: p.nombre, estaba: !!p.agotado_hasta };
}

// Lista para el botón "Agotados": los de a mano y los que no tienen stock
function lista() {
    const m = mapa();
    const ids = Object.keys(m).filter((id) => m[id].agotado).map(Number);
    if (!ids.length) return [];
    const nombres = new Map(db.all(`SELECT id, nombre, categoria FROM productos WHERE id IN (${db.marcas(ids)}) AND tipo = 'producto'`, ...ids).map((p) => [p.id, p]));
    return ids.filter((id) => nombres.has(id)).map((id) => ({ id, nombre: nombres.get(id).nombre, categoria: nombres.get(id).categoria, ...m[id] }))
        .sort((a, b) => (a.agotado === 'stock') - (b.agotado === 'stock') || a.nombre.localeCompare(b.nombre, 'es'));
}

module.exports = { MANUAL, manuales, mapa, controlar, esta, marcar, activar, lista };
