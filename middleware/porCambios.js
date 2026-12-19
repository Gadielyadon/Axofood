'use strict';
// Para pantallas que consultan cada pocos segundos (mesas, cocina, avisos):
// si no hubo ninguna escritura en la base desde la última consulta, responde 304
// sin ejecutar la consulta. El navegador reutiliza la respuesta anterior automáticamente.
const db = require('../db');

module.exports = function porCambios(req, res, next) {
    const etag = `W/"${db.version}-${req.session?.user?.id || 0}"`;
    res.set({ ETag: etag, 'Cache-Control': 'no-cache' });
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    next();
};
