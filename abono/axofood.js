'use strict';
// Conecta este local con la Central de cobros (ver abono/index.js)
const path = require('path');
const crearAbono = require('./index');
const db = require('../db');
const config = require('../lib/config');
const { baseDir } = require('../lib/paths');

const nombre = () => { const n = config.get().nombre_negocio; return n && n !== 'Mi Negocio' ? n : path.basename(baseDir); };
module.exports = crearAbono({
    sistema: 'axofood', carpeta: baseDir, version: require('../package.json').version,
    get: (s, p = []) => db.get(s, ...p), all: (s, p = []) => db.all(s, ...p), run: (s, p = []) => db.run(s, ...p),
    ambitos: () => [{ ambito: 'local', nombre: nombre(), url: null }],
});
