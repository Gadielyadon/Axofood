'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { baseDir, dataDir } = require('./lib/paths');

require('dotenv').config({ path: path.join(baseDir, '.env') });
// Zona horaria del negocio: define qué es "hoy" y cuáles son las horas pico (antes de cargar la base)
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const express = require('express');
const session = require('express-session');
const db = require('./db');
const config = require('./lib/config');
const medios = require('./lib/medios');
const stock = require('./lib/stock');
const sinInternet = require('./lib/sin-internet');
const copiaLocal = require('./lib/copia-local');
const estaticos = require('./lib/estaticos');
const comprimir = require('./middleware/comprimir');
const { enviarImagen } = require('./lib/imagenes');
const { ipsLocales } = require('./lib/red');
const { programarBackups } = require('./lib/backup');
const { SqliteStore } = require('./lib/sesiones');
const { usuarioEnVistas, requireAuth, requireRole, requirePermiso, esApi } = require('./middleware/auth');
const permisos = require('./lib/permisos');
const abono = require('./abono/axofood');

// Clave de sesión: la del .env o una generada una sola vez y guardada junto a la base
function claveDeSesion() {
    if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
    const archivo = path.join(dataDir, '.session-secret');
    try { return fs.readFileSync(archivo, 'utf8').trim(); } catch (_) { /* primera vez */ }
    const nueva = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(archivo, nueva, { mode: 0o600 });
    return nueva;
}

const app = express();
app.disable('x-powered-by');
// En la VPS las conexiones llegan por nginx, en el mismo servidor: de ahí (y solo de ahí) se acepta la IP real y si vino por HTTPS
app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : 'loopback');
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
// Las vistas se compilan una sola vez (más rápido). Solo en desarrollo (npm run dev) se recompilan en cada pedido.
app.set('view cache', process.env.NODE_ENV !== 'development');

// Pasar datos a <script> sin que un texto con "</script>" pueda romper la página
app.locals.json = (valor) => JSON.stringify(valor ?? null)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin' });
    next();
});
app.use('/api/mi-plan/informar', express.json({ limit: '6mb' }));   // comprobante de pago (foto o PDF)
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Estilos, programas, letras e íconos (comprimidos y con huella: ver lib/estaticos.js)
app.locals.v = estaticos.v;
app.use(estaticos.servir);
app.use(comprimir);

app.use(session({
    name: 'axofood.sid',
    secret: claveDeSesion(),
    store: new SqliteStore(),
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.COOKIE_SECURE === '1' ? true : 'auto', maxAge: 16 * 60 * 60 * 1000 },   // 'auto': solo viaja por HTTPS si se entró por HTTPS
}));
// Mientras se usa, la sesión se renueva (como mucho una vez por hora): nadie queda afuera en medio del turno
app.use((req, res, next) => {
    if (req.session?.user && Date.now() - (req.session.renovada || 0) > 3600000) req.session.renovada = Date.now();
    next();
});
app.use(usuarioEnVistas);
app.use((req, res, next) => {   // el menú se adapta al modo y todas las pantallas muestran el nombre del local
    const c = config.get();
    res.locals.modo = c.modo_trabajo;
    res.locals.usaMesas = c.usa_mesas;
    res.locals.avisosActivos = c.avisos_activos;
    res.locals.modPedidos = !!c.mod_pedidos;   // sin "Pedidos por teléfono", la Caja no muestra el botón "Pedido"
    // Aviso de pedidos de la carta en todas las pantallas del personal que atiende mesas (ver public/js/aviso-carta.js)
    res.locals.avisoCarta = c.carta_activa && c.carta_pedidos && c.usa_mesas ? { voz: !!c.carta_voz, repetir: !!c.carta_repetir } : null;
    // Comanda de los mozos: en la caja suena el aviso (o se imprime sola); en el celular del mozo, se entera si se la rechazan
    const mozoModo = c.usa_mesas && ['aceptar', 'sola'].includes(c.mozo_comanda) ? c.mozo_comanda : '';
    res.locals.avisoMozo = mozoModo && req.session?.user ? { modo: mozoModo, caja: permisos.puede(req.session.user, 'caja') } : null;
    res.locals.local = { nombre: c.nombre_negocio === 'Mi Negocio' ? '' : c.nombre_negocio, foto: c.foto_rev ? `/foto-local?v=${c.foto_rev}` : estaticos.v('/img/local.webp'), fotoPropia: !!c.foto_rev,
        logo: c.tiene_carta_logo || c.tiene_logo ? `/logo-local?v=${(config.imagen('carta_logo') || config.imagen('logo')).rev}` : null };   // logo entero arriba del menú
    next();
});

// Abono del sistema (Central de cobros): "Mi plan", avisos al celular y suspensión. Solo lo ve el administrador.
const deAbono = { ambitoDe: () => 'local', esDueno: (req) => req.session?.user?.rol === 'administrador' };
app.use(abono.bloqueo({ ...deAbono, conSesion: (req) => !!req.session?.user, libres: /^\/(mi-plan|login|logout|carta|avisos|foto-local|logo-local|sin-internet|salud|sw\.js|app\.webmanifest|api\/mi-plan|api\/push)(\/|$)/ }));
app.use(abono.rutas(deAbono));

