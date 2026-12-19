'use strict';
// Deja la base lista para empezar a trabajar: borra las VENTAS, PEDIDOS y TURNOS DE CAJA de prueba.
// Se conserva todo lo demás: productos, categorías, clientes, usuarios, mesas, medios de pago y configuración.
//
//   npm run limpiar-pruebas              → solo muestra qué se borraría (no toca nada)
//   npm run limpiar-pruebas -- --si      → hace una copia de seguridad y borra
//
// Conviene cerrar el sistema antes. Después de limpiar, las facturas y los números de pedido vuelven a empezar de 1.
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { dataDir } = require('../lib/paths');
const { registrar } = require('../lib/registro');

const confirmado = process.argv.includes('--si');
// De hijos a padres (por las claves foráneas)
const TABLAS = ['detalle_factura', 'factura_pagos', 'facturas', 'pedido_items', 'pedidos', 'movimientos_caja', 'cajas'];
const ETIQUETAS = { detalle_factura: 'detalle de facturas', factura_pagos: 'pagos', facturas: 'facturas', pedido_items: 'ítems de pedidos', pedidos: 'pedidos', movimientos_caja: 'movimientos de caja', cajas: 'turnos de caja' };

const cantidades = () => Object.fromEntries(TABLAS.map((t) => [t, db.get(`SELECT COUNT(*) AS n FROM ${t}`).n]));
const antes = cantidades();

console.log('Se encontraron:');
TABLAS.slice().reverse().forEach((t) => console.log(`  ${String(antes[t]).padStart(6)}  ${ETIQUETAS[t]}`));
console.log(`Se conservan: ${db.get('SELECT COUNT(*) AS n FROM productos').n} productos, ${db.get('SELECT COUNT(*) AS n FROM usuarios').n} usuarios, clientes, mesas y configuración.`);

if (!confirmado) {
    console.log('\nNo se borró nada. Para limpiar de verdad:  npm run limpiar-pruebas -- --si');
    db.close();
    process.exit(0);
}

// Copia previa (no se borra sola: tiene otro nombre que las copias diarias)
const carpeta = path.join(dataDir, 'backups');
fs.mkdirSync(carpeta, { recursive: true });
const copia = path.join(carpeta, `axofood-antes-de-limpiar-${db.ahoraLocal().replace(/[: ]/g, '-')}.db`);
db.raw.prepare('VACUUM INTO ?').run(copia);

db.tx(() => {
    db.run('UPDATE stock_movimientos SET factura_id = NULL');   // los números de venta se van a repetir
    TABLAS.forEach((t) => db.run(`DELETE FROM ${t}`));
    db.run(`DELETE FROM sqlite_sequence WHERE name IN (${TABLAS.map(() => '?').join(',')})`, ...TABLAS);   // los números vuelven a empezar de 1
});

registrar('sistema', 'datos_de_prueba_borrados', `Se borraron ${antes.facturas} ventas y ${antes.pedidos} pedidos (copia: ${path.basename(copia)})`);
const despues = cantidades();
console.log(`\nListo. Copia de seguridad: ${copia}`);
console.log(`Quedan ${TABLAS.reduce((a, t) => a + despues[t], 0)} registros de ventas y pedidos.`);
db.close();
