import {createTetiaranaRepository} from './tetiarana.repository.js';
import {getFamillePersonne} from './personne.service.js';
import {actor,id,integer,identity,fault} from './tetiarana.policy.js';

// One canonical graph. Existing frontiers supply only real parent/child links;
// a spouse never implicitly becomes the parent of another person's children.
export function createCompleteGenealogy({repository:r=createTetiaranaRepository(),family=getFamillePersonne}={}){
 return {async tree(auth,rootId,q={}){
  actor(auth);rootId=id(rootId);const node=q.noeud?id(q.noeud):rootId,limit=integer(q.limit,20,40),after=q.apres?id(q.apres):'00000000-0000-0000-0000-000000000000';
  if(q.direction&&!['ASCENDANTS','DESCENDANTS','LATERAUX'].includes(q.direction))throw fault('INVALID','Frontière inconnue.',400);
  return r.transaction(async()=>{
   await r.reader(auth);const root=await r.person(rootId);if(!root||!await r.visible(rootId))throw fault('NOT_FOUND','Personne indisponible.',404);
   const isolated={racine:identity(root),personnes:[identity(root)],liens:[],frontieres:[],relations_accessibles:false};
   if(!await r.relationsVisible(rootId))return isolated;
   if(node!==rootId&&!await r.connected(rootId,node))throw fault('FRONTIERE','Frontière indisponible.',404);
   if(!await r.relationsVisible(node))throw fault('FRONTIERE','Frontière indisponible.',404);
   const person=node===rootId?root:await r.person(node);if(!person)throw fault('NOT_FOUND','Personne indisponible.',404);
   const people=new Map([[rootId,identity(root)],[node,identity(person)]]),links=[],frontiers=[];
   const add=p=>people.set(p.id,identity(p));
   for(const direction of q.direction?[q.direction]:['ASCENDANTS','DESCENDANTS','LATERAUX']){
    if(direction==='LATERAUX'){
     if(r.lateral){const page=await r.lateral(node,after,limit);for(const p of page.rows){add(p);links.push({source:node,cible:p.id,type:p.type,...(p.fratrie_a_examiner?{a_examiner:true}:{})});if(p.parent_id){add({id:p.parent_id,nom:p.parent_nom,prenom:p.parent_prenom});links.push({source:p.parent_id,cible:p.id,type:'ENFANT',...(p.a_examiner?{a_examiner:true}:{})})}for(const d of ['ASCENDANTS','DESCENDANTS'])frontiers.push({personne_id:p.id,direction:d,apres:null})}if(page.next)frontiers.push({personne_id:node,direction,apres:page.next});continue}
     const f=await family(node);if(!f)throw fault('NOT_FOUND','Famille indisponible.',404);
     const lateral=[...(f.fratrie??[]).map(p=>({p,type:'FRATRIE'})),...(f.conjoints??[]).map(p=>({p,type:'CONJOINT'}))].sort((a,b)=>a.p.id.localeCompare(b.p.id)||a.type.localeCompare(b.type));
     if(lateral.length>200)throw fault('VOLUME','Voisinage trop volumineux ; examen requis.');
     const page=lateral.filter(x=>x.p.id>after).slice(0,limit);for(const{p,type}of page){add(p);links.push({source:node,cible:p.id,type})}
     if(lateral.some(x=>x.p.id>(page.at(-1)?.p.id??after)))frontiers.push({personne_id:node,direction,apres:page.at(-1)?.p.id??after});
    }else{
     const f=await r.frontier(node,node,after,limit,direction);
     for(const p of f.children){add(p);links.push({source:direction==='ASCENDANTS'?p.id:node,cible:direction==='ASCENDANTS'?node:p.id,type:'ENFANT',...(p.a_examiner?{a_examiner:true}:{})})}
     for(const p of f.spouses){add(p);links.push({source:p.source,cible:p.id,type:'CONJOINT'})}
     if(f.next)frontiers.push({personne_id:node,direction,apres:f.next});
     for(const key of f.expandable)frontiers.push({personne_id:key,direction,apres:null});
    }
   }
   if(people.size>240)throw fault('VOLUME','Frontière trop volumineuse.');
   if(r.nodeDetails)for(const details of await r.nodeDetails([...people.keys()],auth)){const p=people.get(details.id);if(p)people.set(details.id,{...p,...details})}
   // No community classification, dates, contacts or unfiltered photos are
   // inferred for nodes. The selected person's authorized profile is separate.
   return{racine:identity(root),personnes:[...people.values()],liens:links,frontieres:frontiers,relations_accessibles:true};
  });
 }};
}
