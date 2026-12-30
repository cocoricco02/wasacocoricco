import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initial,action,avail,command,chat,receipt,claimOutbox,completeOutbox,acknowledgeDelivery,addonAvailable,view,parseReceiptOCR,ordersForWeb,isAdminNumber,OFFICIAL,TEST_ADMIN,quotedProofDecision,setOutboxTransport} from '../lib/domain.mjs';
import {customerTurn} from '../lib/conversation.mjs';
const seed=JSON.parse(fs.readFileSync(new URL('../lib/seed.json',import.meta.url)));
const f='fresas-vaso-12oz',p='paleta-oreo-nestle',customer='51900000001@s.whatsapp.net',courier='51900000002';
const fresh=()=>{const s=initial(seed,true);s.settings.courier=courier;return s};
const prod=(s,id)=>s.catalog.products.find(x=>x.id===id);
// Restore a historical cash order for tests of pre-migration fulfillment compatibility.
const checkout=(s,id=f,q=1,payment='Efectivo Contra Entrega',toppings=[])=>{const result=action(s,{action:'checkout',address:'Dirección de simulación',payment:'Yape',items:[{productId:id,quantity:q,nestleChoice:'con',selectedToppings:toppings}]});s.orders[result.id].payment=payment;return result;};
const confirm=(s,id)=>chat(s,customer,id);
const admin=(s,t)=>command(s,'admin',t,'owner');
test('fresas disponibles sin número inventado',()=>{const s=fresh();assert.equal(avail(s,prod(s,f)),Infinity);const x=view(s).catalog.products.find(p=>p.id===f);assert.equal(x.availableStock,null);assert.equal(x.inStock,true)});
test('fresas preparadas aceptan varias unidades y no descuentan',()=>{const s=fresh();const o=checkout(s,f,9);confirm(s,o.id);assert.equal(prod(s,f).stock,null);assert.equal(avail(s,prod(s,f)),Infinity)});
test('fresas agotadas no permiten nuevas compras',()=>{const s=fresh();admin(s,'/agotado fresas con crema');assert.throws(()=>checkout(s),/no está disponible/)});
test('activar todos los tamaños',()=>{const s=fresh();admin(s,'/agotado fresas con crema');admin(s,'/disponible fresas con crema');assert.ok(s.catalog.products.filter(x=>x.category==='fresas').every(x=>avail(s,x)>0))});
test('inventario histórico pasa a disponibilidad sin conservar unidades ficticias',()=>{const s=fresh(),x=prod(s,f);delete x.inventoryMode;delete x.available;x.stock=3;assert.equal(avail(s,x),Infinity);x.stock=null;assert.equal(avail(s,x),0)});
test('paleta sigue descontando exactamente una vez',()=>{const s=fresh();const o=checkout(s,p,2);assert.equal(avail(s,prod(s,p)),1);confirm(s,o.id);assert.equal(prod(s,p).stock,1);confirm(s,o.id);assert.equal(prod(s,p).stock,1)});
test('no vender 5 cuando hay 3 paletas',()=>assert.throws(()=>checkout(fresh(),p,5),/Solo hay 3/));
test('stock por nombre',()=>{const s=fresh();assert.match(admin(s,'/stock paleta de oreo 7'),/Cambio guardado/);assert.equal(prod(s,p).stock,7)});
test('stock numérico rechazado en preparados',()=>{const s=fresh();assert.match(admin(s,'/stock fresas con crema 12 oz 3'),/prepara al momento/)});
test('topping agotado rechaza una compra',()=>{const s=fresh();admin(s,'/topping Chinchin agotado');assert.throws(()=>checkout(s,f,1,'Efectivo Contra Entrega',['Chinchin']),/no está disponible/)});
test('topping disponible no consume unidades',()=>{const s=fresh();admin(s,'/topping Chinchin disponible');const o=checkout(s,f,21,'Efectivo Contra Entrega',['Chinchin']);confirm(s,o.id);assert.equal(addonAvailable(s,'toppings','Chinchin'),null)});
test('legacy topping stock positivo se convierte en disponible',()=>{const s=fresh();s.complementStock={'toppings:chinchin':1};assert.equal(addonAvailable(s,'toppings','Chinchin'),null);s.complementStock['toppings:chinchin']=0;assert.equal(addonAvailable(s,'toppings','Chinchin'),0)});
test('nuevo producto y categoría preparados desde WhatsApp',()=>{const s=fresh();assert.match(admin(s,'/agregar producto Jugo de fresa | Bebidas | 7 | preparado | disponible'),/agregado/);const x=s.catalog.products.at(-1);assert.equal(x.inventoryMode,'availability');assert.equal(avail(s,x),Infinity)});
test('nuevo helado con cantidad desde WhatsApp',()=>{const s=fresh();assert.match(admin(s,'/agregar producto Helado de fresa | Paletas de prueba | 8 | unidades | 4'),/agregado/);assert.equal(avail(s,s.catalog.products.at(-1)),4)});
test('retirar y restaurar sin perder el producto',()=>{const s=fresh();assert.match(admin(s,'/quitar producto Paleta de Oreo'),/retirado/);assert.equal(prod(s,p).archived,true);admin(s,'/reactivar producto Paleta de Oreo');assert.equal(prod(s,p).archived,false)});
test('agregar y quitar topping',()=>{const s=fresh();assert.match(admin(s,'/agregar topping Almendras | fresas con crema 12 oz'),/actualizados/);assert.ok(prod(s,f).toppings.includes('Almendras'));admin(s,'/quitar topping Almendras | fresas con crema 12 oz');assert.ok(!prod(s,f).toppings.includes('Almendras'))});
test('reserva impide cambiar modo',()=>{const s=fresh();checkout(s,f);assert.match(admin(s,'/tipo fresas con crema 12 oz unidades'),/reservas/i)});
test('entrega confirmada permanece en cola hasta resultado',()=>{const s=fresh();const o=checkout(s);const response=confirm(s,o.id);assert.match(response,/Enviaremos tus datos/);assert.equal(s.orders[o.id].delivery.status,'queued');assert.equal(s.orders[o.id].dispatchedTo,undefined)});
test('envío aceptado por WhatsApp distinto de recepción',()=>{const s=fresh();const o=checkout(s);confirm(s,o.id);const job=claimOutbox(s);assert.equal(job.deliveryOrder,o.id);assert.equal(completeOutbox(s,job,true),true);assert.equal(s.orders[o.id].delivery.status,'submitted');assert.equal(acknowledgeDelivery(s,'CR'+job.id,undefined),false);assert.equal(acknowledgeDelivery(s,'CR'+job.id,2),false);assert.equal(acknowledgeDelivery(s,'CR'+job.id,3),true);assert.equal(s.orders[o.id].delivery.status,'received');assert.equal(acknowledgeDelivery(s,'CR'+job.id,3),false)});
test('fallo permanente visible en admin sin mensaje duplicado',()=>{const s=fresh();const o=checkout(s);confirm(s,o.id);const job=claimOutbox(s);completeOutbox(s,job,false,Date.now(),true);assert.equal(s.orders[o.id].delivery.status,'failed');assert.ok(!s.outbox.some(x=>x.to===s.settings.owner));assert.match(admin(s,'/estadoenvio '+o.id),/Fallido/);assert.match(admin(s,'/enviar '+o.id),/en cola/);assert.equal(s.orders[o.id].delivery.status,'queued')});
test('no duplicar envio activo',()=>{const s=fresh();const o=checkout(s);confirm(s,o.id);assert.match(admin(s,'/enviar '+o.id),/ya tiene/);assert.equal(s.outbox.filter(x=>x.deliveryOrder===o.id).length,1)});
test('sin repartidor no afirma que envió',()=>{const s=fresh();s.settings.courier='';const o=checkout(s);const response=confirm(s,o.id);assert.match(response,/aún no podemos notificar/);assert.equal(s.orders[o.id].delivery,undefined)});
test('repartidor pasa a atención manual, sin comandos, ni respuesta, ni cambio de pedido',()=>{const s=fresh();const o=checkout(s);confirm(s,o.id);const before=s.outbox.length;for(const t of ['¿Dónde recojo?', '/aceptar '+o.id,'/entregado '+o.id,'/pruebaok'])assert.equal(command(s,courier,t,'courier'),null);assert.equal(s.outbox.length,before);assert.equal(s.orders[o.id].delivery.status,'queued');assert.equal(s.orders[o.id].state,'confirmed');const c=s.chats[courier];assert.equal(c.role,'courier');assert.equal(c.paused,true);assert.equal(c.contact,'+'+courier);assert.equal(c.history.length,4);assert.match(c.history[0].text,/Dónde recojo/);assert.equal(action(s,{action:'pause',customer:courier,paused:false},true).chats.find(x=>x.customer===courier).paused,true);});
test('Yape no se despacha antes de aprobar comprobante',()=>{const s=fresh();const o=checkout(s,f,1,'Yape');confirm(s,o.id);assert.equal(s.orders[o.id].delivery,undefined);receipt(s,customer,'data:image/png;base64,AA','demo-hash');assert.equal(s.orders[o.id].delivery,undefined);assert.match(admin(s,'/aprobar '+o.id),/Espera a que el comprobante/);completeOutbox(s,claimOutbox(s),true);admin(s,'/aprobar '+o.id);assert.equal(s.orders[o.id].delivery.status,'queued')});
test('corrección de dos personalizaciones pregunta cuál conservar',()=>{const s=fresh();s.chats[customer]={stage:'confirm',items:[{productId:f,quantity:1,selectedToppings:['Chinchin']},{productId:f,quantity:1,selectedToppings:['Chocobombas']}],history:[],address:'Dirección prueba',payment:'Efectivo Contra Entrega'};const a=customerTurn(s,customer,'no, solo pon una fresas con crema, has agregado 2');assert.match(a,/personalización/);const b=customerTurn(s,customer,'2');assert.match(b,/REVISA TU PEDIDO/);assert.equal(s.chats[customer].items.length,1);assert.equal(s.chats[customer].items[0].quantity,1);assert.deepEqual(s.chats[customer].items[0].selectedToppings,['Chocobombas'])});
test('entendido no estanca la conversación',()=>{const s=fresh();s.chats[customer]={stage:'more',items:[{productId:f,quantity:1}],history:[]};assert.match(customerTurn(s,customer,'entendido'),/CONTINUAR/)});
test('pregunta de disponibilidad no agrega pedido',()=>{const s=fresh();assert.match(customerTurn(s,customer,'hola, tendrás fresas con crema?'),/Disponible al momento/);assert.equal(s.chats[customer].items.length,0)});

