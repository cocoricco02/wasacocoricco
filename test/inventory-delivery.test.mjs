import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initial,action,avail,command,chat,receipt,claimOutbox,completeOutbox,acknowledgeDelivery,addonAvailable,view} from '../lib/domain.mjs';
import {customerTurn} from '../lib/conversation.mjs';
const seed=JSON.parse(fs.readFileSync(new URL('../lib/seed.json',import.meta.url)));
const f='fresas-vaso-12oz',p='paleta-oreo-nestle',customer='51900000001@s.whatsapp.net',courier='51900000002';
const fresh=()=>{const s=initial(seed,true);s.settings.courier=courier;return s};
const prod=(s,id)=>s.catalog.products.find(x=>x.id===id);
const checkout=(s,id=f,q=1,payment='Efectivo Contra Entrega',toppings=[])=>action(s,{action:'checkout',address:'Dirección de simulación',payment,items:[{productId:id,quantity:q,nestleChoice:'con',selectedToppings:toppings}]});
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
test('Yape no se despacha antes de aprobar comprobante',()=>{const s=fresh();const o=checkout(s,f,1,'Yape');confirm(s,o.id);assert.equal(s.orders[o.id].delivery,undefined);receipt(s,customer,'data:image/png;base64,AA','demo-hash');assert.equal(s.orders[o.id].delivery,undefined);admin(s,'/aprobar '+o.id);assert.equal(s.orders[o.id].delivery.status,'queued')});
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
 admin(s,'/aprobar '+o.id);assert.equal(s.outbox.filter(x=>x.to===s.settings.owner).length,count);
 const job=claimOutbox(s);assert.equal(job.to,courier);assert.match(job.text,/Productos ya pagados/);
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
 assert.match(customerTurn(s,customer,'ese',{intent:'availability'}),/Cuántas unidades/);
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
