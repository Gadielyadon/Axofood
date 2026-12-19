# Subir AxoFood a Contabo

Va como **sistema nuevo** (punto 7 de la guía AxSoft). Tiene `server.js` en la raíz, sin `backend/`.
Cambiá `NOMBRE` por el nombre corto del cliente (minúsculas, sin espacios) en todos los bloques.

| Dato | Valor |
|---|---|
| Carpeta | `/var/www/NOMBRE` |
| Puerto | `3009` (confirmar que esté libre) |
| Base | `/var/www/NOMBRE/data/axofood.db` |
| Arranque | `pm2 start server.js --name NOMBRE` |
| Node | 18 o más nuevo (`node -v`) |

**El HTTPS es obligatorio.** Sin candado el navegador no deja guardar la Caja en el equipo, y entonces no abre sin internet.

## 1. En tu PC: subir el código a git

```
cd carpeta-del-proyecto
git init
git add .
git status
```

En la lista **no** tiene que aparecer `node_modules/`, `.env` ni `data/` (ya están en `.gitignore`). Si está todo bien:

```
git commit -m "AxoFood 3.2.0"
git branch -M main
git remote add origin URL_DEL_REPOSITORIO
git push -u origin main
```

## 2. En la VPS: código y `.env`

```
N=NOMBRE
ss -tlnp | grep :3009        # no tiene que mostrar nada
cd /var/www && git clone URL_DEL_REPOSITORIO $N && cd $N
node -v
SECRET=$(node -e 'console.log(require("crypto").randomBytes(48).toString("hex"))')
cat > .env <<EOF
NODE_ENV=production
PORT=3009
SESSION_SECRET=$SECRET
TZ=America/Argentina/Buenos_Aires
EOF
npm install --omit=dev
```

Con `NODE_ENV=production` el sistema solo atiende a Nginx (`127.0.0.1`): nadie entra por `http://IP:3009`.
`COOKIE_SECURE` y `TRUST_PROXY` ya no hacen falta: detecta solo que viene por HTTPS.

## 3. Elegir: arrancar con los productos cargados o de cero

**Con lo que ya está cargado en tu PC** (productos, usuarios, configuración):

1. En tu PC, con el sistema cerrado: `npm run limpiar-pruebas -- --si` (borra ventas y pedidos de prueba, deja el resto y guarda una copia).
2. En tu PC: `npm run backup`. La copia queda en `data\backups\axofood-AAAA-MM-DD.db`.
3. Subila **antes** de arrancar el sistema en la VPS:

```
ssh root@77.216.145.199 "mkdir -p /var/www/NOMBRE/data"
scp data\backups\axofood-AAAA-MM-DD.db root@77.216.145.199:/var/www/NOMBRE/data/axofood.db
```

4. Cuando entres, cambiá las contraseñas que hayas usado para probar.

**De cero:** no hay que hacer nada, la base se crea sola. Ojo: hasta que exista el administrador, la pantalla para crearlo está abierta a cualquiera que tenga la dirección. Crealo apenas termines el paso 5.

## 4. Arrancar

```
N=NOMBRE
cd /var/www/$N
PORT=3009 pm2 start server.js --name $N --max-memory-restart 300M
pm2 save
sleep 3
curl -s http://127.0.0.1:3009/salud      # {"ok":true}
pm2 logs $N --lines 20 --nostream
```

## 5. Nginx, dominio y candado

Igual que los pasos 4, 5 y 6 del punto 7 de tu guía, con `P=3009`. No hay que agregar nada: AxoFood ya manda todo comprimido.
Al final, `https://NOMBRE.comercialos.com/salud` tiene que responder `{"ok":true}` con candado.

## 6. Backup a Drive

```
sed -i '/^declare -A DBS=(/a\    [NOMBRE]=/var/www/NOMBRE/data/axofood.db' /root/backup-drive.sh
bash -n /root/backup-drive.sh && echo SINTAXIS OK
grep NOMBRE /root/backup-drive.sh
/root/backup-drive.sh
```

Tiene que decir `SUBIDO OK`. Aparte, el sistema guarda solo una copia por día en `data/backups` (las últimas 14).

## 7. En el local, con el cliente

Hacerlo **con internet**, en cada equipo que cobra:

1. Entrar a `https://NOMBRE.comercialos.com` con Chrome o Edge y el usuario del cajero.
2. Instalarlo: menú del navegador → "Instalar" o "Agregar a la pantalla de inicio".
3. Abrir la Caja y dejarla unos 10 segundos: se guarda en el equipo.
4. Vender algo e imprimir los dos tickets.
5. **Probar el corte:** apagar el wifi, recargar la Caja, cobrar una venta, imprimir y volver a prender el wifi. El aviso amarillo tiene que desaparecer solo en unos segundos y la venta figurar en Ventas.
6. Anular las dos ventas de prueba desde Ventas (como administrador).

Para imprimir sin la ventana de confirmación: acceso directo de Chrome terminado en `--kiosk-printing https://NOMBRE.comercialos.com`.

## 8. Anotarlo

Agregar a la tabla del punto 2 de tu guía: puerto 3009, `/var/www/NOMBRE`, `data/axofood.db` y el dominio. Próximo puerto libre: 3010.

## Actualizar más adelante

Avisar al cliente y hacerlo sin movimiento. Primero el backup, siempre:

```
N=NOMBRE
sqlite3 /var/www/$N/data/axofood.db ".backup /root/backups/$N-$(date +%F-%H%M).sqlite"
cd /var/www/$N
git rev-parse --short HEAD                 # anotalo: es a donde se vuelve si algo sale mal
git fetch origin && git log --oneline HEAD..origin/main
git ls-files | grep -E '\.(db|sqlite)$|^data/|^\.env$'   # no tiene que mostrar nada
git reset --hard origin/main
npm install --omit=dev
pm2 restart $N
sleep 3 && curl -s http://127.0.0.1:3009/salud && pm2 logs $N --lines 20 --nostream
```

La base se actualiza sola al arrancar. Los equipos del local toman la versión nueva al abrir o recargar la pantalla; no hay que borrar el caché. Mientras reinicia (unos segundos), la Caja sigue cobrando y sube después.

**Volver atrás:** `git reset --hard CODIGO_ANOTADO && npm install --omit=dev && pm2 restart NOMBRE`.

## Si algo no anda

| Pasa esto | Mirar |
|---|---|
| 502 en el navegador | `pm2 logs NOMBRE --lines 50 --nostream` y que el puerto de Nginx sea 3009 |
| `EADDRINUSE` | El puerto ya está usado: elegir otro en `.env`, en el arranque y en Nginx |
| Error de `better_sqlite3.node` | Se copió `node_modules` de Windows: `rm -rf node_modules && npm install --omit=dev` |
| La Caja no abre sin internet | Entrar por `https://`, con internet, y dejarla abierta 10 segundos |
| "Abrí la caja para subir N ventas" | Está activado "exigir caja abierta": abrirla y suben solas |
