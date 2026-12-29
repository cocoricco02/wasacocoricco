// Resolve direct recipients from confirmed WhatsApp mappings; never guess a LID.
export const isPeruvianMobile=n=>/^519\d{8}$/.test(String(n||''));
export const directJid=j=>typeof j==='string'&&/^\d+@(?:s\.whatsapp\.net|lid)$/.test(j);
export function numberFromKey(key,normalize){
 for(const j of [key?.senderPn,key?.participantPn,key?.remoteJidAlt,key?.remoteJid]){
  if(!j)continue;
  const normalized=normalize(j);
  if(/@s\.whatsapp\.net$/.test(normalized)&&isPeruvianMobile(normalized.split('@')[0]))return normalized.split('@')[0];
  if(isPeruvianMobile(j))return j;
 }
 return '';
}
export function verifiedRoute(number,remote,normalize){
 const j=normalize(remote);
 return isPeruvianMobile(number)&&directJid(j)&&(j.endsWith('@lid')||j===number+'@s.whatsapp.net')?j:null;
}
export async function inboundNumber(current,key,normalize){
 const number=numberFromKey(key,normalize);
 if(number)return number;
 const remote=normalize(key?.remoteJid);
 if(!directJid(remote)||!remote.endsWith('@lid'))return '';
 // Reverse lookup uses only WhatsApp's existing authenticated mapping.
 try{
  const pn=await current.signalRepository?.lidMapping?.getPNForLID?.(remote);
  return numberFromKey({remoteJid:pn},normalize);
 }catch{return '';}
}
export function transportError(err,stage){
 if(err?.permanent)return err.message;
 const status=Number(err?.output?.statusCode||err?.statusCode);
 const msg=String(err?.message||'').toLowerCase();
 const reason=msg==='bad-request'||status===400?'solicitud rechazada (400: bad-request)':
  status===401||status===403?'sesión no autorizada ('+status+')':
  /tiempo|timeout|timed out/.test(msg)?'tiempo de espera agotado':
  /desconect|connection closed|connection lost/.test(msg)?'conexión interrumpida':
  /identificador/.test(msg)?'no devolvió identificador de mensaje':
  Number.isInteger(status)&&status>=400&&status<600?'error '+status:'error de comunicación';
 return 'WhatsApp: '+reason+' · '+stage+'.';
}
export async function resolveCourier(current,number,known,normalize,onDiagnostic=()=>{}){
 if(!isPeruvianMobile(number))throw Object.assign(new Error('Número de repartidor inválido.'),{permanent:true});
 const fallback=number+'@s.whatsapp.net';
 const own=[current.user?.id,current.user?.lid,current.authState?.creds?.me?.id,current.authState?.creds?.me?.lid].filter(Boolean).map(normalize);
 function check(j){if(own.includes(j))throw Object.assign(new Error('El número del repartidor coincide con la cuenta conectada.'),{permanent:true});return j;}
 check(fallback);
 const route=known?.number===number&&verifiedRoute(number,known.jid,normalize);
 const mapping=current.signalRepository?.lidMapping;
 if(typeof mapping?.getLIDForPN==='function'){
  try{
   const mapped=await withTimeout(mapping.getLIDForPN(fallback),7000,'Tiempo agotado buscando identidad de WhatsApp.');
   const candidate=verifiedRoute(number,mapped,normalize);
   if(candidate)return check(candidate);
  }catch(err){if(err.permanent)throw err;onDiagnostic(transportError(err,'búsqueda de identidad'));}
 }
 if(route&&route.endsWith('@lid'))return check(route);
 if(typeof current.onWhatsApp!=='function')return fallback;
 // Account discovery is best-effort. A protocol failure is not proof that
 // the account is invalid: let the current client try the exact phone JID.
 let entries;
 try{entries=await withTimeout(current.onWhatsApp(number),7000,'Tiempo agotado verificando contacto.');}
 catch(err){onDiagnostic(transportError(err,'consulta del contacto; se intentará el envío directo'));return fallback;}
 if(!Array.isArray(entries)||!entries.length)return fallback;
 const same=entries.find(x=>x?.jid&&normalize(x.jid)===fallback);
 if(same?.exists===false||entries.length===1&&entries[0]?.exists===false)throw Object.assign(new Error('WhatsApp indica que ese número no está registrado.'),{permanent:true});
 if(same?.exists===true)return fallback;
 const candidate=entries.length===1&&entries[0]?.exists===true?verifiedRoute(number,entries[0].jid,normalize):null;
 return candidate?check(candidate):fallback;
}
export function withTimeout(promise,ms,message){
 let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(message)),ms)})]).finally(()=>clearTimeout(timer));
}
