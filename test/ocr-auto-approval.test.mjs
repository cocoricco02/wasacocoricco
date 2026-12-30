import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initial,action,chat,receipt,command,claimOutbox,completeOutbox,acknowledgeDelivery,setOutboxTransport,parseReceiptOCR,quotedProofDecision} from '../lib/domain.mjs';
const seed=JSON.parse(fs.readFileSync(new URL('../lib/seed.json',import.meta.url)));
const customer='51900000001@s.whatsapp.net',courier='51900000002',media='data:image/png;base64,AA';
const fresh=()=>{const s=initial(seed,true);s.settings.courier=courier;action(s,{action:'settings',settings:{yapeNumber:'900000003',yapeName:'Titular Demo'}},true);return s;};
const admin=(s,t)=>command(s,'admin-demo',t,'owner');
const today=()=>new Intl.DateTimeFormat('es-PE',{timeZone:'America/Lima',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date());
const proof=(amount=12,op='12345678',recipient='Titular Demo',digits='003',date=today())=>parseReceiptOCR('Yapeaste a '+recipient+'\nS/ '+amount.toFixed(2)+'\n'+date+'\nNro. de operación: '+op+(digits?'\n***'+digits:''));
const checkout=(s)=>{const r=action(s,{action:'checkout',address:'Dirección ficticia',payment:'Yape',items:[{productId:'fresas-vaso-12oz',quantity:1}]});chat(s,customer,r.id);return s.orders[r.id];};
const proofJob=(s,o,ocr=proof(),hash='picture-1')=>{receipt(s,customer,media,hash,ocr);assert.equal(o.state,'review');assert.equal(o.delivery,undefined);const j=claimOutbox(s);assert.equal(j.to,s.settings.owner);assert.equal(j.proofOrder,o.id);assert.ok(j.media);return j;};
const customerMessages=s=>s.outbox.filter(x=>x.to===customer).map(x=>x.text);
const courierJobs=(s,o)=>s.outbox.filter(x=>x.deliveryOrder===o.id);
test('todos los datos coinciden: envío al admin antes de aprobar y pedido a repartidor sin comandos',()=>{
 const s=fresh(),o=checkout(s),j=proofJob(s,o);
 assert.match(j.text,/ACEPTACIÓN AUTOMÁTICA PREVISTA/);assert.equal(o.paymentApproved,undefined);
 assert.match(admin(s,'/aprobar '+o.id),/Espera/);
 setOutboxTransport(s,j,'proof-1',s.settings.owner+'@s.whatsapp.net');completeOutbox(s,j,true);
 assert.equal(o.state,'confirmed');assert.equal(o.paymentApprovalMode,'ocr');assert.equal(o.receipt.status,'approved');assert.equal(o.receipt.forwardStatus,'sent');
 assert.equal(quotedProofDecision(s,'proof-1','sí'),null);
 assert.equal(courierJobs(s,o).length,1);assert.equal(courierJobs(s,o)[0].to,courier);
 assert.match(courierJobs(s,o)[0].text,/Cobre únicamente su servicio de delivery/);
 assert.ok(customerMessages(s).some(t=>/Comprobante aceptado automáticamente/.test(t)));
 assert.ok(!customerMessages(s).some(t=>/YA FUE ENVIADO|YA RECIBIÓ/.test(t)));
 assert.equal(s.outbox.find(x=>x.id===j.id).media,undefined);
 assert.doesNotMatch(JSON.stringify(action(s,{action:'dashboard'},true)),/data:image|12345678|picture-1/);
 assert.equal(completeOutbox(s,j,true),false);assert.equal(courierJobs(s,o).length,1);
});
test('tras envío al servidor avisa al cliente una sola vez; recepción no duplica',()=>{
 const s=fresh(),o=checkout(s),j=proofJob(s,o);completeOutbox(s,j,true);
 const delivery=claimOutbox(s);assert.equal(delivery.deliveryOrder,o.id);completeOutbox(s,delivery,true);
 assert.equal(o.delivery.status,'submitted');assert.equal(customerMessages(s).filter(t=>/YA FUE ENVIADO/.test(t)).length,1);
 assert.match(customerMessages(s).find(t=>/YA FUE ENVIADO/.test(t)),/pendientes de su recepción/);
 acknowledgeDelivery(s,'CR'+delivery.id,3);assert.equal(o.delivery.status,'received');
 assert.equal(customerMessages(s).filter(t=>/YA FUE ENVIADO|YA RECIBIÓ/.test(t)).length,1);
});
test('si llega confirmación de recepción primero, aviso dice que ya recibió',()=>{
 const s=fresh(),o=checkout(s);completeOutbox(s,proofJob(s,o),true);
 const j=claimOutbox(s);setOutboxTransport(s,j,'courier-early',courier+'@s.whatsapp.net');
 assert.equal(acknowledgeDelivery(s,'courier-early',3),true);completeOutbox(s,j,true);
 assert.equal(customerMessages(s).filter(t=>/YA RECIBIÓ/.test(t)).length,1);
});
for(const [title,ocr,alert] of [
 ['monto menor',()=>proof(10),/Importe distinto/],
 ['monto mayor',()=>proof(15),/Importe distinto/],
 ['titular diferente',()=>proof(12,'12345678','Otro Titular'),/titular/i],
 ['titular abreviado',()=>proof(12,'12345678','Titular D.'),/titular/i],
 ['dígitos diferentes',()=>proof(12,'12345678','Titular Demo','777'),/Últimos dígitos distintos/],
 ['sin dígitos visibles',()=>proof(12,'12345678','Titular Demo',''),/últimos dígitos/i],
 ['fecha pasada',()=>proof(12,'12345678','Titular Demo','003','01 ene 2020'),/Fecha anterior/],
 ['operación ilegible',()=>parseReceiptOCR('Yapeaste a Titular Demo\nS/ 12.00\n'+today()+'\n***003'),/operación no identificado/],
 ['captura ilegible',()=>null,/poco legible/]
]){
 test(title+' requiere decisión del dueño',()=>{const s=fresh(),o=checkout(s),j=proofJob(s,o,ocr());assert.match(j.text,alert);assert.match(j.text,/REVISIÓN MANUAL/);completeOutbox(s,j,true);assert.equal(o.state,'review');assert.equal(courierJobs(s,o).length,0);admin(s,'/rechazar '+o.id);assert.equal(o.state,'payment_pending');});
}
test('monto diferente aceptado manualmente, pedido único y aviso al cliente',()=>{
 const s=fresh(),o=checkout(s),j=proofJob(s,o,proof(10));completeOutbox(s,j,true);assert.match(admin(s,'/aprobar '+o.id),/Cambio guardado/);
 assert.equal(o.paymentApprovalMode,'manual');assert.equal(courierJobs(s,o).length,1);
 completeOutbox(s,claimOutbox(s),true);assert.ok(customerMessages(s).some(t=>/Pago aprobado por Coco Ricco/.test(t)));assert.ok(customerMessages(s).some(t=>/YA FUE ENVIADO/.test(t)));
});
test('operación repetida en otra imagen y otro pedido no permite autoaprobación',()=>{
 const s=fresh(),a=checkout(s);completeOutbox(s,proofJob(s,a),true);assert.equal(a.state,'confirmed');
 const b=checkout(s),j=proofJob(s,b,proof(),'picture-2');assert.match(j.text,/Operación ya presentada/);completeOutbox(s,j,true);assert.equal(b.state,'review');assert.equal(courierJobs(s,b).length,0);
});
test('misma operación de pedido rechazado no puede reintentarse para aprobación automática',()=>{
 const s=fresh(),o=checkout(s),j=proofJob(s,o,proof(10));completeOutbox(s,j,true);admin(s,'/rechazar '+o.id);
 const j2=proofJob(s,o,proof(),'picture-2');assert.match(j2.text,/Operación ya presentada para este pedido/);completeOutbox(s,j2,true);assert.equal(o.state,'review');
});
test('falla de envío de comprobante: no libera productos ni notifica repartidor',()=>{
 const s=fresh(),o=checkout(s),j=proofJob(s,o);completeOutbox(s,j,false,Date.now(),true);
 assert.equal(o.state,'payment_pending');assert.equal(o.paymentApproved,undefined);assert.equal(courierJobs(s,o).length,0);
});
test('falla definitiva de repartidor: no afirma que fue informado y comunica problema',()=>{
 const s=fresh(),o=checkout(s);completeOutbox(s,proofJob(s,o),true);const j=claimOutbox(s);completeOutbox(s,j,false,Date.now(),true);
 assert.equal(o.delivery.status,'failed');assert.ok(customerMessages(s).some(t=>/todavía no pudimos enviar/.test(t)));assert.ok(!customerMessages(s).some(t=>/YA FUE ENVIADO|YA RECIBIÓ/.test(t)));
});
test('admin puede desactivar OCR automático, sin cambiar los pagos ni destinatarios',()=>{
 const s=fresh(),o=checkout(s);assert.match(admin(s,'/ocrauto no'),/DESACTIVADO/);assert.equal(command(s,customer,'/ocrauto si','customer'),null);
 const j=proofJob(s,o);completeOutbox(s,j,true);assert.equal(o.state,'review');assert.equal(o.paymentApproved,undefined);admin(s,'/aprobar '+o.id);assert.equal(o.paymentApprovalMode,'manual');
});
test('desactivar mientras está en cola no autoaprueba',()=>{
 const s=fresh(),o=checkout(s),j=proofJob(s,o);admin(s,'/ocrauto no');completeOutbox(s,j,true);assert.equal(o.state,'review');assert.equal(o.paymentApproved,undefined);assert.ok(s.outbox.some(x=>x.to===s.settings.owner&&/desactivó la aprobación automática/.test(x.text)));
});
test('sin titular configurado no autoaprueba incluso con importe y dígitos correctos',()=>{
 const s=fresh();s.settings.yapeName='';const o=checkout(s),j=proofJob(s,o);assert.match(j.text,/Falta configurar el titular/);completeOutbox(s,j,true);assert.equal(o.state,'review');
});
test('comprobante enviado después de vencimiento de reserva pasa a revisión',()=>{
 const s=fresh(),o=checkout(s),j=proofJob(s,o);completeOutbox(s,j,true,o.expiresAt+1);assert.equal(o.state,'review');assert.equal(o.paymentApproved,undefined);assert.ok(s.outbox.some(x=>x.to===s.settings.owner&&/superó su plazo/.test(x.text)));
});
