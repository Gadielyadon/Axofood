'use strict';
// Base de datos SQLite (un solo archivo, sin servidor aparte).
// API síncrona y mínima: db.all / db.get / db.run / db.tx.
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./lib/paths');

fs.mkdirSync(dataDir, { recursive: true });
const dbPath = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(dataDir, 'axofood.db');

const sqlite = new Database(dbPath);
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('synchronous = NORMAL');   // seguro con WAL y mucho más rápido
sqlite.pragma('foreign_keys = ON');
sqlite.pragma('busy_timeout = 5000');
sqlite.pragma('cache_size = -16000');     // 16 MB de caché de páginas
sqlite.pragma('temp_store = MEMORY');

// Una base de la versión 1.x (tabla "configuracion_impresion") tiene otra estructura y no se puede abrir con esta versión.
if (sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'configuracion_impresion'").get()) {
    console.error(`\nLa base de datos en ${dbPath} es de la versión anterior de AxoFood y no es compatible.`);
    console.error('Cerrá el sistema, renombrá la carpeta "data" (por ejemplo a "data-vieja") y volvé a iniciar: se crea una base nueva.');
    console.error('Tus productos se pueden volver a cargar con el Excel de importación (Productos → Plantilla).\n');
    process.exit(1);
}

// Fecha/hora local (según TZ del proceso) con formato 'YYYY-MM-DD HH:MM:SS'.
// Se usa en vez de CURRENT_TIMESTAMP (que es UTC y corre las ventas de la noche al día siguiente).
const p2 = (n) => String(n).padStart(2, '0');
function ahoraLocal(d = new Date()) {
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}
sqlite.function('ahora', ahoraLocal);

// Día del local: arranca a las 6 de la mañana. Un turno de 21 a 2 es todo del mismo día
// (la caja no avisa "de otro día" a la medianoche y el número de pedido no vuelve a 1 a las 12).
const HORA_CORTE = 6;
function jornada(fecha = ahoraLocal()) {
    const [d, h] = String(fecha).split(' ');
    if (Number((h || '12').slice(0, 2)) >= HORA_CORTE) return d;
    const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() - 1);
    return ahoraLocal(x).slice(0, 10);
}

// Usuarios: el rol "cajero" es el que atiende en un local de mostrador (sin mesas ni meseros).
const DDL_USUARIOS = (nombre) => `
CREATE TABLE ${nombre} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    usuario TEXT NOT NULL UNIQUE COLLATE NOCASE,
    nombre TEXT,
    password_hash TEXT NOT NULL,
    rol TEXT NOT NULL DEFAULT 'mesero' CHECK (rol IN ('administrador','mesero','cajero','cocinero')),
    activo INTEGER NOT NULL DEFAULT 1,
    last_login TEXT,
    created_at TEXT NOT NULL DEFAULT (ahora())
)`;
if (!sqlite.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'usuarios'`).get()) sqlite.exec(DDL_USUARIOS('usuarios'));

sqlite.exec(`
CREATE TABLE IF NOT EXISTS productos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    codigo TEXT NOT NULL UNIQUE,
    nombre TEXT NOT NULL,
    precio_unidad REAL NOT NULL DEFAULT 0,
    imagen BLOB,
    imagen_tipo TEXT,
    created_at TEXT NOT NULL DEFAULT (ahora()),
    updated_at TEXT NOT NULL DEFAULT (ahora())
);
CREATE INDEX IF NOT EXISTS idx_productos_nombre ON productos(nombre);

CREATE TABLE IF NOT EXISTS producto_hijos_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    producto_padre_id INTEGER NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
    nombre TEXT NOT NULL,
    orden INTEGER NOT NULL DEFAULT 0,
    UNIQUE (producto_padre_id, nombre)
);

CREATE TABLE IF NOT EXISTS clientes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    direccion TEXT,
    telefono TEXT,
    sistema INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (ahora())
);

CREATE TABLE IF NOT EXISTS mesas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    numero TEXT NOT NULL UNIQUE,
    descripcion TEXT,
    estado TEXT NOT NULL DEFAULT 'libre',       -- solo estados manuales; "ocupada" se calcula
    sistema INTEGER NOT NULL DEFAULT 0,
    pos_x INTEGER,
    pos_y INTEGER,
    forma TEXT NOT NULL DEFAULT 'cuadrada',
    ancho INTEGER NOT NULL DEFAULT 90,
    alto INTEGER NOT NULL DEFAULT 90,
    created_at TEXT NOT NULL DEFAULT (ahora())
);

