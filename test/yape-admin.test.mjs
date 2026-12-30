import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initial,action,view,command,chat,receipt,claimOutbox,completeOutbox,parseReceiptOCR,expire,OFFICIAL,TEST_ADMIN} from '../lib/domain.mjs';
import {customerTurn} from '../lib/conversation.mjs';

const seed=JSON.parse(fs.readFileSync(new URL('../lib/seed.json', import.meta.url)));
const fresh=()=>initial(seed,true);
const admin=OFFICIAL+'@s.whatsapp.net', other=TEST_ADMIN+'@s.whatsapp.net', customer='qa-customer';
const now=Date.now();
const testPhone='900000001', testPhone2='900000002';
const run=(s,text,who=admin,t=now,role='owner')=>command(s,who,text,role,t);
const stage=(s,text,who=admin,t=now)=>{
 const response=run(s,text,who,t);
 assert.match(response,/CONFIRMAR CAMBIO DE CUENTA YAPE/);
 const code=response.match(/\/confirmaryape ([A-F0-9]{6})/)?.[1];assert.ok(code);
 return code;
};
const confirm=(s,code,who=admin,t=now)=>run(s,'/confirmaryape '+code,who,t);
const configure=(s,phone=testPhone,name='Titular Simulado')=>confirm(s,stage(s,'/yape '+phone+' | '+name));

