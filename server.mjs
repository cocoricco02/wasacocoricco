import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import QRCode from 'qrcode';
import pino from 'pino';
import * as baileys from '@whiskeysockets/baileys';
import {createStore} from './lib/store.mjs';
import {action,receipt,command,expire,view,ordersForWeb,parseReceiptOCR,claimOutbox,completeOutbox,acknowledgeDelivery,setOutboxTransport} from './lib/domain.mjs';
import {inboundNumber,directJid,verifiedRoute,resolveCourier,transportError,withTimeout} from './lib/whatsapp-delivery.mjs';
import {interpretCustomer,customerTurn} from './lib/conversation.mjs';
import {linkedNumber,isLinkedSelf,checkoutForLinkedAccount,classifyInbound,restoreFormerCourier} from './lib/whatsapp-routing.mjs';
const store=await createStore(), app=express(), password=process.env.ADMIN_PASSWORD||'', key=process.env.SESSION_SECRET||'';
if(password.length<8||key.length<32||!(process.env.AUTH_ENCRYPTION_KEY||'').length)throw Error('Configura ADMIN_PASSWORD, SESSION_SECRET y AUTH_ENCRYPTION_KEY.');
app.disable('x-powered-by');app.use(express.json({limit:'6mb'}));app.use((req,res,next)=>{res.set('Cache-Control','no-store');next()});
const safeEq=(a,b)=>{let x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&crypto.timingSafeEqual(x,y)};
function sign(s){return crypto.createHmac('sha256',key).update(s).digest('hex')}
function token(){let s=String(Date.now()+8*3600000)+'.'+crypto.randomBytes(16).toString('hex');return s+'.'+sign(s)}
function auth(req){let a=String(req.headers.authorization||'').replace(/^Bearer /i,'').split('.');return a.length===3&&Number(a[0])>Date.now()&&safeEq(a[2],sign(a.slice(0,2).join('.')))}
let attempts=new Map(), limits=new Map();function limit(map,k,max,ms){let x=map.get(k);if(!x||Date.now()-x.time>ms)x={time:Date.now(),n:0};map.set(k,x);return ++x.n<=max}
setInterval(()=>{attempts.clear();limits.clear()},600000).unref();
let socket,connectedNumber=null,qr=null,ready=false,connection='Iniciando',reconnecting=false,reconnectTimer=null,shuttingDown=false;const normJid=j=>baileys.jidNormalizedUser(j||'');const phone=j=>normJid(j).split('@')[0];const jid=n=>String(n).includes('@')?String(n):String(n)+'@s.whatsapp.net';
const ocrCheck=spawnSync('tesseract',['--list-langs'],{encoding:'utf8',timeout:4000});
const ocrLanguages=(ocrCheck.stdout||'').split(/\s+/);const ocrReady=ocrCheck.status===0&&ocrLanguages.includes('eng');
app.get('/health',(req,res)=>res.json({ok:true,whatsapp:ready,ocr:ocrReady,ocrSpanish:ocrLanguages.includes('spa')}));
app.get('/api/catalog',async(req,res)=>{try{res.json(await store.tx(s=>action(s,{action:'get'})))}catch(e){res.status(503).json({error:'Catálogo temporalmente no disponible'})}});
app.post('/api/catalog',async(req,res)=>{try{const b=req.body||{};if(b.action==='login'){if(!limit(attempts,req.ip,10,600000))return res.status(429).json({error:'Espera antes de volver a intentar.'});if(!safeEq(b.password||'',password))return res.status(401).json({error:'Contraseña incorrecta'});return res.json({...await store.tx(s=>action(s,{action:'dashboard'},true)),token:token()})}const isAdmin=auth(req);if(b.action==='checkout'&&!limit(limits,req.ip,12,600000))return res.status(429).json({error:'Demasiadas solicitudes. Intenta en unos minutos.'});res.json(await store.tx(s=>b.action==='checkout'?checkoutForLinkedAccount(s,b,ready?connectedNumber:null):action(s,b,isAdmin)));wakeOutbox()}catch(e){res.status(e.status||503).json({error:e.status?e.message:'Operación temporalmente no disponible'})}});
app.get('/api/status',(req,res)=>{if(!auth(req))return res.status(401).json({error:'Acceso administrativo requerido'});res.json({status:connection,qrCode:qr,isReady:ready,connectedNumber:ready?connectedNumber:null})});
app.get('/api/pedidos',async(req,res)=>{if(!auth(req))return res.status(401).json({error:'Acceso administrativo requerido'});res.json(await store.tx(s=>ordersForWeb(s)))});
app.use(express.static(new URL('./public',import.meta.url).pathname));
const {BufferJSON,initAuthCreds,proto,DisconnectReason,downloadMediaMessage}=baileys;
const makeSocket=baileys.makeWASocket||baileys.default?.default||baileys.default;
async function authState(){const saved=await store.auth.get('creds');const creds=saved?JSON.parse(saved,BufferJSON.reviver):initAuthCreds();return {state:{creds,keys:{async *listIds(type){for(const id of await store.auth.listIds(type+':'))yield id;},async get(type,ids){let out={};for(const k of ids){let v=await store.auth.get(type+':'+k);if(v){v=JSON.parse(v,BufferJSON.reviver);if(type==='app-state-sync-key')v=proto.Message.AppStateSyncKeyData.fromObject(v);out[k]=v}}return out},async set(data){for(const [type,values] of Object.entries(data))for(const [k,v] of Object.entries(values))await store.auth.set(type+':'+k,v?JSON.stringify(v,BufferJSON.replacer):null)}}},save:()=>store.auth.set('creds',JSON.stringify(creds,BufferJSON.replacer))}}
// Local Tesseract: never send payment screenshots to an external AI service.
async function vision(media){
 return new Promise(resolve=>{
  let raw='',done=false,timer;let child;
  function finish(result){if(done)return;done=true;clearTimeout(timer);resolve(result);}
  try{
   child=spawn('tesseract',['stdin','stdout','-l',ocrLanguages.includes('spa')?'spa+eng':'eng','--psm','6'],{stdio:['pipe','pipe','ignore']});
   child.stdout.on('data',chunk=>{if(raw.length<12000)raw+=chunk.toString('utf8');});
   child.stdin.on('error',()=>{});child.on('error',()=>finish(null));
   child.on('close',code=>finish(code===0?parseReceiptOCR(raw):null));
   timer=setTimeout(()=>{child.kill('SIGKILL');finish(null)},12000);
   child.stdin.end(Buffer.from(media.split(',')[1],'base64'));
  }catch{finish(null)}
 });
}
const chains=new Map();
function enqueue(k,fn){const old=chains.get(k)||Promise.resolve();let p=old.catch(()=>{}).then(fn).catch(e=>console.error('Error procesando mensaje:',e.message));chains.set(k,p);p.finally(()=>{if(chains.get(k)===p)chains.delete(k)})}
async function inbound(msg,current){
 if(current!==socket||shuttingDown||!ready)return;
 const remote=msg.key.remoteJid;
 if(!directJid(normJid(remote))||!msg.message)return;
 const m=msg.message.ephemeralMessage?.message||msg.message;
 const t=m.conversation||m.extendedTextMessage?.text||m.imageMessage?.caption||'';
 const self=await isLinkedSelf(current,msg.key,normJid);
 if(msg.key.fromMe&&!self)return;
 const sender=await inboundNumber(current,msg.key,normJid);
 const meta={fromMe:!!msg.key.fromMe,self,sender,remote:normJid(remote),text:t,quotedId:m.extendedTextMessage?.contextInfo?.stanzaId};
 if(current!==socket||!ready||shuttingDown)return;
 const state=await store.tx(s=>({routing:classifyInbound(s,meta),context:s.chats[remote]?.role==='courier'?null:s.chats[remote],products:view(s).catalog.products,paymentPending:Object.values(s.orders).some(o=>o.customer===remote&&o.state==='payment_pending'),seen:!!s.seen[msg.key.id]}));
 const role=state.routing.role;
 if(state.seen||role==='ignore')return;
 let media=null,hash=null,ocr=null,extracted=null;
 if(role==='customer'&&m.imageMessage){
  try{
   const bytes=await downloadMediaMessage(msg,'buffer',{}, {logger:pino({level:'silent'}),reuploadRequest:current.updateMediaMessage});
   if(bytes.length>3*1024*1024)throw Error('Imagen demasiado grande');
   const mime=m.imageMessage.mimetype==='image/png'?'image/png':'image/jpeg';
   media='data:'+mime+';base64,'+bytes.toString('base64');hash=crypto.createHash('sha256').update(bytes).digest('hex');
   ocr=state.paymentPending?await vision(media):null;
  }catch{if(current===socket&&ready&&!shuttingDown)await current.sendMessage(remote,{text:'No pude leer la imagen. Reenvíala como una foto de menos de 3 MB.'});return;}
 }else if(role==='customer'&&t)extracted=await interpretCustomer(t,state,{key:process.env.GROQ_API_KEY||'',model:process.env.GROQ_MODEL||'openai/gpt-oss-120b'});
 if(current!==socket||!ready||shuttingDown)return;
 await store.tx(s=>{
  if(current!==socket||!ready||shuttingDown||s.seen[msg.key.id])return;
  const routing=classifyInbound(s,meta);
  if(routing.role!==role||routing.role==='ignore')return; // permissions may have changed during OCR/AI
  s.seen[msg.key.id]=Date.now();
  if(role==='courier'&&sender===s.settings.courier){const route=verifiedRoute(sender,remote,normJid);if(route)s.courierRoute={number:sender,jid:route};}
  for(const [k,v] of Object.entries(s.seen))if(v<Date.now()-7*86400000)delete s.seen[k];
  expire(s);
  if(role==='courier'){
   const label=m.imageMessage?'[Imagen]':m.audioMessage?'[Audio]':m.videoMessage?'[Video]':m.documentMessage?'[Documento]':m.locationMessage||m.liveLocationMessage?'[Ubicación]':m.stickerMessage?'[Sticker]':'';
   command(s,remote,t||label,'courier');
  }else if(role==='owner'){
   const r=routing.instruction?command(s,remote,routing.instruction,'owner'):null;
   if(r)s.outbox.push({id:crypto.randomUUID().replace(/-/g,'').slice(0,12).toUpperCase(),to:remote,text:r,created:Date.now(),attempts:0});
  }else{
   restoreFormerCourier(s,remote);
   if(media)receipt(s,remote,media,hash,ocr);
   else if(t)customerTurn(s,remote,t,{...(extracted||{}),contact:(/^51\d{9}$/.test(sender))?sender:undefined});
  }
 });
 wakeOutbox();
}
// A failed Baileys message-retry request must not take the HTTP service offline.
function isBaileysRetryFailure(error){
 const stack=String(error?.stack||'');
 return stack.includes('@whiskeysockets/baileys')&&stack.includes('messages-recv')&&
  (/sendRetryRequest|sendPeerDataOperationMessage/.test(stack));
}
process.on('unhandledRejection',reason=>{
 if(isBaileysRetryFailure(reason)){
  console.warn('WhatsApp: no se pudo recuperar un mensaje; servicio disponible.');
  return;
 }
 // Unexpected failures remain fatal so Render can restart the service.
 console.error('Error no controlado:',reason?.message||String(reason));
 process.exit(1);
});
function scheduleReconnect(delay=5000){
 if(shuttingDown||reconnectTimer)return;
 reconnectTimer=setTimeout(()=>{reconnectTimer=null;void connect()},delay);
}
async function connect(){
 if(reconnecting||shuttingDown)return;
 reconnecting=true;
 try{
  const {state,save}=await authState();
  if(shuttingDown)return;
  const current=makeSocket({auth:state,logger:pino({level:'silent'}),browser:baileys.Browsers.ubuntu('Chrome')});
  socket=current;connectedNumber=null;ready=false;
  let active=true,qrVersion=0,savingCreds=Promise.resolve();
  current.ev.on('creds.update',()=>{
   if(current===socket&&active&&!shuttingDown)savingCreds=savingCreds.then(save).catch(e=>console.error('Credenciales:',e.message));
  });
  current.ev.on('connection.update',u=>{
   void (async()=>{
    if(current!==socket||!active||shuttingDown)return;
    if(u.isNewLogin){qrVersion++;qr=null;connection='Vinculando WhatsApp…';}
    if(u.qr){
     const version=++qrVersion;
     ready=false;connectedNumber=null;connection='Escanea QR';
     const nextQR=await QRCode.toDataURL(u.qr);
     if(current!==socket||!active||shuttingDown||version!==qrVersion)return;
     qr=nextQR;
    }
    if(u.connection==='open'){
     qrVersion++;ready=true;qr=null;connection='Conectado';
     console.log('WhatsApp conectado');wakeOutbox();
     const number=await linkedNumber(current,normJid);
     if(current!==socket||!ready||shuttingDown)return;
     connectedNumber=number;
     if(!number)connection='Conectado: pendiente de identificar el número para pedidos web';
    }
    if(u.connection==='close'){
     active=false;qrVersion++;ready=false;connectedNumber=null;qr=null;connection='Desconectado';
     try{
      await savingCreds;
      if(u.lastDisconnect?.error?.output?.statusCode===DisconnectReason.loggedOut){
       // Clear only the expired WhatsApp credentials, never business state.
       await store.auth.clear();
       connection='Sesión desvinculada. Generando un QR nuevo…';
      }
     }finally{scheduleReconnect()}
    }
   })().catch(e=>console.error('Actualización de WhatsApp:',e.message));
  });
  current.ev.on('messages.update',updates=>{if(current!==socket||shuttingDown)return;void store.tx(s=>{for(const u of updates)if(u.key?.fromMe)acknowledgeDelivery(s,u.key.id,u.update?.status)}).then(wakeOutbox).catch(e=>console.error('Recepción de reparto:',e.message))});
  current.ev.on('message-receipt.update',updates=>{if(current!==socket||shuttingDown)return;void store.tx(s=>{for(const u of updates)if(u.key?.fromMe&&(u.receipt?.receiptTimestamp||u.receipt?.readTimestamp||u.receipt?.playedTimestamp))acknowledgeDelivery(s,u.key.id,3)}).then(wakeOutbox).catch(e=>console.error('Recibo WhatsApp:',e.message))});
  current.ev.on('messages.upsert',e=>{
   if(current===socket&&!shuttingDown&&e.type==='notify')for(const m of e.messages)enqueue(m.key.remoteJid,()=>inbound(m,current));
  });
 }catch(e){
  ready=false;connectedNumber=null;connection='Error de conexión';console.error('Conexión de WhatsApp:',e.message);scheduleReconnect(10000);
 }finally{reconnecting=false}
}

