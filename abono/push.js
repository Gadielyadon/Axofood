'use strict';
// Notificaciones al celular (iPhone y Android) con el estándar Web Push: VAPID (RFC 8292) + aes128gcm (RFC 8291).
// Sin paquetes externos: todo con el crypto de Node.
const crypto = require('crypto');
const SUBJECT = 'mailto:avisos@comercialos.com';
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const desdeB64u = (s) => Buffer.from(String(s || ''), 'base64url');

module.exports = function crearPush({ get, all, run, leer, guardarValor }) {
run(`CREATE TABLE IF NOT EXISTS abono_push (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ambito TEXT NOT NULL, endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL, auth TEXT NOT NULL, equipo TEXT, fallos INTEGER NOT NULL DEFAULT 0)`);

// Las claves se crean solas la primera vez
function clavesVapid() {
  const g = leer('_sistema', 'vapid'); if (g) return g;
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const a = publicKey.export({ format: 'jwk' }), b = privateKey.export({ format: 'jwk' });
  const k = { publicKey: b64u(Buffer.concat([Buffer.from([4]), desdeB64u(a.x), desdeB64u(a.y)])), privateKey: b.d };
  guardarValor('_sistema', 'vapid', k); return k;
}
function _claveFirmaPrivada() {
  const { publicKey, privateKey } = clavesVapid();
  const p = desdeB64u(publicKey);
  return crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: privateKey, x: b64u(p.subarray(1, 33)), y: b64u(p.subarray(33, 65)) } });
}

// Encabezado Authorization (VAPID) para un endpoint
function encabezadoVapid(endpoint, ahoraSeg = Math.floor(Date.now() / 1000)) {
  const aud = new URL(endpoint).origin;
  const h = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const p = b64u(JSON.stringify({ aud, exp: ahoraSeg + 12 * 3600, sub: SUBJECT }));
  const firma = crypto.sign('sha256', Buffer.from(h + '.' + p), { key: _claveFirmaPrivada(), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${h}.${p}.${b64u(firma)}, k=${clavesVapid().publicKey}`;
}

// Cifra el mensaje para un celular (RFC 8291, aes128gcm, un solo registro)
function cifrar(payload, p256dh, auth, _pruebas = {}) {
  const uaPub = desdeB64u(p256dh), secreto = desdeB64u(auth);
  const ecdh = crypto.createECDH('prime256v1');
  if (_pruebas.privada) ecdh.setPrivateKey(_pruebas.privada); else ecdh.generateKeys();
  const asPub = ecdh.getPublicKey();
  const compartido = ecdh.computeSecret(uaPub);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', compartido, secreto, info, 32));
  const salt = _pruebas.salt || crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const datos = Buffer.concat([Buffer.from(payload), Buffer.from([2])]);
  const cuerpo = Buffer.concat([c.update(datos), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, cuerpo]);
}


function guardar(ambito, { endpoint, keys } = {}, equipo) {
  if (!/^https:\/\//.test(endpoint || '') || !keys || desdeB64u(keys.p256dh).length !== 65 || desdeB64u(keys.auth).length < 16) throw Object.assign(new Error('Suscripción inválida'), { status: 400 });
  run(`INSERT INTO abono_push (ambito,endpoint,p256dh,auth,equipo) VALUES (?,?,?,?,?)
       ON CONFLICT(endpoint) DO UPDATE SET ambito=excluded.ambito, p256dh=excluded.p256dh, auth=excluded.auth, fallos=0`, [ambito, endpoint, keys.p256dh, keys.auth, String(equipo || '').slice(0, 120)]);
}
const contar = (ambito) => get('SELECT COUNT(*) AS n FROM abono_push WHERE ambito=?', [ambito]).n;

async function enviar(ambito, { title, body, url = '/mi-plan', tag = 'abono' }) {
  const subs = all('SELECT * FROM abono_push WHERE ambito=?', [ambito]), datos = JSON.stringify({ title, body, url, tag });
  let enviadas = 0;
  for (const s of subs) {
    try {
      const r = await fetch(s.endpoint, { method: 'POST', signal: AbortSignal.timeout(10000), body: cifrar(datos, s.p256dh, s.auth),
        headers: { Authorization: encabezadoVapid(s.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal' } });
      if (r.status === 404 || r.status === 410) { run('DELETE FROM abono_push WHERE id=?', [s.id]); continue; }   // el celular la dio de baja
      if (!r.ok) throw new Error('HTTP ' + r.status);
      enviadas++; run('UPDATE abono_push SET fallos=0 WHERE id=?', [s.id]);
    } catch (_) { run('UPDATE abono_push SET fallos=fallos+1 WHERE id=?', [s.id]); }
  }
  run('DELETE FROM abono_push WHERE fallos >= 20');
  return { enviadas, total: subs.length };
}
return { clavesVapid, guardar, contar, enviar };
};