CREATE TABLE IF NOT EXISTS pedidos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mesa_id INTEGER NOT NULL REFERENCES mesas(id),
    cliente_id INTEGER REFERENCES clientes(id),
    numero_dia INTEGER,                          -- turno del día (1, 2, 3...) para pedidos de mostrador / para llevar
    mesero_nombre TEXT,
    estado TEXT NOT NULL DEFAULT 'abierto',      -- abierto | cerrado | cancelado | rechazado
    total REAL NOT NULL DEFAULT 0,
    notas TEXT,
    created_at TEXT NOT NULL DEFAULT (ahora())
);
CREATE INDEX IF NOT EXISTS idx_pedidos_mesa_estado ON pedidos(mesa_id, estado);
CREATE INDEX IF NOT EXISTS idx_pedidos_created ON pedidos(created_at);

CREATE TABLE IF NOT EXISTS pedido_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id),
    producto_id INTEGER NOT NULL REFERENCES productos(id),
    cantidad REAL NOT NULL,
    unidad_medida TEXT NOT NULL DEFAULT 'UND',
    precio_unitario REAL NOT NULL,
    subtotal REAL NOT NULL,
    estado TEXT NOT NULL DEFAULT 'pendiente',    -- pendiente | enviado | preparando | listo | servido | rechazado
    nota TEXT,
    enviado_at TEXT,
    preparado_at TEXT,
    listo_at TEXT,
    servido_at TEXT,
    rechazado_at TEXT,
    comanda_impresa_at TEXT,
    created_at TEXT NOT NULL DEFAULT (ahora())
);
CREATE INDEX IF NOT EXISTS idx_items_pedido ON pedido_items(pedido_id);
CREATE INDEX IF NOT EXISTS idx_items_estado ON pedido_items(estado);

CREATE TABLE IF NOT EXISTS facturas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cliente_id INTEGER NOT NULL REFERENCES clientes(id),
    pedido_id INTEGER UNIQUE REFERENCES pedidos(id),   -- UNIQUE: un pedido no se puede facturar dos veces
    fecha TEXT NOT NULL DEFAULT (ahora()),
    total REAL NOT NULL,
    forma_pago TEXT NOT NULL DEFAULT 'efectivo',
    creado_por TEXT
);
CREATE INDEX IF NOT EXISTS idx_facturas_fecha ON facturas(fecha);

CREATE TABLE IF NOT EXISTS factura_pagos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    factura_id INTEGER NOT NULL REFERENCES facturas(id) ON DELETE CASCADE,
    metodo TEXT NOT NULL,
    monto REAL NOT NULL,
    referencia TEXT
);
CREATE INDEX IF NOT EXISTS idx_pagos_factura ON factura_pagos(factura_id);