let sending=false,wakePending=false;
function wakeOutbox(){
 if(shuttingDown||!ready)return;
 wakePending=true;
 if(!sending)queueMicrotask(()=>void pumpOutbox());
}
async function pumpOutbox(){
 if(sending||shuttingDown||!ready)return;
 sending=true;wakePending=false;
 try{
  for(let i=0;i<8&&ready&&!shuttingDown;i++){
   const e=await store.tx(s=>claimOutbox(s));if(!e)break;
   const current=socket;
   let stage='preparación del mensaje';
   try{
    const tracked=e.deliveryOrder||e.courierTest;
    let target=jid(e.to);
    if(e.proofOrder&&phone(current.user?.id)===e.to)target=normJid(current.user.id);
    if(tracked){
     const known=await store.tx(s=>({route:s.courierRoute,courier:s.settings.courier}));
     // A changed number must not receive an existing customer's details automatically.
     if(known.courier!==e.to)throw Object.assign(new Error('El repartidor configurado cambió; vuelve a enviar manualmente.'),{permanent:true});
     stage='resolución del destinatario';
     target=await withTimeout(resolveCourier(current,e.to,known.route,normJid,detail=>console.warn(detail)),16000,'Tiempo agotado verificando destinatario.');
    }
    const messageId=e.messageId||(typeof baileys.generateMessageIDV2==='function'?baileys.generateMessageIDV2(current.user?.id):typeof baileys.generateMessageID==='function'?baileys.generateMessageID():'3EB0'+crypto.randomBytes(10).toString('hex').toUpperCase());
    const registered=await store.tx(s=>setOutboxTransport(s,e,messageId,target));
    if(!registered)continue;
    if(current!==socket||!ready)throw Error('WhatsApp se desconectó antes del envío.');
    stage='transmisión del mensaje';
    const result=await withTimeout(current.sendMessage(target,e.media?{image:Buffer.from(e.media.split(',')[1],'base64'),caption:e.text}:{text:e.text},{messageId}),45000,'WhatsApp no respondió a tiempo.');
    if(!result?.key?.id)throw Error('WhatsApp no devolvió el identificador del mensaje.');
    await store.tx(s=>{if(tracked&&s.settings.courier===e.to&&verifiedRoute(e.to,target,normJid))s.courierRoute={number:e.to,jid:target};setOutboxTransport(s,e,result.key.id,result.key.remoteJid||target);completeOutbox(s,e,true);s.outbox=s.outbox.filter(x=>!x.sent||x.sent>Date.now()-7*86400000)});
   }catch(err){
    // Do not expose credentials or internal stack traces in customer-facing diagnostics.
    const detail=transportError(err,stage);
    await store.tx(s=>completeOutbox(s,e,false,Date.now(),!!err.permanent,detail));
    console.warn('No se pudo enviar un mensaje:',detail);
   }
  }
 }catch(e){console.error('Cola:',e.message)}finally{sending=false;if(wakePending)wakeOutbox()}
}
let maintaining=false;
setInterval(async()=>{
 if(maintaining||shuttingDown)return;maintaining=true;
 try{await store.tx(s=>{expire(s);const now=new Date();const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Lima',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);const hour=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Lima',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now);if(hour>=s.settings.reportTime&&s.lastReport!==day){s.lastReport=day;s.outbox.push({id:crypto.randomUUID().slice(0,12),to:s.settings.owner,text:command(s,s.settings.owner,'/reporte','owner'),created:Date.now(),attempts:0})}})}catch(e){console.error('Mantenimiento:',e.message)}finally{maintaining=false;wakeOutbox()}
},3000).unref();
const httpServer=app.listen(process.env.PORT||3005,'0.0.0.0',()=>console.log('Coco Ricco V2 · WhatsApp 7.3.1 · Yape configurable y aprobación contextual'));
if(process.env.DISABLE_WHATSAPP!=='1')void connect();
function shutdown(){
 if(shuttingDown)return;
 shuttingDown=true;ready=false;connectedNumber=null;clearTimeout(reconnectTimer);
 // Close only the socket, never log out or delete the stored WhatsApp session.
 try{socket?.end?.(undefined)}catch(e){console.warn('Cierre de WhatsApp:',e.message)}
 httpServer.close(()=>{store.close().then(()=>process.exit(0)).catch(()=>process.exit(1))});
 setTimeout(()=>process.exit(0),8000).unref();
}
process.once('SIGTERM',shutdown);
process.once('SIGINT',shutdown);