const cocoNatural='helado-coco-natural-bowl',cocoMaracuya='helado-coco-maracuya-bowl';
test('no ofrecer helado agotado en pedido ambiguo de coco',()=>{const s=fresh();prod(s,cocoMaracuya).stock=0;const r=customerTurn(s,customer,'quiero un helado de coco');assert.match(r,/Tazón de Coco Natural/);assert.doesNotMatch(r,/Maracuyá/);assert.equal(s.chats[customer].items.length,0);assert.deepEqual(s.chats[customer].productChoices,[cocoNatural]);});
test('pedido y consulta específicos agotados explican y ofrecen alternativa',()=>{for(const t of ['quiero helado de coco con maracuyá','¿tienen helado de coco con maracuyá?']){const s=fresh();prod(s,cocoMaracuya).stock=0;const r=customerTurn(s,customer,t);assert.match(r,/no nos queda Helado en Coco \+ Maracuyá/);assert.match(r,/Tazón de Coco Natural/);assert.equal(s.chats[customer].items.length,0);}});
test('peticiones generales de delivery muestran solo stock actual',()=>{for(const t of ['quiero hacer un delivery','quiero que me traigan algo','¿qué tienes?','muéstrame la carta']){const s=fresh();prod(s,cocoMaracuya).stock=0;prod(s,p).enabled=false;const r=customerTurn(s,customer,t);assert.match(r,/Tazón de Coco Natural/);assert.doesNotMatch(r,/Maracuyá|Paleta de Oreo|Agotado/);assert.equal(s.chats[customer].items.length,0);}});
test('sin stock no ofrece ningún producto ni agrega a pedido',()=>{const s=fresh();for(const x of s.catalog.products)x.enabled=false;const r=customerTurn(s,customer,'quiero hacer un delivery');assert.match(r,/no tenemos productos disponibles/);assert.equal(s.chats[customer].items.length,0);});
test('ocultar producto que se agota mientras cliente elige',()=>{const s=fresh();customerTurn(s,customer,'quiero un helado de coco');prod(s,cocoNatural).stock=0;const r=customerTurn(s,customer,'1');assert.match(r,/no nos queda/);assert.match(r,/Maracuyá/);assert.equal(s.chats[customer].items.length,0);});
test('aviso completo a repartidor tiene prioridad sobre cola previa',()=>{const s=fresh();s.outbox.push({id:'prior',to:customer,text:'Otro mensaje',created:1});const o=checkout(s);confirm(s,o.id);const job=claimOutbox(s);assert.equal(job.deliveryOrder,o.id);assert.equal(job.to,courier);assert.match(job.text,/NUEVO SERVICIO/);assert.match(job.text,/Dirección de simulación/);assert.doesNotMatch(job.text,/\/(aceptar|no|camino|entregado|pruebaok)\b/);assert.match(job.text,/Productos por cobrar/);const before=s.outbox.length;assert.equal(completeOutbox(s,job,true),true);assert.equal(acknowledgeDelivery(s,'CR'+job.id,3),true);assert.equal(s.outbox.length,before);assert.ok(!s.outbox.some(x=>x.to===s.settings.owner));});

