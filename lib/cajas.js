'use strict';
// Turnos de caja: se abre con un fondo inicial y se cierra contando el efectivo.
// Con la caja abierta, cada venta queda asignada a ese turno; al cerrar se compara el efectivo que debería haber con el contado.
const db = require('../db');
const config = require('./config');
const medios = require('./medios');
const { HttpError, redondear } = require('./http');

let enMemoria;   // undefined = todavía no se leyó
const actual = () => (enMemoria === undefined ? (enMemoria = db.get('SELECT * FROM cajas WHERE cerrada_at IS NULL ORDER BY id DESC LIMIT 1') || null) : enMemoria);
const olvidar = () => { enMemoria = undefined; };

// Se llama antes de vender: devuelve el turno abierto (o null) y, si Configuración lo exige, no deja vender con la caja cerrada.
function paraVender() {
    if (config.get().caja_exigir_apertura && !actual()) {
        throw new HttpError(409, 'La caja está cerrada. Abrila en "Cierre de caja" (administrador o cajero) para empezar a vender.');
    }
    return actual()?.id ?? null;
}

function abrir({ fondo, usuario }) {
    const f = redondear(fondo || 0);
    if (!Number.isFinite(f) || f < 0 || f > 1e9) throw new HttpError(400, 'El fondo inicial es inválido');
    const id = db.tx(() => {
        if (actual()) throw new HttpError(409, 'Ya hay una caja abierta');
        return db.run('INSERT INTO cajas (abierta_por, fondo_inicial) VALUES (?, ?)', usuario, f).lastInsertRowid;
    });
    olvidar();
    return id;
}

function movimiento({ tipo, monto, concepto, usuario }) {
    const caja = actual();
    if (!caja) throw new HttpError(409, 'No hay una caja abierta');
    const m = redondear(monto);
    const c = String(concepto || '').trim();
    if (!['ingreso', 'egreso'].includes(tipo)) throw new HttpError(400, 'Tipo inválido');
    if (!Number.isFinite(m) || m <= 0 || m > 1e9) throw new HttpError(400, 'El monto es inválido');
    if (!c || c.length > 120) throw new HttpError(400, 'Escribí un concepto (hasta 120 caracteres)');
    return db.run('INSERT INTO movimientos_caja (caja_id, tipo, monto, concepto, usuario) VALUES (?, ?, ?, ?, ?)', caja.id, tipo, m, c, usuario).lastInsertRowid;
}

// Totales de un turno (abierto o cerrado), con las ventas anuladas ya excluidas
function resumen(cajaId) {
    const caja = db.get('SELECT * FROM cajas WHERE id = ?', cajaId);
    if (!caja) return null;
    const v = db.get(`SELECT COUNT(*) AS cantidad, COALESCE(SUM(total), 0) AS total, COALESCE(SUM(descuento), 0) AS descuentos, COALESCE(SUM(propina), 0) AS propinas
                      FROM ventas_validas WHERE caja_id = ?`, cajaId);
    const anuladas = db.get(`SELECT COUNT(*) AS cantidad, COALESCE(SUM(total), 0) AS total FROM facturas WHERE caja_id = ? AND anulada_at IS NOT NULL`, cajaId);
    const anuladasDespues = caja.cerrada_at
        ? db.get('SELECT COUNT(*) AS n FROM facturas WHERE caja_id = ? AND anulada_at > ?', cajaId, caja.cerrada_at).n : 0;

    const porMetodo = medios.acumulador();
    db.all(`SELECT fp.metodo, SUM(fp.monto) AS total FROM factura_pagos fp JOIN ventas_validas f ON f.id = fp.factura_id WHERE f.caja_id = ? GROUP BY fp.metodo`, cajaId)
        .forEach((r) => { porMetodo[r.metodo] = r.total; });
    const propinasPorMetodo = {};
    db.all(`SELECT propina_metodo AS metodo, SUM(propina) AS total FROM ventas_validas WHERE caja_id = ? AND propina > 0 GROUP BY propina_metodo`, cajaId)
        .forEach((r) => { propinasPorMetodo[r.metodo || 'efectivo'] = r.total; });

    const movimientos = db.all('SELECT id, fecha, tipo, monto, concepto, usuario FROM movimientos_caja WHERE caja_id = ? ORDER BY id', cajaId);
    const ingresos = movimientos.filter((m) => m.tipo === 'ingreso').reduce((a, m) => a + m.monto, 0);
    const egresos = movimientos.filter((m) => m.tipo === 'egreso').reduce((a, m) => a + m.monto, 0);
    const efectivoVentas = porMetodo.efectivo || 0;
    const propinaEfectivo = propinasPorMetodo.efectivo || 0;

    return {
        caja, ventas: v, anuladas, anuladasDespues, porMetodo, propinasPorMetodo, movimientos, ingresos, egresos,
        efectivoVentas, propinaEfectivo,
        // Efectivo que debería haber en el cajón: fondo + cobrado en efectivo + propinas en efectivo + ingresos - retiros
        efectivoEsperado: redondear(caja.fondo_inicial + efectivoVentas + propinaEfectivo + ingresos - egresos),
    };
}

function cerrar({ contado, observaciones, usuario }) {
    const c = redondear(contado);
    if (!Number.isFinite(c) || c < 0 || c > 1e9) throw new HttpError(400, 'Indicá cuánto efectivo contaste');
    const out = db.tx(() => {
        const caja = actual();
        if (!caja) throw new HttpError(409, 'No hay una caja abierta');
        const r = resumen(caja.id);
        const diferencia = redondear(c - r.efectivoEsperado);
        db.run(`UPDATE cajas SET cerrada_at = ahora(), cerrada_por = ?, efectivo_esperado = ?, efectivo_contado = ?, diferencia = ?, observaciones = ?, resumen = ? WHERE id = ?`,
            usuario, r.efectivoEsperado, c, diferencia, String(observaciones || '').trim().slice(0, 300) || null, JSON.stringify({ ventas: r.ventas, anuladas: r.anuladas, porMetodo: r.porMetodo, propinasPorMetodo: r.propinasPorMetodo, ingresos: r.ingresos, egresos: r.egresos }), caja.id);
        return { id: caja.id, esperado: r.efectivoEsperado, contado: c, diferencia };
    });
    olvidar();
    return out;
}

// Para la Caja: si hay turno abierto, si quedó de otro día (del local: arranca a las 6, así un turno de noche no cuenta como dos días) y el fondo con el que se abrió la última vez
function situacion() {
    const c = actual();
    return { abierta: !!c, de_otro_dia: !!c && db.jornada(c.abierta_at) < db.jornada(db.ahoraLocal()), abierta_por: c?.abierta_por || null,
        fondo_sugerido: db.get('SELECT fondo_inicial AS f FROM cajas ORDER BY id DESC LIMIT 1')?.f ?? 0 };
}

module.exports = { situacion, actual, olvidar, paraVender, abrir, movimiento, resumen, cerrar };
