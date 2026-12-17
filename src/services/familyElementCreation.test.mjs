import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import pg from 'pg';
import { runWithDatabaseClient } from '../config/db.js';
import { validerDemandeInscription, refuserDemandeInscription, createDemandeInscription } from './demandeInscription.service.js';
import { createIntegratedFamilyService, familyCreationError } from './familyElementCreation.service.js';
import { validerDemandeInscriptionController } from '../controllers/demandeInscription.controller.js';
import { createTetiaranaRepository } from './tetiarana.repository.js';
import { createPersonneComplete } from './personneComplete.service.js';

// Every query below is interpreted by a fixture; no real connection is permitted.
mock.method(net.Socket.prototype,'connect',()=>{throw Error('NETWORK_FORBIDDEN')});
mock.method(tls,'connect',()=>{throw Error('NETWORK_FORBIDDEN')});
mock.method(pg.Pool.prototype,'connect',()=>{throw Error('DATABASE_FORBIDDEN')});
mock.method(pg.Pool.prototype,'query',()=>{throw Error('DATABASE_FORBIDDEN')});
mock.method(globalThis,'fetch',()=>{throw Error('NETWORK_FORBIDDEN')});
const uuid=n=>`20000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const actor=role=>({compte:{id:uuid(1),role}});
const levels=()=>Object.fromEntries(['razambe','taranaka','sampana'].map((type,i)=>[type,{id:null,nom_propose:`Famille ${i}`} ]));
function fixture(origin=levels()) {
 let state={people:[],elements:[],associations:[],relations:[],events:[],operations:[],serial:100,
  demande:{id:uuid(10),reference:'PIT-2026-ABCDEFGH',id_personne:null,email:null,telephone:null,code_statut_demande:'EN_ATTENTE',donnees:{personne:{nom:'Demandeur',prenom:'Élie',id_statut:uuid(21),id_element:null},contact:null,activites:[],competences:[],centres_interet:[],confidentialite:{},origine_declaree:origin}}};
 let before;const calls=[];let fail='';
 const types=['RAZAMBE','TARANAKA','SAMPANA'].map((code,i)=>({id:uuid(30+i),code}));
 const relationTypes=[{id:uuid(40),code:'PARENT',id_inverse_defaut:uuid(41)},{id:uuid(41),code:'ENFANT',id_inverse_defaut:uuid(40)}];
 const result=rows=>({rows,rowCount:rows.length});
 const findElement=id=>{const e=state.elements.find(e=>e.id===id);return e?{...e,parent_id:e.rattachement_sup,personne_id:state.associations.find(a=>a.element_id===id)?.personne_id??null,type:types.find(t=>t.id===e.id_type_element)?.code,type_code:types.find(t=>t.id===e.id_type_element)?.code,code_type_element:types.find(t=>t.id===e.id_type_element)?.code}:null};
 const client={async query(sql,p=[]){const q=sql.replace(/\s+/g,' ').trim();calls.push(q);
  if(q===fail)throw Error('Injected transaction failure');
  if(q==='BEGIN'){assert.equal(before,undefined,'no nested BEGIN');before=structuredClone(state);return result([])}
  if(q==='ROLLBACK'){state=before;before=undefined;return result([])}
  if(q==='COMMIT'){before=undefined;return result([])}
  if(/^(SET LOCAL|LOCK TABLE|SELECT pg_advisory_xact_lock)/.test(q))return result([]);
  if(q.includes('pg_try_advisory_xact_lock'))return result([{locked:true}]);
  if(q.includes('to_regclass'))return result([{present:null}]);
  if(q.includes('FROM tetiarana_confidentialite WHERE')||q.includes('/* GEN009R_MATCH */'))return result([]);
  if(q.includes('FOR UPDATE OF di'))return result([structuredClone(state.demande)]);
  if(q.startsWith('SELECT id, code FROM role'))return result([{id:uuid(20),code:p[0]}]);
  if(q.includes('FROM statut_demande_inscription'))return result([{id:uuid(22),code:p[0]}]);
  if(q.includes('FROM statut WHERE'))return result([{id:uuid(21),code:'VIVANT'}]);
  if(q.startsWith('SELECT id FROM type_element WHERE code'))return result(types.filter(t=>t.code===p[0]));
  if(q.startsWith('SELECT id, code FROM type_element WHERE id'))return result(types.filter(t=>t.id===p[0]));
  if(q.includes('LOWER(BTRIM(e.nom))')&&q.includes('te.code = $1'))return result(state.elements.map(e=>findElement(e.id)).filter(e=>e.type===p[0]&&e.rattachement_sup===p[1]&&e.nom.toLowerCase()===p[2].toLowerCase()));
  if(q.startsWith('SELECT 1 FROM element'))return result(state.elements.filter(e=>e.id_type_element===p[0]&&e.nom.toLowerCase()===p[1].toLowerCase()&&e.rattachement_sup===p[2]));
  if(q.includes('FROM element')&&q.includes('WHERE e.id = $1')||q.includes('FROM element')&&q.includes('WHERE e.id=$1')){const e=findElement(p[0]);return result(e?[{...e,libelle_type_element:e.type}]:[])}
  if(q.startsWith('INSERT INTO element')){const e={id:uuid(++state.serial),id_type_element:p[0],nom:p[1],rattachement_sup:p[6]};state.elements.push(e);return result([e])}
  if(q.startsWith('SELECT id FROM element WHERE id'))return result(state.elements.filter(e=>e.id===p[0]));
  if(q.startsWith('WITH RECURSIVE component'))return result(p[0].map(id=>({id})));
  if(q.startsWith('SELECT id FROM personne WHERE id = ANY'))return result(state.people.filter(person=>p[0].includes(person.id)));
  if(q.startsWith('SELECT id, code, id_inverse_defaut FROM type_relation WHERE code = ANY'))return result([...relationTypes,{id:uuid(42),code:'CONJOINT',id_inverse_defaut:uuid(42)},{id:uuid(43),code:'FRATRIE',id_inverse_defaut:uuid(43)}]);
  if(q.includes('WHERE tr.code = ANY($1::text[])'))return result([]);
  if(q.startsWith('INSERT INTO personne (')){const person={id:uuid(++state.serial),nom:p[0],prenom:p[1]??null,id_element:p[14],id_statut:p[5]??null};state.people.push(person);return result([person])}
  if(q.includes('FROM v_personne_langue'))return result(state.people.filter(person=>person.id===p[0]));
  if(q.includes('LEFT JOIN confidentialite_personne'))return result([]);
  if(q.startsWith('SELECT id, nom, prenom, id_element FROM personne'))return result(state.people.filter(person=>person.id===p[0]));
  if(q.startsWith('UPDATE personne SET id_element')){state.people.find(person=>person.id===p[0]).id_element=p[1];return result([])}
  if(q.startsWith('SELECT element_id FROM tetiarana_association'))return result(state.associations.filter(a=>a.personne_id===p[0]));
  if(q.startsWith('INSERT INTO tetiarana_association')){if(fail==='association')throw Error('Injected association failure');state.associations.push({element_id:p[0],personne_id:p[1],origine:p[2],operation_id:p[3]});return result([])}
  if(q.startsWith('SELECT acteur_id, action, empreinte, resultat FROM tetiarana_operation'))return result(state.operations.filter(o=>o.id===p[0]));
  if(q.startsWith('INSERT INTO tetiarana_operation')){state.operations.push({id:p[0],acteur_id:p[1],action:p[2],empreinte:p[3],resultat:JSON.parse(p[4])});return result([])}
  if(q.startsWith('INSERT INTO tetiarana_historique')){state.events.push({operation_id:p[0],acteur_id:p[1],action:p[2],element_id:p[3],apres:JSON.parse(p[5])});return result([])}
  if(q.includes('SELECT DISTINCT')&&q.includes('AS parent'))return result(state.relations.filter(r=>r.code==='ENFANT').map(r=>({parent:r.source,child:r.cible})));
  if(q.startsWith('SELECT r.id,')&&q.includes('relation_personne r'))return result(state.relations.filter(r=>(r.source===p[0]&&r.cible===p[1])||(r.source===p[1]&&r.cible===p[0])));
  if(q.startsWith('SELECT id, code, id_inverse_defaut FROM type_relation'))return result(relationTypes);
  if(q.startsWith('INSERT INTO relation_personne ')){const pair=[{id:uuid(++state.serial),source:p[0],cible:p[1],code:'PARENT',id_personne_source:p[0]},{id:uuid(++state.serial),source:p[1],cible:p[0],code:'ENFANT',id_personne_source:p[1]}];state.relations.push(...pair);return result(pair)}
  if(q.startsWith('INSERT INTO tetiarana_relation_generee')||q.startsWith('INSERT INTO tetiarana_justification'))return result([]);
  if(q.startsWith('UPDATE demande_inscription')){Object.assign(state.demande,{id_personne:p[0],code_statut_demande:'TRAITEE'});return result([{id:state.demande.id,reference:state.demande.reference,id_personne:p[0],date_traitement:'2026-12-01',commentaire_admin:p[4]}])}
  throw Error('Unmapped fixture query: '+q);
 }};
 return {client,calls,types,get state(){return state},set fail(value){fail=value},run:work=>runWithDatabaseClient(client,work)};
}
function response(){return{statusCode:200,status(n){this.statusCode=n;return this},json(value){this.body=value;return this}}}

test('03B INSCRIPTION : validation ADMIN/PASTEUR/BUREAU, trois niveaux, un seul BEGIN/COMMIT et acteur réel',async()=>{
 for(const role of ['ADMIN','PASTEUR','BUREAU_ZANAKA_AMPIELEZANA']){
  const f=fixture(),who=actor(role);
  const out=await f.run(()=>validerDemandeInscription(uuid(10),{},who.compte.id,who));
  assert.equal(out.statut,'VALIDEE');assert.equal(f.state.elements.length,3);assert.equal(f.state.people.length,4);assert.equal(f.state.associations.length,3);assert.equal(f.state.relations.length,0);
  assert.equal(f.state.demande.id_personne,out.id_personne);assert.equal(out.id_personne,f.state.people[0].id);
  assert(f.state.events.every(e=>e.acteur_id===who.compte.id));assert.equal(f.state.operations.length,1);
  assert(f.state.people.slice(1).every(p=>p.prenom===null&&p.id_statut===null));
  assert.equal(f.calls.filter(q=>q==='BEGIN').length,1);assert.equal(f.calls.filter(q=>q==='COMMIT').length,1);
  assert(!f.calls.some(q=>/INSERT INTO compte_membre|security_pin/i.test(q)));
  await assert.rejects(f.run(()=>validerDemandeInscription(uuid(10),{},who.compte.id,who)),{code:'DEMANDE_NOT_PENDING'});
 }
});
test('03B INSCRIPTION : représentant explicite sur chacun des niveaux, confirmation obligatoire et UUID unique',async()=>{
 for(const level of ['razambe','taranaka','sampana']){
  const origin=levels();origin[level].representant_demandeur=true;
  const f=fixture(origin),who=actor('ADMIN');
  await assert.rejects(f.run(()=>validerDemandeInscription(uuid(10),{},uuid(1),who)),{code:'ORIGINE_REPRESENTANT_CONFIRMATION'});
  assert.equal(f.state.people.length,0);
  const out=await f.run(()=>validerDemandeInscription(uuid(10),{representant_confirme:true},uuid(1),who));
  assert.equal(f.state.people.length,3);assert.equal(f.state.associations[['razambe','taranaka','sampana'].indexOf(level)].personne_id,out.id_personne);
 }
});
test('03B INSCRIPTION : ancien parent réutilisé, sans régularisation, nouveau représentant confirmé sans filiation supposée',async()=>{
 const origin=levels(),f=fixture(origin);origin.razambe={id:uuid(80),nom_propose:null};origin.sampana={id:null,nom_propose:null};
 f.state.elements.push({id:uuid(80),id_type_element:f.types[0].id,nom:'Ancien',rattachement_sup:null});
 await f.run(()=>validerDemandeInscription(uuid(10),{},uuid(1),actor('ADMIN')));
 assert.equal(f.state.associations.length,1);assert.equal(f.state.people.length,2);assert.equal(f.state.relations.length,0);
 assert.equal(f.state.associations[0].element_id,f.state.elements[1].id);assert(!f.state.events.some(e=>e.action==='FILIATION_DIFFEREE'));assert(!f.calls.some(q=>q.startsWith('INSERT INTO relation_personne ')));
});
test('03B INSCRIPTION : proposition devenue existante, ambiguïté et échec tardif annulent tout',async()=>{
 for(const scenario of ['existant','ambigu','association','finalisation']){
  const origin={razambe:{id:null,nom_propose:'Identique',...(scenario==='existant'?{representant_demandeur:true}:{})},taranaka:{id:null,nom_propose:null},sampana:{id:null,nom_propose:null}},f=fixture(origin);
  if(['existant','ambigu'].includes(scenario))f.state.elements.push({id:uuid(80),id_type_element:f.types[0].id,nom:'Identique',rattachement_sup:null});
  if(scenario==='ambigu')f.state.elements.push({...f.state.elements[0],id:uuid(81)});
  const before=structuredClone(f.state);
  if(scenario==='association')f.fail='association';
  if(scenario==='finalisation')f.fail='SELECT id, code FROM statut_demande_inscription WHERE code = $1';
  await assert.rejects(f.run(()=>validerDemandeInscription(uuid(10),{representant_confirme:true},uuid(1),actor('ADMIN'))),e=>scenario==='existant'?e.code==='ORIGINE_REPRESENTANT_EXISTANT':scenario==='ambigu'?e.code==='ORIGINE_DECLARATION_AMBIGUOUS':/Injected/.test(e.message));
  assert.deepEqual(f.state,before);assert.equal(f.calls.at(-1),'ROLLBACK');assert(!f.calls.includes('COMMIT'));
 }
});
test('03B INSCRIPTION : refus ne crée rien, attribution de rôle reste ADMIN uniquement',async()=>{
 const f=fixture();await f.run(()=>refuserDemandeInscription(uuid(10),{},uuid(1)));
 assert.equal(f.state.people.length,0);assert.equal(f.state.elements.length,0);assert.equal(f.state.associations.length,0);
 for(const role of ['PASTEUR','BUREAU_ZANAKA_AMPIELEZANA']){
  const res=response();await validerDemandeInscriptionController({params:{id:uuid(10)},body:{role:'ADMIN'},auth:actor(role)},res);assert.equal(res.statusCode,403);
 }
});
test('03B normalisation publique : plusieurs représentants ou représentant sur ancien élément refusés avant toute I/O',async()=>{
 for(const origin of [{...levels(),razambe:{id:uuid(80),representant_demandeur:true}},Object.fromEntries(Object.entries(levels()).map(([k,v])=>[k,{...v,representant_demandeur:true}]))]){
  await assert.rejects(createDemandeInscription({email:'fixture@example.invalid',donnees:{personne:{nom:'Test'},photo_temporaire:'demandes-inscription/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp',origine_declaree:origin}}),{code:'ORIGINE_DECLARATION_INVALID'});
 }
});
test('03B PERSONNES : service réel sur interpréteur SQL, commande répétée et erreur non sensible',async()=>{
 const f=fixture(),service=createIntegratedFamilyService({repository:createTetiaranaRepository()});
 const input={operation_id:uuid(90),element:{type:'RAZAMBE',nom:'Famille',parent_id:null}};
 const a=await f.run(()=>service(actor('MEMBRE'),input));
 const b=await f.run(()=>service(actor('MEMBRE'),input));
 assert.deepEqual(a,b);assert.equal(f.state.elements.length,1);assert.equal(f.state.people.length,1);assert.equal(f.state.associations.length,1);
 const res=response();familyCreationError(Object.assign(Error('SQL private detail'),{code:'23505'}),res);
 assert.equal(res.statusCode,503);assert(!JSON.stringify(res.body).includes('SQL private'));
});
test('03B PERSONNES fiche initiale représentante : un UUID dans agrégat complet, reprise idempotente et rollback',async()=>{
 const payload={personne:{nom:'Ma fiche',prenom:'Élie'},element_represente:{operation_id:uuid(95),element:{type:'RAZAMBE',nom:'Autre libellé',parent_id:null}}};
 const f=fixture();const a=await f.run(()=>createPersonneComplete(payload,'fr',actor('MEMBRE')));
 assert.equal(f.state.people.length,1);assert.equal(f.state.elements.length,1);assert.equal(f.state.associations[0].personne_id,a.id_personne);
 assert.equal(a.personne_id,a.id_personne);assert.equal(f.state.people[0].id_element,a.element_id);assert.equal(f.calls.filter(q=>q==='BEGIN').length,1);
 const b=await f.run(()=>createPersonneComplete(payload,'fr',actor('MEMBRE')));assert.deepEqual(a,b);assert.equal(f.state.people.length,1);
 const failed=fixture();failed.fail='association';const before=structuredClone(failed.state);
 await assert.rejects(failed.run(()=>createPersonneComplete(payload,'fr',actor('MEMBRE'))),/Injected association/);assert.deepEqual(failed.state,before);
});
test('03B INSCRIPTION : nom proposé devenu ancien réutilisé sans représentant inventé',async()=>{
 const origin={razambe:{id:null,nom_propose:'Ancien'},taranaka:{id:null,nom_propose:null},sampana:{id:null,nom_propose:null}},f=fixture(origin);
 f.state.elements.push({id:uuid(80),id_type_element:f.types[0].id,nom:'Ancien',rattachement_sup:null});
 await f.run(()=>validerDemandeInscription(uuid(10),{},uuid(1),actor('ADMIN')));
 assert.equal(f.state.elements.length,1);assert.equal(f.state.people.length,1);assert.equal(f.state.associations.length,0);assert.equal(f.state.operations.length,0);
});
test('03B INSCRIPTION : dépôt public conserve la déclaration, sans création familiale ni personne',async()=>{
 const path='demandes-inscription/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp',saved={};
 for(const key of ['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','INSCRIPTION_TRACKING_SECRET'])saved[key]=process.env[key];
 process.env.SUPABASE_URL='https://registration-fixture.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='fixture-only';process.env.INSCRIPTION_TRACKING_SECRET='fixture-inscription-secret-32-characters-minimum';
 const storage=mock.method(globalThis,'fetch',async target=>{assert.equal(String(target),`https://registration-fixture.invalid/storage/v1/object/photos_personne/${path}`);return new Response(new Uint8Array([1,2,3]))});
 const calls=[];let stored;const client={async query(sql,p=[]){const q=sql.replace(/\s+/g,' ').trim();calls.push(q);
  if(q.includes('FROM statut_demande_inscription'))return{rows:[{id:uuid(22),code:'EN_ATTENTE'}]};
  if(q.startsWith('INSERT INTO demande_inscription')){stored=p[5];return{rows:[{id:uuid(10),reference:p[3],date_demande:'2026-12-01'}]}};
  assert(/^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)/.test(q)||q.includes('FROM demande_inscription')||q.startsWith('INSERT INTO public.inscription_code_suivi'),q);return{rows:[]};
 }};
 try{
  const origin=levels();origin.sampana.representant_demandeur=true;
  const result=await runWithDatabaseClient(client,()=>createDemandeInscription({email:'fiction@example.invalid',donnees:{personne:{nom:'Demandeur'},photo_temporaire:path,origine_declaree:origin}}));
  assert.equal(result.demande.statut,'EN_ATTENTE');assert.equal(stored.origine_declaree.sampana.representant_demandeur,true);
  assert(!calls.some(q=>/^INSERT INTO (element|personne |tetiarana_)/.test(q)));assert.equal(calls.at(-1),'COMMIT');
 }finally{storage.mock.restore();for(const[key,value]of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value}}
});
