'use strict';
// Carta digital pública (sin login): se abre escaneando un QR.
const QRCode = require('qrcode');
const db = require('../db');
const config = require('../lib/config');
const { datosCarta } = require('../lib/carta');
const { enviarImagen, imagenProducto } = require('../lib/imagenes');
const { urlBase } = require('../lib/red');
const cartaPedidos = require('../lib/carta-pedidos');
const { Router, HttpError, entero } = require('../lib/http');

const router = Router();

function renderCarta(req, res, mesaId) {
    if (!config.get().carta_activa) return res.status(404).render('404');
    res.render('carta-publica', {
        ...datosCarta(),
        mesa: mesaId ? db.get('SELECT id, numero, descripcion FROM mesas WHERE id = ?', mesaId) || null : null,
        imgBase: '/carta/producto',
        vistaPrevia: false,
        pedidos: !!config.get().carta_pedidos,
    });
}

router.get('/', (req, res) => renderCarta(req, res, null));
router.get('/mesa/:mesaId(\\d+)', (req, res) => renderCarta(req, res, Number(req.params.mesaId)));
router.get('/producto/:id(\\d+)/imagen', (req, res, next) => (config.get().carta_activa ? imagenProducto(db)(req, res) : next(new HttpError(404, 'No encontrado'))));

// ---- Pedir desde la carta. Sin login: se cuida con la clave de mesa, el límite por celular y el OK del cajero.
const intentos = new Map();   // ip → marcas de tiempo de los últimos envíos
function limite(req) {
    const ahora = Date.now(), ip = req.ip || 'x';
    const lista = (intentos.get(ip) || []).filter((t) => ahora - t < 10 * 60 * 1000);
    if (lista.length >= 12) throw new HttpError(429, 'Mandaste muchos pedidos seguidos. Esperá un ratito o pedíselo al mozo.');
    lista.push(ahora);
    intentos.set(ip, lista);
    if (intentos.size > 5000) intentos.clear();
}
router.post('/pedido', (req, res) => {
    limite(req);
    res.status(201).json(cartaPedidos.crear(req.body));
});
router.get('/pedido/:id(\\d+)', (req, res) => res.json(cartaPedidos.estado(entero(req.params.id), req.query.clave)));
// "Mis pedidos": con muchas claves equivocadas seguidas desde el mismo celular, se frena un rato
const fallas = new Map();
router.get('/mi-mesa', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const ip = req.ip || 'x', ahora = Date.now();
    const lista = (fallas.get(ip) || []).filter((t) => ahora - t < 10 * 60 * 1000);
    if (lista.length >= 20) throw new HttpError(429, 'Esperá un ratito y volvé a abrir la carta.');
    const d = cartaPedidos.miMesa(req.query.mesa, req.query.clave);
    if (!d.abierta) { lista.push(ahora); fallas.set(ip, lista); if (fallas.size > 5000) fallas.clear(); }
    res.json(d);
});

// Logo de la carta (si no hay uno específico, usa el logo del negocio)
router.get('/logo', (req, res) => {
    const clave = config.imagen('carta_logo') ? 'carta_logo' : 'logo';
    const img = config.imagen(clave);
    if (!img) return res.status(404).end();
    enviarImagen(req, res, { etag: `${clave}-${img.rev}`, leer: img.leer });
});

// Foto de portada de la carta (arriba de todo)
router.get('/portada', (req, res) => {
    const img = config.imagen('carta_portada');
    if (!img) return res.status(404).end();
    enviarImagen(req, res, { etag: `portada-${img.rev}`, leer: img.leer });
});

// QR general de la carta (uno solo para todo el local)
router.get('/qr.png', async (req, res) => {
    res.type('png').send(await QRCode.toBuffer(`${urlBase(req)}/carta`, { errorCorrectionLevel: 'M', margin: 1, width: 500 }));
});

module.exports = router;
