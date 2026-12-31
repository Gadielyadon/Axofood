'use strict';
// Configuración del negocio (solo administrador). Cada formulario guarda solo lo suyo: lo que no viene, no se toca.
const config = require('../lib/config');
const db = require('../db');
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
    // Pantalla principal (Caja o Mesas). Desde formularios viejos también decide si hay Mesas; el nuevo lo pisa con "secciones_enviado".
    modo_trabajo: (b) => {
        const modo = MODOS.includes(b.modo_trabajo) ? b.modo_trabajo : 'salon';
        return { modo_trabajo: modo, mod_mesas: modo !== 'mostrador' || flag(b.mesas_en_mostrador) ? 1 : 0 };
    },
    cocina_enviado: (b) => {
        const alerta = entre(b.cocina_alerta_min, 1, 120, 5);
        return {
            cocina_modo: flag(b.cocina_auto_listo_comanda) ? 'comanda' : flag(b.cocina_sin_pantalla) ? 'manual' : 'pantalla',   // formularios viejos
            cocina_saltear_preparando: flag(b.cocina_saltear_preparando),
            cocina_alerta_min: alerta,
            cocina_critico_min: Math.max(alerta + 1, entre(b.cocina_critico_min, 2, 240, 10)),   // el rojo siempre llega después del ámbar
        };
    },
    // Forma de trabajo por secciones (va después de los grupos de arriba: si viene, manda)
    secciones_enviado: (b) => {
        const mesas = flag(b.mod_mesas) ? 1 : 0;
        const cocina = ['pantalla', 'manual', 'comanda'].includes(b.cocina_modo) ? b.cocina_modo : 'pantalla';
        return { mod_mesas: mesas, mod_pedidos: flag(b.mod_pedidos) ? 1 : 0, mod_avisos: cocina !== 'comanda' && flag(b.mod_avisos) ? 1 : 0, cocina_modo: cocina,
            ...(['aparato', 'aceptar', 'sola'].includes(b.mozo_comanda) ? { mozo_comanda: b.mozo_comanda } : {}),
            modo_trabajo: mesas && b.modo_trabajo === 'salon' ? 'salon' : 'mostrador' };   // sin Mesas, la pantalla principal es la Caja
    },
    caja_enviado: (b) => ({ caja_exigir_apertura: flag(b.caja_exigir_apertura), stock_bloquear: flag(b.stock_bloquear), envio_costo: entre(b.envio_costo, 0, 1e6, 0) }),
    tickets_enviado: (b) => ({
        ticket_cliente: flag(b.ticket_cliente), ticket_cocina: flag(b.ticket_cocina),
    }),
    // Qué se muestra en el ticket del cliente (su propia tarjeta: solo se toca si vino esa tarjeta)
    ticket_ver_enviado: (b) => ({
        ticket_ver_logo: flag(b.ticket_ver_logo), ticket_ver_datos: flag(b.ticket_ver_datos), ticket_ver_qr: flag(b.ticket_ver_qr),
        ticket_ver_atendio: flag(b.ticket_ver_atendio), ticket_ver_unitario: flag(b.ticket_ver_unitario),
    }),
    qr_texto: (b) => ({ qr_texto: texto(b.qr_texto, 'El texto del QR', { max: 80 }) }),
    ancho_papel: (b) => ({ ancho_papel: entre(b.ancho_papel, 40, 120, 80), font_size: entre(b.font_size, 1, 2, 1), ticket_achicar: [0, 4, 8, 12, 16].includes(Number(b.ticket_achicar)) ? Number(b.ticket_achicar) : 0,
        ticket_lado: ['auto', 'izquierda', 'centro'].includes(b.ticket_lado) ? b.ticket_lado : 'auto' }),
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

// Ticket de prueba: con el ancho y las opciones guardadas, para ver en la impresora cómo sale
router.get('/ticket-prueba', (req, res) => {
    const c = config.get();
    const ahora = db.ahoraLocal();
    const detalles = [
        { cantidad: 2, producto_nombre: 'Pancho con papas', precio_unitario: 4500, subtotal: 9000 },
        { cantidad: 1, producto_nombre: 'Hamburguesa doble con cheddar y panceta', precio_unitario: 9500, subtotal: 9500 },
        { cantidad: 1, producto_nombre: 'Gaseosa 1,5 L', precio_unitario: 4800, subtotal: 4800 },
    ];
    const conf = { ...c, logo_src: config.dataUrl('logo'), qr_src: config.dataUrl('qr') };
    res.render('tickets', {
        config: conf, numeroTexto: '#012', auto_print: req.query.auto_print === '1', prueba: true,
        cliente: { config: conf, factura: { id: 123, fecha: ahora, total: 23300, forma_pago: 'efectivo', descuento: 0, envio: 0 }, entrega: null, detalles,
            pagos: [{ metodo: 'efectivo', monto: 23300 }], numeroTexto: '#012', tipoTexto: 'Para llevar', atendio: 'Vero', mostrador: c.modo_trabajo === 'mostrador', nombre: 'Familia Ibáñez' },
        cocina: { config: conf, numeroTexto: '#012', tipoTexto: 'Mesa 5', esLlevar: false, atendio: 'Vero', nombre: 'Familia Ibáñez',
            items: [{ cantidad: 2, producto_nombre: 'Pancho con papas', nota: 'Uno sin mostaza' }, { cantidad: 1, producto_nombre: 'Hamburguesa doble con cheddar y panceta', nota: '' }] },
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
