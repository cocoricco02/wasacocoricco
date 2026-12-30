// Separate the linked WhatsApp account (transport) from configured business roles.
import {action,isAdminNumber,quotedProofDecision} from './domain.mjs';
import {withTimeout} from './whatsapp-delivery.mjs';

const validNumber=n=>/^[1-9]\d{6,14}$/.test(String(n||''));
function phoneFromJid(j,normalize){
 const result=normalize(j||'');
 return result.endsWith('@s.whatsapp.net')&&validNumber(result.split('@')[0])?result.split('@')[0]:null;
}
export async function linkedNumber(current,normalize){
 const own=[current.user?.id,current.user?.lid,current.authState?.creds?.me?.id,current.authState?.creds?.me?.lid].filter(Boolean);
 for(const j of own){const phone=phoneFromJid(j,normalize);if(phone)return phone;}
 for(const j of own.map(normalize).filter(j=>j.endsWith('@lid'))){
  try{
   const mapping=current.signalRepository?.lidMapping;
   if(!mapping?.getPNForLID)break;
   const phone=phoneFromJid(await withTimeout(mapping.getPNForLID(j),4000,'Identidad de cuenta no disponible'),normalize);
   if(phone)return phone;
  }catch{}
 }
 return null;
}

// A self-chat is verified from the remote identity, never just fromMe or senderPn.
export async function isLinkedSelf(current,key,normalize){
 if(!key?.fromMe)return false;
 const own=[current.user?.id,current.user?.lid,current.authState?.creds?.me?.id,current.authState?.creds?.me?.lid].filter(Boolean).map(normalize);
 const peers=[key.remoteJid,key.remoteJidAlt].filter(Boolean).map(normalize);
 if(peers.some(j=>own.includes(j)))return true;
 const number=await linkedNumber(current,normalize);
 if(!number)return false;
 if(peers.some(j=>phoneFromJid(j,normalize)===number))return true;
 for(const j of peers.filter(x=>x.endsWith('@lid'))){
  try{
   const mapping=current.signalRepository?.lidMapping;
   const pn=mapping?.getPNForLID&&await withTimeout(mapping.getPNForLID(j),4000,'Identidad de chat no disponible');
   if(phoneFromJid(pn,normalize)===number)return true;
  }catch{}
 }
 return false;
}

export function checkoutForLinkedAccount(s,b,number){
 // Reject before creating or reserving anything. Never accept a client-supplied destination.
 if(!validNumber(number))throw Object.assign(new Error('El WhatsApp del local no está conectado o su número aún no está disponible. Intenta más tarde.'),{status:503});
 return {...action(s,b),whatsapp:number};
}
export function classifyInbound(s,{fromMe,self,sender,remote,text='',quotedId}){
 const input=String(text).trim();
 const isCommand=input.startsWith('/');
 const admin=Boolean(self)||isAdminNumber(s,sender);
 const decision=admin&&quotedProofDecision(s,quotedId,input);
 const knownProof=quotedId&&s.outbox.some(x=>x.proofOrder&&x.sent&&x.messageId===quotedId);
 const decisionText=/^(?:s[ií]|no|apruebo|aprobar|rechazo|rechazar)$/i.test(input);
 // Ordinary outgoing messages (including generated responses) must never cause a reply.
 if(fromMe){return self&&(isCommand||decision)?{role:'owner',instruction:decision||input}:{role:'ignore'};}
 if(admin&&(isCommand||decision))return {role:'owner',instruction:decision||input};
 if(admin&&knownProof&&decisionText)return {role:'ignore'}; // stale proof decisions
 if(s.settings.courier&&(sender===s.settings.courier||(!sender&&s.courierRoute?.number===s.settings.courier&&s.courierRoute?.jid===remote)))return {role:'courier'};
 if(isCommand)return {role:'ignore'}; // no administration from an unauthorised customer
 return {role:'customer'};
}
export function restoreFormerCourier(s,remote){
 const c=s.chats[remote];
 if(c?.role!=='courier')return;
 // Only called after routing determined this contact is no longer the courier.
 // Preserve human history, not the special courier pause or old order draft.
 s.chats[remote]={stage:'start',items:[],history:c.history||[],greeted:false,role:'customer',paused:false,contact:c.contact};
}
