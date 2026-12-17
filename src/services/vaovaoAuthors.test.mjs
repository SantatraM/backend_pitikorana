import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { vaovaoAuthor, withVaovaoAuthor } from './vaovaoAuthors.js';
const OWNER='10000000-0000-4000-8000-000000000001',OTHER='10000000-0000-4000-8000-000000000002',ID='20000000-0000-4000-8000-000000000001';
const auth={compte:{id:OWNER,role:'MEMBRE'}},admin={compte:{id:OTHER,role:'ADMIN'}};
let calls=[], handler;
mock.module('../config/db.js',{defaultExport:{async query(sql,params=[]){calls.push({sql,params});return {rows:await handler(sql,params)}},async transaction(work){return work()}}});
mock.module('./storage.service.js',{namedExports:{getStorageBucketInfo(){assert.fail('remote storage')},uploadStorageObject(){assert.fail('remote storage')},downloadStorageObject(){assert.fail('remote storage')}}});
const core=await import('./vaovao.service.js'),pub=await import('./vaovaoPublications.service.js'),queue=await import('./vaovaoAdmin.service.js'),feature=await import('./vaovaoEngagement.service.js');

test('author DTO allows only original creator names and neutral missing profiles',()=>{
 assert.deepEqual(vaovaoAuthor({nom:'Récupération',prenom:'Zoé',email:'hidden',telephone:'hidden',id:'hidden'}),{nom:'Récupération',prenom:'Zoé'});
 for(const value of [null,undefined,{}, {nom:' ',prenom:null}])assert.equal(vaovaoAuthor(value),null);
 assert.deepEqual(vaovaoAuthor({nom:null,prenom:'Koto'}),{nom:null,prenom:'Koto'});
 assert.deepEqual(withVaovaoAuthor({id:ID,titre:'Original',auteur:null}),{id:ID,titre:'Original',auteur:null});
});

test('all four paginated lists enrich a page in one existing query without per-author lookups',async()=>{
 const author={nom:'Créateur',prenom:'Fictif',email:'PRIVATE_EMAIL',id:'PRIVATE_PERSON_ID'};
 const rows=[{id:'first',statut:'PUBLIE',auteur:author},{id:'second',statut:'PUBLIE',auteur:author},{id:'third',statut:'PUBLIE',auteur:{nom:'Razanandrianina'.repeat(5),prenom:'Zoé'}},{id:'fourth',statut:'PUBLIE',auteur:null}];
 const cases=[['publications',()=>pub.listVaovaoPublications({},auth)],['archives',()=>pub.listVaovaoPublications({},auth,true)],['mine',()=>core.getMyVaovaoArticles({},auth)],['pending',()=>queue.getPendingVaovaoArticles({},admin)],['featured',()=>feature.getVaovaoFeatured({},auth)]];
 for(const [name,work] of cases){
  calls=[];handler=async sql=>{
   if(sql.startsWith('SET TRANSACTION'))return [];
   if(sql.includes('SELECT count')){assert(!sql.includes('vaovao_auteur_personne'));return [{total:4}]}
   assert.match(sql,/LEFT JOIN public.compte_membre vaovao_auteur_compte ON vaovao_auteur_compte.id = [a-z_.]+id_compte_auteur/);
   assert.match(sql,/LEFT JOIN public.personne vaovao_auteur_personne ON vaovao_auteur_personne.id = vaovao_auteur_compte.id_personne/);
   assert(sql.includes("jsonb_build_object('nom', vaovao_auteur_personne.nom, 'prenom', vaovao_auteur_personne.prenom)"));
   assert(!/WHERE vaovao_auteur_personne/.test(sql));assert(!sql.includes('vaovao_auteur_personne.*'));
   assert(!/vaovao_auteur_compte.id = [a-z_.]+id_compte_(gestionnaire|acteur|validateur)/.test(sql));
   return structuredClone(rows);
  };
  const result=await work();assert.equal(calls.length,3,name);assert.deepEqual(result.articles.map(row=>row.id),rows.map(row=>row.id));
  assert.equal(new Set(result.articles.map(row=>row.id)).size,4);assert.equal(result.pagination.total,4);assert.equal(result.pagination.total_pages,1);
  assert.deepEqual(result.articles[0].auteur,{nom:'Créateur',prenom:'Fictif'});assert.deepEqual(result.articles[0].auteur,result.articles[1].auteur);
  assert.equal(result.articles[3].auteur,null);assert(!JSON.stringify(result).includes('PRIVATE_'));
 }
});

