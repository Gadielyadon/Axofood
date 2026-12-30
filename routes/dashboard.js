'use strict';
// Panel con los números del negocio: ventas (día, semana, mes), operación en vivo, horas pico y meseros.
// Solo administrador. La pantalla consulta /dashboard/datos cada pocos segundos;
// si no hubo cambios en la base responde 304 sin calcular nada.
const db = require('../db');
const stock = require('../lib/stock');
const medios = require('../lib/medios');
const { Router, esFecha } = require('../lib/http');
const jornada = require('../lib/jornada');
// Cada día es el día del local (de 6 a 6): la noche de 20 a 2 cuenta entera en el día en que se abrió.
const DIA = jornada.diaDe('fecha'), DIA_F = jornada.diaDe('f.fecha');

const router = Router();

const SEMANAS = 8;     // semanas que muestra el historial (la actual + 7 anteriores)
const MESES = 6;
const DIAS_HORAS = 30; // ventana para detectar las horas pico

const aFecha = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const desdeTexto = (dia) => new Date(`${dia}T12:00:00`);

function diaMas(dia, n) {
    const d = desdeTexto(dia);
    d.setDate(d.getDate() + n);
    return aFecha(d);
}
// Las semanas empiezan el lunes
const indiceDiaSemana = (dia) => (desdeTexto(dia).getDay() + 6) % 7;   // 0 = lunes ... 6 = domingo
const lunesDe = (dia) => diaMas(dia, -indiceDiaSemana(dia));

