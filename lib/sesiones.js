'use strict';
// Sesiones guardadas en SQLite: sobreviven reinicios y se pueden revocar al instante
// (por ejemplo al desactivar un usuario o cambiarle la clave).
const session = require('express-session');
const db = require('../db');

const TOUCH_CADA_MS = 5 * 60 * 1000;

class SqliteStore extends session.Store {
    constructor() {
        super();
        this.ultimoToque = new Map();
        const t = setInterval(() => this.limpiar(), 15 * 60 * 1000);
        t.unref();
        this.limpiar();
    }

    limpiar() {
        db.raw.prepare('DELETE FROM sesiones WHERE expira < ?').run(Date.now());
        this.ultimoToque.clear();
    }

    static expira(sess) {
        return sess?.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 12 * 3600 * 1000;
    }

    get(sid, cb) {
        try {
            const r = db.raw.prepare('SELECT datos, expira FROM sesiones WHERE sid = ?').get(sid);
            if (!r) return cb(null, null);
            if (r.expira < Date.now()) { this.destroy(sid, () => {}); return cb(null, null); }
            cb(null, JSON.parse(r.datos));
        } catch (e) { cb(e); }
    }

    set(sid, sess, cb) {
        try {
            db.raw.prepare('INSERT OR REPLACE INTO sesiones (sid, expira, usuario_id, datos) VALUES (?, ?, ?, ?)')
                .run(sid, SqliteStore.expira(sess), sess.user?.id ?? null, JSON.stringify(sess));
            cb && cb(null);
        } catch (e) { cb && cb(e); }
    }

    // Renueva el vencimiento, pero como máximo una vez cada 5 minutos por sesión (evita escribir en cada pedido)
    touch(sid, sess, cb) {
        const ahora = Date.now();
        if ((this.ultimoToque.get(sid) || 0) + TOUCH_CADA_MS > ahora) return cb && cb(null);
        this.ultimoToque.set(sid, ahora);
        try {
            db.raw.prepare('UPDATE sesiones SET expira = ? WHERE sid = ?').run(SqliteStore.expira(sess), sid);
            cb && cb(null);
        } catch (e) { cb && cb(e); }
    }

    destroy(sid, cb) {
        try { db.raw.prepare('DELETE FROM sesiones WHERE sid = ?').run(sid); cb && cb(null); } catch (e) { cb && cb(e); }
    }
}

// Cierra todas las sesiones de un usuario (desactivado, borrado, cambio de rol o de clave)
function revocarSesiones(usuarioId) {
    db.raw.prepare('DELETE FROM sesiones WHERE usuario_id = ?').run(usuarioId);
}

module.exports = { SqliteStore, revocarSesiones };
