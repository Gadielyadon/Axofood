'use strict';
// Borra VENTAS, PEDIDOS y TURNOS DE CAJA de prueba. Nunca toca productos, categorías, clientes,
// usuarios, mesas, medios de pago ni configuración.
//
//   npm run limpiar-pruebas -- --desde 2026-12-27 --hasta 2026-12-28            → solo muestra qué se borraría
//   npm run limpiar-pruebas -- --desde 2026-12-27 --hasta 2026-12-28 --si       → copia de seguridad y borra
//   --hasta también puede llevar hora: --hasta "2026-12-28 20:00" (borra hasta esa hora, sin incluirla).
//   Agregar --cocina para borrar también los pedidos que siguen sin cobrar (mesas ocupadas, cocina), de cualquier día.
//   Sin --desde/--hasta borra TODAS las ventas (para un sistema recién instalado) y los números vuelven a 1.
//
// El día "hasta" incluye la madrugada siguiente hasta las 6 (turno de noche).
// Lo que esas ventas descontaron del stock se devuelve. Conviene hacerlo con el local cerrado.
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { dataDir } = require('../lib/paths');
const { registrar } = require('../lib/registro');

const args = process.argv.slice(2);
const valor = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const confirmado = args.includes('--si');
const conCocina = args.includes('--cocina');
const desde = valor('--desde'), hasta = valor('--hasta');
const FECHA = /^\d{4}-\d{2}-\d{2}$/, CON_HORA = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

if ((desde || hasta) && !(FECHA.test(desde || '') && (FECHA.test(hasta || '') || CON_HORA.test(hasta || '')) && desde <= hasta)) {
    console.log('Las fechas van así: --desde 2026-12-27 --hasta 2026-12-28 (año-mes-día, "desde" antes que "hasta"). Con hora: --hasta "2026-12-28 20:00"');
    process.exit(1);
}
const porFecha = !!desde;
const ini = porFecha ? `${desde} 00:00:00` : '0000-01-01 00:00:00';
const conHora = porFecha && CON_HORA.test(hasta);
const fin = !porFecha ? '9999-12-31 23:59:59' : conHora ? `${hasta}:00` : db.get(`SELECT datetime(?, '+1 day', '+6 hours') AS f`, `${hasta} 00:00:00`).f;

// ---- Qué se borra ----
const ids = (sql, ...p) => db.all(sql, ...p).map((r) => r.id);
const cajas = new Set(ids('SELECT id FROM cajas WHERE abierta_at >= ? AND abierta_at < ?', ini, fin));
const facturas = new Set(ids('SELECT id FROM facturas WHERE fecha >= ? AND fecha < ?', ini, fin));
if (cajas.size) ids(`SELECT id FROM facturas WHERE caja_id IN (${[...cajas].join(',')})`).forEach((i) => facturas.add(i));
const pedidos = new Set(ids('SELECT id FROM pedidos WHERE created_at >= ? AND created_at < ?', ini, fin));
if (conCocina) ids("SELECT id FROM pedidos WHERE estado = 'abierto'").forEach((i) => pedidos.add(i));
if (facturas.size) db.all(`SELECT pedido_id FROM facturas WHERE id IN (${[...facturas].join(',')}) AND pedido_id IS NOT NULL`).forEach((r) => pedidos.add(r.pedido_id));
// Un pedido que tiene una venta de otro día no se toca (esa venta se queda)
if (pedidos.size) db.all(`SELECT pedido_id FROM facturas WHERE pedido_id IN (${[...pedidos].join(',')})`).forEach((r) => {
    const f = db.get('SELECT id FROM facturas WHERE pedido_id = ?', r.pedido_id);
    if (!facturas.has(f.id)) pedidos.delete(r.pedido_id);
});

const lista = (s) => [...s].join(',') || '0';
const F = lista(facturas), P = lista(pedidos), C = lista(cajas);
const total = db.get(`SELECT COALESCE(SUM(total), 0) AS t FROM facturas WHERE id IN (${F})`).t;
const stock = db.all(`SELECT p.nombre, -SUM(m.cantidad) AS vuelve FROM stock_movimientos m JOIN productos p ON p.id = m.producto_id
                      WHERE m.factura_id IN (${F}) GROUP BY m.producto_id HAVING vuelve <> 0 ORDER BY p.nombre`);