function calcular() {
    const ahora = db.ahoraLocal();
    const hoy = jornada.hoy();
    const ayer = diaMas(hoy, -1);
    const inicioMes = `${hoy.slice(0, 8)}01`;
    const lunes = lunesDe(hoy);
    const lunesInicial = diaMas(lunes, -7 * (SEMANAS - 1));
    const desde = [ayer, inicioMes, lunesInicial].sort()[0];

    // Una sola consulta por día alimenta: hoy, ayer, mes, 7 días, semanas y promedios por día de la semana
    const porDia = new Map(db.all(
        `SELECT ${DIA} AS dia, COUNT(*) AS facturas, COALESCE(SUM(total), 0) AS total
         FROM ventas_validas WHERE fecha >= datetime(?, '+6 hours') GROUP BY dia`, desde).map((r) => [r.dia, r]));

    const dia = (d) => porDia.get(d) || { facturas: 0, total: 0 };
    const sumar = (a, b) => {
        let facturas = 0;
        let total = 0;
        for (const [d, r] of porDia) if (d >= a && d <= b) { facturas += r.facturas; total += r.total; }
        return { facturas, total };
    };

    const hoyDia = dia(hoy);
    const mes = sumar(inicioMes, hoy);

    const ultimos7 = [];
    for (let i = -6; i <= 0; i++) {
        const d = diaMas(hoy, i);
        ultimos7.push({ dia: d, facturas: dia(d).facturas, total: dia(d).total });
    }

    // Historial por semanas (lunes a domingo); la última es la semana en curso
    const semanas = [];
    for (let i = 0; i < SEMANAS; i++) {
        const inicio = diaMas(lunesInicial, 7 * i);
        const fin = diaMas(inicio, 6);
        semanas.push({ inicio, fin, ...sumar(inicio, fin) });
    }
    const actual = sumar(lunes, hoy);
    const semanaActual = {
        inicio: lunes,
        total: actual.total,
        facturas: actual.facturas,
        ticket: actual.facturas ? actual.total / actual.facturas : 0,
        mismoTramoPasada: sumar(diaMas(lunes, -7), diaMas(hoy, -7)).total,   // lunes → mismo día de la semana pasada
        pasadaCompleta: sumar(diaMas(lunes, -7), diaMas(lunes, -1)).total,
    };

    // Promedio de venta por día de la semana (en las semanas del historial)
    const acumulado = Array.from({ length: 7 }, () => ({ total: 0, dias: 0 }));
    for (let d = lunesInicial; d <= hoy; d = diaMas(d, 1)) {
        const a = acumulado[indiceDiaSemana(d)];
        a.total += dia(d).total;
        a.dias += 1;
    }
    const diaSemana = acumulado.map((a) => ({ promedio: a.dias ? a.total / a.dias : 0, total: a.total }));

    // Últimos 6 meses
    const primerMes = desdeTexto(hoy);
    primerMes.setDate(1);
    primerMes.setMonth(primerMes.getMonth() - (MESES - 1));
    const porMes = new Map(db.all(
        `SELECT ${jornada.mesDe('fecha')} AS mes, COUNT(*) AS facturas, COALESCE(SUM(total), 0) AS total
         FROM ventas_validas WHERE fecha >= datetime(?, '+6 hours') GROUP BY mes`, aFecha(primerMes)).map((r) => [r.mes, r]));
    const meses = [];
    for (let k = MESES - 1; k >= 0; k--) {
        const m = desdeTexto(hoy);
        m.setDate(1);
        m.setMonth(m.getMonth() - k);
        const clave = aFecha(m).slice(0, 7);
        meses.push({ mes: clave, facturas: porMes.get(clave)?.facturas || 0, total: porMes.get(clave)?.total || 0 });
    }

    // Horas pico (últimos 30 días)
    const horas = db.all(
        `SELECT CAST(strftime('%H', fecha) AS INTEGER) AS hora, COUNT(*) AS facturas, COALESCE(SUM(total), 0) AS total
         FROM ventas_validas WHERE fecha >= datetime(?, '+6 hours') GROUP BY hora ORDER BY hora`, diaMas(hoy, -(DIAS_HORAS - 1)));

    // Ventas por mesero (según quién cargó el pedido / la venta).
    // Se mira desde el más antiguo entre el lunes y el 1.° del mes: una semana puede cruzar dos meses.
    const meseros = db.all(
        `SELECT COALESCE(NULLIF(creado_por, ''), 'Sin asignar') AS mesero,
                COALESCE(SUM(CASE WHEN fecha >= datetime(?, '+6 hours') THEN total END), 0) AS hoy_total,
                COALESCE(SUM(CASE WHEN fecha >= datetime(?, '+6 hours') THEN total END), 0) AS semana_total,
                COUNT(CASE WHEN fecha >= datetime(?, '+6 hours') THEN 1 END) AS mes_facturas,
                COALESCE(SUM(CASE WHEN fecha >= datetime(?, '+6 hours') THEN total END), 0) AS mes_total
         FROM ventas_validas WHERE fecha >= datetime(?, '+6 hours') GROUP BY mesero
         ORDER BY mes_total DESC, semana_total DESC LIMIT 15`,
        hoy, lunes, inicioMes, inicioMes, lunes < inicioMes ? lunes : inicioMes);

    const metodos = medios.acumulador();
    db.all(`SELECT fp.metodo, SUM(fp.monto) AS total FROM factura_pagos fp
            JOIN ventas_validas f ON f.id = fp.factura_id WHERE f.fecha >= datetime(?, '+6 hours') GROUP BY fp.metodo`, hoy)
        .forEach((r) => { if (r.metodo in metodos) metodos[r.metodo] = r.total; });

    const topProductos = db.all(
        `SELECT p.nombre, SUM(d.cantidad) AS cantidad, SUM(d.subtotal) AS total
         FROM detalle_factura d JOIN ventas_validas f ON f.id = d.factura_id JOIN productos p ON p.id = d.producto_id
         WHERE f.fecha >= datetime(?, '+6 hours') GROUP BY p.id ORDER BY cantidad DESC, total DESC LIMIT 5`, hoy);

    // Operación en vivo + totales del sistema (una sola consulta)
    const v = db.get(
        `SELECT
            (SELECT COUNT(*) FROM mesas WHERE sistema = 0 AND archivada = 0) AS mesas_total,
            (SELECT COUNT(DISTINCT p.mesa_id) FROM pedidos p JOIN mesas m ON m.id = p.mesa_id
               JOIN pedido_items i ON i.pedido_id = p.id
              WHERE m.sistema = 0 AND p.estado = 'abierto' AND i.estado <> 'rechazado') AS mesas_ocupadas,
            (SELECT COUNT(DISTINCT p.id) FROM pedidos p JOIN pedido_items i ON i.pedido_id = p.id
              WHERE p.estado = 'abierto' AND i.estado <> 'rechazado') AS pedidos_abiertos,
            (SELECT COUNT(*) FROM pedidos WHERE created_at >= datetime(?, '+6 hours') AND estado NOT IN ('cancelado','rechazado')) AS pedidos_hoy,
            (SELECT COUNT(*) FROM productos WHERE tipo = 'producto') AS productos,
            (SELECT COUNT(*) FROM clientes WHERE sistema = 0) AS clientes,
            (SELECT COUNT(*) FROM usuarios WHERE activo = 1) AS usuarios`, hoy);

    const cocina = { enviado: 0, preparando: 0, listo: 0 };
    db.all(`SELECT estado, COUNT(*) AS n FROM pedido_items WHERE estado IN ('enviado','preparando','listo') GROUP BY estado`)
        .forEach((r) => { cocina[r.estado] = r.n; });

    return {
        actualizado: ahora.slice(11),
        hoy: { total: hoyDia.total, facturas: hoyDia.facturas, ticket: hoyDia.facturas ? hoyDia.total / hoyDia.facturas : 0, ayer: dia(ayer).total, pedidos: v.pedidos_hoy },
        semanaActual,
        mes: { total: mes.total, facturas: mes.facturas, ticket: mes.facturas ? mes.total / mes.facturas : 0, anterior: meses[MESES - 2]?.total || 0 },
        ultimos7, semanas, diaSemana, meses, horas, meseros, metodos, medios: medios.todos(), topProductos,
        stock_bajo: stock.bajos(8),
        vivo: { mesas_ocupadas: v.mesas_ocupadas, mesas_total: v.mesas_total, pedidos_abiertos: v.pedidos_abiertos, cocina },
        sistema: { productos: v.productos, clientes: v.clientes, usuarios: v.usuarios, mesas: v.mesas_total },
        ventanas: { semanas: SEMANAS, diasHoras: DIAS_HORAS },
    };
}