test('teléfono con espacios o guiones se guarda igual que compacto',()=>{
 const s=fresh();assert.match(admin(s,'/repartidor +51 900 000 002'),/51900000002/);
 assert.match(admin(s,'/repartidor 900-000-002'),/51900000002/);
 assert.match(admin(s,'/repartidor 900a000002'),/inválido/);assert.equal(s.settings.courier,courier);
 assert.match(admin(s,'/repartidor'),/Número|Repartidor/);
});
test('todas las fresas comparten opciones sin alterar las cuotas ni el inventario',()=>{
 const s=fresh(),before=JSON.stringify(s.catalog);
 const ps=view(s).catalog.products.filter(x=>x.category==='fresas');
 assert.ok(ps[0].toppings.length>=17);assert.equal(ps[0].syrups.length,4);
 for(const x of ps){assert.deepEqual(x.toppings,ps[0].toppings);assert.deepEqual(x.syrups,ps[0].syrups);}
 assert.deepEqual(ps.map(x=>[x.maxToppings,x.maxSyrups]),[[4,3],[4,3],[2,2],[1,1]]);
 assert.equal(JSON.stringify(s.catalog),before);
});
test('consulta de toppings lista todos los disponibles incluso con IA de recomendación',()=>{
 const s=fresh();admin(s,'/topping Chinchin agotado');
 const t=customerTurn(s,customer,'¿Qué toppings y jarabes tienen?',{intent:'recommendation'});
 for(const a of view(s).addonInventory.filter(x=>x.isAvailable))assert.ok(t.includes(a.name),a.name);
 assert.doesNotMatch(t,/Chinchin/);assert.equal(s.chats[customer].items.length,0);
});
test('fresa de 5 oz muestra lista entera y admite elegir solo uno de cada',()=>{
 const s=fresh(),p=prod(s,'fresas-vaso-5oz');
 const t=chat(s,customer,'fresas con crema 5 oz',Date.now(),{productId:p.id});
 assert.match(t,/TOPPINGS · hasta 1/);assert.match(t,/JARABES · hasta 1/);assert.match(t,/Casino menta/);
 assert.match(chat(s,customer,'T1, T2'),/hasta 1/);
 assert.match(chat(s,customer,'T1, J1'),/Complementos anotados/);
 assert.deepEqual(s.chats[customer].items[0].selectedToppings,['Chinchin']);
});
test('helados y paletas no tienen toppings ni jarabes, Nestlé conserva su selector independiente',()=>{
 const s=fresh(),v=view(s);
 for(const p of v.catalog.products.filter(x=>x.category!=='fresas')){assert.equal(p.maxToppings,0);assert.equal(p.maxSyrups,0);assert.deepEqual(p.toppings,[]);assert.deepEqual(p.syrups,[]);}
 assert.match(chat(s,customer,'helado de coco natural',Date.now(),{productId:cocoNatural}),/agregar otro producto/);
 assert.equal(s.chats[customer].stage,'more');
 assert.throws(()=>checkout(s,cocoNatural,1,'Efectivo Contra Entrega',['Chinchin']),/Complementos inválidos/);
 assert.match(admin(s,'/agregar topping Almendra | '+prod(s,cocoNatural).name),/exclusivos/);
 assert.ok(v.catalog.products.find(x=>x.id===p).nestleOption);
});
test('prueba de repartidor no crea pedido ni usa datos de cliente',()=>{
 const s=fresh();assert.match(admin(s,'/probarrepartidor'),/Prueba en cola/);
 const job=claimOutbox(s);assert.ok(job.courierTest);assert.equal(job.to,courier);assert.match(job.text,/no un pedido real/);assert.doesNotMatch(job.text,/\/pruebaok/);
 assert.equal(Object.keys(s.orders).length,0);completeOutbox(s,job,true);assert.equal(s.courierTest.status,'submitted');
 assert.equal(acknowledgeDelivery(s,'CR'+job.id,3),true);assert.equal(s.courierTest.status,'received');
 assert.match(admin(s,'/repartidor'),/Recibido/);
});
test('fallo de prueba expone motivo y permite probar otra vez',()=>{
 const s=fresh();admin(s,'/probarrepartidor');const job=claimOutbox(s);completeOutbox(s,job,false,Date.now(),true,'Número no registrado');
 assert.match(admin(s,'/repartidor'),/Número no registrado/);
 assert.match(admin(s,'/probarrepartidor'),/Prueba en cola/);
});
test('reenvío explícito permite recuperar sin recepción, no duplica aviso recibido',()=>{
 const s=fresh(),o=checkout(s);confirm(s,o.id);const job=claimOutbox(s);completeOutbox(s,job,true,Date.now()-65000);
 assert.match(admin(s,'/reenviar '+o.id),/cola nuevamente/);const next=claimOutbox(s);assert.equal(next.deliveryOrder,o.id);
 completeOutbox(s,next,true);acknowledgeDelivery(s,'CR'+next.id,3);
 assert.match(admin(s,'/reenviar '+o.id),/ya tiene/);
});

