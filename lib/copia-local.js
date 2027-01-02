'use strict';
// Arma /sw.js: el programa que deja guardadas en el equipo las pantallas de venta (navegador/copia-local.js es la parte que corre allá).
const fs = require('fs');
const path = require('path');
const estaticos = require('./estaticos');

const ARCHIVOS = [
    '/vendor/bootstrap.css', '/vendor/bootstrap.js', '/vendor/jquery.js', '/vendor/sweetalert2.js',
    '/css/iconos.css', '/css/axo-theme.css', '/css/caja.css',
    '/js/conexion.js', '/js/menu.js', '/js/util.js', '/js/caja-turno.js', '/js/ultimas-ventas.js', '/js/pedido-datos.js', '/js/pago-mixto.js', '/js/aviso-carta.js', '/js/aviso-mozo.js', '/js/agotados.js', '/js/venta-catalogo.js',
    '/js/tickets-locales.js', '/js/ventas.js', '/js/pedidos.js',
    '/fonts/iconos.woff2', '/fonts/fira-sans-400.woff2', '/fonts/fira-sans-500.woff2', '/fonts/fira-sans-600.woff2', '/fonts/fira-sans-800.woff2',
    '/img/marca.webp', '/img/icono-192.png',
];
const cuerpo = fs.readFileSync(path.join(__dirname, '..', 'navegador', 'copia-local.js'), 'utf8');
const programa = () => `const VERSION = ${JSON.stringify(estaticos.version())};\nconst ARCHIVOS = ${JSON.stringify([...ARCHIVOS.map(estaticos.v), '/sin-internet'])};\n${cuerpo}`;

module.exports = { programa, ARCHIVOS };
