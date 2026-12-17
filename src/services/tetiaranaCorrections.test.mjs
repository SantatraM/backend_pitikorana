import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import net from 'node:net';
import tls from 'node:tls';
import database, { runWithDatabaseClient } from '../config/db.js';
import { updateRelationPersonneType } from './relationPersonne.service.js';
import { createTetiaranaRepository } from './tetiarana.repository.js';
import { preserveTetiaranaSeeds } from './tetiaranaFamilySeeds.js';
import { assertFiliation } from './tetiarana.policy.js';
import { editElement } from '../controllers/element.controller.js';

// All SQL below is interpreted by the in-memory client; no pool or dotenv.
mock.method(net.Socket.prototype, 'connect', () => { throw Error('NETWORK_FORBIDDEN'); });
mock.method(tls, 'connect', () => { throw Error('NETWORK_FORBIDDEN'); });
mock.method(globalThis, 'fetch', () => { throw Error('NETWORK_FORBIDDEN'); });
const uuid=n=>`30000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const admin={compte:{id:uuid(9),role:'ADMIN'}};
function fixture(){
  const types=['PARENT','ENFANT','CONJOINT','FRATRIE'].map((code,i)=>({id:uuid(200+i),code,id_inverse_defaut:uuid(200+(i<2?1-i:i))}));
  const type=code=>types.find(x=>x.code===code);
  const row=(i,s,t,code)=>({id:uuid(i),id_personne_source:uuid(s),id_personne_cible:uuid(t),id_type_relation:type(code).id,code,origine:'AUTO',id_compte_createur:uuid(9)});
  let state={rows:[row(10,1,2,'ENFANT'),row(11,2,1,'PARENT'),row(12,2,3,'ENFANT'),row(13,3,2,'PARENT')],
    seeds:[{parent_id:uuid(1),enfant_id:uuid(2),element_parent_id:uuid(21),element_enfant_id:uuid(22)},
      {parent_id:uuid(2),enfant_id:uuid(3),element_parent_id:uuid(22),element_enfant_id:uuid(23)}],
    owned:[{id:uuid(40),parent_id:uuid(1),enfant_id:uuid(2),relation_parent_id:uuid(11),relation_enfant_id:uuid(10)},
      {id:uuid(41),parent_id:uuid(2),enfant_id:uuid(3),relation_parent_id:uuid(13),relation_enfant_id:uuid(12)}],events:[],available:true,externalProof:false};
  let snapshot;const calls=[];
  const db={async query(raw,p=[]){const q=raw.replace(/\s+/g,' ').trim();calls.push(q);let rows=[];
    if(q==='BEGIN')snapshot=structuredClone(state);
    else if(q==='COMMIT'){}
    else if(q==='ROLLBACK')state=snapshot;
    else if(q.includes('nom_personne_source'))rows=state.rows.filter(r=>r.id===p[1]).map(r=>({...r,code_type_relation:r.code}));
    else if(q.includes('FROM relation_personne WHERE id = $1'))rows=state.rows.filter(r=>r.id===p[0]);
    else if(q.includes('FROM personne p WHERE p.id = $1'))rows=[{id:p[0],has_compte_membre:false,id_compte_createur:uuid(9)}];
    else if(q.includes('FROM type_relation WHERE id = $1'))rows=types.filter(t=>t.id===p[0]);
    else if(q.includes('FROM type_relation WHERE code = ANY'))rows=types;
    else if(q.includes('FROM relation_personne WHERE id_personne_source = $1'))rows=state.rows.filter(r=>r.id_personne_source===p[0]&&r.id_personne_cible===p[1]&&r.id_type_relation===p[2]);
    else if(q.startsWith('UPDATE relation_personne SET id_type_relation')){const r=state.rows.find(r=>r.id===p[1]);r.id_type_relation=p[0];r.code=types.find(t=>t.id===p[0]).code;r.origine='MANUELLE';}
    else if(q.startsWith('DELETE FROM relation_personne_justification')){}
    else if(q.startsWith('WITH RECURSIVE component'))rows=[1,2,3].map(n=>({id:uuid(n)}));
    else if(q.startsWith('SELECT id FROM personne WHERE id = ANY'))rows=[1,2,3].map(n=>({id:uuid(n)}));
    else if(q.includes('FROM relation_personne r JOIN type_relation tr'))rows=state.rows;
    else if(q.includes('to_regclass'))rows=[{present:state.available?'tetiarana_justification':null}];
    else if(q.startsWith('SELECT DISTINCT parent_id,enfant_id'))rows=state.seeds;
    else if(q.startsWith('DELETE FROM tetiarana_justification')){rows=state.seeds.filter(s=>s.element_enfant_id===p[0]||s.element_parent_id===p[0]);state.seeds=state.seeds.filter(s=>!rows.includes(s));}
    else if(q.startsWith('SELECT 1 FROM tetiarana_justification'))rows=state.seeds.filter(s=>s.parent_id===p[0]&&s.enfant_id===p[1]);
    else if(q.startsWith('SELECT * FROM tetiarana_relation_generee'))rows=state.owned.filter(s=>s.parent_id===p[0]&&s.enfant_id===p[1]);
    else if(q.startsWith('SELECT r.id,r.origine'))rows=state.rows.filter(r=>p[0].includes(r.id));
    else if(q.startsWith('SELECT 1 FROM relation_personne_justification'))rows=state.externalProof?[{present:1}]:[];
    else if(q.startsWith('DELETE FROM tetiarana_relation_generee'))state.owned=state.owned.filter(s=>s.id!==p[0]);
    else if(q.startsWith('DELETE FROM relation_personne WHERE id'))state.rows=state.rows.filter(r=>!p[0].includes(r.id)||r.origine!=='AUTO');
    else if(q.startsWith('INSERT INTO tetiarana_historique'))state.events.push({action:p[2]});
    else throw Error('UNHANDLED_MOCK_QUERY '+q);
    return {rows:structuredClone(rows)};
  }};
  return {db,calls,get state(){return state},type};
}
const promote=f=>runWithDatabaseClient(f.db,()=>updateRelationPersonneType(uuid(12),f.type('ENFANT').id,'fr',admin));
const detach=f=>runWithDatabaseClient(f.db,()=>database.transaction(()=>createTetiaranaRepository(f.db).detach(uuid(23),{actorId:uuid(9),operationId:uuid(90)})));

test('GEN-005D-R3 P1 : promotion réciproque avec une autre paire AUTO Tetiarana, sans doublon',async()=>{
  const f=fixture(),ids=f.state.rows.map(r=>r.id),seeds=structuredClone(f.state.seeds);
  const result=await promote(f);assert.equal(result.origine,'MANUELLE');
  assert.deepEqual(f.state.rows.map(r=>r.id),ids);assert.deepEqual(f.state.seeds,seeds);
  assert.deepEqual(f.state.rows.map(r=>r.origine),['AUTO','AUTO','MANUELLE','MANUELLE']);
  assert.deepEqual(f.state.rows.map(r=>r.code),['ENFANT','PARENT','ENFANT','PARENT']);assert.ok(f.calls.includes('COMMIT'));
});
test('GEN-005D-R3 P1 : GEN-DEC-026 retrait automatique refusé, paire promue et provenance intégralement conservées',async()=>{
  const f=fixture();await promote(f);const before=structuredClone(f.state);await assert.rejects(detach(f),{code:'TETIARANA_HISTORIQUE'});assert.deepEqual(f.state,before);
  assert.equal(f.state.rows.length,4);assert.equal(f.state.rows.filter(r=>r.origine==='MANUELLE').length,2);
  assert.equal(f.state.owned.length,2);assert.equal(f.state.seeds.length,2);
});
test('GEN-005D-R3 P1 : GEN-DEC-026 AUTO sans confirmation indépendante conservée pour examen',async()=>{
  const f=fixture(),before=structuredClone(f.state);await assert.rejects(detach(f),{code:'TETIARANA_HISTORIQUE'});assert.deepEqual(f.state,before);assert.equal(f.state.rows.length,4);
});
test('GEN-005D-R3 P1 : deuxième support Tetiarana maintient la paire AUTO',async()=>{
  const f=fixture();f.state.seeds.push({...f.state.seeds[1],element_enfant_id:uuid(24),element_parent_id:uuid(25)});
  const before=structuredClone(f.state);await assert.rejects(detach(f),{code:'TETIARANA_HISTORIQUE'});assert.deepEqual(f.state,before);assert.equal(f.state.rows.length,4);assert.equal(f.state.owned.length,2);
});
test('GEN-005D-R3 P1 : justification externe bloque le retrait et annule toutes ses mutations',async()=>{
  const f=fixture();f.state.externalProof=true;const before=structuredClone(f.state);
  await assert.rejects(detach(f),e=>e.code==='TETIARANA_HISTORIQUE');assert.deepEqual(f.state,before);
});
test('GEN-005D-R3 P1 : contradiction de provenance bloque promotion et rollback',async()=>{
  const f=fixture();f.state.rows[0].code='CONJOINT';f.state.rows[0].id_type_relation=f.type('CONJOINT').id;
  const before=structuredClone(f.state);await assert.rejects(promote(f),e=>e.code==='FAMILY_PROPAGATION_CONFLICT');assert.deepEqual(f.state,before);
});
test('GEN-005D-R3 P1 : hors Tetiarana, anciennes AUTO injustifiées toujours retirées',async()=>{
  const f=fixture();f.state.available=false;await promote(f);
  assert.equal(f.state.rows.length,2);assert.ok(f.state.rows.every(r=>r.origine==='MANUELLE'));
});
test('GEN-005D-R3 P1 : aucun marqueur de preuve si table absente, paire manquante refusée',async()=>{
  const expected=new Map();await preserveTetiaranaSeeds({query:async()=>({rows:[{present:null}]})},[],expected,[],{});assert.equal(expected.size,0);
  const f=fixture();await assert.rejects(preserveTetiaranaSeeds(f.db,[uuid(1)],new Map(),[],{}),e=>e.code==='FAMILY_PROPAGATION_CONFLICT');
});
test('GEN-005D-R3 : cycles et contradiction de filiation restent refusés',()=>{
  assert.throws(()=>assertFiliation([{parent:uuid(1),child:uuid(2)},{parent:uuid(2),child:uuid(3)}],uuid(3),uuid(1)));
  assert.throws(()=>assertFiliation([],uuid(1),uuid(1)));
  assert.throws(()=>assertFiliation([{parent:uuid(1),child:uuid(3)},{parent:uuid(2),child:uuid(3)}],uuid(4),uuid(3)));
});

async function hierarchyResponse(error,lang){
  const row={id:uuid(60),id_type_element:uuid(80),nom:'Fictif',code_type_element:'TARANAKA',libelle_type_element:'Taranaka',rattachement_sup:uuid(70)};
  const calls=[];const client={async query(raw){const q=raw.replace(/\s+/g,' ').trim();calls.push(q);
    if(q.startsWith('UPDATE element')){if(error)throw error;return {rows:[]};}
    if(q.startsWith('SELECT id, code FROM type_element'))return {rows:[{id:uuid(80),code:'TARANAKA'}]};
    if(q.startsWith('SELECT e.id, e.nom, te.code'))return {rows:[{id:uuid(71),code_type_element:'RAZAMBE'}]};
    if(q.startsWith('WITH RECURSIVE')||q.startsWith('SELECT 1'))return {rows:[]};
    if(q.includes('FROM element e'))return {rows:[row]};
    throw Error('UNHANDLED_MOCK_QUERY '+q);
  }};const response={statusCode:200,status(s){this.statusCode=s;return this},json(j){this.body=j;return this}};
  const log=mock.method(console,'error',()=>{});
  try{await runWithDatabaseClient(client,()=>editElement({params:{id:row.id},query:{lang},body:{rattachement_sup:uuid(71)}},response));}finally{log.mock.restore();}
  assert.ok(calls.some(q=>q.startsWith('UPDATE element')),JSON.stringify({calls,body:response.body}));return response;
}
for(const lang of ['fr','mg',undefined,'xx'])test('GEN-005D-R3 P2 : erreur précise traduit en 409, langue '+lang,async()=>{
  const r=await hierarchyResponse(Object.assign(Error('TETIARANA_HIERARCHIE_ASSOCIEE: DETAIL_SQL_SIMULE'),{code:'P0001',detail:'CONFIDENTIEL_SIMULE'}),lang);
  assert.equal(r.statusCode,409);assert.equal(r.body.code,'TETIARANA_HIERARCHIE_ASSOCIEE');assert.equal(r.body.success,false);
  assert.ok(r.body.message.startsWith(lang==='mg'?'Efa mifandray':'Cet élément'));assert.doesNotMatch(r.body.message,/DETAIL_SQL|CONFIDENTIEL|P0001/);
});
for(const [code,message,status]of [['P0001','Autre règle PostgreSQL',500],['XX000','TETIARANA_HIERARCHIE_ASSOCIEE: autre erreur',500],['23503','Clé étrangère',400],['ELEMENT_DUPLICATE','Doublon',409]])test('GEN-005D-R3 P2 : traitement antérieur conservé '+code,async()=>{
  const r=await hierarchyResponse(Object.assign(Error(message),{code}),'mg');assert.equal(r.statusCode,status);
  if(code==='ELEMENT_DUPLICATE')assert.equal(r.body.code,code);else assert.notEqual(r.body.code,'TETIARANA_HIERARCHIE_ASSOCIEE');
});
test('GEN-005D-R3 P2 : modification normale reste une réussite',async()=>{const r=await hierarchyResponse(null,'fr');assert.equal(r.statusCode,200);assert.equal(r.body.success,true);});
