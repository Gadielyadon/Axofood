'use strict';
// Freno de intentos de login (en memoria). Bloquea tras N fallos dentro de la ventana.
const VENTANA_MS = 10 * 60 * 1000;
const MAX_POR_USUARIO = 6;
const MAX_POR_IP = 30;

const fallos = new Map();   // clave -> { n, desde }

setInterval(() => {
    const limite = Date.now() - VENTANA_MS;
    for (const [k, v] of fallos) if (v.desde < limite) fallos.delete(k);
}, VENTANA_MS).unref();

function registro(clave) {
    const ahora = Date.now();
    let r = fallos.get(clave);
    if (!r || r.desde < ahora - VENTANA_MS) { r = { n: 0, desde: ahora }; fallos.set(clave, r); }
    return r;
}

const claves = (ip, usuario) => [`ip:${ip}`, `u:${ip}|${String(usuario || '').toLowerCase()}`];

function bloqueado(ip, usuario) {
    const [kIp, kUsr] = claves(ip, usuario);
    return registro(kIp).n >= MAX_POR_IP || registro(kUsr).n >= MAX_POR_USUARIO;
}
function fallo(ip, usuario) {
    claves(ip, usuario).forEach((k) => { registro(k).n += 1; });
}
function exito(ip, usuario) {
    fallos.delete(claves(ip, usuario)[1]);
}

module.exports = { bloqueado, fallo, exito };