test('pedido confirmado solo se asigna al delivery y cliente obtiene una confirmación; sin copia al dueño',()=>{
 const s=fresh(),o=checkout(s);confirm(s,o.id);
 const pending=s.outbox.filter(x=>!x.failed&&!x.sent);
 assert.equal(pending.filter(x=>x.to===courier).length,1);
 assert.equal(pending.filter(x=>x.to===s.settings.owner).length,0);
 assert.equal(pending.filter(x=>x.to===customer).length,1);
 assert.match(pending.find(x=>x.to===courier).text,/Cliente:.*\n📞 Contacto:.*\n📍 Dirección:/);
});
test('comprobante Yape se sigue enviando al dueño, sin enviar copia del pedido después de aprobar',()=>{
 const s=fresh(),o=checkout(s,f,1,'Yape');confirm(s,o.id);receipt(s,customer,'data:image/png;base64,AA','proof-manual');
 const count=s.outbox.filter(x=>x.to===s.settings.owner).length;assert.equal(count,1);
 const proof=claimOutbox(s);assert.equal(proof.to,s.settings.owner);completeOutbox(s,proof,true);admin(s,'/aprobar '+o.id);assert.equal(s.outbox.filter(x=>x.to===s.settings.owner).length,count);
 const job=claimOutbox(s);assert.equal(job.to,courier);assert.match(job.text,/Productos pagados a Coco Ricco/);assert.match(job.text,/únicamente su servicio/);
});
test('prueba del repartidor no emite notificaciones automáticas al dueño',()=>{
 const s=fresh();admin(s,'/probarrepartidor');const job=claimOutbox(s);completeOutbox(s,job,true);acknowledgeDelivery(s,'CR'+job.id,3);assert.equal(s.outbox.length,1);assert.equal(s.courierTest.status,'received');
});
test('cola histórica suprime copias administrativas y respuestas pendientes al repartidor, conserva pagos',()=>{
 const s=fresh();s.courierRoute={number:courier,jid:'123456789@lid'};
 s.outbox.push({id:'owner-copy',to:s.settings.owner,text:'🍓 *NUEVO PEDIDO CONFIRMADO*\nCR-TEST',attempts:0},{id:'old-reply',to:'123456789@lid',text:'Gracias por atender',attempts:0},{id:'proof',to:s.settings.owner,text:'💳 COMPROBANTE PENDIENTE',attempts:0});
 const job=claimOutbox(s);assert.equal(job.id,'proof');assert.equal(s.outbox[0].failed,true);assert.equal(s.outbox[1].failed,true);
});
test('repartidor sin necesidad de comandos, admin puede avanzar estado manualmente',()=>{
 const s=fresh(),o=checkout(s);confirm(s,o.id);action(s,{action:'orderStatus',id:o.id,state:'preparing'},true);action(s,{action:'orderStatus',id:o.id,state:'on_way'},true);action(s,{action:'orderStatus',id:o.id,state:'delivered'},true);assert.equal(s.orders[o.id].state,'delivered');
});

