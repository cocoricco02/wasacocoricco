import pg from 'pg';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import {initial} from './domain.mjs';
const seed=JSON.parse(await fs.readFile(new URL('./seed.json',import.meta.url)));
export async function createStore(){
 if(!process.env.DATABASE_URL)throw Error('Configura DATABASE_URL con una base PostgreSQL privada y persistente.');
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:5});
 await pool.query('CREATE TABLE IF NOT EXISTS cocoricco_state (id integer PRIMARY KEY, body jsonb NOT NULL)');
 await pool.query('CREATE TABLE IF NOT EXISTS cocoricco_auth (id text PRIMARY KEY, body text NOT NULL)');
 let s=initial(seed);
 // Import current existing catalog before first initialization, only via explicit migration URL.
 const exists=(await pool.query('SELECT id FROM cocoricco_state WHERE id=1')).rowCount;
 if(!exists && process.env.IMPORT_CATALOG_URL){
  const r=await fetch(process.env.IMPORT_CATALOG_URL,{signal:AbortSignal.timeout(12000)});if(!r.ok)throw Error('No se pudo importar catálogo anterior');const old=await r.json();
  if(old.catalog?.products?.length){s.catalog=old.catalog;s.catalog.products=s.catalog.products.map(p=>({...p,enabled:p.inStock!==false,stock:null,inStock:false,syrups:p.syrups||seed.syrups}));}
 }
 await pool.query('INSERT INTO cocoricco_state(id,body) VALUES(1,$1) ON CONFLICT DO NOTHING',[JSON.stringify(s)]);
 async function tx(fn){const c=await pool.connect();try{await c.query('BEGIN');const r=await c.query('SELECT body FROM cocoricco_state WHERE id=1 FOR UPDATE');const state=r.rows[0].body;const out=await fn(state);await c.query('UPDATE cocoricco_state SET body=$1 WHERE id=1',[JSON.stringify(state)]);await c.query('COMMIT');return out}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}
 const key=process.env.AUTH_ENCRYPTION_KEY||'';
 function crypt(v){if(key.length<32)throw Error('AUTH_ENCRYPTION_KEY debe tener al menos 32 caracteres');let iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',crypto.createHash('sha256').update(key).digest(),iv);return Buffer.concat([iv,c.update(v),c.final(),c.getAuthTag()]).toString('base64')}
 function decrypt(v){let b=Buffer.from(v,'base64'),d=crypto.createDecipheriv('aes-256-gcm',crypto.createHash('sha256').update(key).digest(),b.subarray(0,12));d.setAuthTag(b.subarray(-16));return Buffer.concat([d.update(b.subarray(12,-16)),d.final()]).toString()}
 const auth={async listIds(prefix){const r=await pool.query('SELECT id FROM cocoricco_auth WHERE left(id,length($1))=$1',[prefix]);return r.rows.map(row=>row.id.slice(prefix.length));},async get(id){let r=await pool.query('SELECT body FROM cocoricco_auth WHERE id=$1',[id]);return r.rowCount?decrypt(r.rows[0].body):null},async set(id,v){if(v===null)await pool.query('DELETE FROM cocoricco_auth WHERE id=$1',[id]);else await pool.query('INSERT INTO cocoricco_auth VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET body=$2',[id,crypt(v)])},async clear(){await pool.query('DELETE FROM cocoricco_auth')}};
 return {tx,auth,close:()=>pool.end()};
}
