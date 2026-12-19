'use strict';
// Comprime las pantallas y los datos antes de mandarlos: con mala conexión es la diferencia entre 45 KB y 8 KB.
const zlib = require('zlib');

const TEXTO = /^(text\/|application\/(json|manifest\+json|javascript))/;
const BR = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } };

module.exports = function comprimir(req, res, next) {
    const mandar = res.send.bind(res);
    res.send = (cuerpo) => {
        res.send = mandar;
        if (cuerpo !== null && typeof cuerpo === 'object' && !Buffer.isBuffer(cuerpo)) return res.json(cuerpo);
        if (typeof cuerpo !== 'string' || cuerpo.length < 800 || res.get('Content-Encoding')) return mandar(cuerpo);
        if (!res.get('Content-Type')) res.type('html');
        if (!TEXTO.test(res.get('Content-Type'))) return mandar(cuerpo);
        res.vary('Accept-Encoding');
        const acepta = String(req.headers['accept-encoding'] || '');
        const [nombre, f] = /\bbr\b/.test(acepta) ? ['br', (b) => zlib.brotliCompressSync(b, BR)] : /\bgzip\b/.test(acepta) ? ['gzip', (b) => zlib.gzipSync(b)] : [];
        if (!f) return mandar(cuerpo);
        res.set('Content-Encoding', nombre);
        return mandar(f(Buffer.from(cuerpo)));
    };
    next();
};
