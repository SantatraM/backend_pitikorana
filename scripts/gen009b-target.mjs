import fs from 'node:fs/promises';import {createHash} from 'node:crypto';import dotenv from 'dotenv';import {Client} from 'pg';import {postgresPoolConfig} from '../src/runtime/node/postgresPoolConfig.js';
export async function openTest(name='GEN-009B'){
 const env=dotenv.parse(await fs.readFile('.env')),ref=JSON.parse((await fs.readFile('E:/FJKM FALIMANJAKA/travail/vaovao/VAO-TEST-005Q/configuration-test.json','utf8')).replace(/^\uFEFF/,'')),sha=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
 const fingerprint=e=>{const db=new URL(e.DATABASE_URL),storage=new URL(e.SUPABASE_URL);return sha({project:storage.hostname.match(/^([^.]+)\.supabase\.co$/)?.[1],host:db.hostname,database:db.pathname,port:db.port||'5432'})};
 const old=dotenv.parse(await fs.readFile(ref.envFile));if(ref.environnement!=='SUPABASE_TEST_EXCLUSIF'||fingerprint(env)!==ref.referenceTest.empreinteConfiguration||fingerprint(old)!==fingerprint(env))throw Error('TARGET_NOT_CONFIRMED');
 const config=postgresPoolConfig(env);if(config.ssl.rejectUnauthorized!==true||sha({host:config.host,user:config.user,database:config.database,port:String(config.port)})!==ref.referenceTest.connexionSha)throw Error('TLS_OR_RUNTIME_TARGET_MISMATCH');
 const client=new Client({...config,application_name:name,connectionTimeoutMillis:12000,query_timeout:25000});await client.connect();
 if(!client.connection.stream.authorized||sha((await client.query('SELECT current_database() AS base,current_user AS utilisateur')).rows[0])!==ref.referenceTest.identiteServeurSha){await client.end();throw Error('SERVER_IDENTITY_MISMATCH')}
 return{client,env,config};
}