const plata = (n) => '$' + Math.round(n).toLocaleString('es-AR');

console.log(!porFecha ? 'TODAS las fechas:' : conHora ? `Desde el ${desde} hasta el ${hasta} (sin incluir esa hora):` : `Desde el ${desde} hasta el ${hasta} (incluye la madrugada del día siguiente hasta las 6):`);
console.log(`  ${String(facturas.size).padStart(5)}  ventas (${plata(total)})`);
console.log(`  ${String(pedidos.size).padStart(5)}  pedidos${conCocina ? ' (incluye los que siguen sin cobrar, de cualquier día)' : ''}`);
console.log(`  ${String(cajas.size).padStart(5)}  turnos de caja`);
if (stock.length) console.log(`  Vuelve al stock: ${stock.map((s) => `${s.nombre} +${s.vuelve}`).join(', ')}`);
const abiertos = db.get("SELECT COUNT(*) AS n FROM pedidos WHERE estado = 'abierto'").n - db.get(`SELECT COUNT(*) AS n FROM pedidos WHERE estado = 'abierto' AND id IN (${P})`).n;
if (abiertos) console.log(`  Quedan ${abiertos} pedidos sin cobrar de otros días (agregá --cocina para borrarlos también).`);
console.log(`Se conservan: ${db.get('SELECT COUNT(*) AS n FROM productos').n} productos, usuarios, clientes, mesas y configuración.`);

if (!confirmado) {
    console.log(`\nNo se borró nada. Para borrar de verdad, repetí lo mismo agregando  --si`);
    db.close();
    process.exit(0);
}
if (!facturas.size && !pedidos.size && !cajas.size) { console.log('\nNo hay nada para borrar.'); db.close(); process.exit(0); }

// Copia previa (no se borra sola: tiene otro nombre que las copias diarias)
const carpeta = path.join(dataDir, 'backups');
fs.mkdirSync(carpeta, { recursive: true });
const copia = path.join(carpeta, `axofood-antes-de-limpiar-${db.ahoraLocal().replace(/[: ]/g, '-')}.db`);
db.raw.prepare('VACUUM INTO ?').run(copia);

db.tx(() => {
    // Stock: se devuelve lo que descontaron esas ventas (y se borra ese movimiento)
    db.run(`UPDATE productos SET stock = stock - (SELECT SUM(cantidad) FROM stock_movimientos m WHERE m.factura_id IN (${F}) AND m.producto_id = productos.id)
            WHERE id IN (SELECT producto_id FROM stock_movimientos WHERE factura_id IN (${F}))`);
    db.run(`DELETE FROM stock_movimientos WHERE factura_id IN (${F})`);
    db.run(`DELETE FROM detalle_factura WHERE factura_id IN (${F})`);
    db.run(`DELETE FROM factura_pagos WHERE factura_id IN (${F})`);
    db.run(`DELETE FROM facturas WHERE id IN (${F})`);
    db.run(`DELETE FROM carta_pedidos WHERE pedido_id IN (${P})`);
    db.run(`DELETE FROM pagos_mesa WHERE pedido_id IN (${P})`);
    db.run(`DELETE FROM pedido_items WHERE pedido_id IN (${P})`);
    db.run(`DELETE FROM pedidos WHERE id IN (${P})`);
    db.run(`DELETE FROM movimientos_caja WHERE caja_id IN (${C})`);
    db.run(`DELETE FROM cajas WHERE id IN (${C})`);
    if (!porFecha) {   // sistema recién instalado: los números vuelven a empezar de 1
        db.run('UPDATE stock_movimientos SET factura_id = NULL');
        const t = ['detalle_factura', 'factura_pagos', 'facturas', 'pedido_items', 'pedidos', 'pagos_mesa', 'carta_pedidos', 'movimientos_caja', 'cajas'];
        db.run(`DELETE FROM sqlite_sequence WHERE name IN (${t.map(() => '?').join(',')})`, ...t);
    }
});

registrar('sistema', 'datos_de_prueba_borrados', `Se borraron ${facturas.size} ventas, ${pedidos.size} pedidos y ${cajas.size} turnos de caja${porFecha ? ` (${desde} a ${hasta})` : ''}. Copia: ${path.basename(copia)}`);
console.log(`\nListo. Copia de seguridad: ${copia}`);
console.log('Reiniciá el sistema para que todas las pantallas se actualicen.');
db.close();
