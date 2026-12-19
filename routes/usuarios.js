'use strict';
const bcrypt = require('bcryptjs');
const db = require('../db');
const { revocarSesiones } = require('../lib/sesiones');
const { registrar } = require('../lib/registro');
const { Router, HttpError, entero, texto, esUnico } = require('../lib/http');
const config = require('../lib/config');
const { MIN_PASSWORD, ROLES, ROLES_POR_MODO } = require('../lib/reglas');

const router = Router();
const COLUMNAS = 'id, usuario, nombre, rol, activo, last_login, created_at';

const listar = () => db.all(`SELECT ${COLUMNAS} FROM usuarios ORDER BY created_at DESC, id DESC`);

function datos(body) {
    const usuario = texto(body.usuario, 'usuario', { max: 50, requerido: true });
    if (usuario.length < 3) throw new HttpError(400, 'El usuario debe tener al menos 3 caracteres');
    const rol = String(body.rol || '').trim().toLowerCase();
    if (!ROLES.includes(rol)) throw new HttpError(400, 'rol inválido');
    return { usuario, nombre: texto(body.nombre, 'nombre', { max: 100 }), rol, activo: Number(body.activo ?? 1) ? 1 : 0 };
}

function passwordValida(valor) {
    const p = String(valor || '');
    if (p.length < MIN_PASSWORD) throw new HttpError(400, `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres`);
    return p;
}

const adminsActivosSalvo = (id) => db.get(`SELECT COUNT(*) AS n FROM usuarios WHERE rol = 'administrador' AND activo = 1 AND id <> ?`, id).n;

// En el alta se ofrecen los roles del modo de trabajo; si hay usuarios con otro rol, se conserva ese rol en la lista.
router.get('/', (req, res) => {
    const usuarios = listar();
    const roles = [...new Set([...ROLES_POR_MODO[config.get().modo_trabajo], ...usuarios.map((u) => u.rol)])];
    res.render('usuarios', { usuarios, roles });
});
router.get('/listar', (req, res) => res.json(listar()));

router.post('/', async (req, res) => {
    const d = datos(req.body);
    const hash = await bcrypt.hash(passwordValida(req.body.password), 10);
    try {
        const r = db.run('INSERT INTO usuarios (usuario, nombre, password_hash, rol, activo) VALUES (?, ?, ?, ?, ?)', d.usuario, d.nombre, hash, d.rol, d.activo);
        registrar(req, 'usuario_creado', `${d.usuario} (${d.rol})`, 'usuario', r.lastInsertRowid);
        res.status(201).json({ id: r.lastInsertRowid });
    } catch (e) {
        if (esUnico(e)) throw new HttpError(409, 'Ese usuario ya existe');
        throw e;
    }
});

router.put('/:id(\\d+)', (req, res) => {
    const id = entero(req.params.id);
    const d = datos(req.body);
    const antes = db.get('SELECT usuario, rol, activo FROM usuarios WHERE id = ?', id);
    try {
        db.tx(() => {
            const actual = db.get('SELECT rol, activo FROM usuarios WHERE id = ?', id);
            if (!actual) throw new HttpError(404, 'Usuario no encontrado');
            const eraAdmin = actual.rol === 'administrador' && actual.activo === 1;
            if (eraAdmin && !(d.rol === 'administrador' && d.activo === 1) && adminsActivosSalvo(id) === 0) {
                throw new HttpError(400, 'Debe existir al menos un administrador activo');
            }
            db.run('UPDATE usuarios SET usuario = ?, nombre = ?, rol = ?, activo = ? WHERE id = ?', d.usuario, d.nombre, d.rol, d.activo, id);
        });
    } catch (e) {
        if (esUnico(e)) throw new HttpError(409, 'Ese usuario ya existe');
        throw e;
    }
    revocarSesiones(id);   // el cambio de rol/estado rige de inmediato
    const cambios = [];
    if (antes.rol !== d.rol) cambios.push(`rol ${antes.rol} → ${d.rol}`);
    if (antes.activo !== d.activo) cambios.push(d.activo ? 'activado' : 'desactivado');
    if (antes.usuario !== d.usuario) cambios.push(`nombre de usuario ${antes.usuario} → ${d.usuario}`);
    registrar(req, 'usuario_modificado', `${d.usuario}${cambios.length ? `: ${cambios.join(', ')}` : ''}`, 'usuario', id);
    res.json({ message: 'Usuario actualizado' });
});

router.put('/:id(\\d+)/password', async (req, res) => {
    const id = entero(req.params.id);
    const hash = await bcrypt.hash(passwordValida(req.body.password), 10);
    const r = db.run('UPDATE usuarios SET password_hash = ? WHERE id = ?', hash, id);
    if (!r.changes) throw new HttpError(404, 'Usuario no encontrado');
    registrar(req, 'clave_cambiada', db.get('SELECT usuario FROM usuarios WHERE id = ?', id).usuario, 'usuario', id);
    if (id !== req.session.user.id) revocarSesiones(id);   // la sesión del que cambia la clave se mantiene
    res.json({ message: 'Contraseña actualizada' });
});

router.delete('/:id(\\d+)', (req, res) => {
    const id = entero(req.params.id);
    if (id === req.session.user.id) throw new HttpError(400, 'No podés eliminar tu propio usuario');
    const nombre = db.get('SELECT usuario FROM usuarios WHERE id = ?', id)?.usuario;
    db.tx(() => {
        const u = db.get('SELECT rol, activo FROM usuarios WHERE id = ?', id);
        if (!u) throw new HttpError(404, 'Usuario no encontrado');
        if (u.rol === 'administrador' && u.activo === 1 && adminsActivosSalvo(id) === 0) {
            throw new HttpError(400, 'No podés eliminar el último administrador activo');
        }
        db.run('DELETE FROM usuarios WHERE id = ?', id);
    });
    revocarSesiones(id);
    registrar(req, 'usuario_eliminado', nombre, 'usuario', id);
    res.json({ message: 'Usuario eliminado' });
});

module.exports = router;
