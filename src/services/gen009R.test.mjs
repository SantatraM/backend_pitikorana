import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';import tls from 'node:tls';
import {readFile} from 'node:fs/promises';
import {publicFamilyReferences,registrationCandidates,resolveRegistrationChoice} from './registrationPrivacy.service.js';
import {createCommonGenealogy,searchGenealogyPeople} from './tetiaranaCommonTree.service.js';
import {addDemandeInscription} from '../controllers/demandeInscription.controller.js';
mock.method(net.Socket.prototype,'connect',()=>{throw Error('NETWORK_FORBIDDEN')});
mock.method(tls,'connect',()=>{throw Error('NETWORK_FORBIDDEN')});
mock.method(globalThis,'fetch',()=>{throw Error('NETWORK_FORBIDDEN')});
const u=n=>`90000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const auth=role=>({compte:{id:u(1),role},personne:{id:u(2)}});
const person=n=>({id:u(n),nom:'Fictif '+n,prenom:null});
test('inscription publique : identifiant personne refusé uniformément sans recherche nominative',async()=>{
 const outputs=[];for(const id of [u(2),u(999),'INCONNU']){const res={status(n){this.code=n;return this},json(body){outputs.push({status:this.code,body});return this}};await addDemandeInscription({body:{id_personne:id}},res)}
 assert.deepEqual(outputs[0],outputs[1]);assert.deepEqual(outputs[1],outputs[2]);assert.equal(outputs[0].status,400);assert.equal(outputs[0].body.code,'REGISTRATION_SELF_DECLARATION_REQUIRED');
});
test('référentiel public : seulement classement autorisé, aucun représentant ni lien généalogique',async()=>{
 let query;const data=await publicFamilyReferences({query:async sql=>{query=sql;return{rows:[{id:u(10),nom:'Classement fictif',type_id:u(20),type_code:'RAZAMBE',type_label:'Razambe',parent_id:null,personne_id:u(99),telephone:'PRIVE'}]}}});
 assert.deepEqual(Object.keys(data[0]).sort(),['id','id_type_element','nom','parent','type_element']);
 assert(!JSON.stringify(data).includes(u(99)));assert(!JSON.stringify(data).includes('PRIVE'));
 assert.match(query,/WITH RECURSIVE hidden/);assert.match(query,/NOT c.identite_visible OR NOT c.relations_visibles/);assert.match(query,/JOIN hidden/);
 await assert.rejects(()=>publicFamilyReferences({query:async()=>{throw Error('SCHEMA_UNAVAILABLE')}}),/SCHEMA_UNAVAILABLE/);
 await assert.rejects(()=>publicFamilyReferences({query:async()=>({rows:Array(1001).fill({})})}),{code:'REGISTRATION_REFERENCES_UNAVAILABLE'});
});
function matchFixture(role='ADMIN'){
 const calls=[];let list=[{...person(3),compte_existant:false}],iteration=0,race=false;
 const db={async query(sql,p){calls.push([sql,p]);if(sql.includes('FROM tetiarana_confidentialite'))return{rows:[]};if(sql.includes('GEN009R_MATCH')){iteration++;return{rows:race&&iteration>1?list.map(p=>({...p,compte_existant:true})):list}}if(sql.includes('FOR UPDATE'))return{rows:[{id:p[0]}]};throw Error('Unexpected query')}};
 return{db,calls,actor:auth(role),demande:{id_personne:null,donnees:{personne:{nom:'Fictif 3',prenom:null}}},set list(v){list=v},set race(v){race=v}};
}
test('rapprochement réservé aux décideurs existants, jamais au membre ou anonyme',async()=>{
 for(const role of ['ADMIN','PASTEUR','BUREAU_ZANAKA_AMPIELEZANA']){const f=matchFixture(role);assert.equal((await registrationCandidates(f.actor,f.demande.donnees.personne,f.db)).length,1)}
 for(const who of [null,auth('MEMBRE')]){const f=matchFixture();await assert.rejects(()=>registrationCandidates(who,f.demande.donnees.personne,f.db),{code:'REGISTRATION_REVIEW_FORBIDDEN'});assert.equal(f.calls.length,0)}
});
test('homonyme : pas de fusion implicite, confirmation explicite, création distincte motivée',async()=>{
 const f=matchFixture();await assert.rejects(()=>resolveRegistrationChoice(f.actor,f.demande,{},f.db),{code:'REGISTRATION_MATCH_REQUIRED'});
 await assert.rejects(()=>resolveRegistrationChoice(f.actor,f.demande,{personne_existante_id:u(3)},f.db),{code:'REGISTRATION_MATCH_CONFIRMATION'});
 assert.equal(await resolveRegistrationChoice(f.actor,f.demande,{personne_existante_id:u(3),identite_confirmee:true},f.db),u(3));
 assert(f.calls.some(([q])=>q.includes('FOR UPDATE')));
 assert.equal(await resolveRegistrationChoice(f.actor,f.demande,{creation_distincte_confirmee:true,commentaire_admin:'Homonyme distinct vérifié'},f.db),null);
 f.list=[];assert.equal(await resolveRegistrationChoice(f.actor,f.demande,{},f.db),null);
});
test('rapprochement : compte concurrent et association représentante refusés, anciennes demandes préservées',async()=>{
 const f=matchFixture();f.race=true;await assert.rejects(()=>resolveRegistrationChoice(f.actor,f.demande,{personne_existante_id:u(3),identite_confirmee:true},f.db),{code:'REGISTRATION_MATCH_INVALID'});
 const g=matchFixture();g.demande.donnees.origine_declaree={razambe:{representant_demandeur:true}};await assert.rejects(()=>resolveRegistrationChoice(g.actor,g.demande,{personne_existante_id:u(3),identite_confirmee:true},g.db),{code:'REGISTRATION_MATCH_REPRESENTATIVE'});
 assert.equal(await resolveRegistrationChoice(auth('ADMIN'),{id_personne:u(8)},{} ,{query(){throw Error('MUST_NOT_QUERY')}}),u(8));
});
test('arbre commun : trois modes réels indépendants du classement, frontière progressive conservée',async()=>{
 const calls=[];let hidden=false;const repo={transaction:work=>work(),reader:async()=>{},visible:async()=>!hidden,person:async id=>({...person(2),id}),familyTypes:async()=>[{personne_id:u(3),type:'SAMPANA'}],frontier:async(...args)=>{calls.push(args);return{children:[person(3)],spouses:[],expandable:[u(3)],next:u(3)}}};
 const tree=createCommonGenealogy({repository:repo,family:async()=>({parents:[person(3)],enfants:[person(4)],fratrie:[person(5)],conjoints:[person(6)]})});
 const near=await tree.tree(auth('MEMBRE'),u(2));assert.deepEqual(near.liens.map(l=>l.type),['PARENT','ENFANT','CONJOINT','FRATRIE']);assert.equal(near.personnes.length,5);assert.equal(calls.length,0);
 for(const [mode,type]of [['ASCENDANTS','PARENT'],['DESCENDANTS','ENFANT']]){const d=await tree.tree(auth('MEMBRE'),u(2),{mode,parent_id:u(2),limit:5});assert.equal(d.liens[0].type,type);assert.equal(d.personnes.find(p=>p.id===u(3)).type_familial,'SAMPANA');assert.deepEqual(d.continuation,{parent_id:u(2),apres:u(3)});assert.equal(calls.at(-1).at(-1),mode)}
 await assert.rejects(()=>tree.tree(auth('MEMBRE'),u(2),{mode:'RAZAMBE'}),{code:'TETIARANA_INVALID'});hidden=true;await assert.rejects(()=>tree.tree(auth('MEMBRE'),u(2)),{code:'TETIARANA_NOT_FOUND'});
 await assert.rejects(()=>tree.tree(null,u(2)),{code:'TETIARANA_AUTH'});assert.deepEqual(await searchGenealogyPeople(auth('MEMBRE'),{q:'a'}),{items:[],limite_atteinte:false});
 hidden=false;const large=createCommonGenealogy({repository:repo,family:async()=>({enfants:Array.from({length:201},(_,i)=>person(i+20))})});await assert.rejects(()=>large.tree(auth('MEMBRE'),u(2)),{code:'TETIARANA_VOLUME'});
});
test('SQL44 : garde stricte issue de GEN009A, corps final SQL43, aucun rejeu ou effacement',async()=>{
 const sql=await readFile(new URL('../../database/44_tetiarana_regularisation_sql43.sql',import.meta.url),'utf8'),original=await readFile(new URL('../../database/43_tetiarana_confidentialite_corrections.sql',import.meta.url),'utf8');
 const body=s=>s.match(/CREATE OR REPLACE FUNCTION (?:public\.)?tetiarana_proteger_hierarchie\(\)[\s\S]*?AS (\$\w*\$)([\s\S]*?)\1/i)?.[2]?.replaceAll('\r\n','\n');
 assert(body(sql));assert.equal(body(sql),body(original));assert.match(sql,/BEGIN;/);assert.match(sql,/COMMIT;/);assert(!/IF NOT EXISTS/i.test(sql));
 for(const fingerprint of ['a502df7903dd471aa0ffe181ee3168cd','98df4583abbf78b8ca4a062cfa360208'])assert.equal(sql.split(fingerprint).length-1,2);
 assert.match(sql,/BEFORE UPDATE OR DELETE ON tetiarana_correction_evenement/);assert.match(sql,/BEFORE UPDATE OR DELETE ON tetiarana_confidentialite_historique/);
 assert(!/DROP (TABLE|COLUMN)|DELETE FROM|UPDATE relation_personne|INSERT INTO relation_personne/i.test(sql));assert.match(sql,/lu_at/);assert.match(sql,/SQL44_EXISTING_PERMISSIONS_DIVERGENT/);
});
