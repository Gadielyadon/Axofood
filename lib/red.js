'use strict';
// URL base del sistema para armar los QR (carta digital y vinculación de dispositivos)
const os = require('os');

function ipsLocales() {
    const ips = [];
    for (const ifaces of Object.values(os.networkInterfaces())) {
        for (const a of ifaces || []) {
            if ((a.family === 'IPv4' || a.family === 4) && !a.internal) ips.push(a.address);
        }
    }
    return [...new Set(ips)];
}

// Si el navegador entró por una IP/dominio real se reutiliza; si entró por localhost se usa la IP de la red local.
function urlBase(req) {
    const host = String(req.get('host') || '');
    const [nombre, puerto] = host.split(':');
    if (nombre && nombre !== 'localhost' && nombre !== '127.0.0.1') return `${req.protocol}://${host}`;
    const ip = ipsLocales()[0];
    const p = puerto || process.env.PORT || 3000;
    return `${req.protocol}://${ip || 'localhost'}:${p}`;
}

module.exports = { ipsLocales, urlBase };