CREATE TABLE IF NOT EXISTS detalle_factura (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    factura_id INTEGER NOT NULL REFERENCES facturas(id) ON DELETE CASCADE,
    producto_id INTEGER NOT NULL REFERENCES productos(id),
    cantidad REAL NOT NULL,
    precio_unitario REAL NOT NULL,
    unidad_medida TEXT NOT NULL DEFAULT 'UND',
    subtotal REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_detalle_factura ON detalle_factura(factura_id);
CREATE INDEX IF NOT EXISTS idx_detalle_producto ON detalle_factura(producto_id);

-- Configuración del negocio: una sola fila (id = 1). Las imágenes van aparte para no
-- cargarlas cada vez que se lee la configuración.
CREATE TABLE IF NOT EXISTS configuracion (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    modo_trabajo TEXT NOT NULL DEFAULT 'salon',   -- 'salon' (mesas y meseros) | 'mostrador' (se paga en caja y se retira)
    ticket_cliente INTEGER NOT NULL DEFAULT 1,    -- imprimir ticket para el cliente
    ticket_cocina INTEGER NOT NULL DEFAULT 1,     -- imprimir ticket para la cocina
    nombre_negocio TEXT NOT NULL DEFAULT 'Mi Negocio',
    direccion TEXT,
    telefono TEXT,
    nit TEXT,
    pie_pagina TEXT DEFAULT '¡Gracias por su compra!',
    ancho_papel INTEGER NOT NULL DEFAULT 80,
    font_size INTEGER NOT NULL DEFAULT 1,
    cocina_auto_listo_comanda INTEGER NOT NULL DEFAULT 0,
    carta_color_principal TEXT NOT NULL DEFAULT '#F57C00',
    carta_nombre_publico TEXT,
    carta_activa INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS imagenes_config (
    clave TEXT PRIMARY KEY,          -- 'logo' | 'qr' | 'carta_logo' | 'foto_local' (la del login)
    tipo TEXT NOT NULL,
    datos BLOB NOT NULL,
    rev INTEGER NOT NULL DEFAULT 1
);

-- Medios de pago que se ofrecen al cobrar (se administran en Configuración → Medios de pago).
-- "clave" es el identificador que se guarda en facturas y pagos; "nombre" e "icono" son lo que ve el cajero.
CREATE TABLE IF NOT EXISTS medios_pago (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    clave TEXT NOT NULL UNIQUE,
    nombre TEXT NOT NULL,
    icono TEXT NOT NULL DEFAULT 'bi-cash-coin',
    activo INTEGER NOT NULL DEFAULT 1,
    orden INTEGER NOT NULL DEFAULT 0,
    sistema INTEGER NOT NULL DEFAULT 0     -- 1 = viene con el sistema (no se puede borrar, sí renombrar o desactivar)
);

CREATE TABLE IF NOT EXISTS sesiones (
    sid TEXT PRIMARY KEY,
    expira INTEGER NOT NULL,
    usuario_id INTEGER,
    datos TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sesiones_usuario ON sesiones(usuario_id);
CREATE INDEX IF NOT EXISTS idx_sesiones_expira ON sesiones(expira);

-- Turnos de caja: se abre con un fondo inicial y se cierra contando el efectivo
CREATE TABLE IF NOT EXISTS cajas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    abierta_at TEXT NOT NULL DEFAULT (ahora()),
    abierta_por TEXT,
    fondo_inicial REAL NOT NULL DEFAULT 0,
    cerrada_at TEXT,
    cerrada_por TEXT,
    efectivo_esperado REAL,
    efectivo_contado REAL,
    diferencia REAL,
    observaciones TEXT,
    resumen TEXT                       -- JSON con los totales al momento de cerrar
);
CREATE INDEX IF NOT EXISTS idx_cajas_cerrada ON cajas(cerrada_at);

-- Ingresos y retiros de efectivo durante un turno (ej.: pago a un proveedor)
CREATE TABLE IF NOT EXISTS movimientos_caja (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    caja_id INTEGER NOT NULL REFERENCES cajas(id),
    fecha TEXT NOT NULL DEFAULT (ahora()),
    tipo TEXT NOT NULL CHECK (tipo IN ('ingreso','egreso')),
    monto REAL NOT NULL,
    concepto TEXT NOT NULL,
    usuario TEXT
);
CREATE INDEX IF NOT EXISTS idx_movcaja_caja ON movimientos_caja(caja_id);

-- Registro de acciones importantes: quién hizo qué y cuándo
CREATE TABLE IF NOT EXISTS registro (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT NOT NULL DEFAULT (ahora()),
    usuario TEXT,
    accion TEXT NOT NULL,
    entidad TEXT,
    entidad_id INTEGER,
    detalle TEXT
);
CREATE INDEX IF NOT EXISTS idx_registro_fecha ON registro(fecha);
CREATE INDEX IF NOT EXISTS idx_registro_accion ON registro(accion);

-- Entradas y salidas de stock de los productos que lo controlan
CREATE TABLE IF NOT EXISTS stock_movimientos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    producto_id INTEGER NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
    fecha TEXT NOT NULL DEFAULT (ahora()),
    tipo TEXT NOT NULL,                -- ingreso | ajuste | merma | venta | anulacion
    cantidad REAL NOT NULL,            -- con signo: + entra, - sale
    stock_resultante REAL NOT NULL,
    motivo TEXT,
    usuario TEXT,
    factura_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_stockmov_producto ON stock_movimientos(producto_id, id);
CREATE INDEX IF NOT EXISTS idx_stockmov_factura ON stock_movimientos(factura_id);
`);

// ---- Actualización de bases creadas con versiones anteriores (no hace nada si ya está al día) ----
const columnasDe = (tabla) => sqlite.prepare(`PRAGMA table_info(${tabla})`).all().map((c) => c.name);
function agregarColumna(tabla, nombre, definicion) {
    if (!columnasDe(tabla).includes(nombre)) sqlite.exec(`ALTER TABLE ${tabla} ADD COLUMN ${nombre} ${definicion}`);
}
agregarColumna('configuracion', 'modo_trabajo', `TEXT NOT NULL DEFAULT 'salon'`);
agregarColumna('configuracion', 'ticket_cliente', 'INTEGER NOT NULL DEFAULT 1');
agregarColumna('configuracion', 'ticket_cocina', 'INTEGER NOT NULL DEFAULT 1');
agregarColumna('pedidos', 'numero_dia', 'INTEGER');
agregarColumna('pedidos', 'servicio', 'TEXT');   // pedidos de mostrador: 'llevar' (para llevar) | 'local' (se come en el local); vacío = para llevar

// Pantalla de cocina (se aplican solas a bases ya existentes)
agregarColumna('configuracion', 'cocina_sin_pantalla', 'INTEGER NOT NULL DEFAULT 0');       // 1 = la cocina no usa la pantalla: el cajero/mesero mueve los pedidos
agregarColumna('configuracion', 'cocina_saltear_preparando', 'INTEGER NOT NULL DEFAULT 0'); // 1 = sin la columna "Preparando"
agregarColumna('configuracion', 'cocina_alerta_min', 'INTEGER NOT NULL DEFAULT 5');         // pasado este tiempo el pedido se pone ámbar
agregarColumna('configuracion', 'cocina_critico_min', 'INTEGER NOT NULL DEFAULT 10');       // pasado este tiempo se pone rojo

// Ventas: anulación, descuento, propina y turno de caja
agregarColumna('facturas', 'anulada_at', 'TEXT');
agregarColumna('facturas', 'anulada_por', 'TEXT');
agregarColumna('facturas', 'anulada_motivo', 'TEXT');
agregarColumna('facturas', 'descuento', 'REAL NOT NULL DEFAULT 0');          // total = suma de productos - descuento
agregarColumna('facturas', 'descuento_detalle', 'TEXT');                     // ej.: "10 %"
agregarColumna('facturas', 'propina', 'REAL NOT NULL DEFAULT 0');            // aparte del total vendido
agregarColumna('facturas', 'propina_metodo', 'TEXT');
agregarColumna('facturas', 'caja_id', 'INTEGER');
sqlite.exec('CREATE INDEX IF NOT EXISTS idx_facturas_caja ON facturas(caja_id)');
// Todos los reportes leen esta vista: así una venta anulada no puede colarse en ningún total.
sqlite.exec('CREATE VIEW IF NOT EXISTS ventas_validas AS SELECT * FROM facturas WHERE anulada_at IS NULL');

// Stock de productos (solo cuenta si el producto tiene activado "controlar stock")
agregarColumna('productos', 'controla_stock', 'INTEGER NOT NULL DEFAULT 0');
agregarColumna('productos', 'stock', 'REAL NOT NULL DEFAULT 0');
agregarColumna('productos', 'stock_minimo', 'REAL NOT NULL DEFAULT 0');

// Opciones de caja, descuentos, propinas y stock
agregarColumna('configuracion', 'caja_exigir_apertura', 'INTEGER NOT NULL DEFAULT 0');   // 1 = no se vende con la caja cerrada
agregarColumna('configuracion', 'descuento_max_pct', 'INTEGER NOT NULL DEFAULT 0');      // % máximo que pueden dar el cajero y el mesero (el administrador, sin límite)
agregarColumna('configuracion', 'propina_sugerida_pct', 'INTEGER NOT NULL DEFAULT 10');
agregarColumna('configuracion', 'stock_bloquear', 'INTEGER NOT NULL DEFAULT 0');         // 1 = no se vende más de lo que hay en stock

// Carta digital: columnas agregadas después de la primera versión (se aplican solas a bases ya existentes)
agregarColumna('productos', 'categoria', 'TEXT');                              // sección de la carta (Entradas, Bebidas...)
agregarColumna('productos', 'descripcion', 'TEXT');                            // texto corto que se ve en la carta
agregarColumna('productos', 'costo', 'REAL NOT NULL DEFAULT 0');               // lo que cuesta producirlo/comprarlo (solo administrador)
agregarColumna('productos', 'en_carta', 'INTEGER NOT NULL DEFAULT 1');         // 0 = no se muestra en la carta
// Agotado a mano: 'manual' (hasta que lo activen) o la fecha y hora en que vuelve solo (mañana a las 6). NULL = disponible.
agregarColumna('productos', 'agotado_hasta', 'TEXT');
agregarColumna('productos', 'agotado_por', 'TEXT');
agregarColumna('productos', 'agotado_at', 'TEXT');
agregarColumna('configuracion', 'carta_subtitulo', 'TEXT');
agregarColumna('configuracion', 'carta_estilo', "TEXT NOT NULL DEFAULT 'clasico'");
agregarColumna('configuracion', 'carta_mostrar_fotos', 'INTEGER NOT NULL DEFAULT 1');
agregarColumna('configuracion', 'carta_mostrar_contacto', 'INTEGER NOT NULL DEFAULT 1');
agregarColumna('configuracion', 'carta_pie', 'TEXT');
agregarColumna('configuracion', 'carta_orden_categorias', 'TEXT');             // JSON con el orden de las secciones

// Pedidos por teléfono / WhatsApp ("canal" vacío = venta de mostrador o de mesa)
agregarColumna('pedidos', 'canal', 'TEXT');                                    // telefono | whatsapp | mostrador
agregarColumna('pedidos', 'entrega', 'TEXT');                                  // envio | retiro
agregarColumna('pedidos', 'contacto', 'TEXT');
agregarColumna('pedidos', 'contacto_tel', 'TEXT');
agregarColumna('pedidos', 'direccion', 'TEXT');
agregarColumna('pedidos', 'referencia', 'TEXT');
agregarColumna('pedidos', 'hora_prometida', 'TEXT');                           // HH:MM
agregarColumna('pedidos', 'costo_envio', 'REAL NOT NULL DEFAULT 0');
agregarColumna('pedidos', 'medio_previsto', 'TEXT');                           // con qué dijo que paga
agregarColumna('pedidos', 'paga_con', 'REAL');                                 // para llevar el vuelto
agregarColumna('pedidos', 'salio_at', 'TEXT');
agregarColumna('pedidos', 'entregado_at', 'TEXT');
agregarColumna('facturas', 'envio', 'REAL NOT NULL DEFAULT 0');                // total = productos - descuento + envío
agregarColumna('clientes', 'referencia', 'TEXT');
agregarColumna('configuracion', 'envio_costo', 'REAL NOT NULL DEFAULT 0');
sqlite.exec('CREATE INDEX IF NOT EXISTS idx_pedidos_canal ON pedidos(canal) WHERE canal IS NOT NULL');

// Ventas hechas sin internet. "clave" la inventa la pantalla al cobrar: si la misma venta llega dos veces, se guarda una sola.
agregarColumna('pedidos', 'clave', 'TEXT');
agregarColumna('pedidos', 'numero_local', 'TEXT');                             // número que salió impreso sin internet (ej.: A12)
agregarColumna('configuracion', 'equipos_caja', 'INTEGER NOT NULL DEFAULT 0'); // cuántas letras de equipo se repartieron
sqlite.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_pedidos_clave ON pedidos(clave) WHERE clave IS NOT NULL');

// Mesas: zonas que escribe el dueño (Salón, Vereda…), con foto opcional para ubicar las mesas encima
sqlite.exec(`CREATE TABLE IF NOT EXISTS zonas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL UNIQUE COLLATE NOCASE,
    orden INTEGER NOT NULL DEFAULT 0,
    foto BLOB,
    foto_tipo TEXT,
    foto_rev INTEGER NOT NULL DEFAULT 0
)`);
agregarColumna('mesas', 'zona_id', 'INTEGER REFERENCES zonas(id)');
agregarColumna('mesas', 'archivada', 'INTEGER NOT NULL DEFAULT 0');   // con ventas viejas no se borra: se archiva
agregarColumna('pedidos', 'nombre', 'TEXT');                            // "A nombre de" (Familia Ibáñez): sale en la comanda y el ticket
// Pagos de una mesa que paga por partes: se juntan acá hasta completar el total, y ahí se hace la venta
sqlite.exec(`CREATE TABLE IF NOT EXISTS pagos_mesa (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id),
    metodo TEXT NOT NULL,
    monto REAL NOT NULL,
    usuario TEXT,
    created_at TEXT NOT NULL DEFAULT (ahora())
)`);
sqlite.exec('CREATE INDEX IF NOT EXISTS idx_pagos_mesa_pedido ON pagos_mesa(pedido_id)');
agregarColumna('configuracion', 'mesas_en_mostrador', 'INTEGER NOT NULL DEFAULT 0');   // local de mostrador que también atiende mesas

// Pedidos desde la carta digital (QR): el cliente pone el número de mesa y su nombre; el cajero lo acepta o lo rechaza.
// Cada cuenta de mesa abierta tiene una "clave de mesa" de 3 números: con ella, otros de la misma mesa pueden pedir otra ronda.
agregarColumna('configuracion', 'carta_pedidos', 'INTEGER NOT NULL DEFAULT 0');
agregarColumna('configuracion', 'carta_voz', 'INTEGER NOT NULL DEFAULT 1');       // al llegar un pedido de la carta: "Mesa 5, a nombre de Tan" en voz alta
agregarColumna('configuracion', 'carta_repetir', 'INTEGER NOT NULL DEFAULT 1');   // si nadie lo acepta, vuelve a avisar cada minuto
agregarColumna('configuracion', 'carta_logo_modo', "TEXT NOT NULL DEFAULT 'entero'");   // arriba de la carta: logo entero | logo y nombre | logo chico redondo y nombre | nada (la portada ya lo trae)
agregarColumna('configuracion', 'ticket_achicar', 'INTEGER NOT NULL DEFAULT 0');
agregarColumna('configuracion', 'ticket_lado', "TEXT NOT NULL DEFAULT 'auto'");   // auto: en 58 mm pegado a la izquierda (lo que imprimen las POS-58), en 80 centrado   // mm que se le saca al ancho del ticket si la impresora corta el borde
agregarColumna('configuracion', 'carta_agotados', "TEXT NOT NULL DEFAULT 'gris'");   // en la carta, lo agotado: gris | ocultar
agregarColumna('configuracion', 'carta_portada', "TEXT NOT NULL DEFAULT 'foto'");       // fondo de arriba de la carta: foto de portada | color

// Forma de trabajo por secciones (Configuración → Forma de trabajo). Reemplaza a los interruptores sueltos de antes:
// mesas_en_mostrador → mod_mesas; cocina_sin_pantalla / cocina_auto_listo_comanda → cocina_modo.
if (!columnasDe('configuracion').includes('cocina_modo')) {
    const cols = columnasDe('configuracion');
    const col = (c) => (cols.includes(c) ? c : `0 AS ${c}`);   // bases muy viejas no tienen todas estas columnas
    const v = sqlite.prepare(`SELECT ${col('modo_trabajo').replace('0 AS', "'salon' AS")}, ${col('mesas_en_mostrador')}, ${col('cocina_sin_pantalla')}, ${col('cocina_auto_listo_comanda')} FROM configuracion WHERE id = 1`).get();
    agregarColumna('configuracion', 'mod_mesas', 'INTEGER NOT NULL DEFAULT 1');
    agregarColumna('configuracion', 'mod_pedidos', 'INTEGER NOT NULL DEFAULT 1');
    agregarColumna('configuracion', 'mod_avisos', 'INTEGER NOT NULL DEFAULT 1');
    agregarColumna('configuracion', 'cocina_modo', `TEXT NOT NULL DEFAULT 'pantalla'`);   // pantalla | manual (el cajero marca listo) | comanda (solo comanda impresa)
    if (v) {
        const cocina = v.cocina_auto_listo_comanda ? 'comanda' : v.cocina_sin_pantalla ? 'manual' : 'pantalla';
        sqlite.prepare('UPDATE configuracion SET mod_mesas = ?, mod_avisos = ?, cocina_modo = ? WHERE id = 1')
            .run(v.modo_trabajo !== 'mostrador' || v.mesas_en_mostrador ? 1 : 0, cocina === 'comanda' ? 0 : 1, cocina);
    }
}
agregarColumna('pedidos', 'clave_carta', 'TEXT');
sqlite.exec(`CREATE TABLE IF NOT EXISTS carta_pedidos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id),
    mesa_id INTEGER NOT NULL REFERENCES mesas(id),
    nombre TEXT,
    items TEXT NOT NULL,               -- JSON: [{ producto_id, nombre, cantidad, nota, precio }]
    total REAL NOT NULL DEFAULT 0,
    estado TEXT NOT NULL DEFAULT 'pendiente',   -- pendiente | aceptado | rechazado
    abrio_cuenta INTEGER NOT NULL DEFAULT 0,    -- 1 si la cuenta la abrió este pedido (si se rechaza, la mesa queda libre)
    motivo TEXT,
    created_at TEXT NOT NULL DEFAULT (ahora()),
    resuelto_at TEXT,
    resuelto_por TEXT
)`);
sqlite.exec(`CREATE INDEX IF NOT EXISTS idx_carta_pedidos_estado ON carta_pedidos(estado, mesa_id)`);
// Pedidos que manda un mozo desde su celular: la comanda se imprime en la caja (aceptando, o sola)
sqlite.exec(`CREATE TABLE IF NOT EXISTS mozo_envios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id),
    items TEXT NOT NULL,               -- JSON: ids de pedido_items que mandó
    mesero TEXT,
    estado TEXT NOT NULL DEFAULT 'pendiente',   -- pendiente | aceptado | rechazado
    motivo TEXT,
    visto INTEGER NOT NULL DEFAULT 0,           -- 1 cuando el mozo ya vio que se lo rechazaron
    created_at TEXT NOT NULL DEFAULT (ahora()),
    resuelto_at TEXT,
    resuelto_por TEXT
)`);
sqlite.exec(`CREATE INDEX IF NOT EXISTS idx_mozo_envios_estado ON mozo_envios(estado)`);
agregarColumna('configuracion', 'mozo_comanda', "TEXT NOT NULL DEFAULT 'aparato'");   // aparato (se imprime donde se pide) | aceptar (en la caja, aceptando) | sola (en la caja, sola)
// Qué se muestra en el ticket del cliente
agregarColumna('configuracion', 'ticket_ver_logo', 'INTEGER NOT NULL DEFAULT 1');
agregarColumna('configuracion', 'ticket_ver_datos', 'INTEGER NOT NULL DEFAULT 1');
agregarColumna('configuracion', 'ticket_ver_qr', 'INTEGER NOT NULL DEFAULT 1');
agregarColumna('configuracion', 'ticket_ver_atendio', 'INTEGER NOT NULL DEFAULT 1');
agregarColumna('configuracion', 'ticket_ver_unitario', 'INTEGER NOT NULL DEFAULT 1');
agregarColumna('configuracion', 'qr_texto', 'TEXT');
// Fotos cargadas con la primera versión de scripts/cargar-fotos.js: el tipo quedó como 'image/webp' en vez de 'webp'
sqlite.exec("UPDATE productos SET imagen_tipo = substr(imagen_tipo, 7) WHERE imagen_tipo LIKE 'image/%'");

// Insumos: se guardan junto a los productos (tipo = 'insumo') pero no se venden. La receta dice cuánto gasta cada producto.
agregarColumna('productos', 'tipo', "TEXT NOT NULL DEFAULT 'producto'");
sqlite.exec(`CREATE TABLE IF NOT EXISTS producto_receta (
    producto_id INTEGER NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
    insumo_id INTEGER NOT NULL REFERENCES productos(id),
    cantidad REAL NOT NULL,
    PRIMARY KEY (producto_id, insumo_id)
)`);

// SQLite no permite cambiar un CHECK: si "usuarios" todavía no admite el rol cajero, se reconstruye conservando los datos.
if (!sqlite.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'usuarios'`).get().sql.includes("'cajero'")) {
    sqlite.transaction(() => {
        sqlite.exec('ALTER TABLE usuarios RENAME TO usuarios_anterior');
        sqlite.exec(DDL_USUARIOS('usuarios'));
        sqlite.exec(`INSERT INTO usuarios (id, usuario, nombre, password_hash, rol, activo, last_login, created_at)
                     SELECT id, usuario, nombre, password_hash, rol, activo, last_login, created_at FROM usuarios_anterior`);
        sqlite.exec('DROP TABLE usuarios_anterior');
    })();
}