// ---- Consulta por período (día, mes, año o rango) ----
const LIMITE_FACTURAS = 300;
const MAX_DIAS_GRAFICO_DIARIO = 62;   // más que esto se agrupa por mes
const diasEntre = (a, b) => Math.round((desdeTexto(b) - desdeTexto(a)) / 86400000) + 1;

function consultarPeriodo(desde, hasta, q, horaDesde, horaHasta) {
    const fr = jornada.franja('f.fecha', horaDesde, horaHasta);
    const rango = jornada.rango('f.fecha', desde, hasta).sql + (fr ? ` AND ${fr.sql}` : '');
    const busca = q ? ' AND (c.nombre LIKE ? OR CAST(f.id AS TEXT) LIKE ?)' : '';
    const p = [desde, hasta, ...(fr ? fr.params : []), ...(q ? [`%${q}%`, `%${q}%`] : [])];
    const base = `FROM ventas_validas f JOIN clientes c ON c.id = f.cliente_id WHERE ${rango}${busca}`;

    const k = db.get(`SELECT COUNT(*) AS facturas, COALESCE(SUM(f.total), 0) AS total, COALESCE(MAX(f.total), 0) AS maxima ${base}`, ...p);

    // Período anterior de la misma duración (para comparar)
    const n = diasEntre(desde, hasta);
    const antDesde = diaMas(desde, -n);
    const antHasta = diaMas(desde, -1);
    const frA = jornada.franja('fecha', horaDesde, horaHasta);
    const ant = db.get(`SELECT COUNT(*) AS facturas, COALESCE(SUM(total), 0) AS total FROM ventas_validas WHERE ${jornada.rango('fecha', antDesde, antHasta).sql}${frA ? ` AND ${frA.sql}` : ''}`, antDesde, antHasta, ...(frA ? frA.params : []));

    // Gráfico: por día (hasta 62 días) o por mes
    const porDia = n <= MAX_DIAS_GRAFICO_DIARIO;
    const filas = db.all(
        `SELECT ${porDia ? DIA_F : jornada.mesDe('f.fecha')} AS clave, COUNT(*) AS facturas, COALESCE(SUM(f.total), 0) AS total ${base} GROUP BY clave`, ...p);
    const mapa = new Map(filas.map((r) => [r.clave, r]));
    const serie = [];
    if (porDia) {
        for (let d = desde; d <= hasta; d = diaMas(d, 1)) serie.push({ clave: d, facturas: mapa.get(d)?.facturas || 0, total: mapa.get(d)?.total || 0 });
    } else {
        const f = desdeTexto(desde); f.setDate(1);
        for (; aFecha(f) <= hasta; f.setMonth(f.getMonth() + 1)) {
            const clave = aFecha(f).slice(0, 7);
            serie.push({ clave, facturas: mapa.get(clave)?.facturas || 0, total: mapa.get(clave)?.total || 0 });
        }
    }

    const metodos = medios.acumulador();
    db.all(`SELECT fp.metodo, SUM(fp.monto) AS total FROM factura_pagos fp JOIN ventas_validas f ON f.id = fp.factura_id
            JOIN clientes c ON c.id = f.cliente_id WHERE ${rango}${busca} GROUP BY fp.metodo`, ...p)
        .forEach((r) => { if (r.metodo in metodos) metodos[r.metodo] = r.total; });

    const topProductos = db.all(
        `SELECT pr.nombre, SUM(d.cantidad) AS cantidad, SUM(d.subtotal) AS total
         FROM detalle_factura d JOIN ventas_validas f ON f.id = d.factura_id JOIN clientes c ON c.id = f.cliente_id
         JOIN productos pr ON pr.id = d.producto_id WHERE ${rango}${busca}
         GROUP BY pr.id ORDER BY cantidad DESC, total DESC LIMIT 8`, ...p);

    const meseros = db.all(
        `SELECT COALESCE(NULLIF(f.creado_por, ''), 'Sin asignar') AS mesero, COUNT(*) AS facturas, COALESCE(SUM(f.total), 0) AS total
         ${base} GROUP BY mesero ORDER BY total DESC LIMIT 15`, ...p);

    const facturas = db.all(
        `SELECT f.id, f.fecha, f.total, f.forma_pago, c.nombre AS cliente, COALESCE(NULLIF(f.creado_por, ''), '') AS mesero
         ${base} ORDER BY f.fecha DESC, f.id DESC LIMIT ${LIMITE_FACTURAS}`, ...p);

    return {
        desde, hasta, dias: n, q: q || '', franja: fr ? { desde: horaDesde || '', hasta: horaHasta || '' } : null,
        total: k.total, facturas: k.facturas, ticket: k.facturas ? k.total / k.facturas : 0, maxima: k.maxima,
        anterior: { desde: antDesde, hasta: antHasta, total: ant.total, facturas: ant.facturas },
        agrupado: porDia ? 'dia' : 'mes', serie, metodos, medios: medios.todos(), topProductos, meseros,
        lista: facturas, truncado: k.facturas > facturas.length, limite: LIMITE_FACTURAS,
    };
}

