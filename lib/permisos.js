'use strict';
// Qué puede usar cada usuario. El administrador puede todo (y es el único que entra a Usuarios, Registro y Configuración).
// Al resto se le tildan secciones al crearlo; si no se tildó nada, valen las de su rol.
// Además, una sección apagada en Configuración → Forma de trabajo no la ve nadie.
const config = require('./config');

// clave, nombre para la pantalla de Usuarios, para qué sirve
const SECCIONES = [
    ['caja', 'Caja', 'Vender, abrir y cerrar la caja, últimas ventas'],
    ['mesas', 'Mesas', 'Atender mesas, pedidos con motito y pedidos de la carta'],
    ['agotados', 'Marcar agotados', 'Poner un producto como agotado (hasta mañana o hasta volver a activarlo) y volver a activarlo'],
    ['quitar', 'Quitar lo ya pedido', 'Sacar de una mesa algo ya pedido o entregado, diciendo por qué (queda en el Registro)'],
    ['mesas_armar', 'Armar las mesas', 'Crear mesas (también del 1 al…), cambiarles el nombre, borrarlas, zonas y plano'],
    ['pedidos', 'Pedidos por teléfono', 'Tablero de pedidos por teléfono y WhatsApp'],
    ['cocina', 'Cocina', 'Pantalla de cocina: preparando y listo'],
    ['ventas', 'Ventas de hoy', 'Ver y reimprimir las ventas del día'],
    ['ventas_todas', 'Todas las ventas', 'Ver otros días, exportar y anular ventas'],
    ['cierre', 'Cierre de caja', 'Ver el turno y cerrar la caja'],
    ['clientes', 'Clientes', 'Ver y cargar clientes'],
    ['productos', 'Productos y precios', 'Crear productos y cambiar precios'],
    ['stock', 'Stock', 'Insumos, recetas y movimientos'],
    ['resumen', 'Resumen', 'Números del negocio: ventas, lo más vendido'],
    ['carta', 'Carta digital', 'Diseño de la carta y el QR'],
].map(([clave, nombre, para]) => ({ clave, nombre, para }));
const CLAVES = SECCIONES.map((s) => s.clave);
const SOLO_ADMIN = ['usuarios', 'registro', 'configuracion'];

// Lo que se tilda solo al elegir el rol (después se puede cambiar)
const POR_ROL = {
    cajero: ['caja', 'mesas', 'agotados', 'quitar', 'mesas_armar', 'pedidos', 'cocina', 'ventas', 'cierre'],
    mesero: ['mesas', 'cocina'],
    cocinero: ['cocina'],
};
const ROTULO_ROL = { administrador: 'Administrador', cajero: 'Cajero', mesero: 'Mozo', cocinero: 'Cocina' };

// Lista guardada en la base → arreglo de claves válidas (null si no se eligió nada)
function leer(texto) {
    if (!texto) return null;
    try {
        const l = JSON.parse(texto);
        return Array.isArray(l) ? CLAVES.filter((c) => l.includes(c)) : null;
    } catch (_) { return null; }
}
const guardable = (lista) => JSON.stringify(CLAVES.filter((c) => Array.isArray(lista) && lista.includes(c)));

// Secciones apagadas por la forma de trabajo
function apagadas() {
    const c = config.get();
    const fuera = new Set();
    if (!c.usa_mesas) { fuera.add('mesas'); fuera.add('mesas_armar'); fuera.add('quitar'); }
    if (!c.mod_pedidos) fuera.add('pedidos');
    if (c.sin_cocina) fuera.add('cocina');
    return fuera;
}

// Lo que el usuario de la sesión puede usar ahora
function de(user) {
    if (!user) return new Set();
    if (user.rol === 'administrador') return new Set([...CLAVES, ...SOLO_ADMIN].filter((k) => !apagadas().has(k)));
    const base = Array.isArray(user.permisos) ? user.permisos : (POR_ROL[user.rol] || []);
    const fuera = apagadas();
    return new Set(base.filter((k) => !fuera.has(k)));
}
const puede = (user, ...claves) => { const s = de(user); return claves.some((k) => s.has(k)); };

// Dónde entra cada uno al iniciar sesión: lo primero que puede usar
function inicio(user) {
    const s = de(user);
    const principal = config.get().modo_trabajo === 'mostrador' ? ['caja', 'mesas'] : ['mesas', 'caja'];
    if (user?.rol === 'administrador') return '/dashboard';
    const k = [...principal, 'pedidos', 'cocina', 'ventas', 'cierre', 'clientes', 'productos', 'stock', 'resumen', 'carta'].find((x) => s.has(x));
    return { caja: '/caja', mesas: '/mesas', pedidos: '/pedidos', cocina: '/cocina', ventas: '/ventas', cierre: '/cierre', clientes: '/clientes', productos: '/productos', stock: '/stock', resumen: '/dashboard', carta: '/carta-digital' }[k] || '/ayuda';
}

module.exports = { SECCIONES, CLAVES, SOLO_ADMIN, POR_ROL, ROTULO_ROL, leer, guardable, de, puede, inicio, apagadas };
