'use strict';
const bcrypt = require('bcryptjs');
const db = require('../db');
const limitador = require('../middleware/limitador');
const { registrar } = require('../lib/registro');
const { Router, HttpError } = require('../lib/http');

const router = Router();
const { MIN_PASSWORD, MODOS } = require('../lib/reglas');
const config = require('../lib/config');

// Hash de relleno: se compara igual aunque el usuario no exista (así no se puede adivinar qué usuarios hay por el tiempo de respuesta)
let hashRelleno;
const relleno = () => (hashRelleno ||= bcrypt.hashSync('relleno-axofood', 10));

const hayUsuarios = () => db.get('SELECT 1 AS x FROM usuarios LIMIT 1') !== undefined;
const permisos = require('../lib/permisos');
const destinoDe = (user) => permisos.inicio(user);   // lo primero que puede usar (el administrador, el Resumen)

const guardarSesion = (req) => new Promise((ok, fail) => req.session.save((e) => (e ? fail(e) : ok())));
const regenerar = (req) => new Promise((ok, fail) => req.session.regenerate((e) => (e ? fail(e) : ok())));

router.get('/login', (req, res) => {
    if (req.session.user) return res.redirect(destinoDe(req.session.user));
    if (!hayUsuarios()) return res.redirect('/setup');
    res.render('login', { error: null });
});

router.post('/login', async (req, res) => {
    const usuario = String(req.body.usuario || '').trim();
    const password = String(req.body.password || '');
    if (!usuario || !password) return res.status(400).render('login', { usuario, error: 'Usuario y contraseña son requeridos.' });

    if (limitador.bloqueado(req.ip, usuario)) {
        registrar('sistema', 'login_bloqueado', `Demasiados intentos con el usuario "${usuario.slice(0, 50)}" desde ${req.ip}`);
        return res.status(429).render('login', { usuario, error: 'Demasiados intentos fallidos. Esperá unos minutos e intentá de nuevo.' });
    }

    const u = db.get('SELECT id, usuario, nombre, password_hash, rol, activo, permisos FROM usuarios WHERE usuario = ?', usuario);
    const ok = await bcrypt.compare(password, u ? u.password_hash : relleno());
    if (!u || !u.activo || !ok) {
        limitador.fallo(req.ip, usuario);
        return res.status(401).render('login', { usuario, error: 'Usuario o contraseña incorrectos.' });
    }

    limitador.exito(req.ip, usuario);
    await regenerar(req);   // sesión nueva en cada login (evita fijación de sesión)
    req.session.user = { id: u.id, usuario: u.usuario, nombre: u.nombre || '', rol: u.rol, permisos: permisos.leer(u.permisos) };
    db.run('UPDATE usuarios SET last_login = ahora() WHERE id = ?', u.id);
    await guardarSesion(req);
    res.redirect(destinoDe(req.session.user));
});

router.post('/logout', (req, res) => {
    req.session.destroy(() => res.redirect('/login'));
});

// Alta del primer administrador: solo existe mientras no haya ningún usuario.
router.get('/setup', (req, res) => {
    if (hayUsuarios()) return res.redirect('/login');
    res.render('setup', { error: null, modo: config.get().modo_trabajo });
});

router.post('/setup', async (req, res) => {
    if (hayUsuarios()) return res.redirect('/login');
    const usuario = String(req.body.usuario || '').trim();
    const nombre = String(req.body.nombre || '').trim();
    const { password = '', password2 = '' } = req.body;
    const modo = MODOS.includes(req.body.modo_trabajo) ? req.body.modo_trabajo : 'salon';
    const falla = (msg) => res.status(400).render('setup', { error: msg, modo });

    if (usuario.length < 3 || usuario.length > 50) return falla('El usuario debe tener entre 3 y 50 caracteres.');
    if (String(password).length < MIN_PASSWORD) return falla(`La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.`);
    if (password !== password2) return falla('Las contraseñas no coinciden.');

    const hash = await bcrypt.hash(String(password), 10);
    db.tx(() => {
        if (hayUsuarios()) throw new HttpError(409, 'Ya existe un usuario');
        db.run(`INSERT INTO usuarios (usuario, nombre, password_hash, rol) VALUES (?, ?, ?, 'administrador')`, usuario, nombre || null, hash);
    });
    const negocio = String(req.body.nombre_negocio || '').trim().slice(0, 100);
    config.guardar({ modo_trabajo: modo, mod_mesas: modo === 'mostrador' ? 0 : 1, ...(negocio ? { nombre_negocio: negocio } : {}) });
    res.redirect('/login');
});

module.exports = router;
