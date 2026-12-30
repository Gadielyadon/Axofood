'use strict';
const ExcelJS = require('exceljs');
const db = require('../db');
const config = require('../lib/config');
const medios = require('../lib/medios');
const stock = require('../lib/stock');
const { registrar } = require('../lib/registro');
const { requirePermiso } = require('../middleware/auth');
const permisos = require('../lib/permisos');
const { Router, HttpError, entero, texto, esFecha } = require('../lib/http');
const jornada = require('../lib/jornada');

// Historial de ventas: lo ven el administrador (todo el historial) y el cajero (lo de hoy).
// "Hoy" y cada fecha son el día del local (de 6 a 6): una noche de 20 a 2 sale entera en su día.
// Anular una venta y exportar a Excel son solo del administrador.
const router = Router();
const admin = requirePermiso('ventas_todas');   // otros días, exportar y anular
const POR_PAGINA = 40;
const hoy = jornada.hoy;
const nombreDe = (req) => req.session.user.nombre || req.session.user.usuario;
const pad = (n) => String(n).padStart(3, '0');


// Filtros del historial: rango de fechas (ambos extremos incluidos) y búsqueda por cliente o N° de factura
function filtros(query) {
    const where = [];
    const params = [];
    if (esFecha(query.desde) && esFecha(query.hasta)) {
        const r = jornada.rango('f.fecha', query.desde, query.hasta);
        where.push(r.sql); params.push(...r.params);
    }
    const fr = jornada.franja('f.fecha', query.hora_desde, query.hora_hasta);
    if (fr) { where.push(fr.sql); params.push(...fr.params); }
    const q = String(query.q || '').trim();
    if (q) {
        where.push('(c.nombre LIKE ? OR CAST(f.id AS TEXT) LIKE ?)');
        params.push(`%${q}%`, `%${q}%`);
    }
    return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

const DESDE_FACTURAS = 'FROM ventas_validas f JOIN clientes c ON c.id = f.cliente_id';

function totalesPorMetodo(w) {
    const t = medios.acumulador();
    const tx = medios.acumulador();
    db.all(`SELECT fp.metodo, SUM(fp.monto) AS total, COUNT(DISTINCT fp.factura_id) AS n
            FROM factura_pagos fp JOIN ventas_validas f ON f.id = fp.factura_id JOIN clientes c ON c.id = f.cliente_id
            ${w.sql} GROUP BY fp.metodo`, ...w.params)
        .forEach((r) => { if (r.metodo in t) { t[r.metodo] = r.total; tx[r.metodo] = r.n; } });
    t.general = Object.keys(tx).reduce((a, m) => a + t[m], 0);
    return { totales: t, transacciones: tx };
}

function kpis(w) {
    return db.get(
        `SELECT COUNT(*) AS num_facturas, COALESCE(SUM(f.total), 0) AS total_facturado,
                COALESCE(AVG(f.total), 0) AS ticket_promedio, COALESCE(MAX(f.total), 0) AS venta_maxima
         ${DESDE_FACTURAS} ${w.sql}`, ...w.params);
}

// ---- Historial ----
// Lee la tabla completa a propósito (incluye las anuladas, marcadas); los reportes usan la vista ventas_validas.
const DESDE_HISTORIAL = `FROM facturas f JOIN clientes c ON c.id = f.cliente_id
    LEFT JOIN pedidos p ON p.id = f.pedido_id LEFT JOIN mesas m ON m.id = p.mesa_id`;

function condicionesHistorial(req) {
    const esAdmin = permisos.puede(req.session.user, 'ventas_todas');
    let { desde, hasta } = req.query;
    // El cajero solo ve lo de hoy; si no se indica bien el rango, también se muestra hoy
    if (!esAdmin || !esFecha(desde) || !esFecha(hasta)) { desde = hoy(); hasta = hoy(); }
    const r = jornada.rango('f.fecha', desde, hasta);
    const where = [r.sql];
    const params = [...r.params];
    const fr = jornada.franja('f.fecha', req.query.hora_desde, req.query.hora_hasta);
    if (fr) { where.push(fr.sql); params.push(...fr.params); }
    const q = String(req.query.q || '').trim();
    if (q) {
        where.push('(c.nombre LIKE ? OR CAST(f.id AS TEXT) LIKE ? OR f.creado_por LIKE ? OR CAST(p.numero_dia AS TEXT) LIKE ? OR p.numero_local LIKE ?)');
        params.push(...Array(5).fill(`%${q}%`));
    }
    if (req.query.estado === 'validas') where.push('f.anulada_at IS NULL');
    if (req.query.estado === 'anuladas') where.push('f.anulada_at IS NOT NULL');
    if (req.query.metodo) { where.push('f.id IN (SELECT factura_id FROM factura_pagos WHERE metodo = ?)'); params.push(String(req.query.metodo)); }
    if (esAdmin && req.query.cajero) { where.push('f.creado_por = ?'); params.push(String(req.query.cajero)); }
    return { sql: where.join(' AND '), params, desde, hasta, franja: fr ? { desde: req.query.hora_desde || '', hasta: req.query.hora_hasta || '' } : null };
}

router.get('/', (req, res) => {
    res.render('ventas', {
        esAdmin: permisos.puede(req.session.user, 'ventas_todas'), hoy: hoy(),
        medios: medios.todos().map((m) => ({ clave: m.clave, nombre: m.nombre })),
    });
});

router.get('/datos', (req, res) => {
    const w = condicionesHistorial(req);
    const pagina = Math.max(1, Math.floor(Number(req.query.pagina)) || 1);
    const r = db.get(
        `SELECT COUNT(*) AS cantidad,
                COUNT(CASE WHEN f.anulada_at IS NULL THEN 1 END) AS validas,
                COALESCE(SUM(CASE WHEN f.anulada_at IS NULL THEN f.total END), 0) AS total_validas,
                COUNT(f.anulada_at) AS anuladas,
                COALESCE(SUM(CASE WHEN f.anulada_at IS NOT NULL THEN f.total END), 0) AS total_anuladas,
                COALESCE(SUM(CASE WHEN f.anulada_at IS NULL THEN f.descuento END), 0) AS descuentos,
                COALESCE(SUM(CASE WHEN f.anulada_at IS NULL THEN f.propina END), 0) AS propinas
         ${DESDE_HISTORIAL} WHERE ${w.sql}`, ...w.params);
    const filas = db.all(
        `SELECT f.id, f.fecha, ${jornada.diaDe('f.fecha')} AS dia, f.total, f.descuento, f.propina, f.forma_pago, f.creado_por, f.anulada_at, f.anulada_motivo, f.pedido_id,
                c.nombre AS cliente, p.numero_dia, p.numero_local, m.numero AS mesa_numero, m.sistema AS mesa_sistema
         ${DESDE_HISTORIAL} WHERE ${w.sql} ORDER BY f.fecha DESC, f.id DESC LIMIT ? OFFSET ?`,
        ...w.params, POR_PAGINA, (pagina - 1) * POR_PAGINA)
        .map((f) => ({ ...f, referencia: f.pedido_id ? (f.mesa_sistema ? (f.numero_local || `#${pad(f.numero_dia ?? f.pedido_id)}`) : `Mesa ${f.mesa_numero}`) : '' }));
    // Totales de cada noche, para los títulos que separan la lista
    const noches = db.all(`SELECT ${jornada.diaDe('f.fecha')} AS dia, COUNT(*) AS ventas, COALESCE(SUM(f.total), 0) AS total
                           ${DESDE_HISTORIAL} WHERE ${w.sql} AND f.anulada_at IS NULL GROUP BY dia`, ...w.params);
    res.json({
        desde: w.desde, hasta: w.hasta, filas, resumen: r, noches,
        franja: w.franja, pagina, paginas: Math.max(1, Math.ceil(r.cantidad / POR_PAGINA)),
        cajeros: permisos.puede(req.session.user, 'ventas_todas') ? db.all('SELECT DISTINCT creado_por AS nombre FROM facturas WHERE creado_por IS NOT NULL ORDER BY 1').map((x) => x.nombre) : [],
    });
});

router.get('/:id(\\d+)', (req, res) => {
    const id = entero(req.params.id);
    const f = db.get(
        `SELECT f.*, c.nombre AS cliente_nombre, p.numero_dia, p.numero_local, p.mesero_nombre, m.numero AS mesa_numero, m.sistema AS mesa_sistema, ca.abierta_at AS caja_abierta_at
         FROM facturas f JOIN clientes c ON c.id = f.cliente_id
         LEFT JOIN pedidos p ON p.id = f.pedido_id LEFT JOIN mesas m ON m.id = p.mesa_id LEFT JOIN cajas ca ON ca.id = f.caja_id
         WHERE f.id = ?`, id);
    if (!f) throw new HttpError(404, 'Venta no encontrada');
    if (!permisos.puede(req.session.user, 'ventas_todas') && db.jornada(f.fecha) !== hoy()) throw new HttpError(403, 'Solo podés ver las ventas de hoy');
    res.json({
        factura: { ...f, referencia: f.pedido_id ? (f.mesa_sistema ? (f.numero_local || `#${pad(f.numero_dia ?? f.pedido_id)}`) : `Mesa ${f.mesa_numero}`) : '' },
        detalles: db.all(`SELECT d.cantidad, d.precio_unitario, d.subtotal, pr.nombre FROM detalle_factura d JOIN productos pr ON pr.id = d.producto_id WHERE d.factura_id = ? ORDER BY d.id`, id),
        pagos: db.all('SELECT metodo, monto, referencia FROM factura_pagos WHERE factura_id = ? ORDER BY id', id),
        medios: Object.fromEntries(medios.todos().map((m) => [m.clave, m.nombre])),
    });
});

// Anular una venta: queda marcada (no se borra), sale de todos los reportes, devuelve el stock y avisa a cocina.
router.post('/:id(\\d+)/anular', admin, (req, res) => {
    const id = entero(req.params.id);
    const motivo = texto(req.body.motivo, 'El motivo', { max: 200, requerido: true });
    const quien = nombreDe(req);
    db.tx(() => {
        const f = db.get('SELECT id, pedido_id, total, anulada_at FROM facturas WHERE id = ?', id);
        if (!f) throw new HttpError(404, 'Venta no encontrada');
        if (f.anulada_at) throw new HttpError(409, 'Esta venta ya está anulada');
        db.run('UPDATE facturas SET anulada_at = ahora(), anulada_por = ?, anulada_motivo = ? WHERE id = ?', quien, motivo, id);
        if (f.pedido_id) {
            db.run(`UPDATE pedidos SET estado = 'cancelado' WHERE id = ? AND estado = 'cerrado'`, f.pedido_id);
            // Lo que todavía no se entregó deja de aparecer en cocina
            db.run(`UPDATE pedido_items SET estado = 'rechazado', rechazado_at = ahora() WHERE pedido_id = ? AND estado IN ('pendiente','enviado','preparando','listo')`, f.pedido_id);
        }
        stock.reponer(id, quien);
        registrar(req, 'venta_anulada', `Venta N° ${id} por $${f.total}. Motivo: ${motivo}`, 'factura', id);
    });
    res.json({ message: 'Venta anulada' });
});

// ---- Excel: 2 hojas (Resumen y Detalle), paleta naranja / verde / negro ----
const NEGRO = 'FF212121';
const VERDE = 'FF2E7D32';
const VERDE_CLARO = 'FFE8F5E9';
const GRIS = 'FFF2F2F2';
const MONEDA = '#,##0.00';
const relleno = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

function encabezado(fila) {
    fila.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    fila.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    fila.eachCell((c) => { c.fill = relleno(NEGRO); });
    fila.height = 24;
}

router.get('/export', admin, async (req, res) => {
    const w = filtros(req.query);
    const ETIQUETA = medios.etiquetas();
    const { totales, transacciones } = totalesPorMetodo(w);
    const resumen = kpis(w);
    const filas = db.all(
        `SELECT f.id, f.fecha, c.nombre AS cliente, f.forma_pago, f.total, p.nombre AS producto,
                df.cantidad, df.unidad_medida, df.precio_unitario, df.subtotal
         ${DESDE_FACTURAS}
         LEFT JOIN detalle_factura df ON df.factura_id = f.id
         LEFT JOIN productos p ON p.id = df.producto_id
         ${w.sql} ORDER BY f.fecha DESC, f.id DESC, df.id`, ...w.params);

    const cfg = config.get();
    const negocio = cfg.nombre_negocio || 'Reporte de ventas';
    const horas = jornada.franja('f.fecha', req.query.hora_desde, req.query.hora_hasta) ? ` · de ${req.query.hora_desde || '06:00'} a ${req.query.hora_hasta || '05:59'} hs` : '';
    const periodo = (esFecha(req.query.desde) && esFecha(req.query.hasta) ? `Período: del ${req.query.desde} al ${req.query.hasta} (cada día de 6 a 6)` : 'Período: todas las ventas') + horas;

    const wb = new ExcelJS.Workbook();
    wb.creator = negocio;

    // --- Hoja 1: Resumen
    const r = wb.addWorksheet('Resumen');
    r.columns = [{ width: 30 }, { width: 20 }, { width: 20 }, { width: 14 }];
    r.mergeCells('A1:D1');
    r.getCell('A1').value = `${negocio} — Reporte de ventas`;
    r.getCell('A1').font = { bold: true, size: 16 };
    r.mergeCells('A2:D2');
    r.getCell('A2').value = `${periodo}${req.query.q ? `  |  Búsqueda: ${req.query.q}` : ''}  |  Generado: ${db.ahoraLocal()}`;
    r.getCell('A2').font = { italic: true, color: { argb: 'FF595959' } };

    r.addRow([]);
    encabezado(r.addRow(['Indicador', 'Valor']));
    [['Total vendido', resumen.total_facturado, true], ['Facturas emitidas', resumen.num_facturas, false],
     ['Ticket promedio (total ÷ facturas)', resumen.ticket_promedio, true], ['Venta más alta', resumen.venta_maxima, true]].forEach(([nombre, valor, esPlata], i) => {
        const f = r.addRow([nombre, valor]);
        f.getCell(2).numFmt = esPlata ? MONEDA : '#,##0';
        f.getCell(1).font = { bold: true };
        if (i % 2) f.eachCell((c) => { c.fill = relleno(GRIS); });
    });

    r.addRow([]);
    encabezado(r.addRow(['Método de pago', 'Facturas', 'Monto cobrado', '% del total']));
    // Los medios desactivados solo aparecen si cobraron algo en el período
    medios.todos().filter((m) => m.activo || totales[m.clave]).map((m) => m.clave).forEach((m, i) => {
        const f = r.addRow([ETIQUETA[m], transacciones[m], totales[m], totales.general ? totales[m] / totales.general : 0]);
        f.getCell(3).numFmt = MONEDA;
        f.getCell(4).numFmt = '0.0%';
        if (i % 2) f.eachCell((c) => { c.fill = relleno(GRIS); });
    });
    const tot = r.addRow(['TOTAL COBRADO', '', totales.general, totales.general ? 1 : 0]);
    tot.font = { bold: true, color: { argb: VERDE } };
    tot.getCell(3).numFmt = MONEDA;
    tot.getCell(4).numFmt = '0.0%';
    tot.eachCell((c) => { c.fill = relleno(VERDE_CLARO); });

    // --- Hoja 2: Detalle (una fila por producto vendido)
    const d = wb.addWorksheet('Detalle de ventas');
    d.columns = [
        { header: 'Factura N°', width: 11 }, { header: 'Fecha y hora', width: 19 }, { header: 'Cliente', width: 28 },
        { header: 'Forma de pago', width: 15 }, { header: 'Producto', width: 32 }, { header: 'Cantidad', width: 10 },
        { header: 'Unidad', width: 9 }, { header: 'Precio unitario', width: 16 }, { header: 'Subtotal', width: 16 }, { header: 'Total de la factura', width: 18 },
    ];
    encabezado(d.getRow(1));
    let anterior = null;
    for (const f of filas) {
        const primera = f.id !== anterior;   // el total de la factura se muestra una sola vez
        anterior = f.id;
        const fila = d.addRow([f.id, f.fecha, f.cliente, ETIQUETA[f.forma_pago] || f.forma_pago, f.producto || '(sin detalle)',
            f.cantidad ?? 0, f.unidad_medida || '', f.precio_unitario ?? 0, f.subtotal ?? 0, primera ? f.total : null]);
        [8, 9, 10].forEach((c) => { fila.getCell(c).numFmt = MONEDA; });
        if (primera) fila.getCell(10).font = { bold: true, color: { argb: VERDE } };
        if (f.id % 2 === 0) fila.eachCell((c) => { c.fill = relleno(GRIS); });
    }
    if (!filas.length) d.addRow(['', '', 'No hay ventas para el período indicado.']).font = { italic: true };
    d.views = [{ state: 'frozen', ySplit: 1 }];
    d.autoFilter = { from: 'A1', to: 'J1' };

    const nombreArchivo = `ventas_${(req.query.desde || 'todo').replace(/\D/g, '')}_${(req.query.hasta || 'todo').replace(/\D/g, '')}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo}"`);
    await wb.xlsx.write(res);
    res.end();
});

module.exports = router;
