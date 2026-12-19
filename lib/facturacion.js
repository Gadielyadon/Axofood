'use strict';
// Reglas de cobro compartidas por "facturar pedido de mesa" y "venta rápida".
// El servidor SIEMPRE calcula los importes desde la base: nunca confía en precios ni totales que mande el navegador.
const db = require('../db');
const { HttpError, redondear } = require('./http');
const medios = require('./medios');
const config = require('./config');
const cajas = require('./cajas');
const stock = require('./stock');
const { registrar } = require('./registro');

const TOLERANCIA = 0.01;

// Valida los pagos recibidos contra el total y devuelve los pagos a guardar (que siempre suman el total).
// Si el cliente pagó de más en efectivo (hay vuelto), el excedente se descuenta del efectivo.
function normalizarPagos({ pagos, formaPago, total, yaCobrado }) {
    const METODOS = yaCobrado ? medios.todos().map((m) => m.clave) : medios.clavesActivas();   // solo los activos en Configuración (salvo que ya se haya cobrado sin internet)
    let lista = Array.isArray(pagos)
        ? pagos
            .filter((p) => p && typeof p === 'object')
            .map((p) => ({
                metodo: String(p.metodo || '').toLowerCase().trim(),
                monto: redondear(p.monto),
                referencia: String(p.referencia ?? '').trim().slice(0, 100) || null,
            }))
            .filter((p) => METODOS.includes(p.metodo) && Number.isFinite(p.monto) && p.monto > 0)
        : [];

    if (!lista.length) {
        const pedido = String(formaPago || '').toLowerCase();
        const metodo = METODOS.includes(pedido) ? pedido : (METODOS.includes('efectivo') ? 'efectivo' : METODOS[0]);
        return [{ metodo, monto: total, referencia: null }];
    }

    const suma = redondear(lista.reduce((a, p) => a + p.monto, 0));
    if (suma < total - TOLERANCIA) throw new HttpError(400, 'La suma de los pagos es menor al total');

    let exceso = redondear(suma - total);
    if (exceso > TOLERANCIA) {
        for (let i = lista.length - 1; i >= 0 && exceso > TOLERANCIA; i--) {
            if (lista[i].metodo !== 'efectivo') continue;
            const quita = Math.min(lista[i].monto, exceso);
            lista[i] = { ...lista[i], monto: redondear(lista[i].monto - quita) };
            exceso = redondear(exceso - quita);
        }
        if (exceso > TOLERANCIA) throw new HttpError(400, 'Los pagos superan el total (solo el efectivo admite vuelto)');
        lista = lista.filter((p) => p.monto > 0);
    }
    return lista;
}

// Descuento sobre el total de la venta: en porcentaje ({ pct }) o en importe ({ monto }).
// El administrador puede dar cualquiera; el cajero y el mesero solo hasta el máximo de Configuración.
function resolverDescuento(subtotal, entrada, rol) {
    if (!entrada || typeof entrada !== 'object') return { monto: 0, detalle: null };
    const pct = entrada.pct != null && entrada.pct !== '' ? Number(entrada.pct) : null;
    const fijo = entrada.monto != null && entrada.monto !== '' ? Number(entrada.monto) : null;
    if ((pct !== null && !(pct >= 0 && pct <= 100)) || (fijo !== null && !(fijo >= 0))) throw new HttpError(400, 'El descuento es inválido');
    const monto = redondear(pct !== null ? (subtotal * pct) / 100 : (fijo ?? 0));
    if (!(monto > 0)) return { monto: 0, detalle: null };
    if (monto > subtotal + TOLERANCIA) throw new HttpError(400, 'El descuento no puede superar el total');
    if (rol !== 'administrador') {
        const maxPct = Number(config.get().descuento_max_pct) || 0;
        if (!maxPct) throw new HttpError(403, 'No tenés permiso para hacer descuentos');
        if (monto > redondear((subtotal * maxPct) / 100) + TOLERANCIA) throw new HttpError(403, `Podés dar hasta ${maxPct}% de descuento`);
    }
    return { monto, detalle: pct !== null ? `${pct} %` : 'monto fijo' };
}

// La propina se anota aparte: no es parte de lo vendido y no se mezcla con los medios de pago de la venta.
function resolverPropina(entrada) {
    const monto = redondear(entrada?.monto);
    if (!Number.isFinite(monto) || monto <= 0) return { monto: 0, metodo: null };
    if (monto > 1e7) throw new HttpError(400, 'La propina es inválida');
    const activos = medios.clavesActivas();
    const pedido = String(entrada.metodo || '').toLowerCase();
    return { monto, metodo: activos.includes(pedido) ? pedido : (activos.includes('efectivo') ? 'efectivo' : activos[0]) };
}

// Debe llamarse dentro de db.tx(). "subtotal" = suma de los productos; el total sale de restarle el descuento y sumarle el envío.
// Devuelve { facturaId, total, descuento, propina }.
function crearFactura({ pedidoId, clienteId, items, subtotal, pagos, formaPago, creadoPor, descuento, propina, rol, envio = 0, controlarStock = true, fecha = db.ahoraLocal(), yaCobrado = false }) {
    const cajaId = cajas.paraVender();   // si Configuración exige caja abierta y está cerrada, no se vende
    const cliente = clienteId || db.consumidorFinalId;
    if (!db.get('SELECT 1 AS x FROM clientes WHERE id = ?', cliente)) throw new HttpError(400, 'Cliente inválido');

    const dto = resolverDescuento(subtotal, descuento, rol);
    const total = redondear(subtotal - dto.monto + envio);
    const prop = resolverPropina(propina);

    const lista = normalizarPagos({ pagos, formaPago, total, yaCobrado });
    const metodoFactura = lista.length === 1 ? lista[0].metodo : 'mixto';

    const f = db.run(`INSERT INTO facturas (cliente_id, pedido_id, total, forma_pago, creado_por, descuento, descuento_detalle, propina, propina_metodo, caja_id, envio, fecha)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        cliente, pedidoId, total, metodoFactura, creadoPor, dto.monto, dto.detalle, prop.monto, prop.metodo, cajaId, envio, fecha);
    const facturaId = f.lastInsertRowid;

    for (const it of items) {
        db.run('INSERT INTO detalle_factura (factura_id, producto_id, cantidad, precio_unitario, unidad_medida, subtotal) VALUES (?, ?, ?, ?, ?, ?)',
            facturaId, it.producto_id, it.cantidad, it.precio_unitario, it.unidad_medida || 'UND', it.subtotal);
    }
    for (const p of lista) {
        db.run('INSERT INTO factura_pagos (factura_id, metodo, monto, referencia) VALUES (?, ?, ?, ?)', facturaId, p.metodo, p.monto, p.referencia);
    }
    stock.descontar(items, { facturaId, usuario: creadoPor, controlarStock });
    if (dto.monto > 0) registrar(creadoPor || 'sistema', 'descuento', `Venta N° ${facturaId}: descuento ${dto.detalle} (−$${dto.monto}) sobre $${subtotal}`, 'factura', facturaId);
    return { facturaId, total, descuento: dto.monto, propina: prop.monto };
}

module.exports = { crearFactura };
