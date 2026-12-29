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