// Datos base imprescindibles (idempotente). NO se crea ningún usuario:
// el primer administrador se crea desde /setup con su propia contraseña.
sqlite.exec(`
INSERT OR IGNORE INTO configuracion (id) VALUES (1);
INSERT INTO clientes (nombre, sistema) SELECT 'Consumidor Final', 1
    WHERE NOT EXISTS (SELECT 1 FROM clientes WHERE sistema = 1);
INSERT INTO mesas (numero, descripcion, sistema) SELECT 'Para Llevar', 'Pedidos para llevar / mostrador', 1
    WHERE NOT EXISTS (SELECT 1 FROM mesas WHERE sistema = 1);
INSERT OR IGNORE INTO medios_pago (clave, nombre, icono, activo, orden, sistema) VALUES
    ('efectivo', 'Efectivo', 'bi-cash-coin', 1, 1, 1),
    ('tarjeta', 'Tarjeta', 'bi-credit-card-2-front', 1, 2, 1),
    ('transferencia', 'Transferencia', 'bi-bank', 1, 3, 1),
    ('qr', 'QR', 'bi-qr-code-scan', 1, 4, 1);
`);

// ---- API ----
const cache = new Map();          // sentencias preparadas (el SQL dinámico queda acotado)
function stmt(sql) {
    let s = cache.get(sql);
    if (!s) {
        if (cache.size > 300) cache.clear();
        s = sqlite.prepare(sql);
        cache.set(sql, s);
    }
    return s;
}

