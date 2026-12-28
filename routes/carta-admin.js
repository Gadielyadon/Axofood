'use strict';
// Gestión de la carta digital (solo administrador): diseño, contenido, vista previa e impresión.
const db = require('../db');
const config = require('../lib/config');
const { registrar } = require('../lib/registro');
const { datosCarta, ESTILOS, corto, COLOR_OK } = require('../lib/carta');
const { subidor, tipoImagen } = require('../lib/imagenes');
const { Router, HttpError, entero, flag } = require('../lib/http');

const router = Router();
const subirLogo = subidor(3).single('carta_logo');

// Lo que viene en la URL de la vista previa (valores sin guardar)
function overridesDe(q) {
    const o = {};
    if (COLOR_OK.test(q.color || '')) o.color = q.color;
    if (ESTILOS.includes(q.estilo)) o.estilo = q.estilo;
    for (const k of ['fotos', 'contacto']) if (q[k] !== undefined) o[k] = q[k];
    for (const [k, max] of [['nombre', 100], ['subtitulo', 120], ['pie', 200]]) if (q[k] !== undefined) o[k] = corto(q[k], max);
    return o;
}

router.get('/', (req, res) => {
    const c = config.get();
    const todos = datosCarta({ soloVisibles: false });
    res.render('carta-admin', {
        cfg: c,
        categorias: todos.categorias,
        totalVisibles: todos.categorias.reduce((a, k) => a + k.items.filter((p) => p.en_carta).length, 0),
        totalOcultos: todos.categorias.reduce((a, k) => a + k.items.filter((p) => !p.en_carta).length, 0),
        sinPrecio: db.get('SELECT COUNT(*) AS n FROM productos WHERE precio_unidad <= 0').n,
        logoPropio: !!c.tiene_carta_logo,
    });
});

router.get('/vista-previa', (req, res) => {
    const d = datosCarta({ overrides: overridesDe(req.query) });
    res.render('carta-publica', { ...d, mesa: null, imgBase: '/productos', vistaPrevia: true });
});

router.get('/imprimir', (req, res) => {
    const d = datosCarta({ overrides: overridesDe(req.query) });
    const papelId = req.query.papel === 'Letter' ? 'Letter' : 'A4';
    const medidas = papelId === 'Letter' ? { ancho: '215.9mm', alto: '279.4mm' } : { ancho: '210mm', alto: '297mm' };
    res.render('carta-imprimir', {
        ...d, ...medidas, papel: papelId, papelId,
        columnas: req.query.columnas === '1' ? 1 : 2,
        mostrarFotos: req.query.fotos !== undefined ? !!flag(req.query.fotos, 0) : false,   // en papel las fotos van desactivadas por defecto
        incrustado: req.query.embed === '1',
    });
});

router.post('/guardar', subirLogo, (req, res) => {
    const b = req.body;
    const color = COLOR_OK.test(b.carta_color_principal || '') ? b.carta_color_principal : '#26C9B4';
    const estilo = ESTILOS.includes(b.carta_estilo) ? b.carta_estilo : 'clasico';
    if (b.quitar_logo === '1' && !req.file) config.quitarImagen('carta_logo');
    config.guardarCarta({
        carta_color_principal: color,
        carta_nombre_publico: corto(b.carta_nombre_publico, 100) || null,
        carta_subtitulo: corto(b.carta_subtitulo, 120) || null,
        carta_estilo: estilo,
        carta_activa: flag(b.carta_activa, 0),
        carta_pedidos: flag(b.carta_pedidos, 0),
        carta_voz: flag(b.carta_voz, 0),
        carta_repetir: flag(b.carta_repetir, 0),
        carta_mostrar_fotos: flag(b.carta_mostrar_fotos, 0),
        carta_mostrar_contacto: flag(b.carta_mostrar_contacto, 0),
        carta_pie: corto(b.carta_pie, 200) || null,
    }, req.file ? { carta_logo: { tipo: tipoImagen(req.file), datos: req.file.buffer } } : {});
    registrar(req, 'carta_guardada', 'Se guardó el diseño o el contenido de la carta');
    res.json({ message: 'Carta guardada' });
});

// Orden de las secciones (lista de nombres de categoría)
router.post('/orden', (req, res) => {
    const lista = Array.isArray(req.body.categorias) ? req.body.categorias.map((x) => corto(x, 60)).filter(Boolean).slice(0, 200) : null;
    if (!lista) throw new HttpError(400, 'Lista de categorías inválida');
    config.guardarOrdenCategorias(lista);
    res.json({ message: 'Orden guardado' });
});

// Mostrar / ocultar un producto en la carta (no toca updated_at: la foto sigue cacheada)
router.post('/producto/:id(\\d+)/visible', (req, res) => {
    const r = db.run('UPDATE productos SET en_carta = ? WHERE id = ?', flag(req.body.visible, 1), entero(req.params.id));
    if (!r.changes) throw new HttpError(404, 'Producto no encontrado');
    res.json({ message: 'Actualizado' });
});

module.exports = router;
