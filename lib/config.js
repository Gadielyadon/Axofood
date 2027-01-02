'use strict';
// Configuración del negocio en memoria: se lee una vez y se refresca solo al guardar.
// Evita consultar la tabla (y mover imágenes) en cada pantalla, ticket o carta.
const db = require('../db');

const CLAVES_IMAGEN = ['logo', 'qr', 'carta_logo', 'carta_portada', 'foto_local'];
let cfg = null;
let revs = {};

function cargar() {
    cfg = db.get('SELECT * FROM configuracion WHERE id = 1');
    revs = {};
    db.all('SELECT clave, rev FROM imagenes_config').forEach((r) => { revs[r.clave] = r.rev; });
}

function get() {
    if (!cfg) cargar();
    // Secciones (Configuración → Forma de trabajo). Los nombres viejos se calculan desde las secciones para que todo el código siga igual.
    const cocina = ['pantalla', 'manual', 'comanda'].includes(cfg.cocina_modo) ? cfg.cocina_modo : 'pantalla';
    const mesas = !!cfg.mod_mesas;
    return { ...cfg, usa_mesas: mesas, mesas_en_mostrador: mesas ? 1 : 0, cocina_modo: cocina,
        cocina_sin_pantalla: cocina === 'manual' ? 1 : 0, cocina_auto_listo_comanda: cocina === 'comanda' ? 1 : 0, sin_cocina: cocina === 'comanda',
        avisos_activos: !!cfg.mod_avisos && cocina !== 'comanda',            // el llamador necesita que alguien marque "listo"
        carta_pedidos: cfg.carta_pedidos && mesas ? 1 : 0,                   // pedir desde la carta necesita Mesas
        tiene_logo: !!revs.logo, tiene_qr: !!revs.qr, tiene_carta_logo: !!revs.carta_logo, tiene_carta_portada: !!revs.carta_portada, foto_rev: revs.foto_local || 0 };
}

const CAMPOS = [
    'nombre_negocio', 'direccion', 'telefono', 'nit', 'pie_pagina', 'ancho_papel', 'font_size', 'ticket_achicar', 'ticket_lado', 'mozo_comanda',
    'cocina_auto_listo_comanda',
    'modo_trabajo', 'ticket_cliente', 'ticket_cocina',
    'cocina_sin_pantalla', 'cocina_saltear_preparando', 'cocina_alerta_min', 'cocina_critico_min',
    'caja_exigir_apertura', 'descuento_max_pct', 'propina_sugerida_pct', 'stock_bloquear', 'envio_costo',
    'mesas_en_mostrador', 'mod_mesas', 'mod_pedidos', 'mod_avisos', 'cocina_modo', 'ticket_ver_logo', 'ticket_ver_datos', 'ticket_ver_qr', 'ticket_ver_atendio', 'ticket_ver_unitario', 'qr_texto',
];

// La carta digital se administra desde su propia pantalla (no toca los datos del ticket)
const CAMPOS_CARTA = [
    'carta_color_principal', 'carta_nombre_publico', 'carta_activa', 'carta_subtitulo', 'carta_estilo',
    'carta_mostrar_fotos', 'carta_mostrar_contacto', 'carta_pie', 'carta_pedidos', 'carta_voz', 'carta_repetir', 'carta_logo_modo', 'carta_portada', 'carta_agotados',
];

// Guarda solo los campos que vienen en "valores" (cada pestaña de Configuración guarda lo suyo)
function guardar(valores, imagenes = {}) {
    const campos = CAMPOS.filter((c) => c in valores);
    db.tx(() => {
        if (campos.length) db.run(`UPDATE configuracion SET ${campos.map((c) => `${c} = ?`).join(', ')} WHERE id = 1`, ...campos.map((c) => valores[c] ?? null));
        guardarImagenes(imagenes);
    });
    cargar();
}

function guardarImagenes(imagenes) {
    for (const [clave, img] of Object.entries(imagenes)) {
        if (!CLAVES_IMAGEN.includes(clave) || !img) continue;
        db.run(
            `INSERT INTO imagenes_config (clave, tipo, datos) VALUES (?, ?, ?)
             ON CONFLICT(clave) DO UPDATE SET tipo = excluded.tipo, datos = excluded.datos, rev = rev + 1`,
            clave, img.tipo, img.datos
        );
    }
}

function guardarCarta(valores, imagenes = {}) {
    const campos = CAMPOS_CARTA.filter((c) => c in valores);   // lo que no viene no se toca (y nunca se pisa con vacío)
    db.tx(() => {
        if (campos.length) db.run(`UPDATE configuracion SET ${campos.map((c) => `${c} = ?`).join(', ')} WHERE id = 1`, ...campos.map((c) => valores[c] ?? null));
        guardarImagenes(imagenes);
    });
    cargar();
}

function guardarOrdenCategorias(lista) {
    db.run('UPDATE configuracion SET carta_orden_categorias = ? WHERE id = 1', JSON.stringify(lista));
    cargar();
}

function quitarImagen(clave) {
    if (!CLAVES_IMAGEN.includes(clave)) return;
    db.run('DELETE FROM imagenes_config WHERE clave = ?', clave);
    cargar();
}

// Imagen de la configuración: solo se lee el binario si el navegador no la tiene cacheada.
function imagen(clave) {
    if (!revs[clave]) return null;
    return { rev: revs[clave], leer: () => db.get('SELECT tipo, datos FROM imagenes_config WHERE clave = ?', clave) };
}

// "data:" URL para incrustar el logo/QR en el ticket impreso
function dataUrl(clave) {
    if (!revs[clave]) return null;
    const r = db.get('SELECT tipo, datos FROM imagenes_config WHERE clave = ?', clave);
    return r ? `data:image/${r.tipo};base64,${Buffer.from(r.datos).toString('base64')}` : null;
}

module.exports = { get, guardar, guardarCarta, guardarOrdenCategorias, quitarImagen, imagen, dataUrl };