// Para saber si el sistema está vivo (monitoreo, reinicio automático). No devuelve datos.
// Programa que guarda en el equipo las pantallas de venta, para cuando se corta internet
app.get('/sw.js', (req, res) => {
    res.set({ 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }).send(copiaLocal.programa());
});
app.get('/sin-internet', (req, res) => res.render('sin-internet'));
app.get('/salud', (req, res) => {
    try { db.get('SELECT 1 AS ok'); res.json({ ok: true }); } catch (_) { res.status(503).json({ ok: false }); }
});

// ---- Rutas públicas ----
// Foto del local: se ve en la pantalla de ingreso, antes de iniciar sesión
app.get('/foto-local', (req, res) => {
    const img = config.imagen('foto_local');
    if (!img) return res.redirect('/img/local.webp');
    enviarImagen(req, res, { etag: `foto-${img.rev}`, leer: img.leer });
});
// Logo del local arriba del menú: el de la carta (a color); si no hay, el del ticket
app.get('/logo-local', (req, res) => {
    const clave = config.imagen('carta_logo') ? 'carta_logo' : 'logo';
    const img = config.imagen(clave);
    if (!img) return res.redirect(estaticos.v('/img/marca.webp'));
    enviarImagen(req, res, { etag: `logo-${clave}-${img.rev}`, leer: img.leer });
});
// Para instalar el sistema como aplicación en el celular, la tablet o la PC
app.get('/app.webmanifest', (req, res) => {
    const nombre = res.locals.local.nombre || 'AxoFood';
    res.type('application/manifest+json').json({
        name: nombre, short_name: nombre.slice(0, 12), start_url: '/', scope: '/', display: 'standalone', lang: 'es-AR',
        background_color: '#ECEFF1', theme_color: '#FFFFFF',
        icons: [{ src: estaticos.v('/img/icono-192.png'), sizes: '192x192', type: 'image/png' }, { src: estaticos.v('/img/icono-512.png'), sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
    });
});
app.use(require('./routes/auth'));
app.use('/carta', require('./routes/carta'));      // carta digital (QR)
app.use('/avisos', require('./routes/avisos'));    // pantalla de pedidos listos

// ---- Inicio según rol: el administrador entra al Dashboard, el cajero a la Caja ----
app.get('/', requireAuth, (req, res) => res.redirect(permisos.inicio(req.session.user)));   // lo primero que puede usar cada uno

// ---- Rutas privadas (cada router además protege sus acciones de escritura) ----
// Cada sección se abre según lo tildado en Usuarios y lo prendido en Configuración → Forma de trabajo (ver lib/permisos.js)
const admin = requireRole('administrador');
const atencion = requirePermiso('clientes', 'caja', 'mesas');                  // buscar o cargar un cliente al cobrar
const venta = requirePermiso('caja', 'mesas', 'productos', 'ventas', 'pedidos');   // consultar productos y tickets
const todos = requireAuth;

app.use(['/usuarios', '/api/usuarios'], admin, require('./routes/usuarios'));
app.use(['/clientes', '/api/clientes'], atencion, require('./routes/clientes'));
app.use(['/productos', '/api/productos'], venta, require('./routes/productos'));
app.use('/api/facturas', venta, require('./routes/facturas'));
app.use(['/mesas', '/api/mesas'], requirePermiso('caja', 'mesas'), require('./routes/mesas'));   // sin "Mesas", la Caja solo usa la venta rápida (ver routes/mesas.js)
app.use(['/cocina', '/api/cocina'], todos, require('./routes/cocina'));
// Agregados de un toque (salsas, "sin cebolla"…): { productoId: ['Mostaza', ...] }
const opcionesPorProducto = () => {
    const out = {};
    db.all('SELECT producto_padre_id AS id, nombre FROM producto_hijos_items ORDER BY orden, nombre, id').forEach((o) => { (out[o.id] ||= []).push(o.nombre); });
    return out;
};
const caja = requirePermiso('caja');
app.get('/caja', requireAuth, caja, (req, res) => {   // venta rápida (antes era la pantalla de inicio)
    res.render('caja', {
        medios: medios.activos(), envioCosto: config.get().envio_costo, bloquearStock: !!config.get().stock_bloquear, disponibles: require('./lib/agotados').mapa(),
        opciones: opcionesPorProducto(),
        productos: db.all('SELECT id, nombre, precio_unidad, categoria, descripcion, updated_at, (imagen IS NOT NULL) AS tiene_imagen FROM productos WHERE precio_unidad > 0 AND tipo = \'producto\' ORDER BY categoria IS NULL, categoria COLLATE NOCASE, nombre COLLATE NOCASE'),
    });
});
app.get('/caja/disponibles', requireAuth, caja, (req, res) => res.json(require('./lib/agotados').mapa()));   // stock y agotados a mano
// Ventas sin internet: datos para armar los tickets en el equipo y letra que identifica a cada equipo
app.get('/caja/ticket-base', requireAuth, caja, (req, res) => res.set('Cache-Control', 'no-cache').json(sinInternet.baseTickets()));
app.post('/caja/equipo', requireAuth, caja, (req, res) => res.json({ letra: sinInternet.nuevaLetra() }));
app.use('/pedidos', requirePermiso('pedidos', 'caja'), require('./routes/pedidos'));   // la Caja también toma pedidos ("Pedido"); el tablero es de "Pedidos" (ver routes/pedidos.js)
app.use('/stock', requirePermiso('stock'), require('./routes/stock'));
app.use('/api/agotados', requireAuth, require('./routes/agotados'));
app.use('/dashboard', requirePermiso('resumen'), require('./routes/dashboard'));
app.use('/carta-digital', requirePermiso('carta'), require('./routes/carta-admin'));
app.use('/registro', admin, require('./routes/registro'));
app.use('/cierre', requirePermiso('cierre', 'caja'), require('./routes/cierre'));      // la Caja abre el turno y ve su estado; cerrar el turno es de "Cierre de caja"
app.use('/ventas', requirePermiso('ventas', 'ventas_todas', 'caja'), require('./routes/ventas'));   // otros días, exportar y anular: "Todas las ventas" (ver routes/ventas.js)
app.use('/configuracion', admin, require('./routes/configuracion'));

app.get('/ayuda', requireAuth, (req, res) => res.render('ayuda'));
app.get('/mi-plan', admin, (req, res) => res.render('mi-plan'));

// ---- 404 y errores ----
app.use((req, res) => {
    if (esApi(req)) return res.status(404).json({ error: 'Ruta no encontrada' });
    res.status(404).render('404');
});

app.use((err, req, res, next) => {   // eslint-disable-line no-unused-vars
    let status = err.status || 500;
    let mensaje = status < 500 ? err.message : 'Error interno del servidor';
    if (err.name === 'MulterError') {
        status = 400;
        mensaje = err.code === 'LIMIT_FILE_SIZE' ? 'El archivo es demasiado grande' : 'No se pudo procesar el archivo';
    } else if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
        status = err.type === 'entity.too.large' ? 413 : 400;
        mensaje = 'Solicitud inválida';
    }
    if (status >= 500) console.error(`[error] ${req.method} ${req.originalUrl}:`, err);
    if (res.headersSent) return next(err);

    if (esApi(req)) return res.status(status).json({ ...(status < 500 && err.extra ? err.extra : {}), error: mensaje });
    res.status(status).render('error', { error: { message: mensaje, stack: '' } });
});

// Una promesa sin atender no debe tumbar el sistema en pleno servicio
process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));

