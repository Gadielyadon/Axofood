'use strict';
// Registro de acciones (solo administrador): quién hizo qué y cuándo. Solo se consulta; no se puede editar ni borrar.
const db = require('../db');
const { Router, esFecha } = require('../lib/http');

const router = Router();
const POR_PAGINA = 50;

router.get('/', (req, res) => res.render('registro'));

router.get('/datos', (req, res) => {
    const where = [];
    const params = [];
    const { desde, hasta, usuario, accion } = req.query;
    if (esFecha(desde)) { where.push('fecha >= ?'); params.push(desde); }
    if (esFecha(hasta)) { where.push("fecha < date(?, '+1 day')"); params.push(hasta); }
    if (usuario) { where.push('usuario = ?'); params.push(String(usuario)); }
    if (accion) { where.push('accion = ?'); params.push(String(accion)); }
    const q = String(req.query.q || '').trim();
    if (q) { where.push('detalle LIKE ?'); params.push(`%${q}%`); }
    const cond = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const pagina = Math.max(1, Math.floor(Number(req.query.pagina)) || 1);
    const total = db.get(`SELECT COUNT(*) AS n FROM registro ${cond}`, ...params).n;
    const filas = db.all(`SELECT id, fecha, usuario, accion, entidad, entidad_id, detalle FROM registro ${cond} ORDER BY id DESC LIMIT ? OFFSET ?`, ...params, POR_PAGINA, (pagina - 1) * POR_PAGINA);
    res.json({
        filas, total, pagina, paginas: Math.max(1, Math.ceil(total / POR_PAGINA)),
        usuarios: db.all('SELECT DISTINCT usuario AS nombre FROM registro WHERE usuario IS NOT NULL ORDER BY 1').map((r) => r.nombre),
        acciones: db.all('SELECT DISTINCT accion FROM registro ORDER BY 1').map((r) => r.accion),
    });
});

module.exports = router;
