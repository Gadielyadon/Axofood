'use strict';
// Semanas, meses y cambio de año del dashboard (el cálculo debe ser correcto en fechas límite).
const test = require('node:test');
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
process.env.DATA_DIR =fs.mkdtempSync(path.join(os.tmpdir(),'axo-f-')); process.env.TZ='America/Argentina/Buenos_Aires';
const db=require('../db');
db.run(`INSERT INTO productos (codigo,nombre,precio_unidad) VALUES ('A','A',1)`);
let n=0; const venta=(f,t,quien)=>db.run('INSERT INTO facturas (cliente_id,fecha,total,forma_pago,creado_por) VALUES (?,?,?,?,?)',db.consumidorFinalId,f,t,'efectivo',quien);
const dash=require('../routes/dashboard');
const handler=dash.stack.find(l=>l.route&&l.route.path==='/datos').route.stack[0].handle;
const pedir=(hoy)=>{ db.ahoraLocal=()=>`${hoy} 12:00:00`; let out; handler({headers:{}},{set(){},status(){return this;},end(){},json(x){out=x;}}); return out; };

test('dashboard: semanas, meses y cambio de año', () => {
  // Domingo 1/3/2026: la semana en curso es lun 23/2 → dom 1/3 (cruza febrero/marzo)
  venta('2026-02-22 20:00:00',100,'Ana');   // domingo anterior: semana pasada
  venta('2026-02-23 10:00:00',200,'Ana');   // lunes (semana actual)
  venta('2026-02-28 23:30:00',300,'Luis');  // sábado noche
  venta('2026-03-01 13:00:00',400,'Ana');   // hoy (domingo)
  let d=pedir('2026-03-01');
  assert.equal(d.semanaActual.inicio,'2026-02-23');
  assert.equal(d.semanaActual.total,900,'lunes a domingo incluye 200+300+400');
  assert.equal(d.semanaActual.pasadaCompleta,100);
  assert.equal(d.semanaActual.mismoTramoPasada,100,'lun 16/2 → dom 22/2');
  assert.equal(d.hoy.total,400); assert.equal(d.hoy.ayer,300);
  assert.equal(d.mes.total,400,'marzo solo tiene la venta de hoy'); assert.equal(d.mes.anterior,600,'febrero: 100+200+300');
  assert.equal(d.semanas[7].total,900); assert.equal(d.semanas[6].total,100);
  assert.deepEqual(d.meses.slice(-2).map(m=>[m.mes,m.total]),[['2026-02',600],['2026-03',400]]);
  assert.equal(d.meses[0].mes,'2025-10','6 meses hacia atrás cruzando el año');
  assert.equal(d.diaSemana[6].total,500+0,'domingos: 100 (22/2) + 400 (1/3)');
  const ana=d.meseros.find(m=>m.mesero==='Ana'); assert.equal(ana.hoy_total,400); assert.equal(ana.semana_total,600); assert.equal(ana.mes_total,400);
  // Lunes 2/3: arranca una semana nueva y la anterior pasa a ser "pasada"
  d=pedir('2026-03-02');
  assert.equal(d.semanaActual.total,0); assert.equal(d.semanaActual.pasadaCompleta,900);
  // Cambio de año: sábado 3/1/2026 → semana del lunes 29/12/2025
  venta('2025-12-31 22:00:00',50,'Ana'); venta('2026-01-03 09:00:00',70,'Ana');
  d=pedir('2026-01-03');
  assert.equal(d.semanaActual.inicio,'2025-12-29'); assert.equal(d.semanaActual.total,120);
  assert.equal(d.mes.total,70); assert.equal(d.mes.anterior,50);
  // Hora de la noche: 23:30 se cuenta en su día (no en el siguiente, como pasaba con UTC)
  assert.equal(pedir('2026-02-28').hoy.total,300);

  // Consulta por período (día, mes, año, comparación y fechas al revés)
  const periodo=dash.stack.find(l=>l.route&&l.route.path==='/periodo').route.stack[0].handle;
  const pedirP=(desde,hasta)=>{ db.ahoraLocal=()=>'2026-03-02 12:00:00'; let out; periodo({headers:{},query:{desde,hasta}},{set(){},status(){return this;},end(){},json(x){out=x;}}); return out; };
  const un=pedirP('2026-02-28','2026-02-28');
  assert.equal(un.total,300); assert.equal(un.facturas,1); assert.equal(un.anterior.desde,'2026-02-27');
  const feb=pedirP('2026-02-01','2026-02-28');
  assert.equal(feb.total,600,'febrero: 100+200+300'); assert.equal(feb.serie.length,28); assert.equal(feb.agrupado,'dia');
  assert.equal(feb.anterior.desde,'2026-01-04','mismo largo (28 días) hacia atrás');
  const anio=pedirP('2025-01-01','2025-12-31');
  assert.equal(anio.agrupado,'mes'); assert.equal(anio.serie.length,12); assert.equal(anio.serie[11].total,50);
  assert.equal(pedirP('2026-03-01','2026-02-01').desde,'2026-02-01','si vienen al revés se ordenan');
  assert.equal(pedirP('2026-02-01','2026-02-28').meseros.reduce((a,m)=>a+m.total,0),600);

  db.close();
});
