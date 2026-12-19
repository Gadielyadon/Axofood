'use strict';
// Imprimir un ticket no debe abrir otra pestaña: se imprime en un marco invisible de la misma pantalla.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const raiz = path.join(__dirname, '..');

function entorno() {
    const marco = { estilo: '', style: {}, atributos: {}, quitado: false, contentWindow: { id: 'marco' }, src: '',
        setAttribute(k, v) { this.atributos[k] = v; }, remove() { this.quitado = true; } };
    const escuchas = new Map();
    const ctx = {
        Promise, setTimeout, clearTimeout,
        document: { createElement: (tag) => { assert.equal(tag, 'iframe'); return marco; }, body: { agregado: null, appendChild(n) { this.agregado = n; } } },
        window: { addEventListener: (t, f) => escuchas.set(t, f), removeEventListener: (t, f) => { if (escuchas.get(t) === f) escuchas.delete(t); } },
    };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(raiz, 'public', 'js', 'util.js'), 'utf8'), ctx);
    return { ctx, marco, escuchas };
}

test('imprimirOculto: carga el ticket en un marco invisible y lo quita cuando termina de imprimir', async () => {
    const { ctx, marco, escuchas } = entorno();
    let resuelta = false;
    const promesa = ctx.imprimirOculto('/mesas/pedidos/5/tickets?cliente=1&cocina=0&auto_print=1').then(() => { resuelta = true; });

    assert.equal(marco.src, '/mesas/pedidos/5/tickets?cliente=1&cocina=0&auto_print=1');
    assert.equal(ctx.document.body.agregado, marco, 'se agrega a esta misma página (no hay window.open)');
    assert.match(marco.style.cssText, /width:1px;height:1px/, 'es invisible');
    assert.equal(marco.atributos['aria-hidden'], 'true');

    // Un mensaje de otro lugar no lo cierra
    escuchas.get('message')({ source: { id: 'otro' }, data: { axoImpreso: true } });
    await new Promise((r) => setImmediate(r));
    assert.equal(resuelta, false);
    assert.equal(marco.quitado, false);

    // Cuando el ticket avisa que terminó (o se canceló), se quita
    escuchas.get('message')({ source: marco.contentWindow, data: { axoImpreso: true } });
    await promesa;
    assert.equal(resuelta, true);
    assert.equal(marco.quitado, true);
    assert.equal(escuchas.has('message'), false, 'no queda escuchando');
});

test('ninguna pantalla abre pestañas nuevas para imprimir', () => {
    for (const f of fs.readdirSync(path.join(raiz, 'public', 'js')).filter((n) => n.endsWith('.js'))) {
        assert.ok(!/window\.open\(/.test(fs.readFileSync(path.join(raiz, 'public', 'js', f), 'utf8')), `${f} usa window.open`);
    }
});