router.get('/periodo', (req, res) => {
    const hoy = jornada.hoy();
    let desde = esFecha(req.query.desde) ? req.query.desde : hoy;
    let hasta = esFecha(req.query.hasta) ? req.query.hasta : desde;
    if (desde > hasta) [desde, hasta] = [hasta, desde];
    if (diasEntre(desde, hasta) > 3660) return res.status(400).json({ error: 'El período no puede superar 10 años' });
    const q = String(req.query.q || '').trim().slice(0, 60);
    const hd = jornada.esHora(req.query.hora_desde) ? req.query.hora_desde : '', hh = jornada.esHora(req.query.hora_hasta) ? req.query.hora_hasta : '';
    const etag = `W/"per-${db.version}-${hoy}-${desde}-${hasta}-${hd}-${hh}-${Buffer.from(q).toString('hex')}"`;
    res.set({ ETag: etag, 'Cache-Control': 'no-cache' });
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.json(consultarPeriodo(desde, hasta, q, hd, hh));
});

router.get('/', (req, res) => res.render('dashboard', { hoy: jornada.hoy() }));

router.get('/datos', (req, res) => {
    // El día forma parte de la etiqueta: pasada la medianoche los números se recalculan aunque nadie venda
    const etag = `W/"dash-${db.version}-${jornada.hoy()}"`;
    res.set({ ETag: etag, 'Cache-Control': 'no-cache' });
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.json(calcular());
});

module.exports = router;
