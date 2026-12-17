import test, { mock } from "node:test";
import assert from "node:assert/strict";
let pools=0, calls=[], fail=false;
const client={async query(sql){calls.push(sql);if(fail&&sql==='SELECT fail')throw Error('synthetic');return{rows:[]};},release(){calls.push('release');}};
class Pool {constructor(config){pools++;assert.equal(config.ssl.rejectUnauthorized,true);assert.equal(config.connectionString,undefined);}async query(sql){calls.push(sql);return{rows:[]};}async connect(){calls.push('connect');return client;}}
mock.module('pg',{defaultExport:{Pool}});
const {default:db,runWithDatabaseClient}=await import('./db.js');
test('import and injected clients require no pool or CA (Worker/CLI path)',async()=>{
 assert.equal(pools,0);const bound={async query(sql){calls.push(sql);return{rows:[{bound:true}]};}};
 assert.equal((await runWithDatabaseClient(bound,()=>db.query('SELECT injected'))).rows[0].bound,true);
 await runWithDatabaseClient(bound,()=>db.transaction(()=>db.query('SELECT bound')));
 assert.equal(pools,0);assert.deepEqual(calls,['SELECT injected','BEGIN','SELECT bound','COMMIT']);
});
test('pool remains lazy, unique, and transaction client is always released',async()=>{
 const saved={url:process.env.DATABASE_URL,ca:process.env.DATABASE_CA_FILE,tls:process.env.NODE_TLS_REJECT_UNAUTHORIZED};
 process.env.DATABASE_URL='postgresql://synthetic:pass@localhost:5432/test';delete process.env.DATABASE_CA_FILE;delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
 try{
  calls=[];await db.query('SELECT one');await db.query('SELECT two');assert.equal(pools,1);
  calls=[];await db.transaction(()=>db.query('SELECT ok'));assert.deepEqual(calls,['connect','BEGIN','SELECT ok','COMMIT','release']);
  calls=[];fail=true;await assert.rejects(db.transaction(()=>db.query('SELECT fail')));assert.deepEqual(calls,['connect','BEGIN','SELECT fail','ROLLBACK','release']);assert.equal(pools,1);
 }finally{for(const [key,value]of Object.entries({DATABASE_URL:saved.url,DATABASE_CA_FILE:saved.ca,NODE_TLS_REJECT_UNAUTHORIZED:saved.tls}))if(value===undefined)delete process.env[key];else process.env[key]=value;}
});
