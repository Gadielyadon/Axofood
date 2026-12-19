'use strict';
const multer = require('multer');
const { HttpError } = require('./http');

// Solo formatos raster seguros. SVG queda fuera a propósito: puede ejecutar scripts.
const TIPOS = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

const subidor = (limiteMB = 3) => multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: limiteMB * 1024 * 1024, files: 3 },
    fileFilter: (req, file, cb) => {
        if (!TIPOS[file.mimetype]) return cb(new HttpError(400, 'La imagen debe ser JPG, PNG, WEBP o GIF'));
        cb(null, true);
    },
});

const tipoImagen = (file) => TIPOS[file.mimetype];

// Envía una imagen binaria con cache por ETag: si el navegador ya la tiene, responde 304 sin leerla.
// Si la dirección trae versión (?v=…) no se vuelve a pedir nunca: al cambiar la foto cambia la dirección.
function enviarImagen(req, res, { etag, leer }) {
    const tag = `"${etag}"`;
    res.set({ ETag: tag, 'Cache-Control': req.query.v ? 'public, max-age=31536000, immutable' : 'public, no-cache', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    if (req.headers['if-none-match'] === tag) return res.status(304).end();
    const img = leer();
    if (!img || !img.datos) return res.status(404).end();
    res.type(`image/${TIPOS[`image/${img.tipo}`] ? img.tipo : 'png'}`).send(Buffer.from(img.datos));
}

module.exports = { subidor, tipoImagen, enviarImagen };

// Foto de producto (panel de productos, catálogo de venta y carta pública)
function imagenProducto(db) {
    return (req, res) => {
        const id = Number(req.params.id);
        const meta = db.get('SELECT updated_at, imagen IS NOT NULL AS tiene FROM productos WHERE id = ?', id);
        if (!meta || !meta.tiene) return res.status(404).end();
        enviarImagen(req, res, {
            etag: `p${id}-${meta.updated_at}`,
            leer: () => db.get('SELECT imagen_tipo AS tipo, imagen AS datos FROM productos WHERE id = ?', id),
        });
    };
}

module.exports.imagenProducto = imagenProducto;
