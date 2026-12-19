'use strict';
// Ejecuta el cocina.js real con un navegador simulado y revisa qué dibuja según el rol y la configuración.
// (El arrastre con el dedo o el mouse hay que probarlo en una tablet o PC real.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const leer = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const hace = (min) => Date.now() - min * 60000;

function elemento(id) {
    const clases = new Set();
    return {
        id, innerHTML: '', textContent: '', value: '', disabled: false, dataset: {}, handlers: {},
        style: { setProperty() {}, display: '' },
        classList: { add: (...c) => c.forEach((x) => clases.add(x)), remove: (...c) => c.forEach((x) => clases.delete(x)), contains: (c) => clases.has(c),
            toggle: (c, f) => { if (f === undefined ? !clases.has(c) : f) clases.add(c); else clases.delete(c); } },
        addEventListener(t, fn) { (this.handlers[t] ||= []).push(fn); },
        querySelector: () => ({ textContent: '' }), querySelectorAll: () => [], appendChild() {}, remove() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 100 }), cloneNode: () => elemento('clon'), closest: () => null,
    };
}

function pantalla({ rol, cfg = {}, items }) {
    const nodos = new Map();
    const document = {
        getElementById: (id) => { if (!nodos.has(id)) nodos.set(id, elemento(id)); return nodos.get(id); },
        addEventListener() {}, querySelectorAll: () => [], body: elemento('body'), documentElement: elemento('html'),
        title: '', hidden: false, createElement: () => elemento('x'), elementFromPoint: () => null, fullscreenElement: null,
    };
    const ctx = {
        document, localStorage: { getItem: () => null, setItem() {} }, navigator: {}, setInterval() {}, setTimeout, clearTimeout,
        requestAnimationFrame() {}, fetch: async () => ({ ok: true, json: async () => [] }), Date, Math, Set, Map, Array, Number, String, JSON, Object,
        window: { __COCINA_ITEMS__: items, __COCINA_CFG__: { alertaMin: 5, criticoMin: 10, ...cfg }, __USER_ROLE__: rol, innerHeight: 800, scrollBy() {} },
    };
    vm.createContext(ctx);
    vm.runInContext(leer('public', 'js', 'util.js'), ctx);
    vm.runInContext(leer('public', 'js', 'cocina.js'), ctx);
    return { col: (c) => document.getElementById(`lista-${c}`).innerHTML, cuenta: (c) => document.getElementById(`cuenta-${c}`).textContent,
        resumen: () => document.getElementById('resumen').innerHTML, escribirBusqueda: (v) => document.getElementById('buscar').handlers.input[0]({ target: { value: v } }) };
}

const it = (o) => ({ id: o.id, pedido_id: o.pedido, estado: o.estado, mesa_numero: o.mesa, numero_dia: o.numero ?? null, servicio: o.servicio || 'llevar',
    mesero_nombre: o.mesero || null, producto_nombre: o.nombre, cantidad: o.cant || 1, nota: o.nota || null, enviado_ms: o.enviado, listo_ms: o.listo || null });

const muestra = () => [
    it({ id: 1, pedido: 10, estado: 'enviado', mesa: 'Para Llevar', numero: 12, mesero: 'Caja 1', nombre: 'Hamburguesa completa', cant: 2, nota: 'sin cebolla', enviado: hace(3) }),
    it({ id: 2, pedido: 10, estado: 'enviado', mesa: 'Para Llevar', numero: 12, mesero: 'Caja 1', nombre: 'Gaseosa', enviado: hace(3) }),
    it({ id: 3, pedido: 11, estado: 'preparando', mesa: '7', mesero: 'Ana', nombre: 'Milanesa', cant: 3, enviado: hace(12) }),
    it({ id: 4, pedido: 12, estado: 'listo', mesa: '2', mesero: 'Juan', nombre: 'Ensalada', enviado: hace(9), listo: hace(2) }),
    it({ id: 5, pedido: 13, estado: 'enviado', mesa: 'Para Llevar', numero: 13, servicio: 'local', nombre: 'Pancho', enviado: hace(6) }),
];