const mediana='fresas-vaso-8oz';
test('reproduce el diálogo real: entiende abreviación, tamaño y referencia aunque IA diga disponibilidad',()=>{
 const s=fresh(),send=t=>customerTurn(s,customer,t,{intent:'availability'});
 assert.match(send('nas freas con crema'),/Qué tamaño/);
 for(const t of ['de 8oz','fresas de 8 oz','esas fresas']){
  const r=send(t);assert.match(r,/8 oz Mediano/);assert.match(r,/Cuántas unidades/);assert.equal(s.chats[customer].items.length,0);
 }
 assert.match(send('una'),/Anoté 1 × Fresas con Crema — 8 oz Mediano/);
 assert.equal(s.chats[customer].items.length,1);assert.equal(s.chats[customer].items[0].productId,mediana);
});
test('consulta de disponibilidad, selección con género femenino y cantidad tras reinicio',()=>{
 let s=fresh();customerTurn(s,customer,'¿tienen fresas con crema?');
 assert.match(customerTurn(s,customer,'la mediana',{intent:'availability'}),/Cuántas unidades/);
 s=JSON.parse(JSON.stringify(s));
 assert.match(customerTurn(s,customer,'dos porfa',{intent:'unknown'}),/Anoté 2 × Fresas con Crema — 8 oz/);
 assert.equal(s.chats[customer].items[0].quantity,2);
});
test('consultas sobre precio y stock no crean pedido ni suponen cantidad',()=>{
 const s=fresh();customerTurn(s,customer,'¿tienen fresas con crema?');customerTurn(s,customer,'de 8 oz');
 assert.match(customerTurn(s,customer,'¿cuánto cuesta la de 8 oz?'),/S\/ 8.00/);
 assert.equal(s.chats[customer].items.length,0);
 assert.match(customerTurn(s,customer,'solo estoy preguntando'),/No voy a agregar/);
 assert.equal(s.chats[customer].pendingProduct,null);assert.equal(s.chats[customer].inquiryIds,undefined);
});
test('referencia a un helado y cantidad sin repetir el nombre',()=>{
 const s=fresh();customerTurn(s,customer,'¿tienen helado de coco natural?');
 assert.match(customerTurn(s,customer,'ese helado',{intent:'availability'}),/Cuántas unidades/);
 assert.match(customerTurn(s,customer,'1',{intent:'availability'}),/Anoté 1 × Helado/);
 assert.equal(s.chats[customer].items[0].productId,cocoNatural);
});
test('una paleta consultada y luego solicitada informalmente',()=>{
 const s=fresh();customerTurn(s,customer,'¿tienen paleta de oreo?');
 assert.match(customerTurn(s,customer,'esa paleta',{intent:'availability'}),/Cuántas unidades/);
 assert.match(customerTurn(s,customer,'dos de esas'),/Anoté 2 × Paleta de Oreo/);
 assert.equal(s.chats[customer].items[0].productId,p);
});
test('referencia ambigua no escoge al azar, permite elegir tamaño y cantidad',()=>{
 const s=fresh();customerTurn(s,customer,'¿tienen fresas con crema?');
 assert.match(customerTurn(s,customer,'esas fresas',{intent:'availability'}),/Qué tamaño/);
 assert.equal(s.chats[customer].items.length,0);
 assert.match(customerTurn(s,customer,'3'),/8 oz Mediano.*por unidad/s);
 assert.match(customerTurn(s,customer,'una'),/Anoté 1 × Fresas con Crema — 8 oz/);
});
test('producto agotado después de elegir nunca se agrega y ofrece alternativa',()=>{
 const s=fresh();customerTurn(s,customer,'¿tienen fresas con crema?');customerTurn(s,customer,'de 8 oz');
 prod(s,mediana).available=false;
 assert.match(customerTurn(s,customer,'una'),/no nos queda.*8 oz/i);
 assert.equal(s.chats[customer].items.length,0);
});
test('cambia de tamaño antes de indicar cantidad y evita cantidades accidentales',()=>{
 const s=fresh();customerTurn(s,customer,'¿tienen fresas con crema?');customerTurn(s,customer,'de 8 oz');
 assert.match(customerTurn(s,customer,'la de 10 oz'),/10 oz Especial.*Cuántas unidades/s);
 assert.equal(s.chats[customer].items.length,0);
 assert.match(customerTurn(s,customer,'2.5'),/cantidad entera/);
 assert.equal(s.chats[customer].items.length,0);
 assert.match(customerTurn(s,customer,'dos'),/Anoté 2 × Fresas con Crema — 10 oz/);
});
test('cantidad indicada antes del tamaño se mantiene',()=>{
 const s=fresh();customerTurn(s,customer,'quiero dos fresas con crema');
 assert.match(customerTurn(s,customer,'de 8oz',{intent:'availability'}),/Anoté 2 × Fresas con Crema — 8 oz/);
 assert.equal(s.chats[customer].items[0].quantity,2);
});