// Permisos por usuario: lista de secciones que puede usar (vacío = las de su rol). El administrador puede todo.
// Va después de la reconstrucción de "usuarios" de más arriba, para que no se pierda.
agregarColumna('usuarios', 'permisos', 'TEXT');
// Permisos nuevos: una sola vez, se le tildan a los cajeros que ya atendían mesas (también a los que ya estaban adentro)
function permisoNuevo(marca, permiso) {
    if (columnasDe('configuracion').includes(marca)) return;
    sqlite.exec(`ALTER TABLE configuracion ADD COLUMN ${marca} INTEGER NOT NULL DEFAULT 1`);
    const sumar = (l) => Array.isArray(l) && l.includes('mesas') && !l.includes(permiso) && l.push(permiso);
    for (const u of sqlite.prepare("SELECT id, permisos FROM usuarios WHERE rol = 'cajero' AND permisos IS NOT NULL").all()) {
        let l; try { l = JSON.parse(u.permisos); } catch (_) { continue; }
        if (sumar(l)) sqlite.prepare('UPDATE usuarios SET permisos = ? WHERE id = ?').run(JSON.stringify(l), u.id);
    }
    if (columnasDe('sesiones').includes('datos')) for (const x of sqlite.prepare('SELECT sid, datos FROM sesiones').all()) {
        let d; try { d = JSON.parse(x.datos); } catch (_) { continue; }
        if (d && d.user && d.user.rol === 'cajero' && sumar(d.user.permisos)) sqlite.prepare('UPDATE sesiones SET datos = ? WHERE sid = ?').run(JSON.stringify(d), x.sid);
    }
}
permisoNuevo('mig_mesas_armar', 'mesas_armar');
permisoNuevo('mig_quitar', 'quitar');
permisoNuevo('mig_agotados', 'agotados');
// Lo que se saca de una mesa después de pedido: por qué y quién (para el control del dueño)
agregarColumna('pedido_items', 'motivo', 'TEXT');
agregarColumna('pedido_items', 'quitado_por', 'TEXT');

