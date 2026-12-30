// Pure business engine. All mutations must execute inside a storage transaction.
export const WEBSITE='https://carta-cocoricco.vercel.app/?mode=delivery';
export const OFFICIAL='51938955940';
export const TEST_ADMIN='51965691363';
export const isAdminNumber=(s,n)=>Boolean(n)&&[OFFICIAL,TEST_ADMIN,s.settings.owner].includes(String(n));
const clone=x=>JSON.parse(JSON.stringify(x));
export const norm=x=>String(x??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
const id=()=>globalThis.crypto.randomUUID().replace(/-/g,'').slice(0,12).toUpperCase();
const money=x=>Math.round(Number(x)*100)/100;
const num=x=>x!==null&&x!==undefined&&String(x).trim()!==''&&Number.isFinite(Number(x))&&Number(x)>=0;
const fail=(m,status=400)=>{throw Object.assign(new Error(m),{status})};
export function initial(seed,demo=false){
 const products=clone(seed.products).map(p=>({...p,inventoryMode:p.category==='fresas'?'availability':'quantity',available:demo,stock:p.category==='fresas'?null:demo?(p.id==='paleta-oreo-nestle'?3:12):null,inStock:demo,enabled:true}));
 return {catalog:{products,categories:clone(seed.categories)},revision:1,settings:{schedule:Array.from({length:7},()=>({enabled:false,open:'10:00',close:'22:00'})),override:demo?'open':'closed',courier:'',owner:OFFICIAL,yapeNumber:OFFICIAL,yapeName:'',lowStock:3,reservationMinutes:30,reportTime:'22:00'},orders:{},chats:{},outbox:[],seen:{},payments:{},lastReport:'',audit:[]};
}
const limaFormatter=new Intl.DateTimeFormat('en-US',{timeZone:'America/Lima',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit'});
const localParts=(time)=>{const p=limaFormatter.formatToParts(new Date(time));const o=Object.fromEntries(p.map(x=>[x.type,x.value]));return {day:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(o.weekday),minute:Number(o.hour)*60+Number(o.minute),date:o.year+'-'+o.month+'-'+o.day}};
const minutes=t=>Number(t.split(':')[0])*60+Number(t.split(':')[1]);
function scheduled(s,t){const l=localParts(t),today=s.schedule[l.day],prev=s.schedule[(l.day+6)%7];if(today?.enabled){let a=minutes(today.open),b=minutes(today.close);if(a<b&&l.minute>=a&&l.minute<b||a>b&&l.minute>=a)return true}return !!(prev?.enabled&&minutes(prev.open)>minutes(prev.close)&&l.minute<minutes(prev.close))}
export function status(s,t=Date.now()){
 // An opening can only begin at an enabled day's configured start.
 // Lima uses a fixed UTC-5 offset for the operating dates; scan starts, not 10,080 minutes.
 const open=s.override==='open'||(s.override==='auto'&&scheduled(s,t));
 let next=null;
 if(!open&&s.override==='auto'){
  const l=localParts(t),base=Math.floor(t/60000)*60000;
  for(let d=0;d<=7;d++){
   const day=s.schedule[(l.day+d)%7];
   if(!day?.enabled)continue;
   const a=minutes(day.open),b=minutes(day.close);
   if(!Number.isFinite(a)||!Number.isFinite(b)||a===b)continue;
   const delta=d*1440+a-l.minute;
   if(delta<=0||delta>7*1440)continue;
   const candidate=base+delta*60000;
   if(scheduled(s,candidate)){next=new Date(candidate).toISOString();break}
  }
 }
 return {open,nextOpening:next,override:s.override};
}
const reserved=(state,pid)=>Object.values(state.orders).filter(o=>o.reserved).reduce((n,o)=>n+o.items.filter(i=>i.productId===pid).reduce((a,i)=>a+i.quantity,0),0);
export const inventoryMode=p=>p.inventoryMode==='availability'||p.inventoryMode==='quantity'?p.inventoryMode:p.category==='fresas'?'availability':'quantity';
export const preparedAvailable=p=>typeof p.available==='boolean'?p.available:Number(p.stock)>0;
export const avail=(s,p)=>p.archived||p.enabled===false?0:inventoryMode(p)==='availability'?(preparedAvailable(p)?Infinity:0):p.stock!=null?Math.max(0,p.stock-reserved(s,p.id)):0;
const addonTypes=['toppings','syrups'];
const addonField=type=>type==='toppings'?'selectedToppings':'selectedSyrups';
const addonKey=(type,name)=>type+':'+norm(name);
const addonName=type=>type==='toppings'?'topping':'jarabe';
function addonDefinitions(s,type){
 const unique=new Map();for(const p of s.catalog.products){
  if(p.category!=='fresas'||p.archived)continue;
  for(const name of p[type]||[])if(!unique.has(addonKey(type,name)))unique.set(addonKey(type,name),name);
 }return [...unique.values()];
}
// The stock list is common to all strawberry sizes; each size retains its own quota.
export function productForOrdering(s,p){
 if(!p)return p;
 if(p.category!=='fresas')return {...p,toppings:[],syrups:[],maxToppings:0,maxSyrups:0,description:String(p.description||'').replace(/ con topping a elección[.]?/i,'.')};
 return {...p,toppings:addonDefinitions(s,'toppings'),syrups:addonDefinitions(s,'syrups')};
}
export function normalizePeruvianMobile(value,allowEmpty=false){
 const raw=String(value??'').trim();
 if(!raw&&allowEmpty)return '';
 if(!/^\+?[\d\s().-]+$/.test(raw))fail('Número inválido. Usa 9XXXXXXXX o +51 9XX XXX XXX.');
 let n=raw.replace(/[^\d]/g,'');
 if(n.length===9&&!raw.startsWith('+'))n='51'+n;
 if(!/^519\d{8}$/.test(n))fail('Indica un celular peruano válido.');
 return n;
}
const addonTotal=(s,type,name)=>null;
function addonUsage(items,type,name){const key=addonKey(type,name);return (items||[]).reduce((sum,i)=>sum+(i[addonField(type)]||[]).some(x=>addonKey(type,x)===key)*Number(i.quantity||0),0)}
const addonReserved=(s,type,name)=>Object.values(s.orders).filter(o=>o.reserved).reduce((sum,o)=>sum+addonUsage(o.items,type,name),0);
export function addonAvailable(s,type,name){const key=addonKey(type,name);return s.addonDisabled?.[key]===true||(!Object.hasOwn(s.addonDisabled||{},key)&&s.complementStock?.[key]===0)?0:null}
export function addonInventory(s){return addonTypes.flatMap(type=>addonDefinitions(s,type).map(name=>({type,name,stock:null,available:addonAvailable(s,type,name),isAvailable:addonAvailable(s,type,name)!==0,reserved:0})))}
function validateAddonStock(s,items){
 for(const type of addonTypes){const names=new Set(items.flatMap(i=>i[addonField(type)]||[]));for(const name of names){const available=addonAvailable(s,type,name);if(available!==null&&addonUsage(items,type,name)>available)fail(name+' no está disponible. Elige otro '+addonName(type)+' antes de confirmar.',409)}}
}
function normalizeYapeName(value){
 const name=String(value||'').trim().replace(/\s+/g,' ');
 if(name.length<2||name.length>100||!/[\p{L}]/u.test(name)||/[<>&|*_~`]/.test(name))fail('Indica el nombre del titular de Yape (2–100 caracteres, sin símbolos de formato).');
 return name;
}
export const yapeDetails=s=>({number:s.settings.yapeNumber||OFFICIAL,name:s.settings.yapeName||''});
const paymentDestination=(s,o)=>o?.payTo||yapeDetails(s);
// OCR corroborates the screenshot, not the actual bank transfer. Admin can disable auto acceptance.
const autoOCR=s=>s.settings.ocrAutoApproval!==false;
const displayPhone=n=>String(n).replace(/^51(?=9\d{8}$)/,'').replace(/^(\d{3})(\d{3})(\d{3})$/,'$1 $2 $3');
export function yapeLabel(s,o){const p=paymentDestination(s,o);return displayPhone(p.number)+(p.name?' · Titular: '+p.name:' (verifica el titular en Yape antes de pagar)');}
export const view=(s,now=Date.now())=>({payment:yapeDetails(s),catalog:{categories:s.catalog.categories,products:s.catalog.products.map(p=>({...productForOrdering(s,p),inventoryMode:inventoryMode(p),available:inventoryMode(p)==='availability'?preparedAvailable(p):undefined,stock:inventoryMode(p)==='availability'?null:p.stock,availableStock:inventoryMode(p)==='availability'?null:avail(s,p),inStock:avail(s,p)>0}))},addonInventory:addonInventory(s),revision:String(s.revision),store:status(s.settings,now)});

function emit(s,to,text,media){if(!to)return;s.outbox.push({id:id(),to,text,...(media?{media}:{}),created:Date.now(),attempts:0})}
const getOrder=(s,k)=>s.orders[String(k||'').toUpperCase()]||fail('Pedido no encontrado',404);
const openOrder=o=>!['cancelled','delivered','expired','rejected'].includes(o.state);
export function ordersForWeb(s){return Object.values(s.orders).map(o=>{const {receipt,duplicateProofs,...rest}=o;return {...rest,...(receipt?{receipt:{at:receipt.at,status:receipt.status||'review',alert:!!receipt.alert,forwardStatus:receipt.forwardStatus||'unknown'}}:{})};});}
function messagesForWeb(s){return s.outbox.slice(-120).map(({media,text,proofOrder,proofHash,...rest})=>({...rest,text:proofOrder||media||/^💳 COMPROBANTE PENDIENTE/.test(text||'')?'Comprobante gestionado por WhatsApp':text}));}
export function expire(s,now=Date.now()){
 if(s.yapeChangePending?.expiresAt<=now)delete s.yapeChangePending;
 // Only the pending WhatsApp outbox may hold evidence, for limited retries; never expose it in the web.
 for(const o of Object.values(s.orders))if(o.receipt){delete o.receipt.media;delete o.receipt.ocr;}
 for(const x of s.outbox)if(x.media&&(x.sent||x.failed||now-(x.created||now)>24*3600000)){delete x.media;if(!x.sent){x.failed=true;const o=s.orders[x.proofOrder];if(x.proofOrder&&o?.receipt?.hash===x.proofHash)proofDeliveryFailed(s,o,x);if(x.proofOrder)x.text='Comprobante vencido; reenvío requerido';}}
for(const o of Object.values(s.orders)){if(o.state==='review'&&o.receipt?.at&&now-o.receipt.at>=2*3600000&&!o.reviewReminderAt){o.reviewReminderAt=now;emit(s,s.settings.owner,'⚠️ Recordatorio: revisar comprobante pendiente '+o.id+' para evitar demora.');}if(o.reserved&&o.expiresAt<=now&&o.state!=='review'){discardUnsentProofs(s,o);o.reserved=false;o.state='expired';s.revision++;if(o.customer)emit(s,o.customer,'La reserva '+o.id+' venció. Escríbenos para volver a consultar disponibilidad.')}}}
function validPrice(x){if(!num(x)||Number(x)>100000)fail('Precio inválido');return money(x)}
function orderItems(s,items){if(!Array.isArray(items)||!items.length||items.length>40)fail('Agrega productos válidos.');const result=[],total={};for(const i of items){const p=productForOrdering(s,s.catalog.products.find(p=>p.id===i.productId));if(!p)fail('Producto no reconocido');if(i.price!==undefined&&Number(i.price)!==p.price)fail('El precio de '+p.name+' cambió. Actualiza la carta y revisa tu pedido.',409);const q=Number(i.quantity);if(!Number.isInteger(q)||q<1||q>100)fail('Cantidad inválida');total[p.id]=(total[p.id]||0)+q;if(total[p.id]>avail(s,p))fail(inventoryMode(p)==='availability'?p.name+' no está disponible por ahora.':'Solo hay '+avail(s,p)+' unidad(es) de '+p.name,409);let toppings=[...new Set(i.selectedToppings||[])],syrups=[...new Set(i.selectedSyrups||[])];if(toppings.length>(p.maxToppings||0)||toppings.some(t=>!p.toppings.includes(t))||syrups.length>(p.maxSyrups||0)||syrups.some(t=>!(p.syrups||[]).includes(t)))fail('Complementos inválidos para '+p.name);if(p.nestleOption&&!['con','sin'].includes(i.nestleChoice))fail('Indica si deseas leche Nestlé para '+p.name);result.push({productId:p.id,name:p.name,quantity:q,price:p.price,selectedToppings:toppings,selectedSyrups:syrups,nestleChoice:p.nestleOption?i.nestleChoice:undefined,notes:String(i.notes||'').slice(0,200)})}validateAddonStock(s,result);return result}
function summary(o){return o.items.map(i=>'🍨 '+i.quantity+' × '+i.name+' — S/ '+(i.price*i.quantity).toFixed(2)+(i.selectedToppings?.length?'\n   🍬 Toppings: '+i.selectedToppings.join(', '):'')+(i.selectedSyrups?.length?'\n   🍯 Jarabes: '+i.selectedSyrups.join(', '):'')+(i.nestleChoice?'\n   🥛 '+(i.nestleChoice==='con'?'Con':'Sin')+' Nestlé':'')+(i.notes?'\n   📝 '+i.notes:'')).join('\n\n')}
function contactLabel(o){return o.contact||(/^[0-9]+@s\.whatsapp\.net$/.test(o.customer||'')?'+'+o.customer.split('@')[0]:'Coordinar con Coco Ricco')}
function shippingText(o){return o.shipping==null?'*LA TARIFA DE DELIVERY SE PAGA DIRECTAMENTE AL REPARTIDOR.*':'*TARIFA DE DELIVERY ACORDADA: S/ '+o.shipping.toFixed(2)+', PAGADA AL REPARTIDOR.*'}
function createOrder(s,b,customer,now,web=false){
 if(!status(s.settings,now).open)fail('El local está cerrado.',409);
 const items=orderItems(s,b.items),address=String(b.address||'').trim();if(address.length<4||address.length>500)fail('Indica una dirección de entrega válida.');
 const method=b.payment;if(method!=='Yape')fail('Los productos de delivery se pagan exclusivamente por Yape. El envío se paga al repartidor.');
 let o={id:'CR-'+id(),items,address,name:String(b.name||'Cliente').slice(0,100),contact:String(b.contact||'').slice(0,30),customer:customer||null,payment:method,payTo:yapeDetails(s),subtotal:money(items.reduce((a,i)=>a+i.quantity*i.price,0)),shipping:null,state:web?'web_pending':'confirming',reserved:true,created:now,expiresAt:now+s.settings.reservationMinutes*60000};
 s.orders[o.id]=o;s.revision++;if(!web)startFulfillment(s,o,now);return o;
}
function paymentText(s,o){return '💳 *PEDIDO '+o.id+'*\n\n'+summary(o)+'\n\n💰 Total de productos: *S/ '+o.subtotal.toFixed(2)+'*\n📲 '+o.payment+' al '+yapeLabel(s,o)+'.\n\n📸 Envíame el comprobante de pago aquí. Validaremos los datos del comprobante. Si coinciden, procesaremos tu pedido; si hay dudas, lo revisará el administrador.\n\n🛵 '+shippingText(o);}
function startFulfillment(s,o,now=Date.now()){
 if(!o.reserved)fail('La reserva venció.');
 if(o.payment==='Efectivo Contra Entrega')return finalize(s,o); // pedidos históricos anteriores al cambio
 o.state='payment_pending';o.expiresAt=now+s.settings.reservationMinutes*60000;o.payTo||=yapeDetails(s);const msg=paymentText(s,o);emit(s,o.customer,msg);return msg;
}
// Legacy quote orders remain supported; newly confirmed orders never enter quote_pending.
function quote(s,o,fee){if(o.state!=='quote_pending'||!o.reserved)fail('Este pedido no espera tarifa; el repartidor cobra directamente.');o.shipping=validPrice(fee);o.state='quote_accept';emit(s,o.customer,'🛵 *'+o.id+'*\n\n'+summary(o)+'\n\nProductos: S/ '+o.subtotal.toFixed(2)+'\nEnvío al repartidor: S/ '+o.shipping.toFixed(2)+'\nTotal: S/ '+(o.subtotal+o.shipping).toFixed(2)+'\n\n¿Confirmas? Responde SI o NO.');return o}
const deliveryLabels={queued:'En cola',submitted:'Enviado al servidor; sin recepción confirmada',received:'Recibido',accepted:'Aceptado',failed:'Fallido'};
function deliveryReport(d){return d?(deliveryLabels[d.status]||d.status)+(d.error?' · '+d.error:'')+(d.target?' · +'+d.target:''):'Sin aviso de reparto';}
function queueCourierTest(s){
 const target=s.settings.courier;
 if(!target||isAdminNumber(s,target))fail('Configura un repartidor distinto al número del local.');
 if(['queued'].includes(s.courierTest?.status))fail('Ya hay una prueba en cola. Consulta /repartidor.');
 emit(s,target,'🛵 *COCO RICCO · PRUEBA DE CONEXIÓN*\nEste es un mensaje de prueba, no un pedido real. No necesitas responder.');
 const job=s.outbox.at(-1);job.courierTest=true;s.courierTest={status:'queued',target,jobId:job.id,queuedAt:Date.now()};
}
function dispatchCourier(s,o,force=false){
 if(!['confirmed','preparing','on_way'].includes(o.state))fail('El pedido todavía no está confirmado.');
 if(!s.settings.courier)return false;
 if(o.delivery&&o.delivery.status!=='failed'||o.dispatchedTo&&!o.delivery){
  if(!force||o.delivery&&!['submitted'].includes(o.delivery.status))fail('Este pedido ya tiene un aviso de reparto. Verifica el estado antes de repetirlo.');
  if(o.delivery?.status==='submitted'&&Date.now()-(o.delivery.sentAt||0)<60000)fail('Espera 60 segundos antes de reenviar un aviso sin recepción.');
 }
 const courier=s.settings.courier;
 if(!/^519\d{8}$/.test(courier)||isAdminNumber(s,courier))return false;
 emit(s,courier,'🛵 *NUEVO SERVICIO · COCO RICCO*\n\nHola, le saludamos de Coco Ricco. Tenemos un pedido confirmado para entrega en Jaén.\n\n📋 Pedido: '+o.id+'\n👤 Cliente: '+o.name+'\n📞 Contacto: '+contactLabel(o)+'\n📍 Dirección: '+o.address+'\n\n*Productos para recoger*\n'+summary(o)+'\n\n'+(o.payment==='Efectivo Contra Entrega'?'💵 Productos por cobrar al cliente y entregar a Coco Ricco: *S/ '+o.subtotal.toFixed(2)+'*.':'✅ Productos pagados a Coco Ricco. Cobre únicamente su servicio de delivery.')+'\n💰 '+(o.shipping==null?'Coordine su propia tarifa de envío con el cliente y cóbrela directamente al entregar.':'Tarifa de envío acordada: S/ '+o.shipping.toFixed(2)+'. Cóbrela al entregar.'));
 const job=s.outbox.at(-1);job.deliveryOrder=o.id;o.delivery={status:'queued',target:courier,jobId:job.id,queuedAt:Date.now()};return true;
}
function isCourierDestination(s,to){
 const number=s.settings.courier;
 if(!number)return false;
 const normalized=String(to||'').replace(/:\d+@/,'@');
 return normalized===number||normalized===number+'@s.whatsapp.net'||(s.courierRoute?.number===number&&normalized===s.courierRoute.jid);
}
function legacyDeliveryNotice(s,x){
 if(![s.settings.owner,OFFICIAL,s.settings.owner+'@s.whatsapp.net',OFFICIAL+'@s.whatsapp.net'].includes(String(x.to)))return false;
 return /^(🍓 \*NUEVO PEDIDO CONFIRMADO\*|🛵 Aviso CR-|✅ Repartidor recibió |⚠️ No pude enviar el pedido |🛵 Prueba enviada al servidor de WhatsApp|✅ El WhatsApp del repartidor recibió la prueba|⚠️ Prueba de reparto fallida:|✅ El repartidor respondió a la prueba|✅ Repartidor aceptó |⚠️ El repartidor no puede atender )/.test(x.text||'');
}
export function claimOutbox(s,now=Date.now()){
 for(const x of s.outbox)if(x.proofOrder&&!x.sent&&!x.failed){
  const o=s.orders[x.proofOrder];
  const legacyDuplicate=!!o?.duplicateProofs?.[x.proofHash];
  const current=o&&o.reserved&&((o.state==='review'&&o.receipt?.hash===x.proofHash)||((x.duplicateProof||legacyDuplicate)&&o.state==='payment_pending'));
  if(!current){x.failed=true;delete x.media;delete x.lease;delete x.leaseUntil;x.text='Comprobante retirado: revisión cerrada';}
 }
 // Old queued automated admin copies and courier replies must not reappear after redeploy.
 for(const x of s.outbox)if(!x.sent&&!x.failed&&!x.deliveryOrder&&!x.courierTest&&(!x.leaseUntil||x.leaseUntil<=now)&&(isCourierDestination(s,x.to)||legacyDeliveryNotice(s,x))){x.failed=true;x.suppressed='Atención manual del repartidor';}

 // Do not replay stale routine replies accumulated while WhatsApp was rejecting sends.
 for(const x of s.outbox)if(!x.sent&&!x.failed&&!x.deliveryOrder&&!x.courierTest&&(x.attempts||0)>=5&&(!x.leaseUntil||x.leaseUntil<=now)){x.failed=true;}
 const eligible=x=>!x.sent&&!x.failed&&(!x.nextAttempt||x.nextAttempt<=now)&&(!x.leaseUntil||x.leaseUntil<=now);
 // Prioritize confirmed courier notices over routine replies; leases still prevent duplicate claims.
 const job=s.outbox.find(x=>x.proofOrder&&eligible(x))||s.outbox.find(x=>(x.deliveryOrder||x.courierTest)&&eligible(x))||s.outbox.find(eligible);
 if(!job)return null;if(job.deliveryOrder)job.text=String(job.text).split('\n\nPor favor confirme si puede atender el servicio:')[0];if(job.courierTest)job.text=String(job.text).replace('Responde /pruebaok si lo recibiste.','No necesitas responder.');job.leaseUntil=now+120000;job.lease=id();return clone(job);
}
// Persist the real transport ID before sending so early receipts and retries match.
export function setOutboxTransport(s,job,messageId,target){
 const x=s.outbox.find(y=>y.id===job.id&&y.lease===job.lease);if(!x)return false;
 x.messageId=messageId;x.remoteJid=target;
 const d=x.courierTest?s.courierTest:s.orders[x.deliveryOrder]?.delivery;
 if(d?.jobId===x.id){d.messageId=messageId;d.remoteJid=target;}
 return true;
}
export function completeOutbox(s,job,success,now=Date.now(),permanent=false,error=''){
 const x=s.outbox.find(y=>y.id===job.id&&y.lease===job.lease);if(!x)return false;
 delete x.lease;delete x.leaseUntil;
 const o=x.deliveryOrder?s.orders[x.deliveryOrder]:null,d=x.courierTest?s.courierTest:o?.delivery,tracked=d?.jobId===x.id;
 if(success){
  x.sent=now;delete x.media;
  const proofOrder=s.orders[x.proofOrder],proof=proofOrder?.receipt;
  if(proof&&proof.hash===x.proofHash&&!x.duplicateProof){
   proof.forwardStatus='sent';
   if(proofOrder.state==='review'&&proof.autoEligible){
    if(autoOCR(s)&&proofOrder.reserved&&now<=proofOrder.expiresAt){
     try{approve(s,proofOrder,true,'ocr');}
     catch{requireManual(s,proofOrder,'No se pudo confirmar automáticamente; revisa el pedido y su disponibilidad.');}
    }else requireManual(s,proofOrder,'La aprobación automática está desactivada o la reserva superó su plazo.');
   }
  }
  if(x.proofOrder)x.text='Comprobante enviado al administrador por WhatsApp';
  if(tracked&&d.status==='queued'){
   d.status='submitted';d.sentAt=now;delete d.error;
   if(o){o.dispatchedTo=d.target;o.dispatchedAt=now;notifyCourierSent(s,o,now);}
  }
  return true;
 }
 x.attempts=(x.attempts||0)+1;x.nextAttempt=now+Math.min(300000,5000*x.attempts);
 if(tracked&&['received','accepted'].includes(d.status)){x.sent=now;return true;}
 if(tracked)d.error=error||'Error de envío; se volverá a intentar.';
 if(permanent||x.attempts>=(tracked?3:5)){
  x.failed=true;delete x.media;
  const order=s.orders[x.proofOrder];if(x.proofOrder&&order?.receipt?.hash===x.proofHash)proofDeliveryFailed(s,order,x);if(x.proofOrder)x.text='No se pudo enviar el comprobante al administrador';
  if(tracked&&['queued','submitted'].includes(d.status)){
   d.status='failed';
   if(o&&o.payment==='Yape'&&!o.deliveryFailureNoticeAt&&!o.deliverySentNoticeAt){
    o.deliveryFailureNoticeAt=now;
    emit(s,o.customer,'⚠️ Tu pedido '+o.id+' está confirmado, pero todavía no pudimos enviar el aviso al repartidor. Coco Ricco podrá coordinar tu entrega.');
   }
   // Errors remain visible to the administrator in the order or test status.
  }
 }
 return false;
}
export function acknowledgeDelivery(s,messageId,status,now=Date.now()){
 if(!(Number(status)>=3)||!messageId)return false;
 const match=d=>d&&[d.messageId,'CR'+d.jobId].includes(messageId)&&['queued','submitted'].includes(d.status);
 if(match(s.courierTest)){s.courierTest.status='received';s.courierTest.receivedAt=now;delete s.courierTest.error;return true;}
 const o=Object.values(s.orders).find(o=>match(o.delivery));if(!o)return false;
 o.delivery.status='received';o.delivery.receivedAt=now;delete o.delivery.error;o.dispatchedTo=o.delivery.target;o.dispatchedAt=now;notifyCourierSent(s,o,now);
 return true;
}
function notifyCourierSent(s,o,now){
 if(o.payment!=='Yape'||o.deliverySentNoticeAt)return;
 o.deliverySentNoticeAt=now;
 const received=o.delivery?.status==='received';
 emit(s,o.customer,'🛵 *¡'+(received?'EL REPARTIDOR YA RECIBIÓ TU PEDIDO':'TU PEDIDO YA FUE ENVIADO AL WHATSAPP DEL REPARTIDOR')+'!*\n\n🧾 '+o.id+'\n'+(received?'Ya tiene los datos para coordinar la entrega.':'El aviso fue enviado; estamos pendientes de su recepción.')+'\n\n'+shippingText(o));
}
function finalize(s,o){
 if(!o.reserved)fail('La reserva venció.');
 if(o.payment!=='Efectivo Contra Entrega'&&!o.paymentApproved)fail('El comprobante debe ser aprobado primero.');
 const amounts=new Map();for(const i of o.items)amounts.set(i.productId,(amounts.get(i.productId)||0)+i.quantity);
 for(const [pid,q] of amounts){let p=s.catalog.products.find(p=>p.id===pid);if(!p||inventoryMode(p)==='quantity'&&(p.stock==null||p.stock<q))fail('Stock insuficiente',409)}
 const additions=[];for(const type of addonTypes){for(const name of new Set(o.items.flatMap(i=>i[addonField(type)]||[]))){const stock=addonTotal(s,type,name);if(stock!==null){const amount=addonUsage(o.items,type,name);if(stock<amount)fail('Stock insuficiente de '+name,409);additions.push({type,name,stock,amount});}}}
 for(const [pid,q] of amounts){const p=s.catalog.products.find(p=>p.id===pid);if(inventoryMode(p)==='availability')continue;p.stock-=q;if(p.stock<=s.settings.lowStock)emit(s,s.settings.owner,'⚠️ Stock bajo: '+p.name+' ('+p.stock+' unidades)')}
 for(const {type,name,stock,amount} of additions){s.complementStock[addonKey(type,name)]=stock-amount;if(stock-amount<=s.settings.lowStock)emit(s,s.settings.owner,'⚠️ Stock bajo de '+addonName(type)+': '+name+' ('+(stock-amount)+' porciones)')}
 o.reserved=false;o.state='confirmed';o.confirmedAt=Date.now();s.revision++;
 const sent=dispatchCourier(s,o);
 const msg='✅ *¡Pedido confirmado!* 🍓\n\n🧾 '+o.id+'\n'+summary(o)+'\n\n💰 Productos: *S/ '+o.subtotal.toFixed(2)+'*\n'+(o.payment==='Efectivo Contra Entrega'?'💵 Pagas los productos al recibirlos.':(o.paymentApprovalMode==='ocr'?'💳 *Comprobante aceptado automáticamente.* Tu pago fue aceptado para este pedido.':'💳 *Pago aprobado por Coco Ricco.* Los productos ya están pagados.'))+'\n🛵 '+shippingText(o)+'\n\n'+(sent?'Enviaremos tus datos de entrega al repartidor de inmediato.':'Tu pedido está registrado, pero aún no podemos notificar al repartidor. El local podrá coordinar la entrega.')+' ¡Gracias por elegirnos! 💖';
 emit(s,o.customer,msg);

 return msg;
}
function cancel(s,o,state='cancelled'){if(!o.reserved)fail('Un pedido confirmado requiere revisión administrativa.');discardUnsentProofs(s,o);o.reserved=false;o.state=state;s.revision++;emit(s,o.customer,'Pedido '+o.id+' cancelado. La reserva se ha liberado.')}
function approve(s,o,yes,mode='manual'){
 if(o.state!=='review'||!o.receipt)fail('No existe un comprobante pendiente.');
 if(yes){
  if(o.receipt.forwardStatus!=='sent')fail('Espera a que el comprobante se envíe al administrador antes de aprobar.');
  if(mode==='ocr'&&(!autoOCR(s)||!o.receipt.autoEligible||o.receipt.alert))fail('Requiere revisión manual.');
  o.paymentApproved=true;o.paymentApprovalMode=mode;
  try{finalize(s,o);o.receipt.status='approved';o.receipt.autoEligible=false;}
  catch(e){delete o.paymentApproved;delete o.paymentApprovalMode;throw e}
 }else{discardUnsentProofs(s,o);o.state='payment_pending';o.receipt=null;o.expiresAt=Date.now()+s.settings.reservationMinutes*60000;emit(s,o.customer,'No pudimos verificar el pago de '+o.id+'. Revisa tu transferencia y envía el comprobante correcto.');}
}
function requireManual(s,o,reason){
 o.receipt.autoEligible=false;o.receipt.alert=true;
 emit(s,s.settings.owner,'⚠️ *REVISIÓN MANUAL* · '+o.id+'\n'+reason+'\nVerifica el abono real en Yape antes de usar /aprobar '+o.id+' o /rechazar '+o.id+'.');
 emit(s,o.customer,'Tu comprobante requiere revisión del administrador. Te avisaremos cuando tu pedido esté confirmado.');
}
// OCR acceptance is a business policy, not proof that money arrived.
export function parseReceiptOCR(raw){
 const text=String(raw||'').slice(0,12000),clean=text.normalize('NFD').replace(/[\u0300-\u036f]/g,'');
 const amounts=[...new Set([...clean.matchAll(/(?:S\s*[/⁄]\s*\.?|(?:monto|importe)\s*:?\s*)(\d{1,6}(?:[.,]\d{2})?)(?!\d)/gi)].map(m=>Number(m[1].replace(',','.'))).filter(Number.isFinite))];
 const operation=clean.match(/(?:n(?:ro|umero|[°ºo])?\.?\s*(?:de\s*)?operacion|operacion|codigo\s+de\s+(?:operacion|transaccion))\s*[:#-]?\s*([0-9]{5,16})/i)?.[1]||null;
 const recipient=clean.match(/(?:yapeaste a|enviado a|destinatario|destino|para)\s*:?\s*([^\n]{3,80})/i)?.[1]?.trim()||null;
 const date=clean.match(/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|\b\d{1,2}\s+(?:de\s+)?(?:ene(?:ro)?|feb(?:rero)?|mar(?:zo)?|abr(?:il)?|may(?:o)?|jun(?:io)?|jul(?:io)?|ago(?:sto)?|sep(?:tiembre)?|oct(?:ubre)?|nov(?:iembre)?|dic(?:iembre)?)(?:[.,])?(?:\s+(?:de\s+)?\d{4})?\b/i)?.[0]||null;
 const destinationDigits=clean.match(/(?:\*{2,}|•{2,}|x{2,})\s*(\d{3,4})\b/i)?.[1]||null;
 return {readable:!!text.trim(),yape:/\byape(?:aste|ado|o)?\b/i.test(clean),amount:amounts.length===1?amounts[0]:null,ambiguousAmount:amounts.length>1,operation,recipient,date,destinationDigits};
}
function proofAlert(s,o,ocr){
 const a=[];
 if(!ocr?.readable)a.push('OCR no disponible o imagen poco legible');
 else{
  if(!ocr.yape)a.push('No se identificó Yape');
  if(ocr.ambiguousAmount)a.push('Se encontraron varios importes');
  if(ocr.amount==null)a.push('Importe no identificado');
  else if(Math.round(ocr.amount*100)!==Math.round(o.subtotal*100))a.push('Importe distinto al pedido');
  if(!ocr.operation)a.push('Número de operación no identificado');
  if(!ocr.recipient&&!ocr.destinationDigits)a.push('Destinatario no identificado');
  const expected=paymentDestination(s,o);
  if(ocr.destinationDigits&&!expected.number.endsWith(ocr.destinationDigits))a.push('Últimos dígitos distintos al Yape configurado');
  if(expected.name){
   const tokens=norm(expected.name).split(' ').filter(w=>w.length>1),observed=norm(ocr.recipient||'').split(' ');
   const matches=tokens.filter(w=>observed.includes(w));
   if(!ocr.recipient)a.push('Nombre del titular no identificado');
   else if(!matches.length||matches.length<Math.min(2,tokens.length))a.push('Nombre del titular no coincide con el configurado o es incompleto');
  }
  const dateAlert=proofDateAlert(o,ocr.date);if(dateAlert)a.push(dateAlert);
  if(ocr.operation&&s.payments['op:'+ocr.operation])a.push(s.payments['op:'+ocr.operation]!==o.id?'Operación ya presentada para otro pedido':'Operación ya presentada para este pedido');
  if(autoOCR(s)){
   if(!expected.name)a.push('Falta configurar el titular de Yape para aprobación automática');
   else if(ocr.recipient&&norm(ocr.recipient)!==norm(expected.name))a.push('Titular incompleto o diferente; requiere revisión manual');
   if(!ocr.destinationDigits)a.push('No se identificaron los últimos dígitos del Yape de destino');
  }
 }
 return a;
}
// Suppress evidence that has not started sending when its order/review is no longer active.
function discardUnsentProofs(s,o){
 for(const x of s.outbox)if(x.proofOrder===o.id&&!x.sent){
  x.failed=true;delete x.media;delete x.lease;delete x.leaseUntil;
  x.text='Comprobante retirado: revisión cerrada';
 }
}
// Compare calendar dates in Peru, not the deployment host's UTC date.
// Date discrepancies are advisory: the human must still check the real Yape credit.
function proofDateAlert(o,raw,now=Date.now()){
 if(!raw)return 'Fecha no identificada';
 const today=localParts(now).date,created=localParts(o.created||now).date;
 const text=String(raw).toLowerCase().trim();
 const months={ene:1,feb:2,mar:3,abr:4,may:5,jun:6,jul:7,ago:8,sep:9,oct:10,nov:11,dic:12};
 let m=text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
 let day,month,year;
 if(m){day=Number(m[1]);month=Number(m[2]);year=Number(m[3]);if(m[3].length===2)year+=2000;}
 else{
  m=text.match(/^(\d{1,2})\s+(?:de\s+)?([a-z]+)[.,]?(?:\s+(?:de\s+)?(\d{4}))?$/);
  if(!m)return 'Fecha inválida o no interpretable';
  day=Number(m[1]);month=months[m[2].slice(0,3)];year=m[3]?Number(m[3]):Number(today.slice(0,4));
  if(!m[3]&&created.slice(0,4)!==today.slice(0,4)&&month===12&&Number(today.slice(5,7))===1)year=Number(created.slice(0,4));
 }
 if(!Number.isInteger(year)||year<2000||year>9999||!month||month>12||day<1||day>31)return 'Fecha inválida';
 const dt=new Date(Date.UTC(year,month-1,day));
 if(dt.getUTCFullYear()!==year||dt.getUTCMonth()!==month-1||dt.getUTCDate()!==day)return 'Fecha inválida';
 const iso=dt.toISOString().slice(0,10);
 if(iso>today)return 'Fecha futura respecto a la fecha actual';
 if(iso<created)return 'Fecha anterior a la creación del pedido';
 return null;
}
function proofDeliveryFailed(s,o,x){
 if(o.receipt&&o.receipt.hash===x.proofHash){o.receipt.forwardStatus='failed';if(o.state==='review'){o.state='payment_pending';o.expiresAt=Date.now()+s.settings.reservationMinutes*60000;delete s.payments[x.proofHash];emit(s,o.customer,'No pudimos entregar el comprobante al administrador. Por favor reenvía la captura de Yape para revisar tu pago.');}}
}
function queueProof(s,o,customer,media,hash,ocr,alerts,duplicate=false){
 const fields=ocr?.readable?'Monto leído: '+(ocr.amount==null?'No identificado':'S/ '+ocr.amount.toFixed(2))+'\nOperación: '+(ocr.operation||'No identificada')+'\nDestinatario: '+(ocr.recipient||ocr.destinationDigits||'No identificado')+'\nFecha: '+(ocr.date||'No identificada'):'OCR sin lectura confiable.';
 const automatic=!duplicate&&o.receipt?.autoEligible===true;
 const text=(alerts.length?'⚠️ *COMPROBANTE · REVISIÓN MANUAL*':'💳 *COMPROBANTE YAPE · DATOS COINCIDENTES*')+'\nPedido: '+o.id+'\nCliente: '+(o.name||'Cliente')+' · '+contactLabel(o)+'\n'+summary(o)+'\nImporte esperado: S/ '+o.subtotal.toFixed(2)+'\nYape esperado: '+yapeLabel(s,o)+'\n'+fields+'\n'+(alerts.length?'Alertas: '+alerts.join('; '):'Sin discrepancias detectadas por OCR')+(duplicate?'\n\nEsta captura está bloqueada: no admite aprobación. Solicita un comprobante diferente y verifica el abono real en Yape.':automatic?'\n\n✅ *ACEPTACIÓN AUTOMÁTICA PREVISTA*\nEl pedido se procesará automáticamente cuando se entregue esta evidencia. OCR compara datos de la imagen; no acredita el abono real. Comprueba periódicamente el movimiento de Yape.':'\n\n¿Verificaste el abono real en Yape? ¿Apruebas o rechazas este pedido?\nResponde *SÍ* o *NO* citando este aviso, o usa /aprobar '+o.id+' o /rechazar '+o.id);
 emit(s,s.settings.owner,text,media);
 const job=s.outbox.at(-1);job.proofOrder=o.id;job.proofHash=hash;if(duplicate)job.duplicateProof=true;
}
export function receipt(s,customer,media,hash,ocr){
 const o=Object.values(s.orders).reverse().find(o=>o.customer===customer&&o.state==='payment_pending');
 if(!o){const checking=Object.values(s.orders).find(x=>x.customer===customer&&x.state==='review');emit(s,customer,checking?'Tu comprobante ya está en revisión. Te confirmaremos el pedido cuando verifiquemos el abono.':'Gracias. No tengo ningún pedido pendiente de pago para esta conversación.');return null}
 if(s.payments[hash]){
  o.duplicateProofs||={};if(!o.duplicateProofs[hash]){o.duplicateProofs[hash]=true;queueProof(s,o,customer,media,hash,ocr,['Captura repetida; no se registró como abono nuevo'],true);}
  emit(s,customer,'Este comprobante ya fue presentado. Envía el comprobante correcto o espera la revisión del administrador.');return null;
 }
 const alerts=proofAlert(s,o,ocr);
 o.receipt={hash,at:Date.now(),status:'review',alert:alerts.length>0,forwardStatus:'queued',autoEligible:autoOCR(s)&&alerts.length===0};s.payments[hash]=o.id;
 if(ocr?.operation&&!s.payments['op:'+ocr.operation])s.payments['op:'+ocr.operation]=o.id;
 o.state='review';delete o.reviewReminderAt;
 queueProof(s,o,customer,media,hash,ocr,alerts);
 emit(s,customer,'Recibimos tu comprobante de '+o.id+'. '+(o.receipt.autoEligible?'Los datos coinciden. Estamos procesando tu pedido. 😊':'Necesitamos revisarlo manualmente. El administrador verificará el abono antes de confirmar tu pedido. 😊'));
 return o;
}

export function quotedProofDecision(s,quotedId,text){
 const raw=String(text||'').trim();if(!quotedId||! /^(?:s[ií]|no|apruebo|aprobar|rechazo|rechazar)$/i.test(raw))return null;const n=norm(raw);
 const x=s.outbox.find(x=>x.proofOrder&&x.sent&&x.messageId===quotedId);
 const o=x&&s.orders[x.proofOrder];
 if(!o||o.state!=='review'||o.receipt?.hash!==x.proofHash)return null;
 return '/'+(/^(?:si|apruebo|aprobar)$/.test(n)?'aprobar':'rechazar')+' '+o.id;
}
function matchProduct(s,text,context){let n=norm(text), size=n.match(/\b(5|8|10|12)\s*(?:oz|onzas?)\b/);if(size&&(context==='fresas'||/fresa|vaso/.test(n)))return s.catalog.products.find(p=>p.category==='fresas'&&norm(p.name).includes(size[1]+' oz'));let candidates=s.catalog.products.filter(p=>{let name=norm(p.name);return n.includes(name)||name.split(' ').filter(w=>w.length>3&&!['paleta','helado','fresas','crema','tazon','natural','artesanal'].includes(w)).some(w=>n.includes(w))&&(n.includes('paleta')||n.includes('helado')||context==='paletas'||!context)});return candidates.length===1?candidates[0]:null}
const qty=t=>{const n=norm(t);const m=n.match(/(?:^| )(\d+)(?:$|\s+(?!oz\b|onzas?\b)(?:paletas?|vasos?|unidades?|fresas?|helados?|raspadillas?))/);return m?Number(m[1]):/\bdos\b/.test(n)?2:/\btres\b/.test(n)?3:1};
const moreText='✨ ¡Perfecto, anotado!\n\n¿Deseas agregar otro producto?\n• Escribe el nombre del producto.\n• Escribe *NO* para continuar con el pedido.';
const isYes=n=>/^(si|confirmo|confirmar|acepto|ok|de acuerdo|dale|correcto|esta bien|si confirmo|si por favor)$/.test(n);
const isNo=n=>/^(no|cancelar|cancela|anular)$/.test(n);
function clearDraft(c){c.items=[];c.stage='start';c.pendingProduct=null;c.awaitingSelection=false;delete c.requestedQuantity;delete c.productChoices;delete c.extraOptions;delete c.extraDraft;delete c.extraStep;delete c.needsCorrection;delete c.quantityChoice;delete c.reviewPrices;delete c.address;delete c.payment;delete c.inquiryIds;delete c.context}
function addonTokens(x){return norm(x).replace(/\bbombon(?:es)?\b/g,'bombom').split(' ').filter(w=>w&&!['de','del','la','el','las','los','en','con','y'].includes(w))}
function addonMatches(names,query){const words=addonTokens(query);if(!words.length)return [];const equal=names.filter(name=>addonTokens(name).join(' ')===words.join(' '));return equal.length?equal:names.filter(name=>words.every(w=>addonTokens(name).includes(w)))}
function canChooseAddon(s,c,item,type,name){if(!addonDefinitions(s,type).includes(name))return false;const remaining=addonAvailable(s,type,name);return remaining===null||remaining>=item.quantity+addonUsage(c.items.filter(x=>x!==item),type,name)}
function setupExtras(c,p){c.extraOptions={toppings:p.maxToppings?[...(p.toppings||[])]:[],syrups:p.maxSyrups?[...(p.syrups||[])]:[]};c.extraStep='both';delete c.extraDraft}
function extraOptionText(s,c,item,type){
 const prefix=type==='toppings'?'T':'J';
 return (c.extraOptions?.[type]||[]).map((x,i)=>canChooseAddon(s,c,item,type,x)?prefix+(i+1)+'. '+x:'').filter(Boolean).join('\n')||'Por ahora no hay opciones disponibles.';
}
function extrasText(s,c,p,item,step='both',lead=''){
 const group=[];if(step!=='syrups'&&p.maxToppings&&c.extraOptions.toppings.length)group.push('🍬 *TOPPINGS · hasta '+p.maxToppings+'*\n'+extraOptionText(s,c,item,'toppings'));
 if(step!=='toppings'&&p.maxSyrups&&c.extraOptions.syrups.length)group.push('🍯 *JARABES · hasta '+p.maxSyrups+'*\n'+extraOptionText(s,c,item,'syrups'));
 return (lead?lead+'\n\n':'')+group.join('\n\n')+'\n\n✍️ Responde con los códigos '+(step==='toppings'?'(ej. T1, T2)':step==='syrups'?'(ej. J1, J2)':'(ej. T1, T3, J2)')+' o escribe los nombres, separados por comas.\nPuedes decir *ELIGE TÚ* o *SIN*.';
}
function doneExtras(c,item,reply){c.stage='more';delete c.extraOptions;delete c.extraStep;delete c.extraDraft;return reply('✅ *Complementos anotados*\n\n🍬 Toppings: '+(item.selectedToppings?.join(', ')||'Sin toppings')+'\n🍯 Jarabes: '+(item.selectedSyrups?.join(', ')||'Sin jarabes')+'\n\n'+moreText)}
function handleExtras(s,c,t,n,reply){
 const item=c.items.at(-1),p=productForOrdering(s,s.catalog.products.find(p=>p.id===item?.productId));
 if(!p||!item){c.stage='product';return reply('⚠️ El producto cambió. Elige otro, por favor.')}
 if(p.nestleOption&&!item.nestleChoice){
  if(/^(?:1|con(?: leche.*)?|si)$/.test(n))item.nestleChoice='con';
  else if(/^(?:2|sin(?: leche.*)?|no|pura fruta)$/.test(n))item.nestleChoice='sin';
  else return reply('🥛 *¿Cómo prefieres tu paleta?*\n\n1. Con leche Nestlé\n2. Sin leche Nestlé\n\nEscribe 1 o 2.');
  c.stage='more';return reply('✅ '+(item.nestleChoice==='con'?'Con':'Sin')+' leche Nestlé.\n\n'+moreText);
 }
 if(p.category!=='fresas'){item.selectedToppings=[];item.selectedSyrups=[];c.stage='more';delete c.extraOptions;delete c.extraStep;delete c.extraDraft;return reply('Este producto no lleva toppings ni jarabes. '+moreText);}
 if(!c.extraOptions)setupExtras(c,p);
 else for(const type of addonTypes){const list=c.extraOptions[type]||[];for(const name of p[type]||[])if(!list.includes(name))list.push(name);c.extraOptions[type]=list;}
 let step=c.extraStep||'both';
 const none=/^(sin|ninguno|ninguna|no|sin extras|sin complementos|nada|sin toppings|sin jarabes|no quiero extras)$/.test(n);
 if(none){
  if(step==='both'){item.selectedToppings=[];item.selectedSyrups=[]}
  else if(step==='toppings')item.selectedToppings=[];else item.selectedSyrups=[];
  // A distinct "SIN JARABES" while choosing both does not select arbitrary toppings.
  if(step==='both'&&n==='sin jarabes'&&p.maxToppings){c.extraStep='toppings';return reply(extrasText(s,c,p,item,'toppings','👌 Sin jarabes. ¿Qué toppings quieres?'))}
  if(step==='both'&&n==='sin toppings'&&p.maxSyrups){c.extraStep='syrups';return reply(extrasText(s,c,p,item,'syrups','👌 Sin toppings. ¿Qué jarabes quieres?'))}
  return doneExtras(c,item,reply);
 }
 const random=/\b(?:elige tu|escoge tu|a tu gusto|sorprendeme|cualquiera|(?:lo|los|las) (?:q|que) sea(?:n)?|ponle(?:s)? lo que quieras)\b/.test(n);
 let selected={toppings:step==='syrups'?[...(item.selectedToppings||[])]:[],syrups:step==='toppings'?[...(item.selectedSyrups||[])]:[]},ambiguous=[],unknown=[];
 if(random){
  const pending=c.extraDraft||selected;
  for(const type of addonTypes){
   if(step!=='both'&&type!==step)continue;
   const max=type==='toppings'?p.maxToppings:p.maxSyrups;
   selected[type]=[...new Set([...(pending[type]||[]),...(c.extraOptions[type]||[])])].filter(name=>(c.extraOptions[type]||[]).includes(name)&&canChooseAddon(s,c,item,type,name)).slice(0,max||0);
  }
 }else{
  const cleaned=t.trim().replace(/^(?:(?:dame|quiero|ponme|ponle(?:s)?|agrega|elige|prefiero|con)\s+)+/i,'').replace(/\s+(?:por favor|porfa|please)$/i,'');
  const parts=cleaned.split(/[,;\n]+|\s+y\s+|\s+(?=[TJ]\s*\d+\b)/i).map(x=>x.trim()).filter(Boolean);
  // One clear follow-up choice can resolve a pending ambiguous name; a new list replaces the previous draft.
  if(c.extraDraft&&parts.length===1)selected={toppings:[...c.extraDraft.toppings],syrups:[...c.extraDraft.syrups]};
  for(let part of parts){
   part=part.replace(/^(?:dame|quiero|ponme|ponle(?:s)?|agrega|con)\s+/i,'').trim();
   if(/^(?:sin jarabes?|sin toppings?)$/i.test(part)){selected[/jarabe/i.test(part)?'syrups':'toppings']=[];continue}
   const code=norm(part).match(/^([tj])\s*(\d+)$/);
   let list=[];
   if(code){const type=code[1]==='t'?'toppings':'syrups',name=c.extraOptions[type][Number(code[2])-1];if(name)list=[{type,name}]}
   else {
    const types=step==='both'?addonTypes:[step,...addonTypes.filter(x=>x!==step)];
    for(const type of types){const found=addonMatches(c.extraOptions[type]||[],part);for(const name of found)list.push({type,name});if(found.length&&step!=='both')break}
   }
   if(!list.length){unknown.push(part);continue}
   if(list.length>1){ambiguous.push({word:part,list});continue}
   const {type,name}=list[0];if(!selected[type].includes(name))selected[type].push(name);
  }
 }
 for(const type of addonTypes){
  const max=type==='toppings'?p.maxToppings:p.maxSyrups;
  if(selected[type].length>(max||0))return reply('⚠️ Puedes elegir hasta '+(max||0)+' '+(type==='toppings'?'toppings':'jarabes')+'.\n\n'+extrasText(s,c,p,item,step,'Elige nuevamente, por favor.'));
  const unavailable=selected[type].filter(x=>!canChooseAddon(s,c,item,type,x));
  if(unavailable.length)return reply('😅 Por ahora no hay suficientes porciones de '+unavailable.join(', ')+'.\n\n'+extrasText(s,c,p,item,step,'Puedes elegir otra opción.'));
 }
 if(ambiguous.length||unknown.length){
  c.extraDraft=selected;
  const detail=ambiguous.map(({word,list})=>'🤔 Cuando dices *'+word+'*, ¿cuál prefieres?\n'+list.map(({type,name})=>(type==='toppings'?'T':'J')+(c.extraOptions[type].indexOf(name)+1)+'. '+name+(canChooseAddon(s,c,item,type,name)?'':' 🔴 Agotado')).join('\n')).join('\n\n');
  return reply(['😊 Entendí estas opciones: '+([...selected.toppings,...selected.syrups].join(', ')||'ninguna aún')+'.',detail,unknown.length?'No encontré: '+unknown.join(', ')+'.':'','Escribe el código o el nombre exacto; también puedes decir *ELIGE TÚ* o *SIN*.'].filter(Boolean).join('\n\n'));
 }
 delete c.extraDraft;
 item.selectedToppings=selected.toppings;item.selectedSyrups=selected.syrups;
 const noSyrup=/\bsin jarabes?\b/.test(n),noTopping=/\bsin toppings?\b/.test(n);
 if(step==='both'&&!random&&p.maxSyrups&&!selected.syrups.length&&!noSyrup&&c.extraOptions.syrups.some(x=>canChooseAddon(s,c,item,'syrups',x))){
  c.extraStep='syrups';return reply(extrasText(s,c,p,item,'syrups','✅ Toppings anotados: '+(selected.toppings.join(', ')||'ninguno')+'\n\n¿Deseas añadir jarabes?'));
 }
 if(step==='both'&&!random&&p.maxToppings&&!selected.toppings.length&&!noTopping&&c.extraOptions.toppings.some(x=>canChooseAddon(s,c,item,'toppings',x))){
  c.extraStep='toppings';return reply(extrasText(s,c,p,item,'toppings','✅ Jarabes anotados: '+(selected.syrups.join(', ')||'ninguno')+'\n\n¿Deseas añadir toppings?'));
 }
 return doneExtras(c,item,reply);
}
function confirmText(s,c){
 const items=c.items.map(i=>({...i,name:s.catalog.products.find(p=>p.id===i.productId)?.name||'Producto',price:s.catalog.products.find(p=>p.id===i.productId)?.price||0}));
 const total=items.reduce((sum,i)=>sum+i.quantity*i.price,0);
 c.reviewPrices=Object.fromEntries(items.map(i=>[i.productId,i.price]));
 return '🧾 *REVISA TU PEDIDO*\n\n'+summary({items})+'\n\n💰 Total de productos: *S/ '+total.toFixed(2)+'*\n📍 Dirección: '+c.address+'\n💳 Forma de pago: '+c.payment+'\n🛵 '+shippingText({shipping:null})+'\n\n¿Todo está correcto? Responde *SÍ* para confirmar o dime qué deseas cambiar.';
}
function changeDraftQuantity(s,c,n,reply){
 const change=/(?:\b(?:solo|solamente|nomas) (?:quiero|deseo|necesito|pon|una? |la |el )?|\b(?:quiero|deseo) (?:solo|solamente)|\b(?:cambia|cambiar|deja|dejame|corrige) (?:a |en )?|\bno quiero )\s*(\d+|una?|uno|dos|tres|cuatro|cinco)\b/.exec(n);
 if(!change)return null;
 const q=Number(change[1])||({un:1,una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5})[change[1]];
 if(!q||q>100)return reply('⚠️ Indica una cantidad entre 1 y 100.');
 const ids=new Set(c.items.map(i=>i.productId));
 if(ids.size!==1){c.needsCorrection=true;c.quantityChoice={q,options:c.items};return reply('🤔 ¿Qué producto deseas conservar?\n\n'+c.items.map((i,j)=>(j+1)+'. '+(s.catalog.products.find(p=>p.id===i.productId)?.name||i.productId)).join('\n')+'\n\nResponde con el número. No confirmaré el resumen anterior.')}
 const unique=[...new Map(c.items.map(i=>[JSON.stringify([i.productId,i.selectedToppings||[],i.selectedSyrups||[],i.nestleChoice]),i])).values()];if(unique.length>1){c.quantityChoice={q,options:unique};c.needsCorrection=true;return reply('😊 Claro, dejaremos '+q+' unidad(es). ¿Con cuál personalización?\n\n'+unique.map((i,j)=>(j+1)+'. '+(i.selectedToppings?.join(', ')||'Sin toppings')+' · '+(i.selectedSyrups?.join(', ')||'Sin jarabes')).join('\n')+'\n\nResponde con el número para continuar.')}const latest=c.items.at(-1),candidate=[{...latest,quantity:q}];
 try{orderItems(s,candidate)}catch(e){c.needsCorrection=true;return reply('⚠️ '+e.message+'\nDime una cantidad válida o escribe CANCELAR.')}
 c.items=candidate;delete c.needsCorrection;return reply('✅ Corregido. Dejé '+q+' unidad(es) del producto con la última personalización que elegiste.\n\n'+confirmText(s,c));
}
function editDraft(s,c,t,n,reply){
 const finish=(lead)=>{delete c.needsCorrection;delete c.quantityChoice;return reply(lead+'\n\n'+(c.stage==='confirm'?confirmText(s,c):moreText));};
 if(c.stage==='confirm'){
  const addr=t.match(/(?:cambia(?:r)?|modifica(?:r)?|corrige|actualiza|nueva)\s+(?:mi\s+|la\s+)?direcci[oó]n\s*(?:a\s+|por\s+|:\s*)?(.+)$/i);
  if(addr){const address=addr[1].trim();if(address.length<4||address.length>500){c.needsCorrection=true;return reply('📍 Indica la dirección completa y una referencia.')}c.address=address;return finish('✅ Dirección actualizada.');}
  if(/\b(?:pago|pagar|forma de pago|metodo de pago)\b/.test(n)&&/\b(?:mejor|cambia|prefiero|voy|ahora|quiero|pago)\b/.test(n)){
   c.payment='Yape';return finish('💳 Los productos se pagan exclusivamente por Yape al '+yapeLabel(s)+'. El repartidor cobra solo el envío.');
  }
 }
 const change=t.match(/^(?:no[,.]?\s*)?(?:cambia(?:r)?|reemplaza(?:r)?|sustituye)\s+(?:el\s+|la\s+)?(.+?)\s+por\s+(.+)$/i);
 if(change){
  const candidates=[];
  for(const item of c.items){const product=productForOrdering(s,s.catalog.products.find(p=>p.id===item.productId));if(!product)continue;for(const type of addonTypes){const field=addonField(type),previous=addonMatches(item[field]||[],change[1]);const next=addonMatches(product[type]||[],change[2]);if(previous.length===1&&next.length===1)candidates.push({item,type,field,previous:previous[0],next:next[0]});}}
  if(candidates.length===1){const x=candidates[0];const revised=c.items.map(i=>i===x.item?{...i,[x.field]:[...new Set(i[x.field].map(a=>a===x.previous?x.next:a))]}:i);try{orderItems(s,revised)}catch(e){return reply('⚠️ '+e.message+' No modifiqué tu pedido.');}c.items=revised;return finish('✅ Cambié '+x.previous+' por '+x.next+'.');}
  if(candidates.length>1){c.needsCorrection=true;return reply('¿En cuál de tus productos deseas cambiar ese complemento? No modifiqué el pedido.');}
  c.needsCorrection=true;return reply('No identifiqué esos complementos con seguridad. Indica el nombre que está elegido y el nuevo complemento. No modifiqué tu pedido.');
 }
 const remove=n.match(/^(?:no )?(?:quita(?:le)?|elimina|retira|saca)\s+(?:el |la |los |las |una? )?(.+)$/);
 if(remove){
  const query=remove[1], names=resolveProductNames(s,query);
  const lines=c.items.filter(i=>names.some(p=>p.id===i.productId));
  if(lines.length===1){const revised=c.items.filter(i=>i!==lines[0]);if(!revised.length){clearDraft(c);return reply('✅ Retiré el producto. ¿Qué te gustaría pedir ahora?');}c.items=revised;return finish('✅ Retiré '+(names.find(p=>p.id===lines[0].productId)?.name||'ese producto')+'.');}
  const matches=[];
  for(const item of c.items)for(const type of addonTypes){const field=addonField(type);const found=addonMatches(item[field]||[],query);if(found.length===1)matches.push({item,field,name:found[0]});}
  if(matches.length===1){const x=matches[0];c.items=c.items.map(i=>i===x.item?{...i,[x.field]:i[x.field].filter(a=>a!==x.name)}:i);return finish('✅ Quité '+x.name+'.');}
  c.needsCorrection=true;return reply('🤔 No pude identificar una sola opción. Indica el producto o complemento exacto; mantengo tu pedido sin cambios.');
 }
 return null;
}
export function chat(s,customer,text,now=Date.now(),extracted=null){
 expire(s,now);const t=String(text).trim(),n=norm(t);const c=s.chats[customer]||(s.chats[customer]={stage:'start',items:[],history:[],greeted:false});c.history.push({role:'user',text:t,at:now});c.history=c.history.slice(-60);
 const reply=r=>{c.history.push({role:'assistant',text:r,at:now});emit(s,customer,r);return r};
 const saveReply=r=>{c.history.push({role:'assistant',text:r,at:now});return r};if(c.paused)return null;
 const active=Object.values(s.orders).reverse().find(o=>o.customer===customer&&openOrder(o)&&!['confirmed','preparing','on_way'].includes(o.state));
 if(active){
  if(/^(cancelar|cancela|anular)$/.test(n)&&active.state!=='review'){cancel(s,active);return 'Cancelado'}
  if(active.state==='quote_pending'){
   active.state='quote_accept';return reply('🛵 El envío ahora se paga directamente al repartidor.\n\n'+summary(active)+'\n\n💰 Productos: S/ '+active.subtotal.toFixed(2)+'\n¿Confirmas este pedido con el nuevo sistema? Responde SÍ o NO.');
  }
  if(active.state==='quote_accept'){
   if(isYes(n))return saveReply(startFulfillment(s,active,now));
   if(isNo(n)){cancel(s,active);return 'Cancelado'}
   return reply('🧾 ¿Confirmas el pedido '+active.id+'?\n\n'+summary(active)+'\n\n'+shippingText(active)+'\nResponde *SÍ* o *NO*.');
  }
  return reply((({payment_pending:'💳 Esperamos tu comprobante de pago.',review:'🔎 El dueño está revisando el comprobante.'})[active.state]||'Tu pedido está en seguimiento.')+'\n\n🧾 '+active.id);
 }
 if(!status(s.settings,now).open)return reply('🍓 ¡Hola! Coco Ricco está cerrado por ahora.\n\nConsulta nuestra carta: '+WEBSITE+'. Volveremos en nuestro próximo horario.');
 const code=t.match(/\bCR-[A-F0-9]{12}\b/i);
 if(code){const o=s.orders[code[0].toUpperCase()];if(!o||o.state!=='web_pending'||!o.reserved)return reply('⚠️ Ese código ya no está disponible. Genera un pedido nuevo en '+WEBSITE);o.customer=customer;if(/^\+519\d{8}$/.test(c.contact||''))o.contact=c.contact;else if(/^519\d{8}@s\.whatsapp\.net$/.test(customer))o.contact='+'+customer.split('@')[0];clearDraft(c);return saveReply(startFulfillment(s,o,now))}
 if(/^(cancelar|cancela|anular|olvidalo)$/.test(n)){clearDraft(c);return reply('🗑️ Pedido descartado. Puedes empezar uno nuevo cuando gustes. 😊')}
 if(/^(hola|buenos dias|buenas tardes|buenas noches|buenas|hey)$/.test(n)&&!c.greeted){c.greeted=true;return reply('¡Hola! 🍓 Soy Corri, de Coco Ricco.\n\nConsulta nuestra carta y haz tu pedido en '+WEBSITE+' o dime por aquí qué se te antoja.')}
 if(/^(carta|menu|catalogo|ver carta)$/.test(n))return reply('🍓 Nuestra carta: '+WEBSITE+'\n\n¿Qué te gustaría pedir?');
 if(c.stage==='confirm'){
  if(c.quantityChoice){const ordinal={primera:1,primero:1,segunda:2,segundo:2,tercera:3,tercero:3,cuarta:4,cuarto:4};const option=Number(n.replace(/^(?:opcion|la|el) /,''))||ordinal[n.replace(/^(?:la|el) /,'')];const selected=c.quantityChoice.options[option-1];if(!selected)return reply('🔢 Elige el número de la personalización que deseas conservar.');const candidate=[{...selected,quantity:c.quantityChoice.q}];try{orderItems(s,candidate)}catch(e){return reply('⚠️ '+e.message+' Escribe CANCELAR para empezar nuevamente.')}c.items=candidate;delete c.quantityChoice;delete c.needsCorrection;return reply('✅ ¡Listo, corregido!\n\n'+confirmText(s,c));}
  const edit=editDraft(s,c,t,n,reply);if(edit)return edit;
  const changed=changeDraftQuantity(s,c,n,reply);if(changed)return changed;
  if(isYes(n)){
   if(c.payment!=='Yape'){c.payment='Yape';return reply('💳 Actualizamos el medio de pago: ahora solo Yape. Revisa el pedido nuevamente.\n\n'+confirmText(s,c));}
   if(c.needsCorrection)return reply('⚠️ Falta corregir tu pedido. Dime qué deseas cambiar o escribe CANCELAR.');
   if(!c.reviewPrices||c.items.some(i=>c.reviewPrices[i.productId]!==s.catalog.products.find(p=>p.id===i.productId)?.price)){return reply('⚠️ El precio o la confirmación anterior cambió. Revisa el importe actualizado antes de confirmar.\n\n'+confirmText(s,c));}
   try{const before=s.outbox.length;const o=createOrder(s,{items:c.items,address:c.address,name:c.name,contact:c.contact,payment:c.payment},customer,now);clearDraft(c);const msg=s.outbox.slice(before).find(m=>m.to===customer)?.text;return saveReply(msg||'✅ Pedido '+o.id+' registrado.')}
   catch(e){c.needsCorrection=true;return reply('⚠️ '+e.message+'\n\nNo he confirmado el pedido. Escribe CANCELAR para volver a elegir.')}
  }
  if(isNo(n)){clearDraft(c);return reply('🗑️ Pedido descartado. ¿Deseas elegir otro producto?')}
  if(/^no\b/.test(n)){c.needsCorrection=true;return reply('😊 Sin problema, lo corregimos antes de confirmar. ¿Qué deseas cambiar?\n\nEscribe *solo quiero 1* para ajustar la cantidad o *CANCELAR* para comenzar de nuevo.')}
  return reply('🧾 ¿Todo está correcto?\n\nResponde *SÍ* para confirmar o *NO* para cancelar. También puedes escribir qué cantidad deseas cambiar.');
 }
 if(c.stage==='address'){
  if(t.length<4)return reply('📍 ¿Cuál es tu dirección exacta y referencia?');
  c.address=t.slice(0,500);c.payment='Yape';c.stage='confirm';return reply('📍 ¡Gracias! Los productos se pagan por Yape y el envío al repartidor.\n\n'+confirmText(s,c));
 }
 if(c.stage==='payment'){
  c.payment='Yape';c.stage='confirm';return reply('💳 Solo aceptamos Yape para productos. El repartidor cobra únicamente el envío.\n\n'+confirmText(s,c));
 }
 if(c.stage==='extras')return handleExtras(s,c,t,n,reply);
 if(c.stage==='more'){const edit=editDraft(s,c,t,n,reply);if(edit)return edit;}
 if(c.stage==='more'&&/^(no|listo|continuar|nada mas|eso es todo|no gracias)$/.test(n)){c.stage='address';return reply('🛵 *¡Vamos con la entrega!*\n\n¿A qué dirección de Jaén enviamos tu pedido? Incluye una referencia si puedes.')}
 let p=extracted?.productId?s.catalog.products.find(x=>x.id===extracted.productId):null;
 if(!p)p=/^\d+$/.test(n)&&c.pendingProduct?s.catalog.products.find(x=>x.id===c.pendingProduct):matchProduct(s,t,c.context);
 if(!p&&/fresa|vaso/.test(n)){c.context='fresas';c.stage='product';return reply('🍓 *Fresas con crema*\n\n'+(s.catalog.products.filter(p=>p.category==='fresas'&&!p.archived&&avail(s,p)>0).map(p=>'• '+p.name+' — S/ '+p.price.toFixed(2)).join('\n')||'Por ahora no tenemos fresas disponibles.')+'\n\n¿Qué tamaño prefieres?')}
 if(!p){c.stage='product';if(/paleta/.test(n))c.context='paletas';return reply((c.greeted?'':'¡Hola! Soy Corri 🍓. ')+'😊 ¿Qué producto y tamaño deseas?\n\nCarta: '+WEBSITE)}
 p=productForOrdering(s,p);c.greeted=true;c.context=p.category;let q=Number(extracted?.quantity??qty(t));if(!Number.isInteger(q)||q<1||q>100)return reply('⚠️ Indica una cantidad válida entre 1 y 100 unidades.');
 let remaining=avail(s,p)-c.items.filter(i=>i.productId===p.id).reduce((a,i)=>a+i.quantity,0);
 if(remaining<=0){c.pendingProduct=null;c.stage='product';const opts=s.catalog.products.filter(x=>x.id!==p.id&&x.category===p.category&&!x.archived&&avail(s,x)>0);return reply('Uy, por ahora no tenemos '+p.name+' disponible. 😅'+(opts.length?' Pero sí tenemos: '+opts.map(x=>x.name).join(', ')+'. ¿Cuál prefieres?':' ¿Te gustaría consultar otras opciones?'))}
 if(q>remaining){c.pendingProduct=p.id;c.stage='product';return reply(inventoryMode(p)==='availability'?'😅 '+p.name+' no está disponible por ahora. ¿Te gustaría elegir otra opción?':'😅 Solo tenemos '+Math.max(0,remaining)+' unidades de '+p.name+'.\n\n¿Cuántas deseas?')}
 c.pendingProduct=null;delete c.productChoices;delete c.needsCorrection;
 const item={productId:p.id,quantity:q,selectedToppings:[],selectedSyrups:[]};c.items.push(item);
 const lead='✅ Anoté '+q+' × '+p.name+' — S/ '+(q*p.price).toFixed(2)+'.';
 if(p.nestleOption){c.stage='extras';return reply(lead+'\n\n🥛 *¿Con o sin leche Nestlé?*\n1. Con leche Nestlé\n2. Sin leche Nestlé\n\nResponde 1 o 2.')}
 if(p.maxToppings||p.maxSyrups){c.stage='extras';setupExtras(c,p);return reply(extrasText(s,c,p,item,'both',lead))}
 c.stage='more';return reply(lead+'\n\n'+moreText);
}
function validateCatalog(s,c){if(!c||!Array.isArray(c.products)||!Array.isArray(c.categories)||c.products.length>200||c.categories.length>50)fail('Catálogo inválido');let cats=new Set();for(const x of c.categories){if(typeof x.id!=='string'||typeof x.label!=='string'||!x.id||!x.label||cats.has(x.id))fail('Categoría inválida');cats.add(x.id)}let seen=new Set();return {categories:c.categories.map(x=>({id:x.id,label:x.label.slice(0,100)})),products:c.products.map(p=>{if(!p.id||seen.has(p.id)||!cats.has(p.category)||typeof p.name!=='string'||!p.name.trim()||typeof p.image!=='string'||!(/^\/?assets\/[\w.-]+$/.test(p.image)||/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p.image)))fail('Producto inválido');seen.add(p.id);let old=s.catalog.products.find(x=>x.id===p.id);const mode=inventoryMode({...old,...p});if(old&&mode!==inventoryMode(old)&&reserved(s,p.id)>0)fail('No puedes cambiar el tipo mientras hay reservas');let stock=mode==='availability'?null:p.stock===null||p.stock===undefined?(old&&inventoryMode(old)==='quantity'?old.stock:null):Number(p.stock);if(stock!==null&&(!Number.isInteger(stock)||stock<reserved(s,p.id)||stock>100000))fail('Stock inválido o menor que las unidades reservadas');const available=mode==='availability'?(typeof p.available==='boolean'?p.available:old?preparedAvailable(old):false):undefined;let list=x=>Array.isArray(x)?[...new Set(x.map(y=>String(y).slice(0,100)))].slice(0,40):[];return {...p,price:validPrice(p.price),inventoryMode:mode,available,stock,enabled:p.enabled!==false,toppings:list(p.toppings),syrups:list(p.syrups),maxToppings:Math.min(20,Math.max(0,Number(p.maxToppings)||0)),maxSyrups:Math.min(20,Math.max(0,Number(p.maxSyrups)||0))}})}}
export function action(s,b,admin=false,now=Date.now()){expire(s,now);const a=b.action||'get';if(a==='get')return view(s,now);if(a==='checkout'){let o=createOrder(s,b,null,now,true);return {id:o.id,subtotal:o.subtotal,expiresAt:o.expiresAt,whatsapp:OFFICIAL}}if(!admin)fail('Acceso requerido',401);if(a==='save'){if(String(b.revision)!==String(s.revision))fail('El inventario cambió. Actualiza y vuelve a intentar.',409);let c=validateCatalog(s,b.catalog);for(const p of s.catalog.products)if(reserved(s,p.id)>0&&!c.products.some(x=>x.id===p.id))fail('No puedes quitar un producto reservado');for(const o of Object.values(s.orders).filter(x=>x.reserved))for(const i of o.items){const p=productForOrdering({catalog:c},c.products.find(x=>x.id===i.productId));if(!p||(p.category==='fresas'&&(i.selectedToppings?.some(x=>!p.toppings.includes(x))||i.selectedSyrups?.some(x=>!p.syrups.includes(x)))))fail('Hay reservas que utilizan ese producto o complemento.');}s.catalog=c;s.revision++}else if(a==='settings'){let x=b.settings||{},o=clone(s.settings);if(x.override!==undefined){if(!['auto','open','closed'].includes(x.override))fail('Modo inválido');o.override=x.override}if(x.schedule!==undefined){if(!Array.isArray(x.schedule)||x.schedule.length!==7||x.schedule.some(d=>typeof d.enabled!=='boolean'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.open)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.close)||d.enabled&&d.open===d.close))fail('Horario inválido');o.schedule=clone(x.schedule)}for(let k of ['courier','owner'])if(x[k]!==undefined){o[k]=normalizePeruvianMobile(x[k],k==='courier')}
 if(x.yapeNumber!==undefined)o.yapeNumber=normalizePeruvianMobile(x.yapeNumber);
 if(x.yapeName!==undefined)o.yapeName=normalizeYapeName(x.yapeName);
 if(x.yapeNumber!==undefined&&!o.yapeName)fail('Indica el nombre del titular de Yape.');if(o.courier&&[OFFICIAL,TEST_ADMIN,o.owner].includes(o.courier))fail('El repartidor debe ser un número distinto');if(o.courier&&!/^519\d{8}$/.test(o.courier)||!/^519\d{8}$/.test(o.owner))fail('Indica un celular peruano válido');if(o.courier!==s.settings.courier)delete s.courierTest;if(x.yapeNumber!==undefined||x.yapeName!==undefined)delete s.yapeChangePending;s.settings=o;s.revision++}else if(a==='patch'){let p=s.catalog.products.find(p=>p.id===b.id);if(!p)fail('Producto no encontrado');const mode=b.inventoryMode||inventoryMode(p);if(!['availability','quantity'].includes(mode))fail('Tipo inválido');if(mode!==inventoryMode(p)){if(reserved(s,p.id)>0)fail('Hay reservas activas');p.available=false;p.stock=null;}if(mode==='availability'&&typeof p.available!=='boolean')p.available=preparedAvailable(p);p.inventoryMode=mode;if(b.price!==undefined)p.price=validPrice(b.price);if(b.available!==undefined){if(mode!=='availability'||typeof b.available!=='boolean')fail('Use disponibilidad para productos preparados');p.available=b.available;}if(b.stock!==undefined){if(mode!=='quantity')fail('Este producto se controla por disponibilidad, no por unidades');if(!Number.isInteger(Number(b.stock))||Number(b.stock)<reserved(s,p.id)||Number(b.stock)>100000)fail('Stock inválido o reservado');p.stock=Number(b.stock)}if(b.enabled!==undefined)p.enabled=!!b.enabled;s.revision++}else if(a==='addonAvailability'||a==='addonStock'){const type=b.type,name=String(b.name||'').trim(),q=b.stock;if(!addonTypes.includes(type)||!addonDefinitions(s,type).some(n=>addonKey(type,n)===addonKey(type,name)))fail('Complemento no reconocido');const available=a==='addonAvailability'?b.available:typeof q==='number'&&q>=0?q>0:null;if(typeof available!=='boolean')fail('Selecciona disponible o agotado');s.addonDisabled||={};s.addonDisabled[addonKey(type,name)]=!available;s.revision++}else if(a==='sendCourier'){if(!dispatchCourier(s,getOrder(s,b.id),b.force===true))fail('Primero configura un repartidor.')}else if(a==='testCourier'){queueCourierTest(s)}else if(a==='continueOrder'){const o=getOrder(s,b.id);if(!o.reserved||!['quote_pending','quote_accept'].includes(o.state))fail('El pedido no está pendiente de cotización.');startFulfillment(s,o,now)}else if(a==='quote')quote(s,getOrder(s,b.id),b.fee);else if(a==='payment')approve(s,getOrder(s,b.id),b.approve===true);else if(a==='cancel')cancel(s,getOrder(s,b.id));else if(a==='orderStatus'){let o=getOrder(s,b.id);const allowed={confirmed:['preparing','on_way'],preparing:['on_way'],on_way:['delivered']};if(!allowed[o.state]?.includes(b.state))fail('Transición inválida');o.state=b.state;emit(s,o.customer,'Pedido '+o.id+': '+({preparing:'en preparación',on_way:'en camino',delivered:'entregado. ¡Gracias por tu compra! 🍓'})[o.state])}else if(a==='pause'){const key=String(b.customer||'').trim();if(!key)fail('Indica el número del cliente');let keys=[key];if(/^\+?\d{9,11}$/.test(key)){let phone=key.replace(/\D/g,'');if(phone.length===9)phone='51'+phone;if(!/^519\d{8}$/.test(phone))fail('Número peruano inválido');keys=[phone+'@s.whatsapp.net',...Object.keys(s.chats).filter(k=>s.chats[k].contact==='+'+phone)];}for(const k of new Set(keys)){let c=s.chats[k]||(s.chats[k]={stage:'start',items:[],history:[]});c.paused=c.role==='courier'&&c.contact==='+'+s.settings.courier?true:!!b.paused;}}else if(a!=='dashboard')fail('Acción desconocida');return {...view(s,now),settings:{...clone(s.settings),yapeNumber:yapeDetails(s).number,yapeName:yapeDetails(s).name},courierTest:s.courierTest||null,orders:ordersForWeb(s).reverse(),chats:Object.entries(s.chats).map(([customer,c])=>({customer,...c})),outbox:messagesForWeb(s)}}
// Names are public-facing; existing internal IDs remain valid for compatibility.
const nameWords=x=>norm(String(x??'').replace(/(\d+)\s*(?:onzas?|oz)\b/gi,'$1 oz')).split(' ').filter(Boolean).map(w=>({fresas:'fresa',cremas:'crema',paletas:'paleta',helados:'helado',raspadillas:'raspadilla',vasos:'vaso',tazones:'tazon',onzas:'oz',onza:'oz'})[w]||w).filter(w=>!['de','del','la','el','las','los','en','con','y'].includes(w));
export function resolveProductNames(s,query){
 const q=String(query??'').trim(),products=s.catalog.products;
 if(!q)return [];
 const exactId=products.find(p=>p.id===q||p.id.toLowerCase()===q.toLowerCase());
 if(exactId)return [exactId];
 const words=nameWords(q),key=words.join(' ');
 if(!words.length)return [];
 const exact=products.filter(p=>nameWords(p.name).join(' ')===key);
 if(exact.length)return exact;
 return products.filter(p=>{
  const cat=s.catalog.categories.find(c=>c.id===p.category);
  const tokens=new Set([...nameWords(p.name),...nameWords(p.id),...nameWords(cat?.label)]);
  return words.every(w=>tokens.has(w));
 });
}
const adminName=(s,p)=>{
 const short=p.category==='fresas'&&/\b\d+ oz\b/i.test(p.name)?'fresas con crema '+p.name.match(/\b\d+ oz\b/i)[0]:p.name;
 if(resolveProductNames(s,short).length===1)return short;
 if(resolveProductNames(s,p.name).length===1)return p.name;
 return p.id; // Only use the internal ID if the visible names really are indistinguishable.
};
const stockState=(s,p)=>p.enabled===false?'🚫 Desactivado':inventoryMode(p)==='availability'?(preparedAvailable(p)?'🟢 Disponible · preparado al momento':'🔴 No disponible · preparado al momento'):p.stock===null||p.stock===undefined?'⚪ Sin configurar':avail(s,p)===0?'🔴 Agotado':avail(s,p)<=s.settings.lowStock?'🟠 '+avail(s,p)+' disponibles':'🟢 '+avail(s,p)+' disponibles';
const cmdText=x=>'\x60'+x+'\x60';
function productBlock(s,p){
 const reservedCount=reserved(s,p.id);
 return '*'+p.name+'*\n'+stockState(s,p)+(inventoryMode(p)==='quantity'&&p.stock!==null&&p.stock!==undefined?' · Total: '+p.stock+(reservedCount?' · Reservados: '+reservedCount:''):'')+'\n💰 S/ '+p.price.toFixed(2)+'\n✏️ '+(inventoryMode(p)==='availability'?cmdText('/'+(preparedAvailable(p)?'agotado':'disponible')+' '+adminName(s,p)):cmdText('/stock '+adminName(s,p)+' 5'));
}
function stockList(s,products=s.catalog.products){
 if(!products.length)return '📦 No encontré productos con ese nombre. Escribe /stock para ver el inventario.';
 const groups=new Map();for(const p of products){const cat=s.catalog.categories.find(c=>c.id===p.category);let label=cat?.label||'📦 Otros productos';if(!groups.has(label))groups.set(label,[]);groups.get(label).push(productBlock(s,p))}
 return '📦 *INVENTARIO COCO RICCO*\n'+products.length+' producto(s) · 🟢 Disponible · 🟠 Bajo · 🔴 Agotado · ⚪ Sin configurar\n\n'+[...groups].map(([k,v])=>'*'+k+'*\n'+v.join('\n\n')).join('\n\n')+'\n\n💡 Copia un comando y cambia el 5 por tu cantidad real. El stock es total, no una suma. Para precios: '+cmdText('/precio NOMBRE MONTO')+'. Los cambios se comparten con la carta web.';
}
function adminMenu(s,now){
 const shop=status(s.settings,now),products=s.catalog.products;
 return '🔐 *PANEL ADMIN · COCO RICCO*\n'+(shop.open?'🟢 Local abierto':'🔴 Local cerrado')+' · '+({auto:'Automático',open:'Manual',closed:'Manual'})[s.settings.override]+'\n📦 '+products.length+' productos · '+products.filter(p=>avail(s,p)>0).length+' disponibles\n\n'+
 '📦 *INVENTARIO Y PRECIOS*\n'+cmdText('/stock')+' — Ver productos y cantidades\n'+cmdText('/stock paleta de oreo 3')+' — Fijar 3 unidades\n'+cmdText('/disponible fresas con crema')+' — Activar tamaños preparados\n'+cmdText('/agotado fresas con crema')+' — Marcar no disponible\n'+cmdText('/tipo NOMBRE preparado')+' — Cambiar tipo de inventario\n'+cmdText('/agregar producto NOMBRE | CATEGORIA | PRECIO | preparado | disponible')+'\n'+cmdText('/quitar producto NOMBRE')+' — Retirar de carta\n'+cmdText('/reactivar producto NOMBRE')+' — Recuperar producto\n'+cmdText('/precio paleta de oreo 6.50')+' — Cambiar precio\nPuedes usar el nombre completo; si hay varios tamaños te pediré elegir.\n\n'+
 '🍬 *TOPPINGS Y JARABES*\n'+cmdText('/toppings')+' — Stock de toppings\n'+cmdText('/topping Chinchin disponible')+' — Marcar disponible\n'+cmdText('/agregar topping NOMBRE | PRODUCTO')+'\n'+cmdText('/quitar topping NOMBRE | PRODUCTO')+'\n'+cmdText('/jarabes')+' — Disponibilidad de jarabes\n'+cmdText('/jarabe Fudge Casero Artesanal agotado')+' — Marcar agotado\n\n'+
 '🏪 *TIENDA Y HORARIOS*\n'+cmdText('/abrir')+' — Abrir ahora\n'+cmdText('/cerrar')+' — Cerrar ahora\n'+cmdText('/auto')+' — Seguir horario\n'+cmdText('/horario lunes 10:00 22:00')+' — Horario de un día\n\n'+
 '💳 *CUENTA YAPE · OCR*\n'+cmdText('/yape')+' — Ver número y titular\n'+cmdText('/yape NUMERO | TITULAR')+' — Cambiar ambos\n'+cmdText('/yapenumero NUMERO')+' — Cambiar solo número\n'+cmdText('/yapenombre TITULAR')+' — Cambiar solo titular\nConfirma el cambio con el código que te indicaré.\n'+cmdText('/ocrauto')+' — Estado de aprobación automática\n'+cmdText('/ocrauto si')+' — Activar\n'+cmdText('/ocrauto no')+' — Revisar todos manualmente\n\n'+
 '🧾 *PEDIDOS Y PAGOS*\n'+cmdText('/pedidos')+' — Ver pedidos activos\n'+cmdText('/aprobar CODIGO')+' — Aprobar comprobante verificado\n'+cmdText('/rechazar CODIGO')+' — Rechazar comprobante\n'+cmdText('/cancelar CODIGO')+' — Cancelar una reserva\n\n'+
 '🛵 *DELIVERY Y ATENCIÓN*\n'+cmdText('/repartidor NUMERO')+' — Configurar repartidor\n'+cmdText('/probarrepartidor')+' — Verificar recepción con un mensaje de prueba\n'+cmdText('/estadoenvio CODIGO')+' — Consultar recepción\n'+cmdText('/reenviar CODIGO')+' — Reintentar aviso anterior sin recepción\n'+cmdText('/enviar CODIGO')+' — Enviar pedido confirmado si aún no fue enviado\n'+cmdText('/pausar NUMERO')+' — Pausar chat\n'+cmdText('/reanudar NUMERO')+' — Reactivar chat\n\n'+
 '📊 *VENTAS*\n'+cmdText('/reporte')+' — Resumen del día\n\n🌐 Stock y productos también se gestionan desde el panel de la carta virtual.';
}
function stockPriceCommand(s,name,args,now){
 if(!args.length)return name==='/stock'?stockList(s):'💰 Para modificar un precio escribe '+cmdText('/precio paleta de oreo 6.50')+'. Escribe /stock para ver productos y precios.';
 // Treat the full text before the last valid amount as the name; a size without a trailing amount is a lookup.
 const full=args.join(' '), all=resolveProductNames(s,full);
 if(all.length)return stockList(s,all);
 if(/\s(?:oz|onzas?)$/i.test(full))return '🔎 No encontré ese tamaño. Escribe /stock para ver la lista.';
 const raw=args.at(-1), query=args.slice(0,-1).join(' ');
 if(!query||!/^\d+(?:[.,]\d{1,2})?$/.test(raw))return '⚠️ Escribe el nombre del producto y '+(name==='/stock'?'la cantidad entera':'el precio')+'. Ejemplo: '+cmdText(name+' paleta de oreo '+(name==='/stock'?'3':'6.50'));
 const value=Number(raw.replace(',','.'));
 if(name==='/stock'&&!Number.isInteger(value))return '⚠️ La cantidad debe ser un número entero.';
 const candidates=resolveProductNames(s,query);
 if(!candidates.length)return '🔎 No encontré "'+query+'". Escribe /stock para ver los nombres.';
 if(candidates.length>1)return '🤔 Encontré varios productos. Elige uno; todavía no modifiqué nada:\n\n'+candidates.map(p=>'• '+p.name+'\n'+cmdText(name+' '+adminName(s,p)+' '+raw)).join('\n\n');
 const p=candidates[0];if(name==='/stock'&&inventoryMode(p)==='availability')return '🍓 Este producto se prepara al momento. Usa '+cmdText('/disponible '+adminName(s,p))+' o '+cmdText('/agotado '+adminName(s,p))+'.';action(s,{action:'patch',id:p.id,[name==='/stock'?'stock':'price']:value},true,now);
 return '✅ Cambio guardado.\n\n*'+p.name+'*\n'+(name==='/stock'?'📦 Stock total: '+p.stock+' unidades\n'+stockState(s,p):'💰 Nuevo precio: S/ '+p.price.toFixed(2))+'\n🌐 Actualizado en la carta web y WhatsApp.';
}
function adminAddon(s,type,args,now){
 const def=addonDefinitions(s,type),verb=type==='toppings'?'/topping':'/jarabe';
 if(!args.length)return (type==='toppings'?'🍬 *TOPPINGS*':'🍯 *JARABES*')+'\n\n'+def.map(name=>'*'+name+'*\n'+(addonAvailable(s,type,name)===0?'🔴 Agotado':'🟢 Disponible')+'\n'+cmdText(verb+' '+name+' '+(addonAvailable(s,type,name)===0?'disponible':'agotado'))).join('\n\n');
 const raw=norm(args.at(-1)),query=args.slice(0,-1).join(' '),available=raw==='disponible'?true:raw==='agotado'?false:null;
 if(!query||available===null)return '⚠️ Usa '+cmdText(verb+' '+(def[0]||'NOMBRE')+' disponible')+' o agotado.';
 const matches=addonMatches(def,query);
 if(matches.length!==1)return '🔎 Escribe el nombre exacto del complemento. '+matches.join(', ');
 action(s,{action:'addonAvailability',type,name:matches[0],available},true,now);
 return '✅ '+matches[0]+' · '+(available?'🟢 Disponible':'🔴 Agotado')+'\n🌐 Actualizado en la carta y WhatsApp.';
}
// Courier conversations are always human-operated. The official WhatsApp receives the
// original message naturally; the panel gets a private text history, not a duplicate WhatsApp notification.
export function recordCourierMessage(s,sender,text,now=Date.now()){
 if(!s.settings.courier||!sender)return null;
 const c=s.chats[sender]||(s.chats[sender]={items:[],history:[]});
 c.role='courier';c.contact='+'+s.settings.courier;c.paused=true;c.stage='Atención manual · Repartidor';
 c.history||=[];if(String(text||'').trim()){c.history.push({role:'user',text:String(text).slice(0,2000),at:now});c.history=c.history.slice(-60);}
 return null;
}
// Changing the payment destination is explicit, scoped to the initiating admin chat,
// expires after five minutes, and never modifies already reserved orders.
function adminYape(s,sender,name,args,now){
 const current=yapeDetails(s),raw=args.join(' '),pending=s.yapeChangePending;
 if(name==='/confirmaryape'||name==='/cancelaryape'){
  if(!pending||pending.expiresAt<=now||pending.sender!==sender){
   if(pending?.expiresAt<=now)delete s.yapeChangePending;
   return '⚠️ No tienes un cambio de Yape pendiente. Escribe /yape.';
  }
  if(name==='/cancelaryape'){delete s.yapeChangePending;return '✅ Cambio de Yape cancelado. La cuenta anterior sigue activa.'}
  if(args.length!==1||raw.toUpperCase()!==pending.code)return '⚠️ Código incorrecto. Copia el comando de confirmación del aviso vigente.';
  if(current.number!==pending.previous.number||current.name!==pending.previous.name){delete s.yapeChangePending;return '⚠️ La cuenta de Yape cambió desde otro panel. Vuelve a preparar el cambio con /yape.'}
  action(s,{action:'settings',settings:{yapeNumber:pending.next.number,yapeName:pending.next.name}},true,now);
  return '✅ *CUENTA YAPE ACTUALIZADA*\n'+yapeLabel(s)+'\n🌐 Sincronizada con la carta virtual. Se usará para los pedidos nuevos y la revisión OCR. Los pedidos ya reservados conservan su cuenta anterior.';
 }
 if(!raw)return '💳 *CUENTA DE YAPE*\nNúmero: '+displayPhone(current.number)+'\nTitular: '+(current.name||'Sin configurar')+'\n\n'+cmdText('/yape NUMERO | TITULAR')+' — configurar ambos\n'+cmdText('/yapenumero NUMERO')+' — solo número\n'+cmdText('/yapenombre TITULAR')+' — solo titular'+(pending?.sender===sender&&pending.expiresAt>now?'\n\nTienes un cambio pendiente. Puedes cancelarlo con /cancelaryape.':'');
 let next={...current};
 if(name==='/yape'){
  const parts=raw.split('|').map(x=>x.trim());
  if(parts.length!==2||!parts[0]||!parts[1])fail('Usa /yape NUMERO | TITULAR. Separa el número y el nombre con |.');
  next={number:normalizePeruvianMobile(parts[0]),name:normalizeYapeName(parts[1])};
 }else if(name==='/yapenumero'){next.number=normalizePeruvianMobile(raw);if(!next.name)fail('Primero configura el titular con /yape NUMERO | TITULAR.');}
 else next.name=normalizeYapeName(raw);
 if(next.number===current.number&&next.name===current.name){if(pending?.sender===sender)delete s.yapeChangePending;return '✅ Es la cuenta que ya está activa. No se modificó nada.'}
 const code=id().slice(0,6);
 s.yapeChangePending={sender,code,previous:current,next,expiresAt:now+5*60000};
 return '⚠️ *CONFIRMAR CAMBIO DE CUENTA YAPE*\n\nCuenta actual: '+displayPhone(current.number)+' · '+(current.name||'Sin titular configurado')+'\nNueva cuenta: '+displayPhone(next.number)+' · '+next.name+'\n\nVerifica en Yape que el nombre corresponda al número. Los futuros pagos se dirigirán a la nueva cuenta solo después de confirmar.\n\n'+cmdText('/confirmaryape '+code)+'\n'+cmdText('/cancelaryape')+' — cancelar\nEl código vence en 5 minutos.';
}
export function command(s,sender,text,role,now=Date.now()){
 if(role==='courier')return recordCourierMessage(s,sender,text,now);
 const [cmd,...args]=String(text).trim().split(/\s+/);const name=cmd.toLowerCase();try{if(role!=='owner')return null;
if(name==='/admin'||name==='/ayuda')return adminMenu(s,now);
if(['/yape','/yapenumero','/yapenombre','/confirmaryape','/cancelaryape'].includes(name))return adminYape(s,sender,name,args,now);
if(name==='/ocrauto'){
 if(args.length){const value=norm(args.join(' '));if(!['si','no'].includes(value))fail('Usa /ocrauto si o /ocrauto no.');s.settings.ocrAutoApproval=value==='si';if(!autoOCR(s)){for(const o of Object.values(s.orders))if(o.state==='review'&&o.receipt?.autoEligible)requireManual(s,o,'El administrador desactivó la aprobación automática.');}s.revision++;}
 return '💳 *OCR AUTOMÁTICO: '+(autoOCR(s)?'ACTIVO':'DESACTIVADO')+'*\n'+(autoOCR(s)?'Solo comprobantes con todos los datos coincidentes se aceptan automáticamente. OCR no verifica el abono real; revisa tus movimientos de Yape.':'Todos los comprobantes requieren aprobación manual.')+'\n/ocrauto si · /ocrauto no';
}
if(name==='/disponible'||name==='/agotado'){const ps=resolveProductNames(s,args.join(' '));if(!ps.length)fail('Producto no encontrado');if(ps.some(p=>inventoryMode(p)!=='availability'))fail('Los productos por unidades se controlan con /stock.');for(const p of ps)action(s,{action:'patch',id:p.id,available:name==='/disponible'},true,now);return '✅ '+(name==='/disponible'?'🟢 Disponibles':'🔴 No disponibles')+'\n'+ps.map(p=>p.name).join('\n');}
if(name==='/tipo'){const mode=norm(args.at(-1))==='preparado'?'availability':norm(args.at(-1))==='unidades'?'quantity':null;const ps=resolveProductNames(s,args.slice(0,-1).join(' '));if(!mode||ps.length!==1)fail('Usa /tipo NOMBRE preparado o unidades y selecciona un producto exacto');action(s,{action:'patch',id:ps[0].id,inventoryMode:mode},true,now);return '✅ Tipo cambiado. Configura su disponibilidad o unidades.'}
if(name==='/agregar'||name==='/quitar'||name==='/reactivar'){
 const kind=norm(args.shift()),parts=args.join(' ').split('|').map(x=>x.trim()),cat=clone(s.catalog);
 if(kind==='producto'){
  if(name==='/agregar'){
   const [product,category,price,kindMode,initialStock,description='']=parts,mode=norm(kindMode)==='preparado'?'availability':norm(kindMode)==='unidades'?'quantity':null;
   if(!product||!category||!price||!mode||!initialStock)fail('Usa /agregar producto NOMBRE | CATEGORÍA | PRECIO | preparado o unidades | disponible/agotado o CANTIDAD | descripción opcional');
   if(cat.products.some(p=>norm(p.name)===norm(product)))fail('El producto ya existe');let c=cat.categories.find(x=>norm(x.label)===norm(category));if(!c){c={id:'categoria-'+id().toLowerCase(),label:category};cat.categories.push(c)}
   const available=norm(initialStock)==='disponible',stock=mode==='quantity'&&/^\d+$/.test(initialStock)?Number(initialStock):null;if(mode==='quantity'&&stock===null||mode==='availability'&&!['disponible','agotado'].includes(norm(initialStock)))fail('Indica cantidad o disponible/agotado según el tipo.');
   cat.products.push({id:'producto-'+id().toLowerCase(),name:product,category:c.id,description,image:'/assets/logo.png',sizeDetail:'',price:validPrice(price.replace(',','.')),inventoryMode:mode,available,stock,enabled:true,toppings:[],syrups:[],maxToppings:0,maxSyrups:0});
   action(s,{action:'save',catalog:cat,revision:s.revision},true,now);return '✅ Producto agregado a la carta. Puedes cargar su foto desde la web.';
  }
  const ps=resolveProductNames(s,parts[0]);if(ps.length!==1)fail('Indica un producto exacto');const p=cat.products.find(x=>x.id===ps[0].id);p.enabled=name==='/reactivar';p.archived=name==='/quitar';if(p.archived&&reserved(s,p.id)>0)fail('Hay reservas activas.');action(s,{action:'save',catalog:cat,revision:s.revision},true,now);return '✅ '+p.name+(p.archived?' retirado de la carta.':' reactivado.');
 }
 if(['topping','jarabe'].includes(kind)&&name!=='/reactivar'){
  const [extra,product]=parts,type=kind==='topping'?'toppings':'syrups',max=kind==='topping'?'maxToppings':'maxSyrups',ps=resolveProductNames(s,product);
  if(!extra||ps.length!==1)fail('Usa /'+(name==='/agregar'?'agregar':'quitar')+' '+kind+' NOMBRE | PRODUCTO EXACTO');
  const p=cat.products.find(x=>x.id===ps[0].id);if(p.category!=='fresas')fail('Los toppings y jarabes son exclusivos de las fresas con crema.');
  const list=addonDefinitions(s,type).filter(x=>norm(x)!==norm(extra));
  if(name==='/agregar')list.push(extra);
  for(const product of cat.products.filter(x=>x.category==='fresas'))product[type]=[...list];
  action(s,{action:'save',catalog:cat,revision:s.revision},true,now);return '✅ Complementos actualizados en todas las fresas con crema.';
 }
 fail('Usa /agregar producto, /quitar producto, /reactivar producto, /agregar topping o /quitar topping.');
}
if(name==='/stock'||name==='/precio')return stockPriceCommand(s,name,args,now);
if(['/toppings','/topping','/stocktopping'].includes(name))return adminAddon(s,'toppings',args,now);
if(['/jarabes','/jarabe','/stockjarabe'].includes(name))return adminAddon(s,'syrups',args,now);
if(name==='/reenviar'){const o=getOrder(s,args[0]);action(s,{action:'sendCourier',id:o.id,force:true},true,now);return '✅ Aviso anterior en cola nuevamente.'}
if(name==='/estadoenvio'){const o=getOrder(s,args[0]);return '🛵 '+o.id+' · '+deliveryReport(o.delivery);}
if(name==='/probarrepartidor'){queueCourierTest(s);return '✅ Prueba en cola. No es un pedido real. Consulta /repartidor para comprobar su recepción.'}
if(name==='/repartidor'&&!args.length)return '🛵 Repartidor: '+(s.settings.courier?'+'+s.settings.courier:'sin configurar')+'\nPrueba: '+deliveryReport(s.courierTest)+'\nUsa /probarrepartidor para verificar el contacto.';
if(name==='/enviar'){action(s,{action:'sendCourier',id:args[0]},true,now);return '✅ Aviso de reparto en cola. Consulta /estadoenvio CODIGO para revisar la recepción.'}
if(name==='/continuar'){action(s,{action:'continueOrder',id:args[0]},true,now);return '✅ Pedido retomado sin esperar cotización.'}
if(name==='/cancelar'){action(s,{action:'cancel',id:args[0]},true,now);return '✅ Reserva cancelada y stock liberado.'}

if(name==='/pedidos')return '🧾 *PEDIDOS COCO RICCO*\n\n'+(Object.values(s.orders).filter(openOrder).map(o=>'📋 *'+o.id+'*\n'+({web_pending:'Esperando mensaje web',quote_pending:'Reserva anterior por continuar',quote_accept:'Esperando confirmación anterior',payment_pending:'Esperando comprobante',review:'Comprobante por revisar',confirmed:'Confirmado',preparing:'En preparación',on_way:'En camino'}[o.state]||o.state)+' · S/ '+o.subtotal.toFixed(2)+'\n'+o.items.map(i=>i.quantity+' × '+i.name).join('\n')).join('\n\n')||'Sin pedidos pendientes.');
if(name==='/reporte'){let today=localParts(now).date,orders=Object.values(s.orders).filter(o=>localParts(o.created).date===today);return 'Ventas '+today+'\nEntregados: '+orders.filter(o=>o.state==='delivered').length+'\nS/ '+orders.filter(o=>o.state==='delivered').reduce((a,o)=>a+o.subtotal,0).toFixed(2)+' (productos, sin envío)';}
let b;if(['/abrir','/cerrar','/auto'].includes(name))b={action:'settings',settings:{override:({'/abrir':'open','/cerrar':'closed','/auto':'auto'})[name]}};if(name==='/tarifa')b={action:'quote',id:args[0],fee:args[1]};if(['/aprobar','/rechazar'].includes(name))b={action:'payment',id:args[0],approve:name==='/aprobar'};if(name==='/repartidor')b={action:'settings',settings:{courier:args.join(' ')}};if(name==='/horario'){let day=norm(args[0]),dayMap=['domingo','lunes','martes','miercoles','jueves','viernes','sabado'];let d=/^[0-6]$/.test(day)?Number(day):dayMap.indexOf(day);if(d<0)fail('Indica lunes, martes, miércoles, jueves, viernes, sábado o domingo. Ejemplo: /horario lunes 10:00 22:00');let schedule=clone(s.settings.schedule);schedule[d]={enabled:true,open:args[1],close:args[2]};b={action:'settings',settings:{schedule}}}if(['/pausar','/reanudar'].includes(name))b={action:'pause',customer:args[0],paused:name==='/pausar'};if(!b)return 'Comando no reconocido. Escribe /admin.';action(s,b,true,now);if(['/abrir','/cerrar','/auto'].includes(name))return '✅ Cambio guardado. '+(status(s.settings,now).open?'🟢 Local abierto':'🔴 Local cerrado')+' · '+(name==='/auto'?'Horario automático':'Control manual')+'.';if(name==='/repartidor')return '✅ Cambio guardado. 🛵 Repartidor: +'+s.settings.courier+'\nNúmero guardado, no verificado. Usa /probarrepartidor.';return '✅ Cambio guardado.'}catch(e){return '⚠️ '+e.message}}