import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initial,action,chat,receipt,claimOutbox,completeOutbox,parseReceiptOCR,command,OFFICIAL,TEST_ADMIN} from '../lib/domain.mjs';
import {customerTurn} from '../lib/conversation.mjs';
import {classifyInbound,restoreFormerCourier,isLinkedSelf,linkedNumber,checkoutForLinkedAccount} from '../lib/whatsapp-routing.mjs';
const seed=JSON.parse(fs.readFileSync(new URL('../lib/seed.json',import.meta.url)));
const courier='51900000002',other='51900000003',second='51900000004';
const fresh=()=>{const s=initial(seed,true);s.settings.courier=courier;return s;};
const remote=n=>n+'@s.whatsapp.net';
const normalize=j=>String(j||'').replace(/:\d+(?=@)/,'');
const classify=(s,sender,text,extra={})=>classifyInbound(s,{sender,remote:remote(sender),text,...extra});
const buy='quiero una fresa con crema de 8 oz';
const payload={action:'checkout',address:'Dirección de simulación',payment:'Yape',items:[{productId:'fresas-vaso-8oz',quantity:1}]};

for(const n of [OFFICIAL,TEST_ADMIN,other,second])test('Pedido normal: '+(n===OFFICIAL?'admin oficial':n===TEST_ADMIN?'admin de prueba':n===other?'cliente A':'cliente B'),()=>{
 const s=fresh();assert.equal(classify(s,n,buy).role,'customer');
 const answer=customerTurn(s,remote(n),buy,{contact:n});
 assert.match(answer,/8 oz/i);assert.equal(s.chats[remote(n)].items[0].productId,'fresas-vaso-8oz');
});
test('Administradores conservan comandos y los clientes no adquieren permisos',()=>{
 const s=fresh();
 for(const n of [OFFICIAL,TEST_ADMIN])assert.deepEqual(classify(s,n,'/admin'),{role:'owner',instruction:'/admin'});
 assert.equal(classify(s,other,'/admin').role,'ignore');assert.equal(classify(s,other,'/aprobar CR-123').role,'ignore');
});
test('Cuenta vinculada puede administrarse a sí misma, no responderse en bucle',()=>{
 const s=fresh();
 assert.equal(classify(s,other,'/admin',{fromMe:true,self:true}).role,'owner');
 assert.equal(classify(s,other,buy,{fromMe:true,self:true}).role,'ignore');
 assert.equal(classify(s,other,'/admin',{fromMe:true,self:false}).role,'ignore');
});
test('Respuesta del admin a conversación común no se confunde con aprobación',()=>{
 const s=fresh();assert.equal(classify(s,OFFICIAL,'sí',{quotedId:'conversacion'}).role,'customer');
});
test('Solo administrador puede aprobar comprobante vigente por respuesta citada',()=>{
 const s=fresh(),o={id:'CR-TEST',state:'review',receipt:{hash:'receipt'}};
 s.orders[o.id]=o;s.outbox.push({proofOrder:o.id,proofHash:'receipt',sent:1,messageId:'proof'});
 assert.deepEqual(classify(s,OFFICIAL,'sí',{quotedId:'proof'}),{role:'owner',instruction:'/aprobar '+o.id});
 assert.equal(classify(s,other,'sí',{quotedId:'proof'}).role,'customer');
 o.state='confirmed';assert.equal(classify(s,OFFICIAL,'sí',{quotedId:'proof'}).role,'ignore');
});
test('Repartidor actual mantiene atención manual, incluso con identidad LID conocida',()=>{
 const s=fresh();assert.equal(classify(s,courier,buy).role,'courier');s.courierRoute={number:courier,jid:'12345@lid'};
 assert.equal(classify(s,'',buy,{remote:'12345@lid'}).role,'courier');
});
test('Antiguo repartidor vuelve a realizar pedidos sin borrar historial',()=>{
 const s=fresh();command(s,remote(courier),'Consulta anterior','courier');
 assert.equal(s.chats[remote(courier)].paused,true);
 s.settings.courier=second;
 assert.equal(classify(s,courier,buy).role,'customer');
 restoreFormerCourier(s,remote(courier));
 assert.equal(s.chats[remote(courier)].history.length,1);
 assert.match(customerTurn(s,remote(courier),buy),/8 oz/i);
});
test('Pausa intencional de un cliente se mantiene',()=>{
 const s=fresh();s.chats[remote(other)]={stage:'start',items:[],history:[],paused:true};
 restoreFormerCourier(s,remote(other));assert.equal(customerTurn(s,remote(other),buy),null);
});
test('Cambio de cuenta conserva identidad administrativa, Yape y repartidor',async()=>{
 const s=fresh(),settings=structuredClone(s.settings);
 for(const n of [other,second,OFFICIAL]){
  const actual=await linkedNumber({user:{id:n+':4@s.whatsapp.net'}},normalize);
  assert.equal(actual,n);
  const r=checkoutForLinkedAccount(s,{...payload,whatsapp:'51999999999'},actual);
  assert.equal(r.whatsapp,n);assert.equal(s.orders[r.id].subtotal,8);
 }
 assert.deepEqual(s.settings,settings);
});
test('Identidad LID se resuelve solo por mapeo de WhatsApp',async()=>{
 const current={user:{id:'123456789012@lid'},signalRepository:{lidMapping:{getPNForLID:async()=>remote(other)}}};
 assert.equal(await linkedNumber(current,normalize),other);
 assert.equal(await linkedNumber({user:{id:'123456789012@lid'}},normalize),null);
});
test('Cuenta desconectada/no identificada no reserva inventario ni desvía a número anterior',()=>{
 const s=fresh();for(const n of [null,'','123@lid','+51900000003'])assert.throws(()=>checkoutForLinkedAccount(s,payload,n),e=>e.status===503);
 assert.equal(Object.keys(s.orders).length,0);
});

