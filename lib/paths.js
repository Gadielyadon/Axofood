'use strict';
const path = require('path');

const baseDir = path.join(__dirname, '..');
const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(baseDir, 'data');

module.exports = { baseDir, dataDir };