test('cocinero: lo que ve en cada etapa', () => {
    const p = pantalla({ rol: 'cocinero', items: muestra() });

    const porPreparar = p.col('enviado');
    assert.match(porPreparar, /#012/, 'en mostrador el número de turno es el título');
    assert.match(porPreparar, /Para llevar · Caja 1/);
    assert.match(porPreparar, /En el local/, 'distingue "en el local"');
    assert.match(porPreparar, /<span class="k-cant">2<\/span>/);
    assert.match(porPreparar, /class="k-nota">sin cebolla/, 'la observación va resaltada');
    assert.match(porPreparar, /data-mover="preparando"[^>]*>.*Empezar a preparar/s);
    assert.match(porPreparar, /data-drag="1"/);
    assert.match(porPreparar, /data-rechazar="1"/, 'cocina puede rechazar un producto');
    assert.equal(p.cuenta('enviado'), '2');

    const preparando = p.col('preparando');
    assert.match(preparando, /Mesa 7/);
    assert.match(preparando, /Atiende Ana/);
    assert.match(preparando, /data-mover="listo"[^>]*>.*Marcar listo/s);

    const listos = p.col('listo');
    assert.match(listos, /k-tile/);
    assert.match(listos, /Mesa 2/);
    assert.match(listos, /Esperando hace/);
    assert.match(listos, /1× Ensalada/, 'el resumen dice qué retirar');
    assert.ok(!listos.includes('data-mover="servido"'), 'la cocina no entrega');
});

test('semáforo: verde, ámbar y rojo según los minutos de espera', () => {
    const p = pantalla({ rol: 'cocinero', items: muestra() });
    assert.match(p.col('enviado'), /class="k-card ok"[^>]*data-pedido="10"/, '3 min: verde');
    assert.match(p.col('enviado'), /class="k-card warn"[^>]*data-pedido="13"/, '6 min: ámbar');
    assert.match(p.col('preparando'), /class="k-card crit"/, '12 min: rojo');
    assert.match(p.resumen(), /3 pedidos por hacer/);
    assert.match(p.resumen(), /1 demorado/);

    const estricto = pantalla({ rol: 'cocinero', cfg: { alertaMin: 2, criticoMin: 4 }, items: muestra() });
    assert.match(estricto.col('enviado'), /class="k-card warn"[^>]*data-pedido="10"/, 'con ámbar a los 2 min, 3 min ya es ámbar');
    assert.match(estricto.col('enviado'), /class="k-card crit"[^>]*data-pedido="13"/);
});

test('cajero con la cocina usando la pantalla: solo entrega', () => {
    const p = pantalla({ rol: 'cajero', cfg: { sinPantalla: false }, items: muestra() });
    assert.ok(!p.col('enviado').includes('data-mover'), 'sin botones de cocina');
    assert.match(p.col('enviado'), /data-drag="0"/, 'no se arrastra lo que no puede mover');
    assert.ok(!p.col('enviado').includes('data-rechazar'));
    assert.match(p.col('listo'), /data-mover="servido"[^>]*>.*Entregado/s);
    assert.match(p.col('listo'), /data-drag="1"/, 'puede arrastrar un listo hasta "Entregado"');
});

test('"La cocina no usa la pantalla": el cajero mueve todo', () => {
    const p = pantalla({ rol: 'cajero', cfg: { sinPantalla: true }, items: muestra() });
    assert.match(p.col('enviado'), /data-mover="preparando"/);
    assert.match(p.col('enviado'), /data-drag="1"/);
    assert.match(p.col('preparando'), /data-mover="listo"/);
    assert.match(p.col('listo'), /data-mover="servido"/);
    const mesero = pantalla({ rol: 'mesero', cfg: { sinPantalla: true }, items: muestra() });
    assert.match(mesero.col('enviado'), /data-mover="preparando"/);
});

test('sin la etapa "Preparando": pasa directo a listo', () => {
    const p = pantalla({ rol: 'cocinero', cfg: { saltearPreparando: true }, items: muestra() });
    assert.match(p.col('enviado'), /data-mover="listo"[^>]*>.*Marcar listo/s);
    assert.ok(!p.col('enviado').includes('Empezar a preparar'));
    assert.match(p.col('enviado'), /Mesa 7/, 'lo que estaba "preparando" se ve en "Por preparar"');
    assert.match(p.col('enviado'), /data-desde="preparando"/, 'y se mueve desde su etapa real');
    assert.equal(p.cuenta('preparando'), '0');
});

test('búsqueda: filtra por número, mesa, producto o mesero', () => {
    const p = pantalla({ rol: 'cocinero', items: muestra() });
    p.escribirBusqueda('ana');
    assert.match(p.col('preparando'), /Mesa 7/);
    assert.ok(p.col('enviado').includes('Sin pedidos'));
    p.escribirBusqueda('pancho');
    assert.match(p.col('enviado'), /#013/);
    assert.ok(!p.col('enviado').includes('#012'));
    p.escribirBusqueda('');
    assert.match(p.col('enviado'), /#012/);
});

test('seguridad: los textos de la base se muestran escapados', () => {
    const malo = it({ id: 9, pedido: 20, estado: 'enviado', mesa: 'Para Llevar', numero: 1, mesero: '<b>x</b>', nombre: '<img src=x onerror=alert(1)>', nota: '"><script>alert(2)</script>', enviado: hace(1) });
    const html = pantalla({ rol: 'administrador', items: [malo] }).col('enviado');
    assert.ok(!/<img src=x/.test(html) && !/<script>/.test(html) && !html.includes('<b>x</b>'));
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('el más viejo va primero', () => {
    const items = [
        it({ id: 1, pedido: 1, estado: 'enviado', mesa: 'Para Llevar', numero: 1, nombre: 'A', enviado: hace(1) }),
        it({ id: 2, pedido: 2, estado: 'enviado', mesa: 'Para Llevar', numero: 2, nombre: 'B', enviado: hace(8) }),
    ];
    const html = pantalla({ rol: 'cocinero', items }).col('enviado');
    assert.ok(html.indexOf('#002') < html.indexOf('#001'));
});