test('menú y consulta Yape sin mutaciones',()=>{
 const s=fresh(),rev=s.revision;
 const r=run(s,'/admin');for(const c of ['/yape','/yapenumero','/yapenombre'])assert.ok(r.includes(c));
 assert.match(run(s,'/yape'),/Sin configurar/);assert.equal(s.revision,rev);
});
test('configurar número y titular en dos pasos; normaliza espacios y país',()=>{
 const s=fresh();const code=stage(s,'/yape +51 900 000 001 |  Titular   Simulado ');
 assert.equal(view(s).payment.number,OFFICIAL);assert.equal(view(s).payment.name,'');
 assert.match(confirm(s,code),/CUENTA YAPE ACTUALIZADA/);
 assert.deepEqual(view(s).payment,{number:'51'+testPhone,name:'Titular Simulado'});
 assert.equal(s.settings.owner,OFFICIAL);assert.equal(s.yapeChangePending,undefined);
 assert.match(confirm(s,code),/No tienes un cambio/);
});
test('no cambia datos inválidos y no permite modificar número sin titular configurado',()=>{
 const s=fresh();const before=view(s).payment;
 for(const msg of ['/yape 111234567 | Nombre Prueba','/yape 900000001 | 12345','/yape 900000001','/yape 900000001 | A','/yapenumero 900000001','/yape 900000001 | Nombre | Texto']){
  assert.match(run(s,msg),/⚠️/);assert.deepEqual(view(s).payment,before);
  assert.equal(s.yapeChangePending,undefined);
 }
});
test('permite cambiar por separado número y titular, con confirmación',()=>{
 const s=fresh();configure(s);
 let code=stage(s,'/yapenumero '+testPhone2);assert.equal(view(s).payment.number,'51'+testPhone);
 confirm(s,code);assert.deepEqual(view(s).payment,{number:'51'+testPhone2,name:'Titular Simulado'});
 code=stage(s,'/yapenombre Nuevo Titular Simulado');assert.equal(view(s).payment.name,'Titular Simulado');
 confirm(s,code);assert.deepEqual(view(s).payment,{number:'51'+testPhone2,name:'Nuevo Titular Simulado'});
});
test('solo el chat administrador iniciador y el código vigente permiten confirmar',()=>{
 const s=fresh();const code=stage(s,'/yape '+testPhone+' | Titular Simulado');
 assert.match(confirm(s,code,other),/No tienes/);
 assert.equal(run(s,'/confirmaryape '+code,customer,now,'customer'),null);
 assert.match(run(s,'/confirmaryape incorrecto'),/Código incorrecto/);
 assert.equal(view(s).payment.number,OFFICIAL);
 const code2=stage(s,'/yape '+testPhone2+' | Titular Alternativo');
 assert.notEqual(code,code2);assert.match(confirm(s,code),/Código incorrecto/);assert.match(confirm(s,code2),/ACTUALIZADA/);
 assert.equal(view(s).payment.number,'51'+testPhone2);
});
test('no administra Yape un cliente ni repartidor',()=>{
 const s=fresh();
 assert.equal(run(s,'/yape '+testPhone+' | Titular Simulado',customer,now,'customer'),null);
 assert.equal(run(s,'/yape '+testPhone+' | Titular Simulado',customer,now,'courier'),null);
 assert.equal(s.yapeChangePending,undefined);assert.equal(view(s).payment.number,OFFICIAL);
});
test('cancelar o dejar vencer no cambia destino de pagos',()=>{
 const s=fresh();let code=stage(s,'/yape '+testPhone+' | Titular Simulado');assert.match(run(s,'/cancelaryape'),/cancelado/);
 assert.match(confirm(s,code),/No tienes/);
 code=stage(s,'/yape '+testPhone2+' | Otro Titular');expire(s,now+300001);
 assert.equal(s.yapeChangePending,undefined);assert.match(confirm(s,code,admin,now+300001),/No tienes/);assert.equal(view(s).payment.number,OFFICIAL);
});
test('actualización desde el panel web invalida una confirmación WhatsApp anterior',()=>{
 const s=fresh(),code=stage(s,'/yape '+testPhone+' | Titular Simulado');
 action(s,{action:'settings',settings:{yapeNumber:testPhone2,yapeName:'Titular Web'}},true,now);
 assert.match(confirm(s,code),/No tienes/);assert.deepEqual(view(s).payment,{number:'51'+testPhone2,name:'Titular Web'});
});
test('nuevos pedidos usan nueva cuenta; anteriores y OCR conservan cuenta reservada',()=>{
 const s=fresh();configure(s);
 const makeOrder=()=>action(s,{action:'checkout',address:'Dirección simulada',payment:'Yape',items:[{productId:'fresas-vaso-12oz',quantity:1}]},false,now);
 const old=makeOrder();assert.match(chat(s,customer,old.id),/900 000 001 · Titular: Titular Simulado/);
 configure(s,testPhone2,'Nuevo Titular');
 assert.match(customerTurn(s,'qa-next','¿A nombre de quién está el Yape?'),/900 000 002 · Titular: Nuevo Titular/);
 const newOrder=makeOrder();assert.deepEqual(s.orders[newOrder.id].payTo,{number:'51'+testPhone2,name:'Nuevo Titular'});
 assert.deepEqual(s.orders[old.id].payTo,{number:'51'+testPhone,name:'Titular Simulado'});
 const today=new Intl.DateTimeFormat('es-PE',{timeZone:'America/Lima',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(now));
 receipt(s,customer,'data:image/png;base64,AA','qa-ocr-old',parseReceiptOCR('Yapeaste a Nuevo Titular\nS/ 12.00\n'+today+'\nNro. de operación: 98765432\n***002'));
 const job=claimOutbox(s);assert.equal(job.to,OFFICIAL);assert.match(job.text,/Yape esperado: 900 000 001/);assert.match(job.text,/Últimos dígitos distintos/);
 assert.equal(s.orders[old.id].state,'review');assert.equal(s.orders[old.id].paymentApproved,undefined);
 completeOutbox(s,job,true);assert.equal(s.orders[old.id].state,'review');
});
test('aviso del cobro de delivery está en mayúsculas y negrita en revisión, pago y confirmación',()=>{
 const s=fresh();
 const warning=/🛵 \*LA TARIFA DE DELIVERY SE PAGA DIRECTAMENTE AL REPARTIDOR\.\*/;
 const c=s.chats[customer]={stage:'address',items:[{productId:'fresas-vaso-12oz',name:'Fresas con Crema — 12 oz Mega',price:12,quantity:1,selectedToppings:[],selectedSyrups:[]}],history:[]};
 assert.match(chat(s,customer,'Dirección simulada'),warning);
 const pending=chat(s,customer,'sí');assert.match(pending,warning);
 const o=Object.values(s.orders).find(x=>x.customer===customer);
 assert.ok(o);receipt(s,customer,'data:image/png;base64,AA','qa-bold-shipping',null);
 const job=claimOutbox(s);completeOutbox(s,job,true);
 run(s,'/aprobar '+o.id);
 assert.ok(s.outbox.some(x=>x.to===customer&&x.text.includes('Pedido confirmado')&&warning.test(x.text)));
});
