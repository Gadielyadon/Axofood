# AxoFood

Sistema de gestión para restaurantes: mesas y pedidos, cocina, cobro, carta digital por QR, ventas y reportes.
Un solo programa (Node.js + SQLite): no necesita servidor de base de datos aparte.

## Instalación

1. Instalar [Node.js 18 o superior](https://nodejs.org).
2. En la carpeta del proyecto: `npm install --omit=dev` (necesita internet solo esta vez).
3. Iniciar: `npm start`
4. Abrir `http://localhost:3000` → la primera vez pide crear el **administrador** (usuario y contraseña propios; no hay usuarios por defecto).

Los celulares y tablets entran con la dirección que el sistema muestra al arrancar (ej. `http://192.168.1.10:3000`). Se puede instalar como aplicación desde el menú del navegador ("Agregar a la pantalla de inicio").
Si no conectan, permitir Node.js en el firewall de Windows para redes privadas.

## Configuración (opcional)

Copiar `.env.example` como `.env`. Todo tiene valor por defecto:

| Variable | Para qué |
|---|---|
| `PORT` | Puerto (por defecto 3000) |
| `TZ` | Zona horaria para "hoy" y horas pico (por defecto Argentina) |
| `SESSION_SECRET` | Clave de sesiones (si falta, se genera sola en `data/.session-secret`) |
| `NODE_ENV=production` | En una VPS: atiende solo a Nginx (en la PC del local no ponerlo, o los otros equipos no entran) |
| `HOST` | En qué dirección atiende (por defecto, la que corresponde según lo anterior) |
| `DATA_DIR` | Dónde guardar la base y las copias (por defecto `./data`) |

## Actualizar desde una versión anterior

Reemplazar los archivos del sistema (no borrar la carpeta `data`) y volver a iniciar. La base de datos se actualiza sola al arrancar y conserva usuarios, productos, ventas y configuración. Si cambiaron las dependencias, correr `npm install --omit=dev` antes de iniciar.

## Puesta en producción (lista de control)

1. **Instalar** en el equipo del local: `npm install --omit=dev` (con internet, una sola vez).
2. **Archivo `.env`** (copiar de `.env.example`): confirmar `TZ`. Para una VPS, seguir **SUBIR-A-LA-VPS.md**. **No publicar el sistema en internet sin HTTPS.**
3. **Primer uso:** crear el administrador con una contraseña propia. Si hubo pruebas, `npm run limpiar-pruebas -- --si`.
4. **Que arranque solo y se reinicie si se cae:** dejarlo como servicio (Windows: NSSM o `pm2`; Linux: `systemd` o `pm2`). El sistema responde en `/salud` para controlar que esté vivo.
5. **Red:** reservar una IP fija para el equipo (en el router) y permitir el puerto del sistema en el firewall para redes privadas.
6. **Impresora:** hacer una venta de prueba e imprimir los dos tickets.
7. **Copias de seguridad:** el sistema guarda una por día en `data/backups`. Copiar esa carpeta a otro disco, pendrive o nube cada semana.
8. **Actualizar:** reemplazar los archivos sin tocar `data` y reiniciar (ver "Actualizar desde una versión anterior").

## Datos y copias de seguridad

- Todo vive en `data/axofood.db`.
- **Copia automática:** al iniciar y cada 6 horas se guarda una copia por día en `data/backups/` (se conservan las últimas 14).
- Copia manual: `npm run backup`. Es segura con el sistema en uso.
- Para restaurar: cerrar el sistema y reemplazar `data/axofood.db` por la copia. **Copiar siempre desde `data/backups/`**, no el archivo `.db` suelto del sistema en marcha.
- Para pasar de una PC a otra: copiar la carpeta `data` completa.

## Modos de trabajo

Se elige al instalar (primer uso) y se puede cambiar en **Configuración → Forma de trabajo**. Cambiar de modo no borra nada.

| | **Salón con mesas y meseros** | **Mostrador (caja y retiro)** |
|---|---|---|
| Para | Restaurantes | Hamburgueserías, pancherías, rotiserías |
| Cómo se trabaja | El mesero abre la mesa, carga el pedido y lo envía a cocina; se cobra al final | Se pide y se paga en caja; el cliente recibe un número y retira cuando aparece en la pantalla |
| Pantalla principal | Mesas | Caja |
| Usuarios | administrador, mesero, cocinero | administrador, **cajero**, cocinero |

En mostrador cada pedido recibe un **número de turno** (#001, #002...) que **vuelve a 1 cada día**. Es el mismo número que sale en el ticket del cliente, en el de cocina, en la pantalla de Cocina y en la pantalla pública de **Avisos** (`/avisos`, pensada para una tele).
**Mostrador + mesas:** en mostrador se puede activar también **Mesas**. El cajero cobra lo que se lleva en Caja y atiende las mesas desde Mesas: quedan abiertas toda la noche y se cobran al final, sin cerrar la caja.

### Novedades v3.5: forma de trabajo por secciones y permisos por usuario

- **Configuración → Forma de trabajo**: tres plantillas (*Rotisería / mostrador*, *Mostrador con mesas*, *Bar / restaurante*) y un interruptor por sección: Mesas, Pedidos por teléfono, Cocina (pantalla / sin pantalla pero se marca listo / solo comanda impresa) y Pantalla de avisos. Lo apagado desaparece del menú y de las pantallas para todos. Reemplaza a "En mostrador también atiendo mesas", "La cocina no usa la pantalla" y "Mesas: la cocina trabaja solo con la comanda impresa" (se migran solos).
- **Solo comanda impresa**: todo lo que se vende o se pide queda terminado al salir la comanda (Caja, Mesas, pedidos y carta). No queda nada colgado en Cocina ni en Avisos, y el ticket no habla de la pantalla de retiro.
- **Usuarios**: cuatro roles (Administrador, Cajero, Mozo, Cocina) y, para cada usuario, las secciones tildadas a las que puede entrar (Caja, Mesas, Pedidos, Cocina, Ventas de hoy, Todas las ventas, Cierre de caja, Clientes, Productos, Stock, Resumen, Carta digital). El rol tilda lo de siempre; después se tilda o destilda. Usuarios, Registro y Configuración son solo del administrador. Ver `lib/permisos.js`.

### Novedades v3.4

- **Pago mixto** en Caja, Pedidos y Mesa: una parte con un medio y el resto con otro. La venta guarda cada parte en su medio.
- **Crear varias mesas** (del 1 al N) y **"¿A nombre de quién?"** al abrir una mesa libre: la tarjeta queda "Mesa 1 · Gómez" hasta que se cobra.
- **Pedidos desde Mesas** (botón *Pedido*): envío (motito, con dirección y costo de envío) o retira (bolsita). Se cargan como una mesa, Pedir imprime la comanda, quedan "Sin pagar" hasta que se cobran y después desaparecen de Mesas. Son pedidos comunes: también se ven en la pantalla Pedidos.
- **Pedir desde la carta** (Carta digital → *Pedir desde la carta*): el cliente arma su pedido y pone su mesa y su nombre. Si la mesa está libre queda reservada y recibe una **clave de mesa** de 3 números; si está ocupada, solo puede pedir con esa clave (el mozo la ve en la tarjeta de la mesa y sale en la cuenta impresa). Los pedidos llegan a Mesas → *Pedidos de la carta* con un sonido, y el cajero los **acepta** (van a la cocina y sale la comanda) o los **rechaza** (si la mesa estaba libre, se libera).

### Mesas (v3.3)

- **Zonas** que escribe el administrador (Salón, Terraza...), cada una con una **foto del local opcional** de fondo. Las mesas se arrastran sobre la foto y quedan guardadas (*Acomodar mesas*).
- Una mesa se crea con **un solo campo** (número o nombre). Una mesa con ventas viejas no se borra: se **archiva** (sale de la lista y libera el nombre).
- Colores: **verde** libre, **rojo** ocupada, **naranja** pagó una parte.
- Pantalla de la mesa igual a la Caja: búsqueda al instante con fotos, **A nombre de** (sale en comanda y ticket), **Pedir** (imprime la comanda siempre; se puede reimprimir), **Cuenta** (precuenta con QR) y **Cobrar** todo junto o **por partes**. Cada parte queda anotada y la venta se hace al completar el total.
- Sin pantalla de Cocina: activar *Mesas: la cocina trabaja solo con la comanda impresa*.
- Al cerrar la caja avisa si quedan mesas abiertas y cuánto efectivo de pagos parciales hay en el cajón.

La página **Ayuda** del sistema explica cada modo paso a paso (se puede imprimir para mostrarle al cliente).

## Tickets

Cada pedido puede sacar **2 tickets**, y cada uno se puede activar o desactivar por separado:

- **Ticket del cliente:** datos del local, número de pedido, detalle, total y forma de pago (en mostrador indica cómo retirar).
- **Ticket de cocina:** número o mesa bien grande, hora, qué preparar y observaciones resaltadas (por ejemplo "SIN CEBOLLA"). Sin precios.

Los tickets se imprimen desde el navegador y se activan en **Configuración → Tickets**. Después de cobrar, la Caja ofrece imprimir uno, el otro o los dos.
Los rollos de 58 y 80 mm se ajustan solos. En **Qué se muestra en el ticket del cliente** se elige logo, datos del local, QR para pagar (el QR fijo que se sube, con su texto), quién atendió y precio por unidad; **Imprimir ticket de prueba** muestra cómo sale con lo guardado.

## Roles

| Rol | Puede |
|---|---|
| **Administrador** | Todo: productos, clientes, usuarios, ventas, reportes, configuración |
| **Mesero** (salón) | Mesas y pedidos, cobrar, consultar productos y clientes, marcar entregado |
| **Cajero** (mostrador) | Vender y cobrar en caja, reimprimir tickets, ver pedidos listos y marcarlos entregados |
| **Cocinero** | Ver la cola de cocina y marcar preparando / listo / rechazar |

Si se desactiva un usuario o se le cambia el rol o la contraseña, su sesión se cierra al instante.
Hay un freno de intentos de login (6 fallos por usuario en 10 minutos).

## Turno de caja

Al entrar a **Caja** con la caja cerrada, el sistema pregunta si abrirla y con cuánto efectivo; si se elige "Ahora no", vuelve a preguntar al cobrar. Con **Configuración → Forma de trabajo → No vender con la caja cerrada** es obligatorio. Desde la Caja también se anotan retiros e ingresos y se cierra el turno. Al cerrar sesión con la caja abierta pregunta si cerrarla, y avisa si quedó abierta de otro día. El día del local arranca a las 6 de la mañana: un turno de 21 a 2 es una sola caja, sin avisos a la medianoche, y el número de pedido no vuelve a 1 a las 12.

**Últimas ventas** (en Caja, y en Mesas para el administrador) muestra lo vendido hoy para reimprimir el ticket del cliente o el de cocina. El historial completo está en **Ventas**.

## Pedidos por teléfono y WhatsApp (`/pedidos`, administrador y cajero)

Se cargan desde Caja (opción **Pedido**), para enviar o retirar, pagados o a cobrar. Etapas: en cocina → listo → en camino (envíos) → entregado. Un pedido sin cobrar no es una venta hasta que se cobra. El envío se suma al total y va aparte en el ticket. El cliente se guarda por su teléfono. "Avisar" abre WhatsApp con el mensaje escrito (no se manda solo). Un pedido con hora recién empieza a contar en Cocina 30 minutos antes.

## Sin internet

Con el sistema en una VPS (entrando por `https://`), el equipo de la caja sigue vendiendo aunque se corte la conexión:

- **Qué funciona:** Caja (cobrar, imprimir y reimprimir los dos tickets, tomar pedidos con envío). Ventas y Pedidos abren con lo último que se vio.
- **Qué no:** abrir y cerrar la caja, anular, stock, productos, reportes y Mesas. La pantalla de Cocina no recibe las ventas hasta que vuelve: se trabaja con el ticket de cocina impreso.
- **Cómo sube:** cada venta queda guardada en el navegador de ese equipo y sube sola al volver la conexión, con su hora real. Lleva una clave única, así que nunca se duplica, ni siquiera si internet se corta justo al cobrar o está muy lento (a los 8 segundos se guarda y sigue).
- **Números:** las ventas sin internet salen como A1, A2… (cada equipo tiene su letra).
- **Control:** quedan en **Registro** como "Venta sin internet", con quién la cobró y si el precio había cambiado mientras tanto. Vale el precio que se cobró.
- **A la cocina:** si sube antes de 15 minutos aparece en la pantalla; después se da por entregada.
- **Cuidado:** hasta que suben, las ventas están solo en ese navegador. No borrar los datos de navegación ni usar una ventana de incógnito. Antes de cerrar la caja o salir, el sistema avisa si falta subir algo.

Código: `public/js/conexion.js` (cola y aviso), `navegador/copia-local.js` (pantallas guardadas), `lib/sin-internet.js` (servidor).

## Consumo de internet

Todo viaja comprimido y los archivos se bajan una sola vez (la dirección lleva una huella: si el archivo cambia, cambia la dirección). Las fotos de los productos se achican antes de subirse. Las pantallas que se actualizan solas no gastan casi nada si no hubo cambios.

Los íconos están recortados a los que se usan. Si se agrega uno nuevo, `npm test` avisa y `scripts/iconos.py` rehace el archivo.

## Stock (`/stock`, administrador)

Se controlan **insumos** (pan, salchichas) y productos **por unidad** (bebidas). En "Qué gasta cada producto" se indica cuánto lleva cada uno. Cada venta descuenta y cada anulación devuelve. Los pedidos a cobrar descuentan al cobrarse. La Caja muestra cuántos quedan; opcionalmente no deja vender si no alcanza.

## Reglas de cobro

- Los precios y totales **siempre salen de la base de datos**: el navegador no puede cambiarlos.
- Un pedido se factura **una sola vez** (la base lo impide).
- Si el cliente paga de más en efectivo (vuelto), solo se registra lo cobrado.
- Las fechas se guardan en hora local del negocio (`TZ`).

## Dashboard

`/dashboard` (solo administrador, en el menú **Resumen**) es la primera pantalla del administrador. Tiene tres vistas: **Hoy**, **Por fecha** y **Tendencias**. El cajero arranca en **Caja** (`/caja`).

- **Consultar por fecha:** elegir un **día**, **mes**, **año** o un **rango**, con flechas ‹ › para avanzar o retroceder y atajos (Hoy, Ayer, Esta semana, Este mes, Mes pasado, Este año). Muestra total vendido (comparado con el período anterior de igual duración), facturas, ticket promedio, venta más alta, gráfico, cobrado por método, más vendidos, ventas por mesero y el listado de facturas (con búsqueda por cliente o N°, ver/reimprimir y **exportar a Excel**).

El resto del Dashboard, ordenado en secciones:

- **Hoy:** ventas (con comparación contra ayer), facturas, ticket promedio, pedidos, mesas ocupadas, estado de la cocina, cobrado por método de pago y más vendidos.
- **Semanas y mes:** esta semana contra el mismo tramo de la semana pasada, semana pasada completa, mes actual contra el anterior, ticket promedio, gráfico y tabla de las últimas 8 semanas (lunes a domingo) y los últimos 7 días.
- **Horarios y equipo:** promedio de ventas por día de la semana, horas pico de los últimos 30 días y ventas por mesero (hoy, semana y mes).
- **Meses y sistema:** ventas de los últimos 6 meses y totales de productos, clientes, mesas y usuarios.

En **modo mostrador** el Dashboard no muestra mesas y habla de cajeros en lugar de meseros.
Se actualiza solo cada 10 segundos (también el período consultado si incluye hoy). Si no hubo cambios en la base no calcula nada; si los hubo, recalcula todo en pocos milisegundos (8 consultas).

## Impresión

El ticket se imprime desde la misma pantalla, en la impresora que se elija en la ventana del navegador (queda recordada). En **Configuración → Tickets** se elige el ancho del rollo (58 u 80 mm), el tamaño de letra, el logo, el QR para pagar y el mensaje final.

Para que salga sin ventana de confirmación en la PC de la caja: abrir el sistema con un acceso directo de Edge o Chrome terminado en `--kiosk-printing` (por ejemplo `msedge.exe --kiosk-printing http://localhost:3000`) y dejar la impresora térmica como predeterminada.

## Pantalla de ingreso

Se divide en dos: a la izquierda la foto del local con "Bienvenidos a" y el nombre; a la derecha, el usuario y la contraseña. En el celular la foto va arriba. La foto y el nombre se cargan en **Configuración → Negocio** (la foto se achica sola antes de subirse).

## Productos: costo, margen y precio de venta

- Cada producto tiene **costo**, **margen (%)** y **precio de venta**. El margen es el porcentaje que se suma al costo (costo $1.000 + 50 % = $1.500).
- En el formulario: cargá costo y margen y el precio se calcula solo; o escribí el precio y se calcula el margen. Se puede redondear hacia arriba (al peso, $10, $50 o $100; se recuerda en ese navegador). Muestra cuánto se gana por unidad.
- La tabla muestra costo, precio y margen (verde = ganancia, rojo = se vende bajo el costo).
- Excel: la plantilla trae las columnas `costo` y `margen`; si el precio queda vacío se calcula con el margen. Reimportar sin columna de costo no borra los costos cargados.
- El costo es solo del administrador: no lo ven los meseros ni la carta pública.

**Teclado (pantalla Productos):** `/` o `Ctrl+B` buscar · `N` o `Ctrl+N` nuevo · `↑` `↓` moverse · `Enter` o `E` editar · `H` opciones · `Supr` eliminar · `Esc` cerrar. En el formulario: `Tab` pasa de campo, `Enter` guarda (en Descripción, `Ctrl+Enter`). Buscar + `Enter` abre la edición del primer resultado.

## Pantalla de cocina

Tres etapas: **Por preparar → Preparando → Listos** (y "Entregado"). Cada cartelito es un pedido: en mostrador se identifica con su número de turno (#012) y en salón con la mesa y el mesero que atiende.

- **Semáforo por minutos:** cada cartelito muestra cuánto lleva esperando y cambia de verde a ámbar y a rojo (por defecto a los 5 y 10 minutos; se cambia en Configuración). El más viejo va primero y arriba figura cuántos están demorados.
- **Botón grande** por cartelito ("Empezar a preparar", "Marcar listo", "Entregado") y observaciones resaltadas ("sin cebolla").
- **Arrastrar y soltar:** se puede mover un cartelito de una etapa a otra arrastrándolo (con el dedo hay que mantener apretado un instante). Se puede corregir hacia atrás, pero lo entregado no vuelve.
- **Entregados y Rechazados** en paneles aparte, con filtro por fechas.
- **Letra ajustable (A− / A+)**, **pantalla completa** (sin menú, ideal para una tablet o tele en la cocina) y sonido de pedido nuevo que se puede silenciar. Las preferencias quedan guardadas en ese dispositivo.

**Si la cocina no usa la pantalla** (Configuración → Forma de trabajo): el cajero (mostrador) o el mesero (salón) y el administrador pasan los pedidos de una etapa a otra a medida que la cocina avisa. Con la opción apagada, solo el cocinero y el administrador pueden empezar y marcar listo; el cajero y el mesero solo entregan.
También se puede quitar la etapa "Preparando" para que los pedidos pasen directo de "Por preparar" a "Listos".

## Dejar la base lista para trabajar

Mientras se prueba el sistema quedan ventas y pedidos de prueba (y a veces ítems trabados en la cola de cocina). Para empezar limpio:

```
npm run limpiar-pruebas          # solo muestra qué se borraría
npm run limpiar-pruebas -- --si  # hace una copia de seguridad y borra
```

Borra **solo ventas, pedidos y turnos de caja**. Se conservan productos, categorías, clientes, usuarios, mesas, medios de pago y configuración. Las facturas y el número de pedido vuelven a empezar de 1. La copia queda en `data/backups/axofood-antes-de-limpiar-...db`. Conviene cerrar el sistema antes.

## Pruebas

`npm test` levanta el sistema con una base temporal y recorre los flujos principales (login, permisos, cobro, cocina, reportes, seguridad).

## Estructura

```
server.js          arranque, seguridad y montaje de rutas
db.js              base SQLite: esquema, índices y API mínima (all / get / run / tx)
routes/            una carpeta de rutas por pantalla (mesas, cocina, productos, ventas, ...)
lib/               tickets (cliente y cocina), facturación, carta digital, configuración en memoria, sesiones, backups
middleware/        autenticación y roles, login, consulta con 304
views/ public/     pantallas (EJS) y JavaScript del navegador
navegador/         lo que corre aparte en el navegador para funcionar sin internet
test/              pruebas de punta a punta y de estructura (npm test)
scripts/           backup.js (copia manual) y limpiar-pruebas.js (dejar la base lista para trabajar) e iconos.py
```

## Carta digital (`/carta-digital`, solo administrador)

Reemplaza a la antigua pantalla *Auditoría* (que solo contaba ventas por usuario; eso ya está en el Dashboard → "Ventas por mesero").

- **Se alimenta desde Productos:** cada producto tiene *categoría*, *descripción*, *foto* y un interruptor "Mostrar en la carta". También se pueden cargar por Excel (columnas `categoria` y `descripcion` en la plantilla).
- **Diseño:** nombre, subtítulo, logo propio (o el del negocio), 3 estilos (Clásico, Elegante oscuro, Moderno), color principal, fotos sí/no, mensaje de pie y datos de contacto.
- **Contenido:** orden de las secciones con flechas y mostrar/ocultar cada producto.
- **Vista previa en vivo:** celular y hoja impresa; los cambios se ven al instante, antes de guardar.
- **Impresión:** A4 o Carta, 1 o 2 columnas, con o sin fotos (Imprimir / Guardar PDF).
- La carta pública sigue en `/carta` (QR de mesas en `/mesas/qr`).

## Diseño

Estilo "Teclas": superficies claras y botones con volumen, como los de una caja registradora. Todo sale de `public/css/axo-theme.css`: cambiando los colores de arriba de ese archivo cambia todo el sistema. Cada color significa algo: **mostaza** = acción, **verde** = cobrar o listo, **rojo** = problema o demora. La tipografía es Fira Sans (licencia libre, incluida en `public/fonts`).

En PC el menú va a la izquierda; en celular y tablet, abajo, con lo más usado de cada rol y "Más" para el resto. En celular las tablas se leen como fichas (clase `fichas`, ver `public/js/menu.js`).
