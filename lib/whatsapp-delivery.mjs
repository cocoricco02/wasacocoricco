// Resolve a direct WhatsApp recipient only from a verified association.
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
export async function resolveCourier(current,number,known,normalize){
 if(!isPeruvianMobile(number))throw Object.assign(new Error('Número de repartidor inválido.'),{permanent:true});
 if([current.user?.id,current.authState?.creds?.me?.id].filter(Boolean).map(normalize).includes(number+'@s.whatsapp.net'))throw Object.assign(new Error('El número del repartidor coincide con la cuenta conectada.'),{permanent:true});
 const route=known?.number===number&&verifiedRoute(number,known.jid,normalize);
 if(route)return route;
 const fallback=number+'@s.whatsapp.net';
 if(typeof current.onWhatsApp!=='function')return fallback;
 // A null response is not proof of an unregistered number; direct PN delivery remains supported.
 const entries=await current.onWhatsApp(number);
 if(!Array.isArray(entries)||!entries.length)return fallback;
 const same=entries.find(x=>x?.jid&&normalize(x.jid)===fallback);
 if(same?.exists===false||entries.length===1&&entries[0]?.exists===false)throw Object.assign(new Error('WhatsApp indica que ese número no está registrado.'),{permanent:true});
 if(same?.exists===true)return fallback;
 // A positive single-number lookup may return a LID instead of the phone JID.
 const candidate=entries.length===1&&entries[0]?.exists===true?verifiedRoute(number,entries[0].jid,normalize):null;
 return candidate||fallback;
}
export function withTimeout(promise,ms,message){
 let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(message)),ms)})]).finally(()=>clearTimeout(timer));
}
