'use strict';
// Estilos, programas, letras e íconos: se leen una vez, se guardan comprimidos en memoria y el navegador los baja UNA sola vez.
// Cada dirección lleva la huella del archivo (?v=…): mientras no cambie, no se vuelve a pedir; si cambia, la dirección es otra.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const ejs = require('ejs');

const raiz = path.join(__dirname, '..');
const PUBLICO = path.join(raiz, 'public');
const modulo = (...p) => path.join(raiz, 'node_modules', ...p);
// De las librerías solo se publica lo que el sistema usa
const VENDOR = {
    '/vendor/bootstrap.css': modulo('bootstrap', 'dist', 'css', 'bootstrap.min.css'),
    '/vendor/bootstrap.js': modulo('bootstrap', 'dist', 'js', 'bootstrap.bundle.min.js'),
    '/vendor/jquery.js': modulo('jquery', 'dist', 'jquery.min.js'),
    '/vendor/sweetalert2.js': modulo('sweetalert2', 'dist', 'sweetalert2.all.min.js'),
    '/vendor/chart.js': modulo('chart.js', 'dist', 'chart.umd.js'),
};
const TIPOS = {
    '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg',
    '.webp': 'image/webp', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon', '.html': 'text/html; charset=utf-8',
};
const SE_COMPRIME = new Set(['.css', '.js', '.svg', '.txt', '.html']);
const enDesarrollo = process.env.NODE_ENV === 'development';

const huella = (b) => crypto.createHash('sha1').update(b).digest('base64url').slice(0, 10);
const archivos = new Map();   // dirección → { cuerpo, v, tipo, br, gz }

function agregar(url, cuerpo, ext) {
    archivos.set(url, { cuerpo, v: huella(cuerpo), tipo: TIPOS[ext], comprimible: SE_COMPRIME.has(ext) && cuerpo.length > 600, br: null, gz: null });
}

// Los tickets también se pueden armar en el navegador (ventas sin internet): se usan las MISMAS plantillas, ya traducidas a JavaScript
function ticketsLocales() {
    const una = (nombre) => ejs.compile(fs.readFileSync(path.join(raiz, 'views', 'partials', `${nombre}.ejs`), 'utf8'), { client: true, compileDebug: false }).toString();
    return Buffer.from(`// Generado a partir de views/partials/ticket-*.ejs\nwindow.TicketsLocales = { estilos: (${una('ticket-estilos')}), cliente: (${una('ticket-cliente')}), cocina: (${una('ticket-cocina')}) };\n`);
}

function recorrer(dir, base = '') {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const ruta = path.join(dir, e.name), url = `${base}/${e.name}`;
        if (e.isDirectory()) recorrer(ruta, url);
        else if (TIPOS[path.extname(e.name)] && path.extname(e.name) !== '.css') agregar(url, fs.readFileSync(ruta), path.extname(e.name));
        else if (path.extname(e.name) === '.css') hojas.push([url, ruta]);
    }
}
let hojas = [];
let version = '';
function cargar() {
    archivos.clear(); hojas = [];
    recorrer(PUBLICO);
    for (const [url, ruta] of Object.entries(VENDOR)) {
        const limpio = fs.readFileSync(ruta, 'utf8').replace(/\n?\/[/*]# sourceMappingURL=[^\n]*/g, '');   // sin eso el navegador no busca archivos que no están
        agregar(url, Buffer.from(limpio), path.extname(url));
    }
    agregar('/js/tickets-locales.js', ticketsLocales(), '.js');
    // Las letras que pide cada hoja de estilos también llevan su huella
    for (const [url, ruta] of hojas) agregar(url, Buffer.from(fs.readFileSync(ruta, 'utf8').replace(/url\('(\/[^')]+)'\)/g, (_, u) => `url('${v(u)}')`)), '.css');
    version = huella(Buffer.from([...archivos].map(([u, a]) => u + a.v).sort().join()));
}

// Dirección con huella, para usar en las pantallas: v('/css/axo-theme.css')
function v(url) {
    const a = archivos.get(url);
    if (!a) throw new Error(`No existe el archivo ${url}`);
    return `${url}?v=${a.v}`;
}

// La compresión máxima tarda: se hace una vez, en segundo plano, al arrancar. Hasta que está lista se manda la rápida.
const BR = (calidad) => ({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: calidad } });
async function comprimirTodo() {
    for (const a of [...archivos.values()]) {
        if (!a.comprimible) continue;
        a.br = await new Promise((ok) => zlib.brotliCompress(a.cuerpo, BR(11), (e, b) => ok(e ? null : b)));
        a.gz = await new Promise((ok) => zlib.gzip(a.cuerpo, { level: 9 }, (e, b) => ok(e ? null : b)));
    }
}

function servir(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (enDesarrollo && /^\/(css|js|img|fonts|vendor)\//.test(req.path)) cargar();
    const a = archivos.get(req.path);
    if (!a) return next();
    res.set({ 'Content-Type': a.tipo, 'Cache-Control': req.query.v === a.v ? 'public, max-age=31536000, immutable' : 'no-cache', ETag: `"${a.v}"` });
    if (a.comprimible) res.set('Vary', 'Accept-Encoding');
    if (req.fresh) return res.status(304).end();
    let cuerpo = a.cuerpo;
    if (a.comprimible) {
        const acepta = String(req.headers['accept-encoding'] || '');
        if (/\bbr\b/.test(acepta)) { cuerpo = a.br || zlib.brotliCompressSync(a.cuerpo, BR(4)); res.set('Content-Encoding', 'br'); }
        else if (/\bgzip\b/.test(acepta)) { cuerpo = a.gz || zlib.gzipSync(a.cuerpo); res.set('Content-Encoding', 'gzip'); }
    }
    res.set('Content-Length', cuerpo.length);
    res.end(req.method === 'HEAD' ? undefined : cuerpo);
}

cargar();
module.exports = { servir, v, comprimirTodo, version: () => version };
