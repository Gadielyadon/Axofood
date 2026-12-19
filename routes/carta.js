'use strict';
// Carta digital pública (sin login): se abre escaneando un QR.
const QRCode = require('qrcode');
const db = require('../db');
const config = require('../lib/config');
const { datosCarta } = require('../lib/carta');
const { enviarImagen, imagenProducto } = require('../lib/imagenes');
const { urlBase } = require('../lib/red');
const { Router, HttpError } = require('../lib/http');

const router = Router();

function renderCarta(req, res, mesaId) {
    if (!config.get().carta_activa) return res.status(404).render('404');
    res.render('carta-publica', {
        ...datosCarta(),
        mesa: mesaId ? db.get('SELECT id, numero, descripcion FROM mesas WHERE id = ?', mesaId) || null : null,
        imgBase: '/carta/producto',
        vistaPrevia: false,
    });
}

router.get('/', (req, res) => renderCarta(req, res, null));
router.get('/mesa/:mesaId(\\d+)', (req, res) => renderCarta(req, res, Number(req.params.mesaId)));
router.get('/producto/:id(\\d+)/imagen', (req, res, next) => (config.get().carta_activa ? imagenProducto(db)(req, res) : next(new HttpError(404, 'No encontrado'))));

// Logo de la carta (si no hay uno específico, usa el logo del negocio)
router.get('/logo', (req, res) => {
    const clave = config.imagen('carta_logo') ? 'carta_logo' : 'logo';
    const img = config.imagen(clave);
    if (!img) return res.status(404).end();
    enviarImagen(req, res, { etag: `${clave}-${img.rev}`, leer: img.leer });
});

// QR general de la carta (uno solo para todo el local)
router.get('/qr.png', async (req, res) => {
    res.type('png').send(await QRCode.toBuffer(`${urlBase(req)}/carta`, { errorCorrectionLevel: 'M', margin: 1, width: 500 }));
});

module.exports = router;
