'use strict';
// Configuración del negocio (solo administrador). Cada formulario guarda solo lo suyo: lo que no viene, no se toca.
const config = require('../lib/config');
const { registrar } = require('../lib/registro');
const medios = require('../lib/medios');
const { subidor, tipoImagen } = require('../lib/imagenes');
const { MODOS } = require('../lib/reglas');
const { Router, HttpError, texto, flag } = require('../lib/http');

const router = Router();
const IMAGENES = { logo: 'logo', qr: 'qr', foto_local: 'foto_local' };
const subirImagenes = subidor(6).fields(Object.keys(IMAGENES).map((name) => ({ name, maxCount: 1 })));

const entre = (v, min, max, porDefecto) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n >= min && n <= max ? n : porDefecto;
};

// Cada grupo se guarda únicamente si el formulario trae su campo testigo.
const GRUPOS = {
    nombre_negocio: (b) => ({
        nombre_negocio: texto(b.nombre_negocio, 'El nombre del negocio', { max: 100 }) || 'Mi Negocio',
        direccion: texto(b.direccion, 'La dirección', { max: 200 }),
        telefono: texto(b.telefono, 'El teléfono', { max: 50 }),
        nit: texto(b.nit, 'El CUIT', { max: 50 }),
    }),
    modo_trabajo: (b) => ({ modo_trabajo: MODOS.includes(b.modo_trabajo) ? b.modo_trabajo : 'salon' }),
    cocina_enviado: (b) => {
        const alerta = entre(b.cocina_alerta_min, 1, 120, 5);
        return {
            cocina_sin_pantalla: flag(b.cocina_sin_pantalla),
            cocina_saltear_preparando: flag(b.cocina_saltear_preparando),
            cocina_auto_listo_comanda: flag(b.cocina_auto_listo_comanda),
            cocina_alerta_min: alerta,
            cocina_critico_min: Math.max(alerta + 1, entre(b.cocina_critico_min, 2, 240, 10)),   // el rojo siempre llega después del ámbar
        };
    },
    caja_enviado: (b) => ({ caja_exigir_apertura: flag(b.caja_exigir_apertura), stock_bloquear: flag(b.stock_bloquear), envio_costo: entre(b.envio_costo, 0, 1e6, 0) }),
    tickets_enviado: (b) => ({ ticket_cliente: flag(b.ticket_cliente), ticket_cocina: flag(b.ticket_cocina) }),
    ancho_papel: (b) => ({ ancho_papel: entre(b.ancho_papel, 40, 120, 80), font_size: entre(b.font_size, 1, 2, 1) }),
    pie_pagina: (b) => ({ pie_pagina: texto(b.pie_pagina, 'El mensaje final', { max: 300 }) }),
};
const PESTANAS = ['negocio', 'modo', 'tickets'];

router.get('/', (req, res) => {
    const c = config.get();
    res.render('configuracion', {
        config: { ...c, logo_src: config.dataUrl('logo'), qr_src: config.dataUrl('qr') },
        medios: medios.todos(), iconosMedios: medios.ICONOS,
        pestana: ['negocio', 'modo', 'tickets', 'pagos'].includes(req.query.p) ? req.query.p : 'negocio',
        guardado: req.query.ok === '1',
    });
});

// Medios de pago que aparecen al cobrar (nombre, icono, orden y si están activos)
router.get('/medios-pago', (req, res) => res.json({ medios: medios.todos() }));
router.post('/medios-pago', (req, res) => {
    medios.guardar(req.body?.medios);
    registrar(req, 'medios_pago_guardados', 'Se modificó la lista de formas de pago');
    res.json({ ok: true, medios: medios.todos() });
});

// Vuelve a la imagen de fábrica (o deja el ticket sin logo / sin QR)
router.post('/quitar-imagen', (req, res) => {
    const clave = IMAGENES[req.body?.clave];
    if (!clave) throw new HttpError(400, 'Imagen inválida');
    config.quitarImagen(clave);
    registrar(req, 'configuracion_guardada', `Se quitó la imagen: ${clave.replace('_', ' ')}`);
    res.json({ ok: true });
});

router.post('/', subirImagenes, (req, res) => {
    const b = req.body;
    const valores = {};
    for (const [testigo, leer] of Object.entries(GRUPOS)) if (b[testigo] !== undefined) Object.assign(valores, leer(b));

    const imagenes = {};
    for (const clave of Object.keys(IMAGENES)) {
        const f = req.files?.[clave]?.[0];
        if (f) imagenes[clave] = { tipo: tipoImagen(f), datos: f.buffer };
    }
    config.guardar(valores, imagenes);
    const nombres = { negocio: 'Datos del negocio', modo: `Forma de trabajo (modo ${valores.modo_trabajo || '-'})`, tickets: 'Tickets' };
    registrar(req, 'configuracion_guardada', nombres[b._tab] || 'Configuración');
    res.redirect(`/configuracion?p=${PESTANAS.includes(b._tab) ? b._tab : 'negocio'}&ok=1`);
});

module.exports = router;