test('detail reads join the creator while preserving the article lock and exact submission',async()=>{
 for(const mode of ['own','submitted','publication','archive','admin']){
  calls=[];
  const row={id:ID,id_compte_auteur:OWNER,id_compte_validateur:OTHER,statut:mode==='own'?'BROUILLON':mode==='archive'?'ARCHIVE':'PUBLIE',revision:7,numero_derniere_soumission:2,date_suppression:null,titre:'WORKING_COPY',auteur:{nom:'Auteur',prenom:'Distinct du validateur',email:'PRIVATE_EMAIL'}};
  handler=async(sql,params)=>{
   if(sql.includes('FROM (SELECT * FROM public.vaovao_article')){
    assert.deepEqual(params,[ID]);assert.match(sql,/WHERE id = \$1 FOR SHARE\) article/);assert.match(sql,/vaovao_auteur_compte.id = article.id_compte_auteur/);return [row];
   }
   if(sql.includes('FROM public.vaovao_soumission WHERE')){assert.deepEqual(params,[ID,2]);return [{titre:'APPROVED_SNAPSHOT',resume:'Texte',contenu:{version:1,blocs:[]}}]}
   if(sql.includes('FROM public.vaovao_soumission_media')){assert.deepEqual(params,[ID,2]);return []}
   if(sql.includes('FROM public.vaovao_media'))return [];
   if(sql.includes('SELECT c.code'))return [{code:'CATEGORY',libelle:'Category'}];
   assert.fail('Unexpected query '+sql);
  };
  const result=mode==='publication'||mode==='archive'?await pub.getVaovaoPublication(ID,'fr',admin):mode==='submitted'?await core.getVaovaoSubmission(ID,'2',admin):mode==='admin'?await queue.getAdministrativeVaovaoSubmission(ID,'2',admin):await core.getVaovaoArticle(ID,auth);
  assert.equal(calls.length,mode==='own'?2:mode==='publication'||mode==='archive'?4:3);
  assert.deepEqual(result.auteur,{nom:'Auteur',prenom:'Distinct du validateur'});assert.equal(result.id_compte_auteur,OWNER);assert(!JSON.stringify(result).includes('PRIVATE_EMAIL'));
  assert.equal(result.source,mode==='own'?'COPIE_TRAVAIL':'SOUMISSION');assert.equal(result.numero_soumission,mode==='own'?null:2);
  if(mode!=='own')assert.equal(result.titre,'APPROVED_SNAPSHOT');
 }
});

test('missing creator profile keeps detail and mutation callers retain the original lock query',async()=>{
 calls=[];handler=async sql=>sql.includes('FROM (SELECT *')?[{id:ID,id_compte_auteur:OWNER,statut:'BROUILLON',revision:1,numero_derniere_soumission:null,auteur:null}]:[];
 assert.equal((await core.getVaovaoArticle(ID,auth)).auteur,null);
 calls=[];handler=async()=>[];await core.lockedArticle(ID,'UPDATE');assert.equal(calls[0].sql,'SELECT * FROM public.vaovao_article WHERE id = $1 FOR UPDATE');assert.equal(calls.length,1);
});

test('authentication and article visibility remain enforced before returning author metadata',async()=>{
 calls=[];handler=async()=>{assert.fail('Unauthenticated SQL')};await assert.rejects(pub.listVaovaoPublications({},null),{code:'AUTH_REQUIRED'});assert.equal(calls.length,0);
 handler=async()=>[{id:ID,id_compte_auteur:OWNER,statut:'BROUILLON',date_suppression:null,numero_derniere_soumission:null,auteur:{nom:'PRIVATE_AUTHOR',prenom:'Hidden'}}];
 await assert.rejects(core.getVaovaoArticle(ID,{compte:{id:OTHER,role:'MEMBRE'}}),{code:'VAOVAO_NOT_FOUND'});assert.equal(calls.length,1);
});
