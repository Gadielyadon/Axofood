'use strict';
// Una base creada con la versión anterior (sin modo de trabajo, sin turnos y sin rol cajero)
// debe actualizarse sola al iniciar, conservando usuarios, configuración y pedidos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'axofood-migracion-'));

test('actualización desde la versión anterior sin perder datos', () => {
    const vieja = new Database(path.join(process.env.DATA_DIR, 'axofood.db'));
    vieja.exec(`
        CREATE TABLE usuarios (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            usuario TEXT NOT NULL UNIQUE COLLATE NOCASE,
            nombre TEXT,
            password_hash TEXT NOT NULL,
            rol TEXT NOT NULL DEFAULT 'mesero' CHECK (rol IN ('administrador','mesero','cocinero')),
            activo INTEGER NOT NULL DEFAULT 1,
            last_login TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE configuracion (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            nombre_negocio TEXT NOT NULL DEFAULT 'Mi Negocio',
            direccion TEXT, telefono TEXT, nit TEXT, pie_pagina TEXT,
            ancho_papel INTEGER NOT NULL DEFAULT 80, font_size INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE mesas (id INTEGER PRIMARY KEY AUTOINCREMENT, numero TEXT NOT NULL UNIQUE, descripcion TEXT, estado TEXT NOT NULL DEFAULT 'libre',
            sistema INTEGER NOT NULL DEFAULT 0, pos_x INTEGER, pos_y INTEGER, forma TEXT NOT NULL DEFAULT 'cuadrada', ancho INTEGER NOT NULL DEFAULT 90, alto INTEGER NOT NULL DEFAULT 90, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE pedidos (id INTEGER PRIMARY KEY AUTOINCREMENT, mesa_id INTEGER NOT NULL REFERENCES mesas(id), cliente_id INTEGER,
            mesero_nombre TEXT, estado TEXT NOT NULL DEFAULT 'abierto', total REAL NOT NULL DEFAULT 0, notas TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
        INSERT INTO usuarios (usuario, nombre, password_hash, rol) VALUES ('dueño', 'Dueño', 'hash-1', 'administrador'), ('ana', 'Ana', 'hash-2', 'mesero');
        INSERT INTO configuracion (id, nombre_negocio, direccion) VALUES (1, 'Parrilla Don Pepe', 'Calle 1');
        INSERT INTO mesas (numero, sistema) VALUES ('1', 0);
        INSERT INTO pedidos (mesa_id, mesero_nombre, total) VALUES (1, 'Ana', 500);
    `);
    vieja.close();

    const db = require('../db');   // al cargarse, actualiza la estructura
    const columnas = (t) => db.all(`PRAGMA table_info(${t})`).map((c) => c.name);

    assert.ok(columnas('configuracion').includes('modo_trabajo'));
    assert.ok(columnas('configuracion').includes('ticket_cliente'));
    assert.ok(columnas('configuracion').includes('ticket_cocina'));
    assert.ok(columnas('pedidos').includes('numero_dia'));

    // Datos conservados
    assert.deepEqual(db.all('SELECT usuario, rol, password_hash FROM usuarios ORDER BY id').map((u) => [u.usuario, u.rol, u.password_hash]),
        [['dueño', 'administrador', 'hash-1'], ['ana', 'mesero', 'hash-2']]);
    const cfg = db.get('SELECT nombre_negocio, direccion, modo_trabajo, ticket_cliente, ticket_cocina FROM configuracion');
    assert.deepEqual({ ...cfg }, { nombre_negocio: 'Parrilla Don Pepe', direccion: 'Calle 1', modo_trabajo: 'salon', ticket_cliente: 1, ticket_cocina: 1 });
    assert.equal(db.get('SELECT total FROM pedidos').total, 500);

    // Ahora admite el rol cajero y los usuarios existentes siguen pudiendo crearse/editarse
    db.run(`INSERT INTO usuarios (usuario, nombre, password_hash, rol) VALUES ('caja', 'Caja', 'h', 'cajero')`);
    assert.equal(db.get(`SELECT COUNT(*) AS n FROM usuarios`).n, 3);
    assert.throws(() => db.run(`INSERT INTO usuarios (usuario, password_hash, rol) VALUES ('x', 'h', 'inventado')`));
    assert.equal(db.run(`INSERT INTO usuarios (usuario, password_hash) VALUES ('nuevo', 'h')`).lastInsertRowid, 4, 'los ids siguen contando');

    db.close();
});
