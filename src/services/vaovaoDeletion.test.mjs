import assert from 'node:assert/strict';
import {test,mock,after} from 'node:test';
const ID='20000000-0000-4000-8000-000000000001',OWNER='10000000-0000-4000-8000-000000000001',OTHER='10000000-0000-4000-8000-000000000002';
const states=['BROUILLON','EN_ATTENTE','A_CORRIGER','REFUSE','PUBLIE','ARCHIVE'];
const profiles=[['auteur',OWNER,'MEMBRE'],['autre',OTHER,'MEMBRE'],['admin_auteur',OWNER,'ADMIN'],['admin',OTHER,'ADMIN'],['pasteur_auteur',OWNER,'PASTEUR'],['pasteur',OTHER,'PASTEUR'],['bureau',OTHER,'BUREAU_ZANAKA_AMPIELEZANA'],['bureau_auteur',OWNER,'BUREAU_ZANAKA_AMPIELEZANA']];
let row,history,deps,sql,pins,active,config,baseline;
function reset(statut='BROUILLON',opts={}){row={id:ID,id_compte_auteur:OWNER,statut,revision:3,date_suppression:null,numero_derniere_soumission:statut==='BROUILLON'?null:1};history=[];deps={medias:['m'],commentaires:['c'],instantanes:['s'],misesEnAvant:['p']};sql=[];pins=[];active=false;config=opts;baseline=structuredClone({row,history,deps});}
function unchanged(){assert.deepEqual({row,history,deps},baseline);assert.equal(sql.filter(x=>x.kind==='UPDATE'||x.kind==='INSERT').length,0);}
const db={async query(text,args=[]){
 const kind=text.split(/\s/)[0];sql.push({kind,args});
 assert.ok(!/^DELETE\b/.test(text));
 if(config.list){
  if(/^SET TRANSACTION/.test(text))return {rows:[]};
  if(/SELECT count/.test(text))return {rows:[{total:states.length}]};
  if(/SELECT a.id, a.statut/.test(text))return {rows:states.map(statut=>({...row,statut}))};
 }
 if(/^SELECT \* FROM public.vaovao_article/.test(text)){
  if(/FOR UPDATE$/.test(text)&&config.concurrent){row={...row,...config.concurrent};}
  return {rows:config.absent?[]:[structuredClone(row)]};
 }
 if(/^UPDATE public.vaovao_article SET/.test(text)){
  assert.ok(active);assert.equal(args[2],row.revision);assert.match(text,/WHERE id = \$1 AND revision = \$3/);
  row={...row,revision:row.revision+1,date_suppression:'2026-11-25T00:00:00.123456Z',id_compte_suppression:args[1]};return {rows:config.casFailure?[]:[{id:ID}]};
 }
 if(/^INSERT INTO public.vaovao_historique/.test(text)){
  assert.match(text,/'SUPPRESSION'/);assert.match(text,/statut, statut, date_modification/);
  if(config.historyFailure)throw Object.assign(Error('journal simulé'),{code:'23514'});
  history.push({action:'SUPPRESSION',revision:row.revision,statut:row.statut});return {rows:[]};
 }
 if(/FROM public.vaovao_soumission WHERE/.test(text))return {rows:[{titre:'Instantané',contenu:{version:1,blocs:[]}}]};
 if(/FROM public.vaovao_media|FROM public.vaovao_soumission_media/.test(text))return {rows:[]};
 throw Error('SQL inattendu');
},async transaction(work){assert.equal(active,false);const before=structuredClone({row,history,deps});active=true;sql.push({kind:'BEGIN'});try{const v=await work();sql.push({kind:'COMMIT'});return v;}catch(e){({row,history,deps}=before);sql.push({kind:'ROLLBACK'});throw e;}finally{active=false;}}};
mock.module('../config/db.js',{defaultExport:db});
mock.module('./securityPin.service.js',{namedExports:{async verifyPersonalPin({actor,pin,context}){
 assert.equal(active,false,'PIN must commit outside the business transaction');assert.equal(context.action,'SUPPRESSION');assert.equal(context.id_article,ID);assert.equal(context.revision,3);assert.equal(Object.hasOwn(context,'pin'),false);pins.push({actor:actor.id,action:context.action});
 if(pin==='123456')return true;
 const code=pin==='222222'?'SEC_PIN_LOCKED':pin==='333333'?'SERVICE_FAILURE':'SEC_PIN_DENIED';throw Object.assign(Error('PIN fictif refusé'),{code});
}}});
const service=await import('./vaovao.service.js');
const {vaovaoDeletionPermission}=await import('./vaovaoDeletion.policy.js');
for(const status of states)for(const [name,id,role]of profiles)test(`suppression ${status} ${name}`,async()=>{
 reset(status);const manager=['ADMIN','PASTEUR'].includes(role),owner=id===OWNER;
 const allowed=status==='BROUILLON'?owner:status==='ARCHIVE'?false:manager||owner&&status!=='EN_ATTENTE';
 const pinRequired=allowed&&manager&&status!=='BROUILLON';
 assert.deepEqual(vaovaoDeletionPermission(row,{id,manager}),{supprimer:allowed,supprimer_pin_requis:pinRequired});
 const auth={compte:{id,role}},action=()=>service.deleteVaovaoArticle(ID,{revision:3,...(pinRequired?{pin:'123456'}:{})},auth);
 if(!allowed){await assert.rejects(action,{code:!owner&&(!manager||status==='BROUILLON')?'VAOVAO_NOT_FOUND':'VAOVAO_FORBIDDEN'});unchanged();assert.equal(pins.length,0);return;}
 await action();assert.equal(row.revision,4);assert.equal(row.statut,status);assert.ok(row.date_suppression);assert.equal(history.length,1);assert.deepEqual(deps,baseline.deps);assert.equal(pins.length,pinRequired?1:0);assert.equal(sql.at(-1).kind,'COMMIT');
 const sealed=structuredClone({row,history,deps}),pinCount=pins.length;
 await service.deleteVaovaoArticle(ID,{revision:3},auth);assert.deepEqual({row,history,deps},sealed);assert.equal(pins.length,pinCount,'idempotent retries do not consume PIN attempts');
 assert.equal(JSON.stringify(sql).includes('123456'),false);
});
for(const role of ['ADMIN','PASTEUR'])for(const status of ['EN_ATTENTE','A_CORRIGER','REFUSE','PUBLIE'])for(const [name,pin,code]of [['absent',undefined,'VAOVAO_PIN_REQUIRED'],['vide','','VAOVAO_PIN_REQUIRED'],['format','abc','VAOVAO_PIN_FORMAT_INVALID'],['incorrect','111111','VAOVAO_PIN_INVALID'],['verrouille','222222','VAOVAO_PIN_RATE_LIMITED'],['indisponible','333333','VAOVAO_PIN_UNAVAILABLE']])test(`PIN ${role} ${status} ${name}`,async()=>{
 reset(status);await assert.rejects(service.deleteVaovaoArticle(ID,{revision:3,pin},{compte:{id:OTHER,role}}),{code});unchanged();assert.equal(sql.some(x=>x.kind==='BEGIN'),false);
});
for(const role of ['MEMBRE','ADMIN','PASTEUR'])test(`conflit avant PIN ${role}`,async()=>{reset('PUBLIE');await assert.rejects(service.deleteVaovaoArticle(ID,{revision:2,pin:'123456'},{compte:{id:OWNER,role}}),{code:'VAOVAO_REVISION_CONFLICT'});unchanged();assert.equal(pins.length,0);});
for(const status of states)for(const [name,id,role]of profiles)test(`actions du détail ${status} ${name}`,async()=>{
 reset(status);const manager=['ADMIN','PASTEUR'].includes(role),canRead=id===OWNER||['PUBLIE','ARCHIVE'].includes(status)||manager&&status!=='BROUILLON';
 const action=()=>service.getVaovaoArticle(ID,{compte:{id,role}});
 if(!canRead)await assert.rejects(action,{code:'VAOVAO_NOT_FOUND'});else{const detail=await action();assert.equal(detail.actions.supprimer,vaovaoDeletionPermission(row,{id,manager}).supprimer);assert.equal(detail.actions.supprimer_pin_requis,vaovaoDeletionPermission(row,{id,manager}).supprimer_pin_requis);}
});
for(const [name,status,concurrent,code]of [['archive','PUBLIE',{statut:'ARCHIVE',revision:4},'VAOVAO_FORBIDDEN'],['validation','BROUILLON',{statut:'EN_ATTENTE',revision:4},'VAOVAO_FORBIDDEN'],['revision','PUBLIE',{revision:4},'VAOVAO_REVISION_CONFLICT'],['brouillon_prive','PUBLIE',{statut:'BROUILLON',revision:4},'VAOVAO_NOT_FOUND'],['admin_brouillon','BROUILLON',{statut:'PUBLIE',revision:4},'VAOVAO_REVISION_CONFLICT']])test(`concurrence simulée ${name}`,async()=>{
 reset(status,{concurrent});const auth={compte:{id:['validation','admin_brouillon'].includes(name)?OWNER:OTHER,role:name==='validation'?'MEMBRE':'ADMIN'}};
 await assert.rejects(service.deleteVaovaoArticle(ID,{revision:3,pin:'123456'},auth),{code});assert.equal(sql.some(x=>x.kind==='UPDATE'),false);assert.equal(history.length,0);
});
for(const [flag,code]of [['historyFailure','23514'],['casFailure','VAOVAO_REVISION_CONFLICT']])test(`rollback ${flag}`,async()=>{reset('PUBLIE',{[flag]:true});await assert.rejects(service.deleteVaovaoArticle(ID,{revision:3,pin:'123456'},{compte:{id:OTHER,role:'ADMIN'}}),{code});assert.deepEqual({row,history,deps},baseline);assert.equal(sql.at(-1).kind,'ROLLBACK');assert.equal(pins.length,1);});
test('révision omise conservée, brouillon auteur sans PIN',async()=>{reset();await service.deleteVaovaoArticle(ID,{}, {compte:{id:OWNER,role:'MEMBRE'}});assert.equal(row.revision,4);assert.equal(pins.length,0);});
test('absence authentification avant tout accès',async()=>{reset();await assert.rejects(service.deleteVaovaoArticle(ID,{},null),{code:'AUTH_REQUIRED'});assert.equal(sql.length,0);});
for(const role of ['MEMBRE','ADMIN','PASTEUR'])test(`actions de la liste auteur ${role}`,async()=>{
 reset('BROUILLON',{list:true});const result=await service.getMyVaovaoArticles({}, {compte:{id:OWNER,role}});
 for(const article of result.articles)assert.deepEqual({supprimer:article.actions.supprimer,supprimer_pin_requis:article.actions.supprimer_pin_requis},vaovaoDeletionPermission({...article,id_compte_auteur:OWNER},{id:OWNER,manager:role!=='MEMBRE'}));
});
for(const role of ['ADMIN','PASTEUR'])test(`identifiant absent idempotent ${role}`,async()=>{reset('PUBLIE',{absent:true});await service.deleteVaovaoArticle(ID,{revision:3},{compte:{id:OTHER,role}});unchanged();assert.equal(pins.length,0);});
test('suppression concurrente déjà validée : aucun nouvel événement',async()=>{reset('PUBLIE',{concurrent:{date_suppression:'2026-11-25T00:00:00Z',revision:4}});await service.deleteVaovaoArticle(ID,{revision:3,pin:'123456'},{compte:{id:OTHER,role:'ADMIN'}});assert.equal(sql.some(x=>x.kind==='UPDATE'),false);assert.equal(history.length,0);assert.equal(row.revision,4);});
after(()=>mock.restoreAll());
