'use strict';
// Abono del sistema: conexión con la Central de cobros.
//  · Se da de alta solo en la Central (CENTRAL_URL y CENTRAL_CLAVE en el .env) y consulta su estado cada 5 minutos.
//  · Lleva los avisos de la Central al celular del dueño y muestra "Mi plan".
//  · Si la Central lo pide, bloquea las pantallas (nunca los datos ni las ventas que están subiendo).
// Si la Central no contesta, el sistema sigue trabajando con lo último que se supo.
// Es el mismo código en AxoFood y en Agencias: cada "ámbito" es un cliente (en Agencias, una agencia).
const crypto = require('crypto');
const express = require('express');
const crearPush = require('./push');

const CADA = 5 * 60e3;
const err = (m, status = 400) => Object.assign(new Error(m), { status });
const DIA = 864e5;
const hoyAR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const linda = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${d} de ${MES[m - 1]}`; };
const pesos = (n) => '$' + Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });

// Cartel de arriba de la pantalla, para quien no activó las notificaciones
function avisoDe(e) {
  if (!e || !e.activo || !e.vence) return null;
  if (e.informe) return { nivel: 'revision', texto: 'Recibimos tu aviso de pago. Lo estamos confirmando.', cerrable: true };
  const pago = `${pesos(e.monto_exacto)}${e.datos && e.datos.alias ? ` al alias ${e.datos.alias}` : ''}`, dias = Math.round((Date.parse(e.vence) - Date.parse(hoyAR())) / DIA);
  if (e.rechazo) return { nivel: 'vencido', texto: `No pudimos confirmar tu pago: ${e.rechazo.motivo}.`, cerrable: false };
  if (dias > 5) return null;
  if (dias > 0) return { nivel: 'info', texto: `Tu abono vence el ${linda(e.vence)}: ${pago}.`, cerrable: true };
  if (dias === 0) return { nivel: 'hoy', texto: `Hoy vence tu abono: ${pago}.`, cerrable: true };
  return { nivel: 'vencido', texto: `Tu abono venció el ${linda(e.vence)}: ${pago}.`, cerrable: false };
}

function paginaSuspendida(motivo, dueno) {
  const t = String(motivo || (dueno ? 'Entrá a Mi plan para ver cómo regularizarlo.' : 'Avisale al dueño para que lo regularice.')).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sistema suspendido</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#EEF2F7;color:#0F1B33;font:500 16px/1.5 system-ui,sans-serif;padding:20px;box-sizing:border-box}main{background:#fff;border-radius:20px;padding:28px 24px;max-width:420px;box-sizing:border-box}h1{font-size:23px;margin:0 0 8px}p{margin:0 0 14px;color:#4A5672}a,button{display:block;box-sizing:border-box;width:100%;text-align:center;padding:13px;border-radius:12px;font:700 16px system-ui,sans-serif;text-decoration:none;border:0;margin-top:8px;cursor:pointer}a{background:#1B4FD8;color:#fff}button{background:#E9EDF3;color:#33405C}</style></head>
<body><main><h1>El sistema está suspendido</h1><p>${t}</p><p>Tus datos están guardados y no se pierde nada.</p>${dueno ? '<a href="/mi-plan">Ver Mi plan y pagar</a>' : ''}<form method="post" action="/logout"><button>Salir</button></form></main></body></html>`;
}