function iniciar(puerto = Number(process.env.PORT) || 3000) {
    // En la VPS (NODE_ENV=production) solo se entra por nginx; en un local, también desde los otros equipos de la red
    const direccion = process.env.HOST || (process.env.NODE_ENV === 'production' ? '127.0.0.1' : '0.0.0.0');
    config.get();   // precarga la configuración
    // Control rápido de la base al arrancar: si hubiera daño, se avisa en lugar de trabajar a ciegas
    const control = String(db.raw.pragma('quick_check')?.[0]?.quick_check ?? 'ok');
    if (control !== 'ok') console.error(`ATENCIÓN: la base de datos tiene problemas (${control}). Restaurá la última copia de data/backups.`);
    return new Promise((resolve, reject) => {
        const server = app.listen(puerto, direccion, () => resolve(server));
        estaticos.comprimirTodo().catch(() => { /* se siguen mandando con la compresión rápida */ });
        server.once('error', (e) => reject(e.code === 'EADDRINUSE'
            ? new Error(`El puerto ${puerto} ya está en uso. Cerrá la otra copia de AxoFood o cambiá PORT en el archivo .env`)
            : e));
    });
}

function apagar(server) {
    server.close(() => { db.close(); process.exit(0); });   // cierra la base limpiamente (consolida el WAL)
    setTimeout(() => process.exit(0), 5000).unref();
}

if (require.main === module) {
    iniciar().then((server) => {
        const { port } = server.address();
        console.log(`AxoFood listo en http://localhost:${port}`);
        if (server.address().address !== '127.0.0.1') ipsLocales().forEach((ip) => console.log(`  Desde otro equipo o celular en la misma red: http://${ip}:${port}`));
        if (!db.get('SELECT 1 AS x FROM usuarios LIMIT 1')) console.log('Primer uso: abrí el sistema en el navegador para crear el administrador.');
        programarBackups();
        abono.iniciar();
        process.on('SIGINT', () => apagar(server));
        process.on('SIGTERM', () => apagar(server));
    }).catch((e) => { console.error(e.message); process.exit(1); });
}

module.exports = { app, iniciar };
