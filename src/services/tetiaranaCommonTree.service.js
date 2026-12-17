import database from '../config/db.js';
import {createTetiaranaRepository} from './tetiarana.repository.js';
import {getFamillePersonne} from './personne.service.js';
import {actor,id,integer,identity,fault,text} from './tetiarana.policy.js';
import {setReader} from './tetiaranaPrivacy.js';
export const genealogyModes=['ASCENDANTS','FAMILLE','DESCENDANTS'];
export function createCommonGenealogy({repository:r=createTetiaranaRepository(),family=getFamillePersonne}={}){
 return {async tree(auth,personId,q={}){actor(auth);personId=id(personId);const mode=q.mode??'FAMILLE';if(!genealogyModes.includes(mode))throw fault('INVALID','Mode inconnu.',400);const limit=integer(q.limit,20,50),after=q.apres?id(q.apres):'00000000-0000-0000-0000-000000000000';
 return r.transaction(async()=>{await r.reader?.(auth);const root=await r.person(personId);if(!root||r.visible&&!await r.visible(personId))throw fault('NOT_FOUND','Personne indisponible.',404);
 const people=new Map([[personId,identity(root)]]),links=[];let expandable=[],next=null,parentId=personId;
 if(r.relationsVisible&&!await r.relationsVisible(personId))return{racine:identity(root),personnes:[identity(root)],liens:[],developpables:[],continuation:null,relations_accessibles:false};
 if(mode==='FAMILLE'){
  const f=await family(personId);if(!f)throw fault('NOT_FOUND','Famille indisponible.',404);
  if(['parents','enfants','conjoints','fratrie'].reduce((n,key)=>n+(f[key]?.length??0),0)>200)throw fault('VOLUME','Famille proche trop volumineuse ; utilisez les modes progressifs ascendants ou descendants.');
  for(const [list,type]of [[f.parents,'PARENT'],[f.enfants,'ENFANT'],[f.conjoints,'CONJOINT'],[f.fratrie,'FRATRIE']])for(const p of list??[]){people.set(p.id,identity(p));links.push({source:personId,cible:p.id,type})}
 }else{
  parentId=q.parent_id?id(q.parent_id):personId;const d=await r.frontier(personId,parentId,after,limit,mode),parent=parentId===personId?root:await r.person(parentId);if(!parent)throw fault('NOT_FOUND','Personne indisponible.',404);people.set(parent.id,identity(parent));
  for(const p of d.children){people.set(p.id,identity(p));links.push({source:parentId,cible:p.id,type:mode==='ASCENDANTS'?'PARENT':'ENFANT',...(p.a_examiner?{a_examiner:true}:{})})}
  for(const p of d.spouses){people.set(p.id,identity(p));links.push({source:p.source,cible:p.id,type:'CONJOINT'})}expandable=d.expandable;next=d.next;
 }
 const types=await r.familyTypes(null,[...people.keys()]);for(const [key,p]of people){const found=types.filter(t=>t.personne_id===key);people.set(key,{...p,type_familial:found.length===1?found[0].type:null})}
 return{element_id:null,etat:'ASSOCIE',mode,racine:people.get(personId),personnes:[...people.values()],liens:links,developpables:expandable,continuation:next?{parent_id:parentId,apres:next}:null};
 });}};
}
export async function searchGenealogyPerson(auth,root,q={}){
 actor(auth);root=id(root);const search=text(q.q,100,true),mode=q.mode??'DESCENDANTS';if(!genealogyModes.includes(mode))throw fault('INVALID','Mode inconnu.',400);
 return database.transaction(async()=>{await setReader(auth);await database.query("SET LOCAL statement_timeout='8s'");const {rows}=await database.query(`WITH RECURSIVE actual AS (
 SELECT DISTINCT CASE WHEN t.code='PARENT' THEN r.id_personne_cible ELSE r.id_personne_source END AS parent,CASE WHEN t.code='PARENT' THEN r.id_personne_source ELSE r.id_personne_cible END AS child FROM relation_personne r JOIN type_relation t ON t.id=r.id_type_relation WHERE t.code IN ('PARENT','ENFANT') AND tetiarana_person_visible(r.id_personne_source,true) AND tetiarana_person_visible(r.id_personne_cible,true)
 ), edges AS (SELECT parent,child FROM actual WHERE $3 IN ('DESCENDANTS','FAMILLE') UNION SELECT child,parent FROM actual WHERE $3 IN ('ASCENDANTS','FAMILLE')),
 reachable(id) AS (SELECT id FROM personne WHERE id=$1 AND tetiarana_person_visible(id) UNION SELECT e.child FROM edges e JOIN reachable p ON p.id=e.parent)
 SELECT p.id,p.nom,p.prenom FROM personne p JOIN reachable r ON r.id=p.id WHERE tetiarana_person_visible(p.id) AND position(lower($2) in lower(concat_ws(' ',p.nom,p.prenom)))>0 ORDER BY p.nom,p.prenom,p.id LIMIT 21`,[root,search,mode]);return{items:rows.slice(0,20),limite_atteinte:rows.length>20};});
}
export async function searchGenealogyPeople(auth,q={}){actor(auth);const search=text(q.q,100)??'';if(search.length<2)return{items:[],limite_atteinte:false};return database.transaction(async()=>{await setReader(auth);await database.query("SET LOCAL statement_timeout='8s'");const {rows}=await database.query("SELECT id,nom,prenom FROM personne p WHERE tetiarana_person_visible(p.id) AND position(lower($1) in lower(concat_ws(' ',nom,prenom)))>0 ORDER BY nom,prenom,id LIMIT 21",[search]);return{items:rows.slice(0,20),limite_atteinte:rows.length>20}})}