let version = 0;   // sube con cada escritura: permite responder "sin cambios" (304) a las pantallas que consultan seguido

const db = {
    raw: sqlite,
    path: dbPath,
    get version() { return version; },
    all: (sql, ...params) => stmt(sql).all(...params),
    get: (sql, ...params) => stmt(sql).get(...params),
    run: (sql, ...params) => { version++; return stmt(sql).run(...params); },
    // Ejecuta fn dentro de una transacción; si lanza un error se revierte todo.
    tx: (fn) => { version++; return sqlite.transaction(fn)(); },
    // Lista de placeholders para IN (...)
    marcas: (arr) => arr.map(() => '?').join(','),
    ahoraLocal,
    jornada,
    HORA_CORTE,
    // Turno del día para pedidos de mostrador: 1, 2, 3... y vuelve a 1 cada día del local (a las 6 de la mañana). Llamar dentro de db.tx().
    siguienteNumeroDia: (fecha = ahoraLocal()) => {
        const desde = `${jornada(fecha)} ${String(HORA_CORTE).padStart(2, '0')}:00:00`;
        return stmt(`SELECT COALESCE(MAX(numero_dia), 0) + 1 AS n FROM pedidos WHERE numero_dia IS NOT NULL AND created_at >= ? AND created_at < datetime(?, '+1 day')`).get(desde, desde).n;
    },
    // Al cerrar: se afinan las estadísticas de la base y se consolida el archivo WAL
    close: () => { try { sqlite.pragma('optimize'); sqlite.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) { /* ya cerrada */ } sqlite.close(); },
};

// Ids de los registros "de sistema" (se leen una sola vez)
db.consumidorFinalId = db.get('SELECT id FROM clientes WHERE sistema = 1 LIMIT 1').id;
db.paraLlevarId = db.get('SELECT id FROM mesas WHERE sistema = 1 LIMIT 1').id;

module.exports = db;
