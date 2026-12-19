'use strict';
// Al instalar se elige cómo trabaja el local (salón o mostrador).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'axofood-setup-'));
process.env.SESSION_SECRET = 'x';
const { iniciar } = require('../server');
const db = require('../db');

test('setup con modo mostrador', async () => {
    const server = await iniciar(0);
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        const pagina = await (await fetch(`${base}/setup`)).text();
        assert.match(pagina, /name="modo_trabajo" value="salon" checked/);
        assert.match(pagina, /<b>Mostrador<\/b>/);

        const r = await fetch(`${base}/setup`, {
            method: 'POST', redirect: 'manual',
            body: new URLSearchParams({ usuario: 'dueno', password: 'clave-1234', password2: 'clave-1234', modo_trabajo: 'mostrador', nombre_negocio: 'Panchería 26' }),
        });
        assert.equal(r.status, 302);
        assert.equal(db.get('SELECT modo_trabajo AS m FROM configuracion').m, 'mostrador');
        assert.equal(db.get('SELECT nombre_negocio AS n FROM configuracion').n, 'Panchería 26');
        assert.equal(db.get('SELECT rol FROM usuarios').rol, 'administrador');
    } finally {
        server.close();
        db.close();
    }
});
