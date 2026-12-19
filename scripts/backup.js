'use strict';
// Uso: npm run backup   → crea (o reemplaza) la copia de hoy en data/backups
const { hacerBackup } = require('../lib/backup');
const db = require('../db');

const r = hacerBackup({ forzar: true });
console.log(`Copia creada: ${r.archivo}`);
db.close();
