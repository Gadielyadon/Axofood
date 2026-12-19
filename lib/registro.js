'use strict';
// Registro de acciones importantes: quién hizo qué y cuándo (se ve en Registro, solo administrador).
const db = require('../db');

// "req" puede ser el pedido HTTP, un texto (ej.: 'sistema' en los scripts) o nada.
const quien = (req) => (typeof req === 'string' ? req : req?.session?.user ? (req.session.user.nombre || req.session.user.usuario) : 'sistema');

function registrar(req, accion, detalle = null, entidad = null, entidadId = null) {
    db.run('INSERT INTO registro (usuario, accion, entidad, entidad_id, detalle) VALUES (?, ?, ?, ?, ?)',
        quien(req), accion, entidad, entidadId, detalle == null ? null : String(detalle).slice(0, 500));
}

module.exports = { registrar };
