import test from 'node:test';
import assert from 'node:assert/strict';
import {numberFromKey,resolveCourier,verifiedRoute} from '../lib/whatsapp-delivery.mjs';
import {initial,action,chat,claimOutbox,completeOutbox,setOutboxTransport,acknowledgeDelivery,command} from '../lib/domain.mjs';
import fs from 'node:fs';
const norm=x=>String(x||'').replace(/:\d+@/,'@');
const number='51900000002',pn=number+'@s.whatsapp.net',lid='123456789@lid';
test('direct WhatsApp route uses verified mapping only',async()=>{
 assert.equal(await resolveCourier({},number,{number,jid:lid},norm),lid);
 assert.equal(await resolveCourier({},number,{number:'51900000009',jid:lid},norm),pn);
 assert.equal(await resolveCourier({},number,{number,jid:'51900000009@s.whatsapp.net'},norm),pn);
 assert.equal(verifiedRoute(number,'123@g.us',norm),null);
});
test('lookup checks account existence and respects canonical PN or LID',async()=>{
 assert.equal(await resolveCourier({onWhatsApp:async()=>[{exists:true,jid:pn}]},number,null,norm),pn);
 assert.equal(await resolveCourier({onWhatsApp:async()=>[{exists:true,jid:lid}]},number,null,norm),lid);
 assert.equal(await resolveCourier({onWhatsApp:async()=>[]},number,null,norm),pn);
 await assert.rejects(resolveCourier({onWhatsApp:async()=>[{exists:false,jid:pn}]},number,null,norm),/no está registrado/);
 await assert.rejects(resolveCourier({user:{id:number+':5@s.whatsapp.net'}},number,null,norm),/coincide/);
});
test('inbound LID with verified PN metadata is recognized',()=>{
 assert.equal(numberFromKey({remoteJid:lid,remoteJidAlt:pn},norm),number);
 assert.equal(numberFromKey({remoteJid:lid},norm),'');
});
test('transport ID is persisted before network request and early receipt survives completion',()=>{
 const seed=JSON.parse(fs.readFileSync(new URL('../lib/seed.json',import.meta.url))),s=initial(seed,true);s.settings.courier=number;
 command(s,s.settings.owner,'/probarrepartidor','owner');const job=claimOutbox(s);setOutboxTransport(s,job,'3EB0ABCD',lid);
 assert.equal(acknowledgeDelivery(s,'3EB0ABCD',3),true);completeOutbox(s,job,true);
 assert.equal(s.courierTest.status,'received');
});
test('modern WhatsApp mapping takes precedence over phone lookup',async()=>{
 let queries=0;
 const socket={signalRepository:{lidMapping:{getLIDForPN:async n=>{assert.equal(n,pn);return lid;}}},onWhatsApp:async()=>{queries++;return [{exists:true,jid:pn}];}};
 assert.equal(await resolveCourier(socket,number,{number,jid:pn},norm),lid);
 assert.equal(queries,0);
});
test('a rejected contact lookup does not block the actual send attempt',async()=>{
 const diagnostics=[];
 const protocol=Object.assign(new Error('bad-request'),{output:{statusCode:400}});
 const current={signalRepository:{lidMapping:{getLIDForPN:async()=>{throw protocol;}}},onWhatsApp:async()=>{throw protocol;}};
 assert.equal(await resolveCourier(current,number,null,norm,m=>diagnostics.push(m)),pn);
 assert.equal(diagnostics.length,2);
 assert.match(diagnostics[1],/400: bad-request.*envío directo/);
});
test('a verified route cannot point to connected account LID',async()=>{
 const current={user:{lid},signalRepository:{lidMapping:{getLIDForPN:async()=>lid}}};
 await assert.rejects(resolveCourier(current,number,null,norm),/coincide/);
});
test('incoming LID recognizes the verified number from Signal mapping',async()=>{
 const {inboundNumber}=await import('../lib/whatsapp-delivery.mjs');
 assert.equal(await inboundNumber({signalRepository:{lidMapping:{getPNForLID:async()=>pn}}},{remoteJid:lid},norm),number);
 assert.equal(await inboundNumber({},{remoteJid:lid},norm),'');
});
test('diagnostics identify stage and never expose arbitrary error payload',async()=>{
 const {transportError}=await import('../lib/whatsapp-delivery.mjs');
 assert.match(transportError(new Error('bad-request'),'transmisión del mensaje'),/400.*transmisión/);
 assert.doesNotMatch(transportError(new Error('secret credential'),'transmisión'),/secret/);
});
test('new Baileys package loads and exports legacy auth conversion and modern socket API',async()=>{
 const b=await import('@whiskeysockets/baileys');
 const creds=b.initAuthCreds(),decoded=JSON.parse(JSON.stringify(creds,b.BufferJSON.replacer),b.BufferJSON.reviver);
 assert.deepEqual(Buffer.from(decoded.noiseKey.private),Buffer.from(creds.noiseKey.private));
 assert.equal(typeof b.makeWASocket,'function');
 assert.equal(typeof b.proto.Message.AppStateSyncKeyData.fromObject,'function');
 assert.equal(typeof b.Browsers.ubuntu,'function');
});
test('routine replies stop after repeated failed requests without discarding courier jobs',()=>{
 const seed=JSON.parse(fs.readFileSync(new URL('../lib/seed.json',import.meta.url))),s=initial(seed,true);
 s.outbox.push({id:'ordinary',to:number,text:'old',attempts:5,created:1});
 assert.equal(claimOutbox(s),null);
 assert.equal(s.outbox[0].failed,true);
 s.settings.courier=number;
 command(s,s.settings.owner,'/probarrepartidor','owner');
 assert.equal(claimOutbox(s).courierTest,true);
});
