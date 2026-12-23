'use strict';
// Carga muchas fotos de productos de una vez. Cada archivo se llama como el código del producto: PIZ01.webp, BEB10.jpg…
// Uso:  node scripts/cargar-fotos.js CARPETA            (solo a los productos que todavía no tienen foto)
//       node scripts/cargar-fotos.js CARPETA --pisar    (también reemplaza las que ya tienen)
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const db = require('../db');

const TIPOS = { '.webp': 'webp', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.png': 'png' };   // como lo guarda la pantalla de Productos
const carpeta = process.argv[2];
const pisar = process.argv.includes('--pisar');
if (!carpeta || !fs.existsSync(carpeta)) { console.error('Uso: node scripts/cargar-fotos.js CARPETA [--pisar]'); process.exit(1); }

const r = { cargadas: [], ya_tenian: [], sin_producto: [], grandes: [] };
for (const nombre of fs.readdirSync(carpeta).sort()) {
    const ext = path.extname(nombre).toLowerCase();
    if (!TIPOS[ext]) continue;
    const codigo = path.basename(nombre, path.extname(nombre));
    const datos = fs.readFileSync(path.join(carpeta, nombre));
    if (datos.length > 5 * 1024 * 1024) { r.grandes.push(nombre); continue; }
    const p = db.get('SELECT id, (imagen IS NOT NULL) AS tiene FROM productos WHERE codigo = ? COLLATE NOCASE', codigo);
    if (!p) { r.sin_producto.push(codigo); continue; }
    if (p.tiene && !pisar) { r.ya_tenian.push(codigo); continue; }
    db.run('UPDATE productos SET imagen = ?, imagen_tipo = ?, updated_at = ahora() WHERE id = ?', datos, TIPOS[ext], p.id);
    r.cargadas.push(codigo);
}
console.log(`Fotos cargadas: ${r.cargadas.length}`);
if (r.ya_tenian.length) console.log(`Ya tenían foto (no se tocaron; usá --pisar para reemplazarlas): ${r.ya_tenian.join(', ')}`);
if (r.sin_producto.length) console.log(`No hay producto con ese código: ${r.sin_producto.join(', ')}`);
if (r.grandes.length) console.log(`Más de 5 MB, no se cargaron: ${r.grandes.join(', ')}`);
db.close();
