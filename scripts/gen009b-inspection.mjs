import fs from 'node:fs/promises';import {openTest} from './gen009b-target.mjs';
const {client}=await openTest('GEN009B-SETUP-READONLY');
try{await client.query('BEGIN READ ONLY');const result={};
 result.columns=(await client.query("SELECT table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('personne','compte_membre','demande_inscription') ORDER BY table_name,ordinal_position")).rows;
 result.constraints=(await client.query("SELECT c.relname,k.conname,pg_get_constraintdef(k.oid) AS definition FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid WHERE c.relnamespace='public'::regnamespace AND c.relname IN ('personne','compte_membre','demande_inscription')")).rows;
 result.references={};for(const table of ['role','statut_compte_membre','statut','type_element','type_relation'])result.references[table]=(await client.query(`SELECT id,code FROM ${table}`)).rows;
 await client.query('COMMIT');await fs.writeFile('output/gen009b/schema-fixtures.json',JSON.stringify(result,null,2));console.log(JSON.stringify({columns:result.columns.filter(c=>c.is_nullable==='NO'&&!c.column_default),constraints:result.constraints.filter(c=>c.relname==='compte_membre'),codes:Object.fromEntries(Object.entries(result.references).map(([k,v])=>[k,v.map(r=>r.code)]))}));
}finally{await client.end()}
