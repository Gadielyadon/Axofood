'use strict';
const db = require('../db');
const { requireRole, requirePermiso } = require('../middleware/auth');
const { registrar } = require('../lib/registro');
const { Router, HttpError, entero, texto, esReferenciado } = require('../lib/http');

const router = Router();
const admin = requireRole('administrador');

function datos(body) {
    return {
        nombre: texto(body.nombre, 'El nombre', { max: 100, requerido: true }),
        direccion: texto(body.direccion, 'La dirección', { max: 200 }),
        telefono: texto(body.telefono, 'El teléfono', { max: 30 }),
    };
}

router.get('/', requirePermiso('clientes'), (req, res) => {
    res.render('clientes', { clientes: db.all('SELECT * FROM clientes ORDER BY nombre') });
});

router.get('/buscar', (req, res) => {
    const q = `%${String(req.query.q || '').trim()}%`;
    res.json(db.all('SELECT id, nombre, direccion, telefono FROM clientes WHERE nombre LIKE ? OR telefono LIKE ? ORDER BY nombre LIMIT 10', q, q));
});

router.get('/:id(\\d+)', (req, res) => {
    const c = db.get('SELECT id, nombre, direccion, telefono FROM clientes WHERE id = ?', entero(req.params.id));
    if (!c) throw new HttpError(404, 'Cliente no encontrado');
    res.json(c);
});

// Alta (solo administrador; los meseros usan "Consumidor Final" o un cliente existente)
router.post('/', requirePermiso('clientes'), (req, res) => {
    const d = datos(req.body);
    const r = db.run('INSERT INTO clientes (nombre, direccion, telefono) VALUES (?, ?, ?)', d.nombre, d.direccion, d.telefono);
    res.status(201).json({ id: r.lastInsertRowid, message: 'Cliente creado exitosamente' });
});

router.put('/:id(\\d+)', requirePermiso('clientes'), (req, res) => {
    const id = entero(req.params.id);
    const d = datos(req.body);
    const actual = db.get('SELECT sistema FROM clientes WHERE id = ?', id);
    if (!actual) throw new HttpError(404, 'Cliente no encontrado');
    if (actual.sistema) throw new HttpError(400, '"Consumidor Final" es un cliente del sistema y no se puede modificar');
    db.run('UPDATE clientes SET nombre = ?, direccion = ?, telefono = ? WHERE id = ?', d.nombre, d.direccion, d.telefono, id);
    res.json({ message: 'Cliente actualizado exitosamente' });
});

router.delete('/:id(\\d+)', admin, (req, res) => {
    const id = entero(req.params.id);
    const actual = db.get('SELECT sistema FROM clientes WHERE id = ?', id);
    if (!actual) throw new HttpError(404, 'Cliente no encontrado');
    if (actual.sistema) throw new HttpError(400, '"Consumidor Final" es un cliente del sistema y no se puede eliminar');
    const antes = db.get('SELECT nombre FROM clientes WHERE id = ?', id);
    try {
        db.run('DELETE FROM clientes WHERE id = ?', id);
        registrar(req, 'cliente_eliminado', antes?.nombre, 'cliente', id);
    } catch (e) {
        if (esReferenciado(e)) throw new HttpError(409, 'No se puede eliminar el cliente porque tiene ventas o pedidos asociados');
        throw e;
    }
    res.json({ message: 'Cliente eliminado exitosamente' });
});

module.exports = router;
