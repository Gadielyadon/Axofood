'use strict';
// Agotados: lo consultan Caja, Mesas y el celular del mozo; marcar y activar necesita el permiso "Marcar agotados".
const db = require('../db');
const agotados = require('../lib/agotados');
const { registrar } = require('../lib/registro');
const { requirePermiso } = require('../middleware/auth');
const { Router, entero } = require('../lib/http');

const router = Router();
const quien = (req) => req.session.user.nombre || req.session.user.usuario || null;

// { id: { quedan, poco, agotado, hasta } } — 304 si no cambió nada (lo consultan cada pocos segundos)
// El día del local va en la etiqueta: a las 6 de la mañana lo "agotado hasta mañana" vuelve aunque nadie haya tocado nada
router.get('/', (req, res) => {
    const etag = `W/"ag-${db.version}-${db.jornada(db.ahoraLocal())}"`;
    res.set({ ETag: etag, 'Cache-Control': 'no-cache' });
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.json(agotados.mapa());
});
router.get('/lista', (req, res) => { res.set('Cache-Control', 'no-store'); res.json(agotados.lista()); });

router.post('/:id(\\d+)', requirePermiso('agotados'), (req, res) => {
    const cuando = req.body.hasta === 'manual' ? 'manual' : 'manana';
    const r = agotados.marcar(entero(req.params.id), cuando, quien(req));
    registrar(req, 'producto_agotado', `${r.nombre}: agotado ${cuando === 'manual' ? 'hasta que lo vuelvan a activar' : 'hasta mañana'}`, 'producto', entero(req.params.id));
    res.json({ message: `${r.nombre}: agotado`, hasta: r.hasta });
});
router.delete('/:id(\\d+)', requirePermiso('agotados'), (req, res) => {
    const r = agotados.activar(entero(req.params.id));
    if (r.estaba) registrar(req, 'producto_activado', `${r.nombre}: se volvió a activar`, 'producto', entero(req.params.id));
    res.json({ message: `${r.nombre}: hay de nuevo` });
});

module.exports = router;
