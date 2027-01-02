'use strict';
// Arma los datos de la carta (pública, vista previa e impresa) a partir de productos + configuración.
const db = require('../db');
const config = require('./config');
const { flag } = require('./http');

const ESTILOS = ['clasico', 'elegante', 'moderno'];
const COLOR_OK = /^#[0-9a-fA-F]{6}$/;
const SIN_CATEGORIA = 'Otros';

const corto = (v, max) => String(v ?? '').trim().slice(0, max);

function ordenGuardado(c) {
    try { const l = JSON.parse(c.carta_orden_categorias || '[]'); return Array.isArray(l) ? l.map(String) : []; } catch (_) { return []; }
}

// Agrupa por categoría respetando el orden elegido; lo que no tiene categoría va al final en "Otros".
function agrupar(productos, orden) {
    const mapa = new Map();
    for (const p of productos) {
        const nombre = corto(p.categoria, 60) || SIN_CATEGORIA;
        const clave = nombre.toLowerCase();
        if (!mapa.has(clave)) mapa.set(clave, { nombre, items: [] });
        mapa.get(clave).items.push(p);
    }
    const pos = new Map(orden.map((n, i) => [n.toLowerCase(), i]));
    return [...mapa.entries()]
        .sort(([a, ca], [b, cb]) => {
            const sinA = ca.nombre === SIN_CATEGORIA && !pos.has(a), sinB = cb.nombre === SIN_CATEGORIA && !pos.has(b);
            if (sinA !== sinB) return sinA ? 1 : -1;
            const ia = pos.has(a) ? pos.get(a) : 1e6, ib = pos.has(b) ? pos.get(b) : 1e6;
            return ia - ib || ca.nombre.localeCompare(cb.nombre, 'es');
        })
        .map(([, c]) => c);
}

// overrides: valores sin guardar (vista previa en vivo). soloVisibles=false trae también lo oculto (pantalla de gestión).
// Cómo sale el logo en la portada de la carta
const LOGO_MODOS = ['entero', 'entero_nombre', 'redondo', 'nada'];
// Foto de arriba: la portada propia de la carta; si no hay, la foto del local (la del ingreso); si no, la de fábrica
function portadaUrl() {
    const p = config.imagen('carta_portada'); if (p) return `/carta/portada?v=${p.rev}`;
    const f = config.imagen('foto_local'); if (f) return `/foto-local?v=${f.rev}`;
    return require('./estaticos').v('/img/local.webp');
}

function datosCarta({ overrides = {}, soloVisibles = true } = {}) {
    const c = config.get();
    const o = overrides;
    const color = COLOR_OK.test(o.color || '') ? o.color : (COLOR_OK.test(c.carta_color_principal || '') ? c.carta_color_principal : '#26C9B4');
    const estilo = ESTILOS.includes(o.estilo) ? o.estilo : (ESTILOS.includes(c.carta_estilo) ? c.carta_estilo : 'clasico');

    const opciones = {};
    db.all('SELECT producto_padre_id, nombre FROM producto_hijos_items ORDER BY orden, nombre')
        .forEach((x) => (opciones[x.producto_padre_id] ||= []).push(x.nombre));

    const productos = db.all(
        `SELECT id, codigo, nombre, descripcion, categoria, precio_unidad, en_carta, updated_at, (imagen IS NOT NULL) AS tiene_imagen
         FROM productos WHERE precio_unidad > 0 ${soloVisibles ? 'AND en_carta = 1' : ''} ORDER BY nombre COLLATE NOCASE`)
        .map((p) => ({ ...p, opciones: opciones[p.id] || [] }));
    // Agotados: lo agotado a mano, y lo que no tiene stock si Configuración no deja venderlo. En gris, u oculto si así se eligió.
    const ag = require('./agotados').mapa();
    const sinStockBloquea = !!c.stock_bloquear;
    for (const p of productos) { const q = ag[p.id]; p.agotado = !!(q && (q.agotado === 'manual' || q.agotado === 'manana' || (q.agotado === 'stock' && sinStockBloquea))); }
    if (soloVisibles && c.carta_agotados === 'ocultar') for (let i = productos.length - 1; i >= 0; i--) if (productos[i].agotado) productos.splice(i, 1);

    const nombrePublico = corto(o.nombre !== undefined ? o.nombre : c.carta_nombre_publico, 100) || c.nombre_negocio || 'AxoFood';
    return {
        nombrePublico,
        subtitulo: corto(o.subtitulo !== undefined ? o.subtitulo : c.carta_subtitulo, 120),
        colorPrincipal: color,
        estilo,
        mostrarFotos: !!flag(o.fotos, c.carta_mostrar_fotos),
        mostrarContacto: !!flag(o.contacto, c.carta_mostrar_contacto),
        pie: corto(o.pie !== undefined ? o.pie : c.carta_pie, 200),
        direccion: c.direccion || '', telefono: c.telefono || '',
        tieneLogo: !!(c.tiene_carta_logo || c.tiene_logo),
        portada: (o.portada || c.carta_portada) === 'color' ? null : portadaUrl(),
        portadaPropia: !!c.tiene_carta_portada,
        logoModo: LOGO_MODOS.includes(o.logo) ? o.logo : (LOGO_MODOS.includes(c.carta_logo_modo) ? c.carta_logo_modo : 'entero'),
        categorias: agrupar(productos, ordenGuardado(c)),
        activa: Number(c.carta_activa) === 1,
    };
}

module.exports = { datosCarta, ESTILOS, LOGO_MODOS, corto, COLOR_OK };
