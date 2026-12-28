'use strict';
// Ventas y pedidos hechos sin internet: quedan guardados en el equipo de la caja y suben solos cuando vuelve la conexión.
const db = require('../db');
const config = require('./config');
const { HttpError } = require('./http');
const { registrar } = require('./registro');

const UN_MINUTO = 60000;
const DEMORADA = 15 * UN_MINUTO;             // pasado este tiempo se da por hecho que la comida ya salió con el ticket impreso
const MAXIMO = 30 * 24 * 60 * UN_MINUTO;

// Cada venta trae una clave única. Si ya llegó (por ejemplo, se cortó justo antes de la respuesta) no se vuelve a guardar.
function claveDe(cuerpo) {
    if (cuerpo?.clave == null) return null;
    if (!/^[\w-]{16,40}$/.test(String(cuerpo.clave))) throw new HttpError(400, 'La clave de la venta es inválida');
    return String(cuerpo.clave);
}

function yaGuardada(clave, local) {
    const p = clave && db.get(`SELECT p.id, p.numero_dia, p.numero_local, p.total, f.id AS factura_id, f.total AS cobrado FROM pedidos p LEFT JOIN facturas f ON f.pedido_id = p.id WHERE p.clave = ?`, clave);
    if (!p) return null;
    // Se guardó pero la respuesta no llegó: el cliente tiene impreso el número del equipo, así que vale ese
    if (local && !p.numero_local) { db.run('UPDATE pedidos SET numero_local = ? WHERE id = ?', local, p.id); p.numero_local = local; }
    return { pedido_id: p.id, factura_id: p.factura_id, total: p.cobrado ?? p.total, numero: p.numero_dia, numero_local: p.numero_local, repetida: true };
}

// Datos de una venta hecha sin internet, o null si es una venta común.
// Se manda hace cuánto se cobró (no la hora): así no importa si el reloj del equipo está mal.
function leer(cuerpo) {
    const s = cuerpo?.sin_internet;
    if (!s || typeof s !== 'object') return null;
    const hace = Number(s.hace_ms);
    if (!Number.isFinite(hace)) throw new HttpError(400, 'Falta cuándo se hizo la venta');
    const ms = Math.min(Math.max(hace, 0), MAXIMO);
    return {
        fecha: db.ahoraLocal(new Date(Date.now() - ms)), demorada: ms > DEMORADA,
        numero: /^[A-Z]{1,2}\d{1,5}$/.test(String(s.numero || '')) ? s.numero : null,
        vendedor: String(s.vendedor || '').trim().slice(0, 100) || null,
    };
}

// Deja anotado lo que el dueño querría saber: quién la cobró y si el precio había cambiado
function anotar(req, off, items, pedidoId, total) {
    const distintos = items.filter((i) => Math.abs(i.precio_unitario - i.precio_lista) > 0.009);
    const partes = [`Venta ${off.numero || ''} por $${total}, cobrada ${off.fecha.slice(0, 16)}`.replace('  ', ' ')];
    if (off.vendedor) partes.push(`por ${off.vendedor}`);
    if (distintos.length) partes.push(`con precio distinto al actual en ${distintos.length} producto${distintos.length > 1 ? 's' : ''} (a precio de hoy: $${Math.round((total + distintos.reduce((a, i) => a + (i.precio_lista - i.precio_unitario) * i.cantidad, 0)) * 100) / 100})`);
    registrar(req, 'venta_sin_internet', partes.join(', '), 'pedido', pedidoId);
}

// Letra de cada equipo de caja: sus números sin internet (A1, A2… / B1, B2…) no se pisan con los de otro
const LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const nuevaLetra = () => db.tx(() => {
    const n = db.get('SELECT equipos_caja AS n FROM configuracion WHERE id = 1').n;
    db.run('UPDATE configuracion SET equipos_caja = equipos_caja + 1 WHERE id = 1');
    return (n >= LETRAS.length ? LETRAS[Math.floor(n / LETRAS.length - 1) % LETRAS.length] : '') + LETRAS[n % LETRAS.length];
});

// Lo que necesita el navegador para armar los tickets por su cuenta
function baseTickets() {
    const c = config.get();
    const campos = ['nombre_negocio', 'direccion', 'telefono', 'nit', 'pie_pagina', 'ancho_papel', 'font_size', 'ticket_ver_logo', 'ticket_ver_datos', 'ticket_ver_qr', 'ticket_ver_atendio', 'ticket_ver_unitario', 'qr_texto', 'avisos_activos'];
    return { config: { ...Object.fromEntries(campos.map((k) => [k, c[k]])), logo_src: config.dataUrl('logo'), qr_src: config.dataUrl('qr') },
        tickets: { cliente: !!c.ticket_cliente, cocina: !!c.ticket_cocina }, mostrador: c.modo_trabajo === 'mostrador' };
}

module.exports = { claveDe, yaGuardada, leer, anotar, nuevaLetra, baseTickets };
