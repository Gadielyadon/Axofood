'use strict';
// Medios de pago configurables (Configuración → Medios de pago).
// El cobro, la caja, el dashboard y los reportes leen la lista de acá: no hay nombres fijos repartidos por el código.
// Los 4 medios originales (efectivo, tarjeta, transferencia, QR) vienen cargados y se pueden renombrar, reordenar o desactivar.
// "efectivo" es el único que admite vuelto (ver lib/facturacion.js).
const db = require('../db');
const { HttpError } = require('./http');

// Iconos que se pueden elegir (Bootstrap Icons, ya incluidos en el sistema)
const ICONOS = [
    'bi-cash-coin', 'bi-credit-card-2-front', 'bi-bank', 'bi-qr-code-scan', 'bi-wallet2', 'bi-phone',
    'bi-currency-dollar', 'bi-piggy-bank', 'bi-ticket-perforated', 'bi-gift', 'bi-receipt', 'bi-person-badge',
];
const ICONO_POR_DEFECTO = 'bi-wallet2';

const fila = (m) => ({ id: m.id, clave: m.clave, nombre: m.nombre, icono: m.icono, activo: !!m.activo, sistema: !!m.sistema });

// La lista cambia muy de vez en cuando y se consulta en cada cobro, en la caja y en los reportes:
// se guarda en memoria y se vuelve a leer solo cuando se modifica (ver guardar).
let enMemoria = null;
// Todos (activos o no), en el orden elegido. Sirve para reportes: un medio desactivado igual tiene ventas históricas.
const todos = () => (enMemoria ||= db.all('SELECT * FROM medios_pago ORDER BY orden, id').map(fila));
// Solo los que se pueden usar para cobrar ahora
const activos = () => todos().filter((m) => m.activo);
const clavesActivas = () => activos().map((m) => m.clave);
// Nombre para mostrar de una clave (también para "mixto" y para claves que ya no existan)
const etiquetas = () => ({ ...Object.fromEntries(todos().map((m) => [m.clave, m.nombre])), mixto: 'Mixto' });

// Objeto { clave: 0 } con todos los medios, para acumular totales
const acumulador = () => Object.fromEntries(todos().map((m) => [m.clave, 0]));

function claveNueva(nombre, usadas) {
    const base = String(nombre).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'medio';
    let clave = base;
    for (let i = 2; usadas.has(clave) || clave === 'mixto'; i++) clave = `${base}_${i}`;
    return clave;
}

// Guarda la lista completa que manda la pantalla de Configuración (el orden del arreglo es el orden de los botones).
// Cada elemento: { id?, nombre, icono, activo }. Lo que no venga y no tenga ventas se borra; lo que tenga ventas queda desactivado.
function guardar(lista) {
    if (!Array.isArray(lista) || lista.length > 20) throw new HttpError(400, 'Lista de medios de pago inválida');
    const items = lista.map((m) => {
        const nombre = String(m?.nombre ?? '').trim().slice(0, 30);
        if (!nombre) throw new HttpError(400, 'Todos los medios de pago necesitan un nombre');
        return {
            id: Number(m.id) || null,
            nombre,
            icono: ICONOS.includes(m.icono) ? m.icono : ICONO_POR_DEFECTO,
            activo: m.activo === true || m.activo === 1 || m.activo === '1' ? 1 : 0,
        };
    });
    if (!items.some((m) => m.activo)) throw new HttpError(400, 'Dejá al menos un medio de pago activo');
    const nombres = items.map((m) => m.nombre.toLowerCase());
    if (new Set(nombres).size !== nombres.length) throw new HttpError(400, 'Hay dos medios de pago con el mismo nombre');

    db.tx(() => {
        const existentes = new Map(db.all('SELECT * FROM medios_pago').map((m) => [m.id, m]));
        const usadas = new Set([...existentes.values()].map((m) => m.clave));
        const conservar = new Set();
        items.forEach((m, i) => {
            const actual = m.id && existentes.get(m.id);
            if (actual) {
                db.run('UPDATE medios_pago SET nombre = ?, icono = ?, activo = ?, orden = ? WHERE id = ?', m.nombre, m.icono, m.activo, i + 1, actual.id);
                conservar.add(actual.id);
            } else {
                const clave = claveNueva(m.nombre, usadas);
                usadas.add(clave);
                const r = db.run('INSERT INTO medios_pago (clave, nombre, icono, activo, orden, sistema) VALUES (?, ?, ?, ?, ?, 0)', clave, m.nombre, m.icono, m.activo, i + 1);
                conservar.add(Number(r.lastInsertRowid));
            }
        });
        // Los que no vinieron: los de fábrica y los que ya cobraron algo se desactivan; el resto se borra
        let orden = items.length;
        for (const m of existentes.values()) {
            if (conservar.has(m.id)) continue;
            const conVentas = db.get('SELECT 1 AS x FROM factura_pagos WHERE metodo = ? LIMIT 1', m.clave);
            if (m.sistema || conVentas) db.run('UPDATE medios_pago SET activo = 0, orden = ? WHERE id = ?', ++orden, m.id);
            else db.run('DELETE FROM medios_pago WHERE id = ?', m.id);
        }
    });
    enMemoria = null;
}

module.exports = { ICONOS, todos, activos, clavesActivas, etiquetas, acumulador, guardar };