test('Un admin que compra desde otro número también puede enviar su comprobante y completar el flujo OCR',()=>{
 const s=fresh();
 action(s,{action:'settings',settings:{yapeNumber:'900000005',yapeName:'Titular Demo'}},true);
 const r=checkoutForLinkedAccount(s,payload,other), customer=remote(TEST_ADMIN);
 assert.equal(classify(s,TEST_ADMIN,r.id).role,'customer');
 chat(s,customer,r.id);
 assert.equal(s.orders[r.id].state,'payment_pending');
 assert.equal(classify(s,TEST_ADMIN,'').role,'customer'); // una imagen sin texto
 const day=new Intl.DateTimeFormat('es-PE',{timeZone:'America/Lima',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date());
 const ocr=parseReceiptOCR('Yapeaste a Titular Demo\nS/ 8.00\n'+day+'\nNro. de operación: 12345678\n***005');
 receipt(s,customer,'data:image/png;base64,AA','mock-image',ocr);
 const job=claimOutbox(s);
 assert.equal(job.to,OFFICIAL);assert.equal(job.proofOrder,r.id);
 completeOutbox(s,job,true);
 assert.equal(s.orders[r.id].state,'confirmed');
 assert.equal(s.outbox.filter(x=>x.deliveryOrder===r.id&&x.to===courier).length,1);
});

test('Chat personal desde cada cuenta vinculada: comandos de administración reales, sin bucles',async()=>{
 for(const n of [OFFICIAL,TEST_ADMIN,other,second]){
  const s=fresh(),current={user:{id:n+':3@s.whatsapp.net',lid:'1234567890@lid'}};
  for(const who of [remote(n),'1234567890@lid']){
   const key={fromMe:true,remoteJid:who};
   const self=await isLinkedSelf(current,key,normalize);assert.equal(self,true);
   const r=classifyInbound(s,{self,fromMe:true,sender:n,remote:who,text:'/admin'});assert.equal(r.role,'owner');
   assert.match(command(s,who,r.instruction,r.role),/admin|COCO RICCO/i);
  }
  assert.equal(await isLinkedSelf(current,{fromMe:true,remoteJid:remote(courier),senderPn:remote(n)},normalize),false);
  assert.equal(await isLinkedSelf(current,{fromMe:false,remoteJid:remote(n)},normalize),false);
 }
});
test('Autenticación del chat personal puede usar el mapeo LID, sin inferir el teléfono',async()=>{
 const current={user:{id:remote(other)},signalRepository:{lidMapping:{getPNForLID:async j=>j==='12345@lid'?remote(other):remote(second)}}};
 assert.equal(await isLinkedSelf(current,{fromMe:true,remoteJid:'12345@lid'},normalize),true);
 assert.equal(await isLinkedSelf(current,{fromMe:true,remoteJid:'54321@lid'},normalize),false);
});
