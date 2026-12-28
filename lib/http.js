'use strict';
const express = require('express');

// Error con código HTTP: se lanza desde cualquier ruta y el manejador central
// de server.js lo convierte en la respuesta correcta.
class HttpError extends Error {
    constructor(status, message, extra) {
        super(message);
        this.status = status;
        if (extra) this.extra = extra;   // datos que viajan junto al error (por ejemplo { necesita_clave: true })
    }
}

const wrap = (fn) => (req, res, next) => {
    try {
        const r = fn(req, res, next);
        if (r && typeof r.catch === 'function') r.catch(next);
    } catch (e) {
        next(e);
    }
};

// Router de Express que captura errores (síncronos y async) de cada ruta.
function Router() {
    const router = express.Router();
    for (const metodo of ['get', 'post', 'put', 'delete']) {
        const original = router[metodo].bind(router);
        router[metodo] = (ruta, ...handlers) => original(ruta, ...handlers.map(wrap));
    }
    return router;
}

// ---- Validadores: devuelven el valor limpio o lanzan 400 ----
function entero(valor, nombre = 'id') {
    const n = Number(valor);
    if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `${nombre} inválido`);
    return n;
}

function numeroPositivo(valor, nombre = 'valor', max = 1e6) {
    const n = Number(valor);
    if (!Number.isFinite(n) || n <= 0 || n > max) throw new HttpError(400, `${nombre} inválido`);
    return n;
}

function texto(valor, nombre, { max = 200, requerido = false } = {}) {
    const t = String(valor ?? '').trim();
    if (requerido && !t) throw new HttpError(400, `${nombre} es requerido`);
    if (t.length > max) throw new HttpError(400, `${nombre} demasiado largo (máx. ${max})`);
    return t || null;
}

const redondear = (n) => Math.round(Number(n) * 100) / 100;

// 'AAAA-MM-DD' que además sea un día real (rechaza 2026-02-31)
function esFecha(valor) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(valor || ''));
    if (!m) return false;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

// Interruptor de formulario: 1 / 0. Si no viene el dato se usa "porDefecto".
const flag = (valor, porDefecto = 0) => (valor === undefined || valor === null || valor === '' ? porDefecto : Number(valor) ? 1 : 0);

// Mensajes de SQLite → tipo de error (funciona igual en cualquier versión del driver)
const esUnico = (e) => /UNIQUE constraint failed/i.test(String(e?.message));
const esReferenciado = (e) => /FOREIGN KEY constraint failed/i.test(String(e?.message));

module.exports = { HttpError, Router, entero, numeroPositivo, texto, redondear, esFecha, flag, esUnico, esReferenciado };