test('admin oficial y de prueba autorizados, no pueden ser repartidor',()=>{
 const s=fresh();assert.equal(isAdminNumber(s,OFFICIAL),true);assert.equal(isAdminNumber(s,TEST_ADMIN),true);
 assert.equal(isAdminNumber(s,courier),false);assert.equal(isAdminNumber(s,''),false);
 assert.throws(()=>action(s,{action:'settings',settings:{courier:TEST_ADMIN}},true),/distinto/);
});
test('checkout web rechaza efectivo, Plin y tarjeta; Yape conserva reserva',()=>{
 const s=fresh(),b={action:'checkout',address:'Calle de prueba 123',items:[{productId:f,quantity:1}]};
 for(const method of ['Plin','Efectivo Contra Entrega','Tarjeta Contra Entrega'])assert.throws(()=>action(s,{...b,payment:method}),/exclusivamente por Yape/);
 assert.equal(Object.keys(s.orders).length,0);const o=action(s,{...b,payment:'Yape'});assert.equal(s.orders[o.id].payment,'Yape');
});
test('WhatsApp llega directamente a resumen Yape, no despacho sin aprobar',()=>{
 const s=fresh();s.chats[customer]={stage:'address',history:[],items:[{productId:f,quantity:1,selectedToppings:[],selectedSyrups:[]}]};
 const r=customerTurn(s,customer,'Jr. prueba 123');assert.match(r,/Forma de pago: Yape/);assert.doesNotMatch(r,/Plin|Efectivo Contra Entrega/);
 assert.match(customerTurn(s,customer,'si'),/comprobante de pago/);const o=Object.values(s.orders)[0];assert.equal(o.payment,'Yape');assert.equal(o.state,'payment_pending');assert.equal(o.delivery,undefined);
});
test('modo manual: OCR extrae monto, operación, destino y fecha sin asumir aprobación',()=>{
 const s=fresh();admin(s,'/ocrauto no');const o=checkout(s,f,1,'Yape');confirm(s,o.id);
 const today=new Intl.DateTimeFormat('es-PE',{timeZone:'America/Lima',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date());const ocr=parseReceiptOCR('Yapeaste a COCO RICCO\nS/ 12.00\n'+today+'\nNro. de operación: 12345678\n***940');
 assert.equal(ocr.amount,12);assert.equal(ocr.operation,'12345678');assert.equal(ocr.destinationDigits,'940');assert.equal(ocr.yape,true);
 receipt(s,customer,'data:image/png;base64,AA','receipt-ok',ocr);
 assert.equal(s.orders[o.id].receipt.alert,false);assert.equal(s.orders[o.id].paymentApproved,undefined);assert.equal(s.orders[o.id].delivery,undefined);
 assert.equal(s.orders[o.id].receipt.media,undefined);const job=claimOutbox(s);assert.equal(job.to,OFFICIAL);assert.match(job.text,/S\/ 12.00/);assert.match(job.text,/12345678/);
 assert.ok(job.media);const dashboard=action(s,{action:'dashboard'},true);assert.doesNotMatch(JSON.stringify(dashboard),/data:image|12345678|receipt-ok/);
 completeOutbox(s,job,true);assert.equal(s.outbox.find(x=>x.id===job.id).media,undefined);assert.equal(s.orders[o.id].receipt.forwardStatus,'sent');assert.doesNotMatch(JSON.stringify(s.outbox),/12345678/);
 admin(s,'/aprobar '+o.id);const delivery=claimOutbox(s);assert.equal(delivery.to,courier);assert.match(delivery.text,/únicamente su servicio/);
});
test('OCR con monto incorrecto/operación no legible avisa y no despacha',()=>{
 const s=fresh(),o=checkout(s,f,1,'Yape');confirm(s,o.id);
 receipt(s,customer,'data:image/png;base64,AA','receipt-anomaly',parseReceiptOCR('Yape S/ 8.00'));
 const job=claimOutbox(s);assert.match(job.text,/REVISIÓN MANUAL/);assert.match(job.text,/Importe distinto/);assert.match(job.text,/operación no identificado/);
 assert.equal(s.orders[o.id].receipt.alert,true);assert.equal(s.orders[o.id].delivery,undefined);
});
test('si falla el envío de la captura se elimina y se pide reenvío, sin confirmar',()=>{
 const s=fresh(),o=checkout(s,f,1,'Yape');confirm(s,o.id);receipt(s,customer,'data:image/png;base64,AA','receipt-fail',null);
 const job=claimOutbox(s);completeOutbox(s,job,false,Date.now(),true);assert.equal(s.orders[o.id].state,'payment_pending');assert.equal(s.orders[o.id].receipt.forwardStatus,'failed');assert.equal(s.outbox.find(x=>x.id===job.id).media,undefined);assert.equal(s.payments['receipt-fail'],undefined);
 assert.ok(s.outbox.some(x=>x.to===customer&&/reenvía la captura/.test(x.text)));
});
test('operación repetida con otra imagen alerta y mantiene revisión manual',()=>{
 const s=fresh(),a=checkout(s,f,1,'Yape');confirm(s,a.id);const ocr=parseReceiptOCR('Yapeaste a Coco Ricco\nS/ 12.00\nNro. de operación: 12345678\n28 dic 2026');
 receipt(s,customer,'data:image/png;base64,AA','first',ocr);admin(s,'/rechazar '+a.id);admin(s,'/cancelar '+a.id);
 const b=checkout(s,f,1,'Yape');confirm(s,b.id);receipt(s,customer,'data:image/png;base64,BB','second',ocr);
 assert.equal(s.orders[b.id].receipt.alert,true);assert.ok(s.outbox.some(x=>x.proofOrder===b.id&&/Operación ya presentada/.test(x.text)));assert.equal(s.orders[b.id].delivery,undefined);
});

test('configura Yape separado del administrador; bot y carta leen mismo titular y número',()=>{
 const s=fresh();
 assert.throws(()=>action(s,{action:'settings',settings:{yapeNumber:'965123456'}},true),/titular/);
 const d=action(s,{action:'settings',settings:{yapeNumber:'+51 965 123 456',yapeName:'Titular de prueba'}},true);
 assert.deepEqual(d.payment,{number:'51965123456',name:'Titular de prueba'});assert.equal(d.settings.owner,OFFICIAL);
 assert.match(customerTurn(s,customer,'¿A nombre de quién está el Yape?'),/965 123 456 · Titular: Titular de prueba/);
 const o=checkout(s,f,1,'Yape');assert.match(confirm(s,o.id),/965 123 456 · Titular: Titular de prueba/);
 action(s,{action:'settings',settings:{yapeNumber:'938955940',yapeName:'Otro titular de prueba'}},true);
 assert.equal(s.orders[o.id].payTo.number,'51965123456');
 receipt(s,customer,'data:image/png;base64,AA','configured-target',parseReceiptOCR('Yapeaste a Otra Persona\nS/ 12.00\n28 dic 2026\nNro. de operación: 12345678\n***940'));
 assert.equal(s.orders[o.id].receipt.alert,true);const job=claimOutbox(s);assert.match(job.text,/Yape esperado: 965 123 456/);assert.match(job.text,/Nombre del titular no coincide/);assert.match(job.text,/Últimos dígitos distintos/);
});
test('respuesta citada SI/NO solo aplica al comprobante exacto vigente enviado al administrador',()=>{
 const s=fresh(),o=checkout(s,f,1,'Yape');confirm(s,o.id);receipt(s,customer,'data:image/png;base64,AA','quoted-proof',null);
 const j=claimOutbox(s);assert.match(j.text,/¿Apruebas o rechazas este pedido/);assert.equal(quotedProofDecision(s,'fake','sí'),null);
 assert.equal(setOutboxTransport(s,j,'proof-123','51938955940@s.whatsapp.net'),true);assert.equal(quotedProofDecision(s,'proof-123','si'),null);
 completeOutbox(s,j,true);assert.equal(quotedProofDecision(s,'proof-123','sí'),'/aprobar '+o.id);assert.equal(quotedProofDecision(s,'proof-123','no'),'/rechazar '+o.id);
 assert.equal(quotedProofDecision(s,'proof-123','¿sí?'),null);
 admin(s,'/aprobar '+o.id);assert.equal(quotedProofDecision(s,'proof-123','sí'),null);
});

test('fecha anterior, futura o imposible en el OCR alerta y nunca confirma',()=>{
 const now=new Date(),year=Number(new Intl.DateTimeFormat('en',{timeZone:'America/Lima',year:'numeric'}).format(now));
 for(const [date,alert] of [['01 ene '+(year-1),/Fecha anterior/],['01 ene '+(year+1),/Fecha futura/],['31 feb '+year,/Fecha inválida/],['01 ene. '+(year-1),/Fecha anterior/]]){
  const s=fresh(),o=checkout(s,f,1,'Yape');confirm(s,o.id);const ocr=parseReceiptOCR('Yapeaste a Coco Ricco\nS/ 12.00\nFecha: '+date+'\nOperación: 12345678\n***940');
  receipt(s,customer,'data:image/png;base64,AA','date-proof',ocr);
  assert.equal(s.orders[o.id].receipt.alert,true);assert.match(claimOutbox(s).text,alert);assert.equal(s.orders[o.id].delivery,undefined);
 }
});
test('cancelar reserva antes de enviar descarta la captura incluida su escueta versión en cola y lease',()=>{
 const s=fresh(),o=checkout(s,f,1,'Yape');confirm(s,o.id);receipt(s,customer,'data:image/png;base64,AA','claim-cancel',null);
 const j=claimOutbox(s);assert.ok(j.media);admin(s,'/cancelar '+o.id);assert.equal(s.orders[o.id].state,'cancelled');assert.equal(setOutboxTransport(s,j,'late-id','test'),false);
 const x=s.outbox.find(x=>x.id===j.id);assert.equal(x.media,undefined);assert.equal(x.failed,true);assert.notEqual(claimOutbox(s)?.proofOrder,o.id);
});
test('rechazar antes del envío retira los datos y exige un comprobante distinto',()=>{
 const s=fresh(),o=checkout(s,f,1,'Yape');confirm(s,o.id);receipt(s,customer,'data:image/png;base64,AA','reject-queued',null);
 admin(s,'/rechazar '+o.id);assert.equal(s.orders[o.id].state,'payment_pending');assert.equal(s.outbox.find(x=>x.proofOrder===o.id).media,undefined);
 receipt(s,customer,'data:image/png;base64,BB','new',null);assert.equal(claimOutbox(s).proofHash,'new');
});
test('aviso sobre captura idéntica bloqueada no pide aprobar un pago inexistente',()=>{
 const s=fresh(),a=checkout(s,f,1,'Yape');confirm(s,a.id);receipt(s,customer,'data:image/png;base64,AA','reuse-proof',null);
 completeOutbox(s,claimOutbox(s),true);admin(s,'/rechazar '+a.id);admin(s,'/cancelar '+a.id);
 const b=checkout(s,f,1,'Yape');confirm(s,b.id);receipt(s,customer,'data:image/png;base64,AA','reuse-proof',null);
 const j=claimOutbox(s);assert.match(j.text,/no admite aprobación/);assert.doesNotMatch(j.text,/Responde \*SÍ\*/);assert.equal(s.orders[b.id].state,'payment_pending');
});
