'use strict';
// Día del local: de las 6 de la mañana a las 6 de la mañana siguiente (ver db.jornada).
// Así una noche de 20 a 2 se cuenta entera en el día en que se abrió, en Ventas, Resumen y Pedidos.
// Las horas guardadas no cambian: una venta de las 01:30 del 29 sigue diciendo 01:30 del 29, pero es de la noche del 28.
const db = require('../db');

const CORTE = `+${db.HORA_CORTE} hours`, ATRAS = `-${db.HORA_CORTE} hours`;

const hoy = () => db.jornada(db.ahoraLocal());
// Cuándo empieza un día del local, como texto de fecha y hora
const inicio = (dia) => `${dia} ${String(db.HORA_CORTE).padStart(2, '0')}:00:00`;
// Columna de fecha y hora → día del local (para agrupar)
const diaDe = (col) => `date(${col}, '${ATRAS}')`;
const mesDe = (col) => `substr(date(${col}, '${ATRAS}'), 1, 7)`;

// Rango de días del local, los dos incluidos
function rango(col, desde, hasta) {
    return { sql: `${col} >= datetime(?, '${CORTE}') AND ${col} < datetime(?, '+1 day', '${CORTE}')`, params: [desde, hasta] };
}

// Franja horaria dentro de cada noche, por ejemplo de 20:00 a 02:00 (el minuto "hasta" entra: 02:00 sí, 02:01 no).
// Se cuenta en minutos desde las 6 de la mañana, así una franja que pasa la medianoche es un solo tramo.
const HORA = /^([01]\d|2[0-3]):([0-5]\d)$/;
const esHora = (h) => HORA.test(String(h || ''));
const minutos = (h) => { const [, a, b] = HORA.exec(h); return (Number(a) * 60 + Number(b) - db.HORA_CORTE * 60 + 1440) % 1440; };
function franja(col, desde, hasta) {
    if (!esHora(desde) && !esHora(hasta)) return null;
    const a = esHora(desde) ? minutos(desde) : 0, b = esHora(hasta) ? minutos(hasta) + 1 : 1440;
    if (a === b) return null;
    const m = `((CAST(strftime('%H', ${col}) AS INTEGER) * 60 + CAST(strftime('%M', ${col}) AS INTEGER) + ${1440 - db.HORA_CORTE * 60}) % 1440)`;
    return a < b ? { sql: `${m} >= ? AND ${m} < ?`, params: [a, b] } : { sql: `(${m} >= ? OR ${m} < ?)`, params: [a, b] };
}

module.exports = { hoy, inicio, diaDe, mesDe, rango, franja, esHora };