// sistema: 'axofood' | 'agencias' · carpeta: dónde está instalado (si se copia la base a otra instalación, se da de alta aparte)
// ambitos(): [{ ambito, nombre, url }] · alCambiar(ambito, estado): para que el sistema guarde algo propio
module.exports = function crearAbono({ sistema, get, all, run, carpeta, version = '', ambitos, alCambiar }) {
  run('CREATE TABLE IF NOT EXISTS abono_config (ambito TEXT NOT NULL, clave TEXT NOT NULL, valor TEXT, PRIMARY KEY (ambito, clave))');
  const leer = (a, k) => { const r = get('SELECT valor FROM abono_config WHERE ambito=? AND clave=?', [a, k]); try { return r ? JSON.parse(r.valor) : null; } catch (_) { return null; } };
  const guardarValor = (a, k, v) => run('INSERT INTO abono_config (ambito,clave,valor) VALUES (?,?,?) ON CONFLICT(ambito,clave) DO UPDATE SET valor=excluded.valor', [a, k, JSON.stringify(v)]);
  const push = crearPush({ get, all, run, leer, guardarValor });

  const central = () => String(process.env.CENTRAL_URL || '').trim().replace(/\/+$/, '');
  const claveAlta = () => String(process.env.CENTRAL_CLAVE || '').trim();
  const huella = crypto.createHash('sha256').update(String(carpeta)).digest('hex').slice(0, 24);
  const conexion = (a) => { const c = leer(a, 'conexion'); return central() && c && c.t && c.huella === huella ? c : null; };

  async function llamar(metodo, ruta, clave, cuerpo) {
    let r; try {
      r = await fetch(central() + ruta, { method: metodo, signal: AbortSignal.timeout(15000), body: cuerpo ? JSON.stringify(cuerpo) : undefined,
        headers: { Authorization: 'Bearer ' + clave, 'Content-Type': 'application/json', Accept: 'application/json' } });
    } catch (_) { throw err('No pudimos conectarnos. Probá de nuevo en un rato.', 502); }
    const d = await r.json().catch(() => null);
    if (!r.ok || !d) throw err((d && d.error) || 'No pudimos conectarnos. Probá de nuevo en un rato.', r.status >= 400 && r.status < 500 ? r.status : 502);
    return d;
  }

  async function alta(x) {
    if (!claveAlta()) return null;
    const p = leer(x.ambito, 'alta');              // si se cortó a mitad del alta, se repite con la misma identificación
    const instancia = p && p.huella === huella ? p.instancia : crypto.randomUUID();
    guardarValor(x.ambito, 'alta', { instancia, huella });
    const d = await llamar('POST', '/api/central/registrar', claveAlta(), { sistema, instancia, nombre: x.nombre, url: x.url || leer(x.ambito, 'url'), vence: x.vence, version });
    guardarValor(x.ambito, 'conexion', { t: d.token, huella }); guardarValor(x.ambito, 'estado', null); guardarValor(x.ambito, 'ultimo_aviso', 0);
    return conexion(x.ambito);
  }

  const estado = (a) => (conexion(a) ? leer(a, 'estado') : null);
  const guardarEstado = (a, d) => {
    d.sincronizado = Date.now(); guardarValor(a, 'estado', d);
    if (alCambiar) try { alCambiar(a, d); } catch (e) { console.error('[abono]', e.message); }
    entregar(a, d).catch((e) => console.error('[abono]', e.message));
    return d;
  };

  // Manda al celular lo que la Central dejó anotado, una sola vez cada cosa
  const entregando = new Set();
  async function entregar(a, d) {
    if (entregando.has(a) || !push.contar(a)) return;
    entregando.add(a);
    try {
      for (const v of d.avisos || []) {
        if (v.id <= (leer(a, 'ultimo_aviso') || 0)) continue;
        const r = await push.enviar(a, { title: v.titulo, body: v.texto, tag: 'abono-' + v.id });
        if (!r.enviadas) break;                    // no llegó a ningún celular: se intenta en la próxima vuelta
        guardarValor(a, 'ultimo_aviso', v.id);
      }
    } finally { entregando.delete(a); }
  }

  const deAmbito = (a) => ambitos().find((x) => x.ambito === a);
  const enCurso = new Map();
  function sincronizar(a) {                        // si ya se está consultando, se espera esa misma respuesta
    if (!enCurso.has(a)) enCurso.set(a, (async () => {
      const x = deAmbito(a); if (!central() || !x) return null;
      const c = conexion(a) || await alta(x); if (!c) return null;
      const q = new URLSearchParams({ v: version, e: x.nombre || '', u: x.url || leer(a, 'url') || '', c: String(push.contar(a)) });
      return guardarEstado(a, await llamar('GET', '/api/central/estado?' + q, c.t));
    })().finally(() => enCurso.delete(a)));
    return enCurso.get(a);
  }
  async function vuelta() { for (const x of ambitos()) { try { await sincronizar(x.ambito); } catch (e) { if (e.status !== 502) console.error(`[abono] ${x.ambito}: ${e.message}`); } } }
  let reloj = null;
  function iniciar() { if (reloj || !central()) return; setTimeout(vuelta, 5000).unref(); reloj = setInterval(vuelta, CADA); reloj.unref(); }

  const paraPantalla = (a, d) => { if (!d) return { ok: true, conectado: false }; const { avisos, ...e } = d; return { ok: true, conectado: d.activo !== false, celulares: push.contar(a), ...e }; };

  // ambitoDe(req) · esDueno(req): solo el dueño ve y paga el abono
  function rutas({ ambitoDe, esDueno }) {
    const r = express.Router();
    const solo = (req, res, next) => (esDueno(req) ? next() : res.status(403).json({ ok: false, error: 'Solo el administrador' }));
    // La dirección pública se aprende sola la primera vez que el dueño entra con candado (https)
    r.use('/api/mi-plan', (req, res, next) => { const a = ambitoDe(req); if (req.secure && esDueno(req) && !leer(a, 'url')) guardarValor(a, 'url', 'https://' + req.get('host')); next(); });
    const hacer = (f) => async (req, res) => { res.set('Cache-Control', 'no-store'); try { res.json(await f(req, ambitoDe(req))); } catch (e) { if (!e.status) console.error('[abono]', e); res.status(e.status || 500).json({ ok: false, error: e.status ? e.message : 'No se pudo completar. Probá de nuevo.' }); } };
    const pedir = async (a, ruta, cuerpo) => { const c = conexion(a); if (!c) throw err('Este sistema todavía no está conectado', 409); return guardarEstado(a, await llamar('POST', ruta, c.t, cuerpo)); };
    r.get('/api/mi-plan', solo, hacer(async (req, a) => {
      try { return paraPantalla(a, await sincronizar(a)); } catch (e) { const g = estado(a); if (g) return { ...paraPantalla(a, g), sin_conexion: true }; if (!conexion(a)) return { ok: true, conectado: false }; throw e; }
    }));
    r.get('/api/mi-plan/aviso', solo, hacer((req, a) => {
      const e = estado(a); if (!e) return { ok: true, conectado: false };
      return { ok: true, conectado: e.activo !== false, aviso: avisoDe(e), mensaje: e.mensaje || null, elegir_dia: e.activo !== false && !e.dia_fijado };
    }));
    r.post('/api/mi-plan/dia', solo, hacer(async (req, a) => paraPantalla(a, await pedir(a, '/api/central/dia', { dia: req.body && req.body.dia }))));
    r.post('/api/mi-plan/informar', solo, hacer(async (req, a) => paraPantalla(a, await pedir(a, '/api/central/informar', { comprobante: (req.body && req.body.comprobante) || null, nota: (req.body && req.body.nota) || null }))));
    r.get('/api/push/clave', solo, hacer(() => ({ ok: true, publicKey: push.clavesVapid().publicKey })));
    r.post('/api/push/suscribir', solo, hacer((req, a) => {
      const primero = !push.contar(a); push.guardar(a, req.body && req.body.subscription, req.get('user-agent'));
      if (primero) { const e = estado(a), u = e && e.avisos && e.avisos[e.avisos.length - 1]; if (u) guardarValor(a, 'ultimo_aviso', u.id); }   // lo viejo ya lo ve en pantalla
      sincronizar(a).catch(() => {});
      return { ok: true, celulares: push.contar(a) };
    }));
    r.post('/api/push/probar', solo, hacer(async (req, a) => ({ ok: true, ...(await push.enviar(a, { title: 'Mi plan', body: 'Las notificaciones funcionan en este celular.', tag: 'abono-prueba' })) })));
    return r;
  }

  // Suspendido: no se abren pantallas. Los pedidos que guardan datos pasan siempre, así no se pierde nada que esté a medio hacer.
  function bloqueo({ ambitoDe, esDueno, conSesion, libres }) {
    return (req, res, next) => {
      if (!['GET', 'HEAD'].includes(req.method) || !conSesion(req) || libres.test(req.path)) return next();
      const e = estado(ambitoDe(req)); if (!e || !e.suspendido) return next();
      res.status(403).set('Cache-Control', 'no-store');
      if (req.path.startsWith('/api/') || String(req.get('accept') || '').startsWith('application/json')) return res.json({ error: 'El sistema está suspendido' });
      res.send(paginaSuspendida(e.suspendido_motivo, esDueno(req)));
    };
  }

  return { rutas, bloqueo, iniciar, sincronizar, estado, push };
};
module.exports.avisoDe = avisoDe;
module.exports.paginaSuspendida = paginaSuspendida;
