import database from '../config/db.js';
import {AsyncLocalStorage} from 'node:async_hooks';
import {assertCanManagePersonne} from './personneAuthorization.service.js';
import {id,fault,actor} from './tetiarana.policy.js';
const managers=auth=>['ADMIN','PASTEUR'].includes(auth?.compte?.role);
const readerContext=new AsyncLocalStorage();
// UUIDs come from typed database columns, never from request text.
export function privatePersonSql(column,relations=false){
 const rules=readerContext.getStore(),values=[...(relations?rules?.cut??[]:rules?.hidden??[])].map(id);
 return values.length?`${column} <> ALL(ARRAY[${values.map(v=>"'"+v+"'").join(',')}]::uuid[])`:'true';
}
export function privateRelationSql(alias='r'){
 const cut=[...(readerContext.getStore()?.cut??[])].map(id);
 if(!cut.length)return 'true';
 const values="ARRAY["+cut.map(v=>"'"+v+"'").join(',')+"]::uuid[]";
 return `(${alias}.id_personne_source <> ALL(${values}) AND ${alias}.id_personne_cible <> ALL(${values}))`;
}
export async function privacyRules(auth,db=database){
 actor(auth);
 const {rows}=await db.query('SELECT personne_id,identite_visible,relations_visibles FROM tetiarana_confidentialite WHERE NOT identite_visible OR NOT relations_visibles');
 const hidden=new Set(),cut=new Set();
 for(const r of rows){if(managers(auth)||r.personne_id===auth?.personne?.id)continue;if(!r.identite_visible)hidden.add(r.personne_id);if(!r.identite_visible||!r.relations_visibles)cut.add(r.personne_id)}
 const hiddenElements=new Set();
 if(cut.size){const associations=await db.query('SELECT element_id FROM tetiarana_association WHERE personne_id=ANY($1::uuid[])',[[...cut]]);for(const a of associations.rows)hiddenElements.add(a.element_id)}
 return {hidden,cut,hiddenElements};
}
const related=new Set(['parents','enfants','conjoints','fratrie','relations','foyer_origine','foyer_forme','conjoint','parent','enfant','frere','soeur','liens','developpables','continuation']);
export function projectPrivate(value,rules,relationContext=false){
 if(typeof value==='string'&&(rules.hidden.has(value)||rules.hiddenElements?.has(value)||relationContext&&rules.cut.has(value)))return null;
 if(value==null||typeof value!=='object')return value;
 // A visible root with protected relationships must never carry the old graph,
 // cursors, family identifiers, counts or other indirect relationship hints.
 if(value.racine?.id&&rules.cut.has(value.racine.id)&&!rules.hidden.has(value.racine.id)){
  const racine={id:value.racine.id,nom:value.racine.nom,prenom:value.racine.prenom??null};
  return{racine,personnes:[racine],liens:[],developpables:[],continuation:null,relations_accessibles:false};
 }
 if(typeof value.toJSON==='function')return projectPrivate(value.toJSON(),rules,relationContext);
 if(Array.isArray(value))return value.map(v=>projectPrivate(v,rules,relationContext)).filter(v=>v!==null);
 const personId=value.id_personne??value.personne_id??value.id;
 if(rules.hidden.has(personId)||relationContext&&rules.cut.has(personId)||rules.hiddenElements?.has(personId))return null;
 const ends=[value.id_personne_source,value.id_personne_cible,value.id_personne_1,value.id_personne_2,value.personne_1?.id,value.personne_2?.id,value.source,value.cible].filter(Boolean);
 if(ends.some(p=>rules.cut.has(p)))return null;
 if(value.personnes?.some?.(p=>rules.cut.has(p.id)))return null;
 if(value.chemin?.some?.(p=>rules.cut.has(p)))return null;
 if(value.personne?.id&&rules.hidden.has(value.personne.id))return null;
 const stop=rules.cut.has(personId)||rules.cut.has(value.personne?.id);
 const result={};for(const[k,v]of Object.entries(value)){if(stop&&related.has(k)){result[k]=Array.isArray(v)?[]:null;continue}result[k]=projectPrivate(v,rules,related.has(k))}
 // Any tree cut discards the entire hidden subtree, not just its displayed name.
 if(rules.cut.has(personId))for(const k of ['parents','enfants'])if(k in result)result[k]=[];
 return result;
}
export async function setReader(auth,db=database){
 await db.query("SELECT set_config('app.tetiarana_personne',$1,true),set_config('app.tetiarana_admin',$2,true)",[auth?.personne?.id??'',managers(auth)?'true':'false']);
}
// Applied only to authorized read routes; no interception of financial/other modules.
export async function privateGenealogyResponse(req,res,next){
 if(!['GET','HEAD'].includes(req.method))return next();
 res.set('Cache-Control','no-store');
 let rules;try{rules=await privacyRules(req.auth)}catch(e){return res.status(e.status??503).json({success:false,code:'TETIARANA_PRIVACY_UNAVAILABLE',message:'Confidentialité indisponible.'})}
 const root=req.params?.id_personne??req.params?.id;
 if(rules.hidden.has(root))return res.status(404).json({success:false,code:'TETIARANA_NOT_FOUND',message:'Information indisponible.'});
 const send=res.json.bind(res);res.json=body=>{if(!body?.success)return send(body);try{
   const data=projectPrivate(body.data,rules);
   if(body.data!=null&&data===null)return res.status(404),send({success:false,code:'TETIARANA_NOT_FOUND',message:'Information indisponible.'});
   return send({...body,data});
 }catch{res.status(503);return send({success:false,code:'TETIARANA_PRIVACY_UNAVAILABLE',message:'Confidentialité indisponible.'})}};
 readerContext.run(rules,next);
}
async function authorizePreferences(auth,personId){
 try{return await assertCanManagePersonne(id(personId),auth)}catch(e){if(e.code==='PERSONNE_MANAGEMENT_FORBIDDEN')throw fault('FORBIDDEN','Préférences réservées au propriétaire autorisé.',403);if(e.code==='PERSONNE_NOT_FOUND')throw fault('NOT_FOUND','Personne indisponible.',404);throw e}
}
export async function readGenealogyPrivacy(auth,personId){
 await authorizePreferences(auth,personId);
 const {rows}=await database.query('SELECT identite_visible,relations_visibles,revision FROM tetiarana_confidentialite WHERE personne_id=$1',[personId]);
 return rows[0]??{identite_visible:true,relations_visibles:true,revision:0};
}
export async function writeGenealogyPrivacy(auth,personId,input){
 await authorizePreferences(auth,personId);
 if(!input||Object.keys(input).some(k=>!['identite_visible','relations_visibles','revision'].includes(k))||typeof input.identite_visible!=='boolean'||typeof input.relations_visibles!=='boolean'||!Number.isSafeInteger(input.revision)||input.revision<0)throw fault('INVALID','Préférences invalides.',400);
 return database.transaction(async()=>{
 await database.query('SELECT id FROM personne WHERE id=$1 FOR UPDATE',[personId]);
 const before=await readGenealogyPrivacy(auth,personId);if(before.revision!==input.revision)throw fault('REVISION','Préférences modifiées. Actualisez.');
 const {rows}=await database.query('INSERT INTO tetiarana_confidentialite(personne_id,identite_visible,relations_visibles) VALUES($1,$2,$3) ON CONFLICT(personne_id) DO UPDATE SET identite_visible=$2,relations_visibles=$3,revision=tetiarana_confidentialite.revision+1,updated_at=now() RETURNING identite_visible,relations_visibles,revision',[personId,input.identite_visible,input.relations_visibles]);
 await database.query('INSERT INTO tetiarana_confidentialite_historique(personne_id,acteur_id,avant,apres) VALUES($1,$2,$3::jsonb,$4::jsonb)',[personId,auth.compte.id,JSON.stringify(before),JSON.stringify(rows[0])]);return rows[0];
 });
}

