'use strict';
// Copia de seguridad consistente de la base (se puede hacer con el sistema en uso).
// Genera data/backups/axofood-AAAA-MM-DD.db (una por día) y conserva las últimas 14.
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { dataDir } = require('./paths');

const CARPETA = path.join(dataDir, 'backups');
const CONSERVAR = 14;

function hacerBackup({ forzar = false } = {}) {
    fs.mkdirSync(CARPETA, { recursive: true });
    const destino = path.join(CARPETA, `axofood-${db.ahoraLocal().slice(0, 10)}.db`);
    if (fs.existsSync(destino)) {
        if (!forzar) return { archivo: destino, creado: false };
        fs.unlinkSync(destino);
    }
    db.raw.prepare('VACUUM INTO ?').run(destino);

    const viejos = fs.readdirSync(CARPETA).filter((f) => /^axofood-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse().slice(CONSERVAR);
    viejos.forEach((f) => fs.unlinkSync(path.join(CARPETA, f)));
    return { archivo: destino, creado: true };
}

// Un backup al arrancar y otro cada 6 horas (si ya hay uno del día, no hace nada)
function programarBackups() {
    const intentar = () => { try { hacerBackup(); } catch (e) { console.error('[backup] no se pudo crear la copia:', e.message); } };
    intentar();
    setInterval(intentar, 6 * 3600 * 1000).unref();
}

module.exports = { hacerBackup, programarBackups };
