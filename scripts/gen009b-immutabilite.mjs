import fs from 'node:fs/promises';import {openTest} from './gen009b-target.mjs';
const {client}=await openTest('GEN009B-IMMUTABILITE');const out={debut:new Date().toISOString(),checks:[]};
try{const fixture=JSON.parse(await fs.readFile('output/gen009b/recette-suite.json','utf8'));
 const event=(await client.query('SELECT id FROM tetiarana_correction_evenement WHERE correction_id=ANY($1::uuid[]) ORDER BY id LIMIT 1',[fixture.fixtures.corrections])).rows[0];
 const audit=(await client.query('SELECT id FROM tetiarana_confidentialite_historique WHERE personne_id=ANY($1::uuid[]) ORDER BY id LIMIT 1',[fixture.fixtures.people])).rows[0];
 for(const[table,key,column]of [['tetiarana_correction_evenement',event?.id,'motif'],['tetiarana_confidentialite_historique',audit?.id,'avant']]){if(!key)throw Error('FIXTURE_HISTORY_REQUIRED');
  for(const identity of [true,false]){await client.query('BEGIN');let code;try{await client.query(`UPDATE ${table} SET ${identity?'id=id':column+'='+column} WHERE id=$1`,[key])}catch(e){code=e.code}finally{await client.query('ROLLBACK')}
   out.checks.push({table,essai:identity?'colonne_identite':'colonne_metier',code,pass:identity?code==='428C9':code==='P0001'});
  }
 }
}finally{await client.end();out.fin=new Date().toISOString();await fs.writeFile('output/gen009b/immutabilite.json',JSON.stringify(out,null,2));console.log(JSON.stringify(out))}
