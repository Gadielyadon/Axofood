'use strict';
// Pantalla pública de "pedidos listos" (TV del mostrador)
const db = require('../db');
const porCambios = require('../middleware/porCambios');
const { Router } = require('../lib/http');

const router = Router();

// Se muestra el número de turno del pedido (el mismo que sale impreso en el ticket del cliente).
// Un pedido está listo para retirar cuando tiene algo en "listo" y no le queda nada cocinándose.
// Deja de aparecer al marcarse como entregado.
const SQL_LISTOS = `
    SELECT DISTINCT COALESCE(p.numero_dia, p.id) AS numero, p.numero_local FROM pedidos p
    JOIN pedido_items i ON i.pedido_id = p.id
    WHERE i.estado = 'listo' AND COALESCE(p.entrega, '') <> 'envio'
      AND NOT EXISTS (SELECT 1 FROM pedido_items i2 WHERE i2.pedido_id = p.id AND i2.estado IN ('enviado','preparando'))
    ORDER BY numero`;

router.get('/', (req, res) => res.render('avisos'));
router.get('/listos', porCambios, (req, res) => res.json(db.all(SQL_LISTOS).map((r) => r.numero_local || r.numero)));

module.exports = router;
