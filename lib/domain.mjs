// Pure business engine. All mutations must execute inside a storage transaction.
export const WEBSITE='https://carta-cocoricco.vercel.app/?mode=delivery';
export const OFFICIAL='51938955940';
const clone=x=>JSON.parse(JSON.stringify(x));
export const norm=x=>String(x??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
const id=()=>globalThis.crypto.randomUUID().replace(/-/g,'').slice(0,12).toUpperCase();
const money=x=>Math.round(Number(x)*100)/100;
const num=x=>x!==null&&x!==undefined&&String(x).trim()!==''&&Number.isFinite(Number(x))&&Number(x)>=0;
const fail=(m,status=400)=>{throw Object.assign(new Error(m),{status})};
export function initial(seed,demo=false){
 const products=clone(seed.products).map(p=>({...p,stock:demo?(p.id==='paleta-oreo-nestle'?3:12):null,inStock:demo,enabled:true}));
 return {catalog:{products,categories:clone(seed.categories)},revision:1,settings:{schedule:Array.from({length:7},()=>({enabled:false,open:'10:00',close:'22:00'})),override:demo?'open':'closed',courier:'',owner:OFFICIAL,lowStock:3,reservationMinutes:30,reportTime:'22:00'},orders:{},chats:{},outbox:[],seen:{},payments:{},lastReport:'',audit:[]};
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
export const avail=(s,p)=>p.enabled!==false&&p.stock!==null?Math.max(0,p.stock-reserved(s,p.id)):0;
const addonTypes=['toppings','syrups'];
const addonField=type=>type==='toppings'?'selectedToppings':'selectedSyrups';
const addonKey=(type,name)=>type+':'+norm(name);
const addonName=type=>type==='toppings'?'topping':'jarabe';
function addonDefinitions(s,type){
 const unique=new Map();for(const p of s.catalog.products){
  if(type==='toppings'&&p.nestleOption||!(type==='toppings'?p.maxToppings:p.maxSyrups))continue;
  for(const name of p[type]||[])if(!unique.has(addonKey(type,name)))unique.set(addonKey(type,name),name);
 }return [...unique.values()];
}
const addonTotal=(s,type,name)=>{const key=addonKey(type,name);return Object.hasOwn(s.complementStock||{},key)?s.complementStock[key]:null};
function addonUsage(items,type,name){const key=addonKey(type,name);return (items||[]).reduce((sum,i)=>sum+(i[addonField(type)]||[]).some(x=>addonKey(type,x)===key)*Number(i.quantity||0),0)}
const addonReserved=(s,type,name)=>Object.values(s.orders).filter(o=>o.reserved).reduce((sum,o)=>sum+addonUsage(o.items,type,name),0);
export function addonAvailable(s,type,name){const total=addonTotal(s,type,name);return total===null?null:Math.max(0,total-addonReserved(s,type,name))}
export function addonInventory(s){return addonTypes.flatMap(type=>addonDefinitions(s,type).map(name=>({type,name,stock:addonTotal(s,type,name),available:addonAvailable(s,type,name),reserved:addonReserved(s,type,name)})))}
function validateAddonStock(s,items){
 for(const type of addonTypes){const names=new Set(items.flatMap(i=>i[addonField(type)]||[]));for(const name of names){const available=addonAvailable(s,type,name);if(available!==null&&addonUsage(items,type,name)>available)fail('Solo quedan '+available+' porciones de '+name+'. Cambia ese '+addonName(type)+' antes de confirmar.',409)}}
}
export const view=(s,now=Date.now())=>({catalog:{categories:s.catalog.categories,products:s.catalog.products.map(p=>({...p,availableStock:avail(s,p),inStock:avail(s,p)>0}))},addonInventory:addonInventory(s),revision:String(s.revision),store:status(s.settings,now)});

function emit(s,to,text,media){if(!to)return;s.outbox.push({id:id(),to,text,...(media?{media}:{}),created:Date.now(),attempts:0})}
const getOrder=(s,k)=>s.orders[String(k||'').toUpperCase()]||fail('Pedido no encontrado',404);
const openOrder=o=>!['cancelled','delivered','expired','rejected'].includes(o.state);
export function expire(s,now=Date.now()){for(const o of Object.values(s.orders)){if(o.reserved&&o.expiresAt<=now&&o.state!=='review'){o.reserved=false;o.state='expired';s.revision++;if(o.customer)emit(s,o.customer,'La reserva '+o.id+' venció. Escríbenos para volver a consultar disponibilidad.')}}}
function validPrice(x){if(!num(x)||Number(x)>100000)fail('Precio inválido');return money(x)}
function orderItems(s,items){if(!Array.isArray(items)||!items.length||items.length>40)fail('Agrega productos válidos.');const result=[],total={};for(const i of items){const p=s.catalog.products.find(p=>p.id===i.productId);if(!p)fail('Producto no reconocido');const q=Number(i.quantity);if(!Number.isInteger(q)||q<1||q>100)fail('Cantidad inválida');total[p.id]=(total[p.id]||0)+q;if(total[p.id]>avail(s,p))fail('Solo hay '+avail(s,p)+' unidad(es) de '+p.name,409);let toppings=[...new Set(i.selectedToppings||[])],syrups=[...new Set(i.selectedSyrups||[])];if(toppings.length>(p.maxToppings||0)||toppings.some(t=>!p.toppings.includes(t))||syrups.length>(p.maxSyrups||0)||syrups.some(t=>!(p.syrups||[]).includes(t)))fail('Complementos inválidos para '+p.name);if(p.nestleOption&&!['con','sin'].includes(i.nestleChoice))fail('Indica si deseas leche Nestlé para '+p.name);result.push({productId:p.id,name:p.name,quantity:q,price:p.price,selectedToppings:toppings,selectedSyrups:syrups,nestleChoice:p.nestleOption?i.nestleChoice:undefined,notes:String(i.notes||'').slice(0,200)})}validateAddonStock(s,result);return result}
function summary(o){return o.items.map(i=>'🍨 '+i.quantity+' × '+i.name+' — S/ '+(i.price*i.quantity).toFixed(2)+(i.selectedToppings?.length?'\n   🍬 Toppings: '+i.selectedToppings.join(', '):'')+(i.selectedSyrups?.length?'\n   🍯 Jarabes: '+i.selectedSyrups.join(', '):'')+(i.nestleChoice?'\n   🥛 '+(i.nestleChoice==='con'?'Con':'Sin')+' Nestlé':'')+(i.notes?'\n   📝 '+i.notes:'')).join('\n\n')}
function contactLabel(o){return o.contact||(/^[0-9]+@s\.whatsapp\.net$/.test(o.customer||'')?'+'+o.customer.split('@')[0]:'Coordinar con Coco Ricco')}
function shippingText(o){return o.shipping==null?'La tarifa de delivery se paga directamente al repartidor.':'Tarifa de delivery acordada: S/ '+o.shipping.toFixed(2)+', pagada al repartidor.'}
function createOrder(s,b,customer,now,web=false){
 if(!status(s.settings,now).open)fail('El local está cerrado.',409);
 const items=orderItems(s,b.items),address=String(b.address||'').trim();if(address.length<4||address.length>500)fail('Indica una dirección de entrega válida.');
 const method=b.payment;if(!['Yape','Plin','Efectivo Contra Entrega'].includes(method))fail('Selecciona Yape, Plin o efectivo.');
 let o={id:'CR-'+id(),items,address,name:String(b.name||'Cliente').slice(0,100),contact:String(b.contact||'').slice(0,30),customer:customer||null,payment:method,subtotal:money(items.reduce((a,i)=>a+i.quantity*i.price,0)),shipping:null,state:web?'web_pending':'confirming',reserved:true,created:now,expiresAt:now+s.settings.reservationMinutes*60000};
 s.orders[o.id]=o;s.revision++;if(!web)startFulfillment(s,o,now);return o;
}
function paymentText(o){return '💳 *PEDIDO '+o.id+'*\n\n'+summary(o)+'\n\n💰 Total de productos: *S/ '+o.subtotal.toFixed(2)+'*\n📲 '+o.payment+' al 938 955 940 (Coco Ricco).\n\n📸 Envíame el comprobante de pago aquí. El dueño verificará el abono antes de enviar tu pedido al delivery.\n\n🛵 '+shippingText(o);}
function startFulfillment(s,o,now=Date.now()){
 if(!o.reserved)fail('La reserva venció.');
 if(o.payment==='Efectivo Contra Entrega')return finalize(s,o);
 o.state='payment_pending';o.expiresAt=now+s.settings.reservationMinutes*60000;const msg=paymentText(o);emit(s,o.customer,msg);return msg;
}
// Legacy quote orders remain supported; newly confirmed orders never enter quote_pending.
function quote(s,o,fee){if(o.state!=='quote_pending'||!o.reserved)fail('Este pedido no espera tarifa; el repartidor cobra directamente.');o.shipping=validPrice(fee);o.state='quote_accept';emit(s,o.customer,'🛵 *'+o.id+'*\n\n'+summary(o)+'\n\nProductos: S/ '+o.subtotal.toFixed(2)+'\nEnvío al repartidor: S/ '+o.shipping.toFixed(2)+'\nTotal: S/ '+(o.subtotal+o.shipping).toFixed(2)+'\n\n¿Confirmas? Responde SI o NO.');return o}
function dispatchCourier(s,o){
 if(!['confirmed','preparing','on_way'].includes(o.state))fail('El pedido todavía no está confirmado.');
 if(!s.settings.courier)return false;
 if(o.dispatchedTo)fail('Este pedido ya fue enviado al repartidor.');
 const courier=s.settings.courier;
 emit(s,courier,'🛵 *NUEVO SERVICIO · COCO RICCO*\n\nHola, le saludamos de Coco Ricco. Tenemos un pedido confirmado para entrega en Jaén.\n\n📋 Pedido: '+o.id+'\n👤 Cliente: '+o.name+'\n📞 Contacto: '+contactLabel(o)+'\n📍 Dirección: '+o.address+'\n\n*Productos para recoger*\n'+summary(o)+'\n\n'+(o.payment==='Efectivo Contra Entrega'?'💵 Productos por cobrar al cliente y entregar a Coco Ricco: *S/ '+o.subtotal.toFixed(2)+'*.':'✅ Productos ya pagados a Coco Ricco. No vuelva a cobrarlos.')+'\n💰 '+(o.shipping==null?'Coordine su propia tarifa de envío con el cliente y cóbrela directamente al entregar.':'Tarifa de envío acordada: S/ '+o.shipping.toFixed(2)+'. Cóbrela al entregar.')+'\n\nPor favor confirme el estado:\n/camino '+o.id+'\n/entregado '+o.id);
 o.dispatchedTo=courier;o.dispatchedAt=Date.now();return true;
}
function finalize(s,o){
 if(!o.reserved)fail('La reserva venció.');
 if(o.payment!=='Efectivo Contra Entrega'&&!o.paymentApproved)fail('El comprobante debe ser aprobado primero.');
 const amounts=new Map();for(const i of o.items)amounts.set(i.productId,(amounts.get(i.productId)||0)+i.quantity);
 for(const [pid,q] of amounts){let p=s.catalog.products.find(p=>p.id===pid);if(!p||p.stock==null||p.stock<q)fail('Stock insuficiente',409)}
 const additions=[];for(const type of addonTypes){for(const name of new Set(o.items.flatMap(i=>i[addonField(type)]||[]))){const stock=addonTotal(s,type,name);if(stock!==null){const amount=addonUsage(o.items,type,name);if(stock<amount)fail('Stock insuficiente de '+name,409);additions.push({type,name,stock,amount});}}}
 for(const [pid,q] of amounts){const p=s.catalog.products.find(p=>p.id===pid);p.stock-=q;if(p.stock<=s.settings.lowStock)emit(s,s.settings.owner,'⚠️ Stock bajo: '+p.name+' ('+p.stock+' unidades)')}
 for(const {type,name,stock,amount} of additions){s.complementStock[addonKey(type,name)]=stock-amount;if(stock-amount<=s.settings.lowStock)emit(s,s.settings.owner,'⚠️ Stock bajo de '+addonName(type)+': '+name+' ('+(stock-amount)+' porciones)')}
 o.reserved=false;o.state='confirmed';o.confirmedAt=Date.now();s.revision++;
 const sent=dispatchCourier(s,o);
 const msg='✅ *¡Pedido confirmado!* 🍓\n\n🧾 '+o.id+'\n'+summary(o)+'\n\n💰 Productos: *S/ '+o.subtotal.toFixed(2)+'*\n'+(o.payment==='Efectivo Contra Entrega'?'💵 Pagas los productos al recibirlos.':'💳 Pago aprobado. Los productos ya están pagados.')+'\n🛵 '+shippingText(o)+'\n\n'+(sent?'Ya hemos enviado tu pedido al repartidor. Te avisaremos cuando esté en camino.':'Estamos coordinando tu reparto con el equipo de Coco Ricco.')+' ¡Gracias por elegirnos! 💖';
 emit(s,o.customer,msg);
 emit(s,s.settings.owner,'🍓 *NUEVO PEDIDO CONFIRMADO*\n\n🧾 '+o.id+'\n'+summary(o)+'\n\n📍 '+o.address+'\n👤 '+o.name+' · '+contactLabel(o)+'\n💰 Productos: S/ '+o.subtotal.toFixed(2)+'\n💳 '+o.payment+'\n'+(sent?'🛵 Pedido enviado al repartidor.':'⚠️ No hay repartidor configurado. Usa /repartidor NUMERO y luego /enviar '+o.id+'.'));
 return msg;
}
function cancel(s,o,state='cancelled'){if(!o.reserved)fail('Un pedido confirmado requiere revisión administrativa.');o.reserved=false;o.state=state;s.revision++;emit(s,o.customer,'Pedido '+o.id+' cancelado. La reserva se ha liberado.')}
function approve(s,o,yes){if(o.state!=='review'||!o.receipt)fail('No existe un comprobante pendiente.');if(yes){o.paymentApproved=true;finalize(s,o)}else{o.state='payment_pending';o.receipt=null;o.expiresAt=Date.now()+s.settings.reservationMinutes*60000;emit(s,o.customer,'No pudimos verificar el pago de '+o.id+'. Revisa tu transferencia y envía el comprobante correcto.');}}
export function receipt(s,customer,media,hash,ocr){const o=Object.values(s.orders).reverse().find(o=>o.customer===customer&&o.state==='payment_pending');if(!o){emit(s,customer,'Gracias. No tengo ningún pedido pendiente de pago para esta conversación.');return null}if(s.payments[hash]){emit(s,customer,'Este comprobante ya fue enviado. El administrador revisará el pago.');return null}o.receipt={media,hash,ocr:ocr||null,at:Date.now()};s.payments[hash]=o.id;o.state='review';emit(s,s.settings.owner,'💳 COMPROBANTE PENDIENTE '+o.id+'\nCliente: '+customer+'\nImporte de productos: S/ '+o.subtotal.toFixed(2)+'\n'+(ocr?'Lectura orientativa: '+JSON.stringify(ocr).slice(0,500)+'\n':'')+'Verifica el abono real. /aprobar '+o.id+' o /rechazar '+o.id,media);emit(s,customer,'Recibimos tu comprobante de '+o.id+'. El dueño verificará el abono antes de confirmar tu pedido. 😊');return o}
function matchProduct(s,text,context){let n=norm(text), size=n.match(/\b(5|8|10|12)\s*(?:oz|onzas?)\b/);if(size&&(context==='fresas'||/fresa|vaso/.test(n)))return s.catalog.products.find(p=>p.category==='fresas'&&norm(p.name).includes(size[1]+' oz'));let candidates=s.catalog.products.filter(p=>{let name=norm(p.name);return n.includes(name)||name.split(' ').filter(w=>w.length>3&&!['paleta','helado','fresas','crema','tazon','natural','artesanal'].includes(w)).some(w=>n.includes(w))&&(n.includes('paleta')||n.includes('helado')||context==='paletas'||!context)});return candidates.length===1?candidates[0]:null}
const qty=t=>{const n=norm(t);const m=n.match(/(?:^| )(\d+)(?:$|\s+(?!oz\b|onzas?\b)(?:paletas?|vasos?|unidades?|fresas?|helados?|raspadillas?))/);return m?Number(m[1]):/\bdos\b/.test(n)?2:/\btres\b/.test(n)?3:1};
const moreText='✨ ¡Perfecto, anotado!\n\n¿Deseas agregar otro producto?\n• Escribe el nombre del producto.\n• Escribe *NO* para continuar con el pedido.';
const isYes=n=>/^(si|confirmo|confirmar|acepto|ok|de acuerdo|dale|correcto|esta bien|si confirmo|si por favor)$/.test(n);
const isNo=n=>/^(no|cancelar|cancela|anular)$/.test(n);
function clearDraft(c){c.items=[];c.stage='start';c.pendingProduct=null;c.awaitingSelection=false;delete c.requestedQuantity;delete c.productChoices;delete c.extraOptions;delete c.extraDraft;delete c.extraStep;delete c.needsCorrection;delete c.address;delete c.payment;delete c.inquiryIds;delete c.context}
function addonTokens(x){return norm(x).replace(/\bbombon(?:es)?\b/g,'bombom').split(' ').filter(w=>w&&!['de','del','la','el','las','los','en','con','y'].includes(w))}
function addonMatches(names,query){const words=addonTokens(query);if(!words.length)return [];const equal=names.filter(name=>addonTokens(name).join(' ')===words.join(' '));return equal.length?equal:names.filter(name=>words.every(w=>addonTokens(name).includes(w)))}
function canChooseAddon(s,c,item,type,name){const remaining=addonAvailable(s,type,name);return remaining===null||remaining>=item.quantity+addonUsage(c.items.filter(x=>x!==item),type,name)}
function setupExtras(c,p){c.extraOptions={toppings:p.maxToppings?[...(p.toppings||[])]:[],syrups:p.maxSyrups?[...(p.syrups||[])]:[]};c.extraStep='both';delete c.extraDraft}
function extraOptionText(s,c,item,type){
 const prefix=type==='toppings'?'T':'J';
 return (c.extraOptions?.[type]||[]).map((x,i)=>prefix+(i+1)+'. '+x+(canChooseAddon(s,c,item,type,x)?'':' 🔴 Agotado')).join('\n');
}
function extrasText(s,c,p,item,step='both',lead=''){
 const group=[];if(step!=='syrups'&&p.maxToppings&&c.extraOptions.toppings.length)group.push('🍬 *TOPPINGS · hasta '+p.maxToppings+'*\n'+extraOptionText(s,c,item,'toppings'));
 if(step!=='toppings'&&p.maxSyrups&&c.extraOptions.syrups.length)group.push('🍯 *JARABES · hasta '+p.maxSyrups+'*\n'+extraOptionText(s,c,item,'syrups'));
 return (lead?lead+'\n\n':'')+group.join('\n\n')+'\n\n✍️ Responde con los códigos '+(step==='toppings'?'(ej. T1, T2)':step==='syrups'?'(ej. J1, J2)':'(ej. T1, T3, J2)')+' o escribe los nombres, separados por comas.\nPuedes decir *ELIGE TÚ* o *SIN*.';
}
function doneExtras(c,item,reply){c.stage='more';delete c.extraOptions;delete c.extraStep;delete c.extraDraft;return reply('✅ *Complementos anotados*\n\n🍬 Toppings: '+(item.selectedToppings?.join(', ')||'Sin toppings')+'\n🍯 Jarabes: '+(item.selectedSyrups?.join(', ')||'Sin jarabes')+'\n\n'+moreText)}
function handleExtras(s,c,t,n,reply){
 const item=c.items.at(-1),p= s.catalog.products.find(p=>p.id===item?.productId);
 if(!p||!item){c.stage='product';return reply('⚠️ El producto cambió. Elige otro, por favor.')}
 if(p.nestleOption&&!item.nestleChoice){
  if(/^(?:1|con(?: leche.*)?|si)$/.test(n))item.nestleChoice='con';
  else if(/^(?:2|sin(?: leche.*)?|no|pura fruta)$/.test(n))item.nestleChoice='sin';
  else return reply('🥛 *¿Cómo prefieres tu paleta?*\n\n1. Con leche Nestlé\n2. Sin leche Nestlé\n\nEscribe 1 o 2.');
  c.stage='more';return reply('✅ '+(item.nestleChoice==='con'?'Con':'Sin')+' leche Nestlé.\n\n'+moreText);
 }
 if(!c.extraOptions)setupExtras(c,p);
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
 return '🧾 *REVISA TU PEDIDO*\n\n'+summary({items})+'\n\n💰 Total de productos: *S/ '+total.toFixed(2)+'*\n📍 Dirección: '+c.address+'\n💳 Forma de pago: '+c.payment+'\n🛵 El repartidor cobra su propia tarifa de envío por separado.\n\n¿Todo está correcto? Responde *SÍ* para confirmar o dime qué deseas cambiar.';
}
function changeDraftQuantity(s,c,n,reply){
 const change=/(?:\b(?:solo|solamente|nomas) (?:quiero|deseo|necesito|una? |la |el )?|\b(?:quiero|deseo) (?:solo|solamente)|\b(?:cambia|cambiar|deja|dejame|corrige) (?:a |en )?|\bno quiero )\s*(\d+|una?|uno|dos|tres|cuatro|cinco)\b/.exec(n);
 if(!change)return null;
 const q=Number(change[1])||({un:1,una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5})[change[1]];
 if(!q||q>100)return reply('⚠️ Indica una cantidad entre 1 y 100.');
 const ids=new Set(c.items.map(i=>i.productId));
 if(ids.size!==1){c.needsCorrection=true;return reply('🤔 Tienes varios productos distintos. ¿Cuál quieres conservar? Para rehacer el pedido, escribe *CANCELAR*. No confirmaré el resumen anterior.')}
 const latest=c.items.at(-1),candidate=[{...latest,quantity:q}];
 try{orderItems(s,candidate)}catch(e){c.needsCorrection=true;return reply('⚠️ '+e.message+'\nDime una cantidad válida o escribe CANCELAR.')}
 c.items=candidate;delete c.needsCorrection;return reply('✅ Corregido. Dejé '+q+' unidad(es) del producto con la última personalización que elegiste.\n\n'+confirmText(s,c));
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
 if(code){const o=s.orders[code[0].toUpperCase()];if(!o||o.state!=='web_pending'||!o.reserved)return reply('⚠️ Ese código ya no está disponible. Genera un pedido nuevo en '+WEBSITE);o.customer=customer;clearDraft(c);return saveReply(startFulfillment(s,o,now))}
 if(/^(cancelar|cancela|anular|olvidalo)$/.test(n)){clearDraft(c);return reply('🗑️ Pedido descartado. Puedes empezar uno nuevo cuando gustes. 😊')}
 if(/^(hola|buenos dias|buenas tardes|buenas noches|buenas|hey)$/.test(n)&&!c.greeted){c.greeted=true;return reply('¡Hola! 🍓 Soy Corri, de Coco Ricco.\n\nConsulta nuestra carta y haz tu pedido en '+WEBSITE+' o dime por aquí qué se te antoja.')}
 if(/^(carta|menu|catalogo|ver carta)$/.test(n))return reply('🍓 Nuestra carta: '+WEBSITE+'\n\n¿Qué te gustaría pedir?');
 if(c.stage==='confirm'){
  const changed=changeDraftQuantity(s,c,n,reply);if(changed)return changed;
  if(isYes(n)){
   if(c.needsCorrection)return reply('⚠️ Falta corregir tu pedido. Escribe una cantidad válida o CANCELAR antes de confirmar.');
   try{const before=s.outbox.length;const o=createOrder(s,{items:c.items,address:c.address,name:c.name,contact:c.contact,payment:c.payment},customer,now);clearDraft(c);const msg=s.outbox.slice(before).find(m=>m.to===customer)?.text;return saveReply(msg||'✅ Pedido '+o.id+' registrado.')}
   catch(e){c.needsCorrection=true;return reply('⚠️ '+e.message+'\n\nNo he confirmado el pedido. Escribe CANCELAR para volver a elegir.')}
  }
  if(isNo(n)){clearDraft(c);return reply('🗑️ Pedido descartado. ¿Deseas elegir otro producto?')}
  if(/^no\b/.test(n)){c.needsCorrection=true;return reply('Entendido 😊. No confirmaré el resumen anterior.\n\nPara cambiar la cantidad, escribe *solo quiero 1* (si pediste un único producto) o CANCELAR para comenzar de nuevo.')}
  return reply('🧾 ¿Todo está correcto?\n\nResponde *SÍ* para confirmar o *NO* para cancelar. También puedes escribir qué cantidad deseas cambiar.');
 }
 if(c.stage==='address'){
  if(t.length<4)return reply('📍 ¿Cuál es tu dirección exacta y referencia?');
  c.address=t.slice(0,500);c.stage='payment';return reply('📍 ¡Gracias! Tenemos la dirección.\n\n💳 *¿Cómo deseas pagar?*\n1. Yape\n2. Plin\n3. Efectivo contra entrega\n\nResponde con el número o nombre.');
 }
 if(c.stage==='payment'){
  const p=/^(1)$|yape/.test(n)?'Yape':/^(2)$|plin/.test(n)?'Plin':/^(3)$|efectivo|contra\s*entrega/.test(n)?'Efectivo Contra Entrega':null;
  if(!p)return reply('💳 Elige una forma de pago:\n\n1. Yape\n2. Plin\n3. Efectivo contra entrega');
  c.payment=p;c.stage='confirm';return reply(confirmText(s,c));
 }
 if(c.stage==='extras')return handleExtras(s,c,t,n,reply);
 if(c.stage==='more'&&/^(no|listo|continuar|nada mas|eso es todo|no gracias)$/.test(n)){c.stage='address';return reply('🛵 *¡Vamos con la entrega!*\n\n¿A qué dirección de Jaén enviamos tu pedido? Incluye una referencia si puedes.')}
 let p=extracted?.productId?s.catalog.products.find(x=>x.id===extracted.productId):null;
 if(!p)p=/^\d+$/.test(n)&&c.pendingProduct?s.catalog.products.find(x=>x.id===c.pendingProduct):matchProduct(s,t,c.context);
 if(!p&&/fresa|vaso/.test(n)){c.context='fresas';c.stage='product';return reply('🍓 *Fresas con crema*\n\n'+s.catalog.products.filter(p=>p.category==='fresas').map(p=>'• '+p.name+' — S/ '+p.price.toFixed(2)).join('\n')+'\n\n¿Qué tamaño prefieres?')}
 if(!p){c.stage='product';if(/paleta/.test(n))c.context='paletas';return reply((c.greeted?'':'¡Hola! Soy Corri 🍓. ')+'😊 ¿Qué producto y tamaño deseas?\n\nCarta: '+WEBSITE)}
 c.greeted=true;c.context=p.category;let q=Number(extracted?.quantity??qty(t));if(!Number.isInteger(q)||q<1||q>100)return reply('⚠️ Indica una cantidad válida entre 1 y 100 unidades.');
 let remaining=avail(s,p)-c.items.filter(i=>i.productId===p.id).reduce((a,i)=>a+i.quantity,0);
 if(q>remaining){c.pendingProduct=p.id;c.stage='product';return reply('😅 Solo tenemos '+Math.max(0,remaining)+' unidades de '+p.name+'.\n\n¿Cuántas deseas?')}
 c.pendingProduct=null;delete c.productChoices;delete c.needsCorrection;
 const item={productId:p.id,quantity:q,selectedToppings:[],selectedSyrups:[]};c.items.push(item);
 const lead='✅ Anoté '+q+' × '+p.name+' — S/ '+(q*p.price).toFixed(2)+'.';
 if(p.nestleOption){c.stage='extras';return reply(lead+'\n\n🥛 *¿Con o sin leche Nestlé?*\n1. Con leche Nestlé\n2. Sin leche Nestlé\n\nResponde 1 o 2.')}
 if(p.maxToppings||p.maxSyrups){c.stage='extras';setupExtras(c,p);return reply(extrasText(s,c,p,item,'both',lead))}
 c.stage='more';return reply(lead+'\n\n'+moreText);
}
function validateCatalog(s,c){if(!c||!Array.isArray(c.products)||!Array.isArray(c.categories)||c.products.length>200||c.categories.length>50)fail('Catálogo inválido');let cats=new Set();for(const x of c.categories){if(typeof x.id!=='string'||typeof x.label!=='string'||!x.id||!x.label||cats.has(x.id))fail('Categoría inválida');cats.add(x.id)}let seen=new Set();return {categories:c.categories.map(x=>({id:x.id,label:x.label.slice(0,100)})),products:c.products.map(p=>{if(!p.id||seen.has(p.id)||!cats.has(p.category)||typeof p.name!=='string'||!p.name.trim()||typeof p.image!=='string'||!(/^\/?assets\/[\w.-]+$/.test(p.image)||/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p.image)))fail('Producto inválido');seen.add(p.id);let old=s.catalog.products.find(x=>x.id===p.id);let stock=p.stock===null||p.stock===undefined?old?.stock??null:Number(p.stock);if(stock!==null&&(!Number.isInteger(stock)||stock<reserved(s,p.id)||stock>100000))fail('Stock inválido o menor que las unidades reservadas');let list=x=>Array.isArray(x)?[...new Set(x.map(y=>String(y).slice(0,100)))].slice(0,40):[];return {...p,price:validPrice(p.price),stock,enabled:p.enabled!==false,toppings:list(p.toppings),syrups:list(p.syrups),maxToppings:Math.min(20,Math.max(0,Number(p.maxToppings)||0)),maxSyrups:Math.min(20,Math.max(0,Number(p.maxSyrups)||0))}})}}
export function action(s,b,admin=false,now=Date.now()){expire(s,now);const a=b.action||'get';if(a==='get')return view(s,now);if(a==='checkout'){let o=createOrder(s,b,null,now,true);return {id:o.id,subtotal:o.subtotal,expiresAt:o.expiresAt,whatsapp:OFFICIAL}}if(!admin)fail('Acceso requerido',401);if(a==='save'){if(String(b.revision)!==String(s.revision))fail('El inventario cambió. Actualiza y vuelve a intentar.',409);let c=validateCatalog(s,b.catalog);for(const p of s.catalog.products)if(reserved(s,p.id)>0&&!c.products.some(x=>x.id===p.id))fail('No puedes quitar un producto reservado');s.catalog=c;s.revision++}else if(a==='settings'){let x=b.settings||{},o=s.settings;if(x.override!==undefined){if(!['auto','open','closed'].includes(x.override))fail('Modo inválido');o.override=x.override}if(x.schedule!==undefined){if(!Array.isArray(x.schedule)||x.schedule.length!==7||x.schedule.some(d=>typeof d.enabled!=='boolean'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.open)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.close)||d.enabled&&d.open===d.close))fail('Horario inválido');o.schedule=clone(x.schedule)}for(let k of ['courier','owner'])if(x[k]!==undefined){let n=String(x[k]).replace(/\D/g,'');if((k==='owner'&&!n)||(n&&n.length!==9&&n.length!==11))fail('Número inválido');o[k]=n.length===9?'51'+n:n}if(o.courier===OFFICIAL||o.courier===o.owner&&o.courier)fail('El repartidor debe ser un número distinto');s.revision++}else if(a==='patch'){let p=s.catalog.products.find(p=>p.id===b.id);if(!p)fail('Producto no encontrado');if(b.price!==undefined)p.price=validPrice(b.price);if(b.stock!==undefined){if(!Number.isInteger(Number(b.stock))||Number(b.stock)<reserved(s,p.id)||Number(b.stock)>100000)fail('Stock inválido o reservado');p.stock=Number(b.stock)}if(b.enabled!==undefined)p.enabled=!!b.enabled;s.revision++}else if(a==='addonStock'){const type=b.type,name=String(b.name||'').trim(),q=b.stock;if(!addonTypes.includes(type)||!addonDefinitions(s,type).some(n=>addonKey(type,n)===addonKey(type,name)))fail('Complemento no reconocido');if(typeof q!=='number'||!Number.isInteger(q)||q<addonReserved(s,type,name)||q>100000)fail('Stock inválido o menor que las porciones reservadas');s.complementStock||={};s.complementStock[addonKey(type,name)]=q;s.revision++}else if(a==='sendCourier'){if(!dispatchCourier(s,getOrder(s,b.id)))fail('Primero configura un repartidor.')}else if(a==='continueOrder'){const o=getOrder(s,b.id);if(!o.reserved||!['quote_pending','quote_accept'].includes(o.state))fail('El pedido no está pendiente de cotización.');startFulfillment(s,o,now)}else if(a==='quote')quote(s,getOrder(s,b.id),b.fee);else if(a==='payment')approve(s,getOrder(s,b.id),b.approve===true);else if(a==='cancel')cancel(s,getOrder(s,b.id));else if(a==='orderStatus'){let o=getOrder(s,b.id);const allowed={confirmed:['preparing','on_way'],preparing:['on_way'],on_way:['delivered']};if(!allowed[o.state]?.includes(b.state))fail('Transición inválida');o.state=b.state;emit(s,o.customer,'Pedido '+o.id+': '+({preparing:'en preparación',on_way:'en camino',delivered:'entregado. ¡Gracias por tu compra! 🍓'})[o.state])}else if(a==='pause'){let c=s.chats[b.customer]||(s.chats[b.customer]={stage:'start',items:[],history:[]});c.paused=!!b.paused}else if(a!=='dashboard')fail('Acción desconocida');return {...view(s,now),settings:clone(s.settings),orders:Object.values(s.orders).reverse(),chats:Object.entries(s.chats).map(([customer,c])=>({customer,...c})),outbox:s.outbox.slice(-120)}}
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
const stockState=(s,p)=>p.enabled===false?'🚫 Desactivado':p.stock===null||p.stock===undefined?'⚪ Sin configurar':avail(s,p)===0?'🔴 Agotado':avail(s,p)<=s.settings.lowStock?'🟠 '+avail(s,p)+' disponibles':'🟢 '+avail(s,p)+' disponibles';
const cmdText=x=>'\x60'+x+'\x60';
function productBlock(s,p){
 const reservedCount=reserved(s,p.id);
 return '*'+p.name+'*\n'+stockState(s,p)+(p.stock!==null&&p.stock!==undefined?' · Total: '+p.stock+(reservedCount?' · Reservados: '+reservedCount:''):'')+'\n💰 S/ '+p.price.toFixed(2)+'\n✏️ '+cmdText('/stock '+adminName(s,p)+' 5');
}
function stockList(s,products=s.catalog.products){
 if(!products.length)return '📦 No encontré productos con ese nombre. Escribe /stock para ver el inventario.';
 const groups=new Map();for(const p of products){const cat=s.catalog.categories.find(c=>c.id===p.category);let label=cat?.label||'📦 Otros productos';if(!groups.has(label))groups.set(label,[]);groups.get(label).push(productBlock(s,p))}
 return '📦 *INVENTARIO COCO RICCO*\n'+products.length+' producto(s) · 🟢 Disponible · 🟠 Bajo · 🔴 Agotado · ⚪ Sin configurar\n\n'+[...groups].map(([k,v])=>'*'+k+'*\n'+v.join('\n\n')).join('\n\n')+'\n\n💡 Copia un comando y cambia el 5 por tu cantidad real. El stock es total, no una suma. Para precios: '+cmdText('/precio NOMBRE MONTO')+'. Los cambios se comparten con la carta web.';
}
function adminMenu(s,now){
 const shop=status(s.settings,now),products=s.catalog.products;
 return '🔐 *PANEL ADMIN · COCO RICCO*\n'+(shop.open?'🟢 Local abierto':'🔴 Local cerrado')+' · '+({auto:'Automático',open:'Manual',closed:'Manual'})[s.settings.override]+'\n📦 '+products.length+' productos · '+products.filter(p=>avail(s,p)>0).length+' disponibles\n\n'+
 '📦 *INVENTARIO Y PRECIOS*\n'+cmdText('/stock')+' — Ver productos y cantidades\n'+cmdText('/stock fresas con crema 12 oz 3')+' — Fijar 3 unidades\n'+cmdText('/precio paleta de oreo 6.50')+' — Cambiar precio\nPuedes usar el nombre completo; si hay varios tamaños te pediré elegir.\n\n'+
 '🍬 *TOPPINGS Y JARABES*\n'+cmdText('/toppings')+' — Stock de toppings\n'+cmdText('/topping Chinchin 20')+' — Fijar 20 porciones\n'+cmdText('/jarabes')+' — Stock de jarabes\n'+cmdText('/jarabe Fudge Casero Artesanal 20')+' — Fijar 20 porciones\n\n'+
 '🏪 *TIENDA Y HORARIOS*\n'+cmdText('/abrir')+' — Abrir ahora\n'+cmdText('/cerrar')+' — Cerrar ahora\n'+cmdText('/auto')+' — Seguir horario\n'+cmdText('/horario lunes 10:00 22:00')+' — Horario de un día\n\n'+
 '🧾 *PEDIDOS Y PAGOS*\n'+cmdText('/pedidos')+' — Ver pedidos activos\n'+cmdText('/aprobar CODIGO')+' — Aprobar comprobante verificado\n'+cmdText('/rechazar CODIGO')+' — Rechazar comprobante\n'+cmdText('/cancelar CODIGO')+' — Cancelar una reserva\n\n'+
 '🛵 *DELIVERY Y ATENCIÓN*\n'+cmdText('/repartidor NUMERO')+' — Configurar repartidor\n'+cmdText('/enviar CODIGO')+' — Enviar pedido confirmado si aún no fue enviado\n'+cmdText('/pausar NUMERO')+' — Pausar chat\n'+cmdText('/reanudar NUMERO')+' — Reactivar chat\n\n'+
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
 const p=candidates[0];action(s,{action:'patch',id:p.id,[name==='/stock'?'stock':'price']:value},true,now);
 return '✅ Cambio guardado.\n\n*'+p.name+'*\n'+(name==='/stock'?'📦 Stock total: '+p.stock+' unidades\n'+stockState(s,p):'💰 Nuevo precio: S/ '+p.price.toFixed(2))+'\n🌐 Actualizado en la carta web y WhatsApp.';
}
function adminAddon(s,type,args,now){
 const def=addonDefinitions(s,type),verb=type==='toppings'?'/topping':'/jarabe',title=type==='toppings'?'🍬 *STOCK DE TOPPINGS*':'🍯 *STOCK DE JARABES*';
 if(!args.length)return title+'\n\n'+(def.map(name=>{const stock=addonTotal(s,type,name),available=addonAvailable(s,type,name);return '*'+name+'*\n'+(stock===null?'⚪ Sin configurar':available===0?'🔴 Agotado':'🟢 '+available+' porciones disponibles')+(stock===null?'':' · Total: '+stock)+'\n'+cmdText(verb+' '+name+' 20')}).join('\n\n')||'Aún no hay complementos de este tipo.')+'\n\n💡 Escribe el nombre y la cantidad total de porciones. Cada porción seleccionada por producto consume una unidad. Si no has configurado un complemento, sigue disponible hasta registrarlo.';
 const raw=args.at(-1),query=args.slice(0,-1).join(' ');
 if(!query||!/^\d+$/.test(raw))return '⚠️ Escribe el nombre y la cantidad de porciones. Ejemplo: '+cmdText(verb+' '+(def[0]||'NOMBRE')+' 20');
 const exact=def.filter(x=>norm(x)===norm(query)),matches=exact.length?exact:def.filter(x=>norm(query).split(' ').every(w=>norm(x).split(' ').includes(w)));
 if(!matches.length)return '🔎 No encuentro ese complemento. Escribe '+(type==='toppings'?'/toppings':'/jarabes')+'.';
 if(matches.length>1)return '🤔 Hay varias opciones. Elige una, sin cambios todavía:\n\n'+matches.map(x=>cmdText(verb+' '+x+' '+raw)).join('\n');
 const name=matches[0];action(s,{action:'addonStock',type,name,stock:Number(raw)},true,now);return '✅ *Cambio guardado*\n\n'+(type==='toppings'?'🍬 ':'🍯 ')+name+'\n📦 Stock total: '+addonTotal(s,type,name)+' porciones\n🟢 Disponibles: '+addonAvailable(s,type,name)+'\n\nEl cambio se aplica a todos los productos que usan este complemento.';
}
export function command(s,sender,text,role,now=Date.now()){const [cmd,...args]=String(text).trim().split(/\s+/);const name=cmd.toLowerCase();try{if(role==='courier'){if(name==='/tarifa'){action(s,{action:'quote',id:args[0],fee:args[1]},true,now);return 'Tarifa registrada.'}if(name==='/no'){let o=getOrder(s,args[0]);if(o.state!=='quote_pending')fail('Pedido no espera cotización');emit(s,s.settings.owner,'Repartidor no disponible para '+o.id+'. Cotización pendiente.');return 'Gracias por informar.'}if(name==='/camino'||name==='/entregado'){action(s,{action:'orderStatus',id:args[0],state:name==='/camino'?'on_way':'delivered'},true,now);return 'Estado actualizado.'}return '🛵 Gracias por atender Coco Ricco.\n\n/camino PEDIDO — En reparto\n/entregado PEDIDO — Entrega completada.'}if(role!=='owner')return null;
if(name==='/admin'||name==='/ayuda')return adminMenu(s,now);
if(name==='/stock'||name==='/precio')return stockPriceCommand(s,name,args,now);
if(['/toppings','/topping','/stocktopping'].includes(name))return adminAddon(s,'toppings',args,now);
if(['/jarabes','/jarabe','/stockjarabe'].includes(name))return adminAddon(s,'syrups',args,now);
if(name==='/enviar'){action(s,{action:'sendCourier',id:args[0]},true,now);return '✅ Pedido enviado al repartidor.'}
if(name==='/continuar'){action(s,{action:'continueOrder',id:args[0]},true,now);return '✅ Pedido retomado sin esperar cotización.'}
if(name==='/cancelar'){action(s,{action:'cancel',id:args[0]},true,now);return '✅ Reserva cancelada y stock liberado.'}

if(name==='/pedidos')return '🧾 *PEDIDOS COCO RICCO*\n\n'+(Object.values(s.orders).filter(openOrder).map(o=>'📋 *'+o.id+'*\n'+({web_pending:'Esperando mensaje web',quote_pending:'Reserva anterior por continuar',quote_accept:'Esperando confirmación anterior',payment_pending:'Esperando comprobante',review:'Comprobante por revisar',confirmed:'Confirmado',preparing:'En preparación',on_way:'En camino'}[o.state]||o.state)+' · S/ '+o.subtotal.toFixed(2)+'\n'+o.items.map(i=>i.quantity+' × '+i.name).join('\n')).join('\n\n')||'Sin pedidos pendientes.');
if(name==='/reporte'){let today=localParts(now).date,orders=Object.values(s.orders).filter(o=>localParts(o.created).date===today);return 'Ventas '+today+'\nEntregados: '+orders.filter(o=>o.state==='delivered').length+'\nS/ '+orders.filter(o=>o.state==='delivered').reduce((a,o)=>a+o.subtotal,0).toFixed(2)+' (productos, sin envío)';}
let b;if(['/abrir','/cerrar','/auto'].includes(name))b={action:'settings',settings:{override:({'/abrir':'open','/cerrar':'closed','/auto':'auto'})[name]}};if(name==='/tarifa')b={action:'quote',id:args[0],fee:args[1]};if(['/aprobar','/rechazar'].includes(name))b={action:'payment',id:args[0],approve:name==='/aprobar'};if(name==='/repartidor')b={action:'settings',settings:{courier:args[0]}};if(name==='/horario'){let day=norm(args[0]),dayMap=['domingo','lunes','martes','miercoles','jueves','viernes','sabado'];let d=/^[0-6]$/.test(day)?Number(day):dayMap.indexOf(day);if(d<0)fail('Indica lunes, martes, miércoles, jueves, viernes, sábado o domingo. Ejemplo: /horario lunes 10:00 22:00');let schedule=clone(s.settings.schedule);schedule[d]={enabled:true,open:args[1],close:args[2]};b={action:'settings',settings:{schedule}}}if(['/pausar','/reanudar'].includes(name))b={action:'pause',customer:args[0],paused:name==='/pausar'};if(!b)return 'Comando no reconocido. Escribe /admin.';action(s,b,true,now);if(['/abrir','/cerrar','/auto'].includes(name))return '✅ Cambio guardado. '+(status(s.settings,now).open?'🟢 Local abierto':'🔴 Local cerrado')+' · '+(name==='/auto'?'Horario automático':'Control manual')+'.';if(name==='/repartidor')return '✅ Cambio guardado. 🛵 Repartidor: '+(s.settings.courier||'sin configurar');return '✅ Cambio guardado.'}catch(e){return '⚠️ '+e.message}}
