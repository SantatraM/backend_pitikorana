import {createHash,randomUUID} from 'node:crypto';
import database from '../config/db.js';
import {actor,manager,id,text,date,decimal,revision,independent,fields,fail,scaled,unscaled} from './tetikasaFinance.policy.js';
import {first,rows,lockCash,cashBalances,cents,money,fundingLots} from './tetikasaCashLedger.js';
import {command,audit,participationTotals} from './tetikasaParticipation.service.js';
import {financePinService} from './tetikasaFinancePin.service.js';
import {uploadStorageObject,downloadStorageObject,getStorageBucketInfo} from './storage.service.js';
import {progression,physicalProgress,coverage,pagination} from './tetikasaDelivery.policy.js';

const bucket='tetikasa-suivi-prive';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const requireManager=a=>{if(!manager(a))throw fail('TET_D_FORBIDDEN',403)};
async function project(auth,projectId,{write=false,manage=false,closed=false}={}){
 const a=actor(auth),initial=await first('SELECT perimetre_financier,devise FROM tetikasa WHERE id=$1',[id(projectId)]);
 if(!initial)throw fail('TET_D_NOT_FOUND',404);
 if(write){if(!initial.perimetre_financier)throw fail('PART_SCOPE_REQUIRED',409);await lockCash(initial.perimetre_financier,initial.devise)}
 const p=await first(`SELECT t.*,s.code AS statut,EXISTS(SELECT 1 FROM tetikasa_responsable r WHERE r.id_tetikasa=t.id AND r.id_personne=$2 AND r.type_responsabilite='PRINCIPAL') AS principal
 FROM tetikasa t JOIN statut_tetikasa s ON s.id=t.id_statut_tetikasa WHERE t.id=$1${write?' FOR UPDATE OF t':''}`,[id(projectId),a.personne]);
 if(!manager(a)&&a.role!=='BUREAU_ZANAKA_AMPIELEZANA'&&p.statut!=='MISOKATRA')throw fail('TET_D_NOT_FOUND',404);
 if(manage&&!manager(a)&&!p.principal)throw fail('TET_D_FORBIDDEN',403);
 if(write&&!closed&&p.cloture_etat==='CLOTURE')throw fail('TET_D_CLOSED',409);
 return{a,p};
}
async function write(auth,key,projectId,name,body,work,{pin=false,management=false,closed=false}={}){
 const a=actor(auth);if(management)requireManager(a);
 const {pin:personalPin,...data}=body;
 if(pin)await financePinService.verifyPersonalPin({actor:a,pin:personalPin,context:{action:'TET_D_'+name}});
 return command(auth,key,'TET_D_'+name,{projectId,...data},async()=>{
  const {p}=await project(auth,projectId,{write:true,manage:true,closed});return work(a,p,data);
 });
}
async function event(a,p,name,before,after,rev){
 const e=await audit(a,'TET_D_'+name,{projet:p.id},before,after,rev);
 if(['TRAVAUX_COMMENCES','TRAVAUX_TERMINES','CLOTURE_DEMANDEE','CLOTURE_VALIDEE','REAFFECTATION_PROPOSEE'].includes(name)){
  await database.query(`INSERT INTO tetikasa_participation_notification(id_evenement,id_compte)
 SELECT $1,c.id FROM compte_membre c JOIN role r ON r.id=c.id_role JOIN statut_compte_membre s ON s.id=c.id_statut_compte
 WHERE s.code='ACTIF' AND (r.code IN ('ADMIN','PASTEUR') OR EXISTS(SELECT 1 FROM tetikasa_responsable rp WHERE rp.id_tetikasa=$2 AND rp.id_personne=c.id_personne AND rp.type_responsabilite='PRINCIPAL')) ON CONFLICT DO NOTHING`,[e,p.id]);
 }
}
async function actions(projectId){return rows(`SELECT id,titre,ordre,realisation_etat,avancement::text,to_char(date_debut_reelle,'YYYY-MM-DD') AS date_debut_reelle,to_char(date_fin_reelle,'YYYY-MM-DD') AS date_fin_reelle,commentaire_realisation,difficultes,revision_realisation FROM tetikasa_action WHERE id_tetikasa=$1 ORDER BY ordre,id`,[projectId])}
async function materials(projectId){return rows(`SELECT o.*,o.quantite::text,
 coalesce((SELECT sum(u.quantite) FROM tetikasa_materiel_utilisation u WHERE (u.id_projet,u.origine,u.id_origine)=(o.id_projet,o.origine,o.id)),0)::text AS utilise,
 (o.quantite-coalesce((SELECT sum(u.quantite) FROM tetikasa_materiel_utilisation u WHERE (u.id_projet,u.origine,u.id_origine)=(o.id_projet,o.origine,o.id)),0))::text AS restant
 FROM tetikasa_materiel_origines o WHERE o.id_projet=$1 ORDER BY o.origine,o.id`,[projectId])}
async function waitingFunds(projectId){return rows(`SELECT m.id,m.id_affectation,m.montant::text,m.revision,m.reference,
 (m.montant-coalesce((SELECT sum(c.montant) FROM tetikasa_reaffectation c WHERE c.id_reaffectation_origine=m.id AND c.statut='VALIDEE'),0))::text AS disponible
 FROM tetikasa_reaffectation m WHERE m.id_projet=$1 AND m.id_destination IS NULL AND m.statut='VALIDEE' ORDER BY m.date_creation,m.id`,[projectId])}
async function summary(auth,p){
 const totals=await participationTotals(auth,p.id);
 const budget=await first('SELECT coalesce(sum(quantite*prix_unitaire_estime),0)::text AS total,count(*)::integer AS lignes FROM tetikasa_ligne_budget WHERE id_tetikasa=$1',[p.id]);
 const balance=p.perimetre_financier?(await cashBalances(p.perimetre_financier,p.devise,p.id)).projet:null;
 const avance=await first(`SELECT coalesce(sum(e.montant-coalesce((SELECT sum(j.montant) FROM tetikasa_depense_justification j WHERE j.id_paiement=e.racine AND j.statut='VALIDEE'),0)-coalesce((SELECT sum(s.montant) FROM tetikasa_finance_receptions s WHERE s.id_paiement_origine=e.racine),0)),0)::text AS restant
 FROM tetikasa_depense_paiements_effectifs e JOIN tetikasa_depense q ON q.id=e.id_depense WHERE q.id_projet=$1 AND q.type_depense='AVANCE'`,[p.id]);
 const retours=await first("SELECT coalesce(sum(montant),0)::text AS montant FROM tetikasa_finance_receptions WHERE id_projet=$1 AND objet_flux<>'DON'",[p.id]);
 const pending=await first("SELECT coalesce(sum(r.montant),0)::text AS montant FROM tetikasa_participation_reception r JOIN tetikasa_participation d ON d.id=r.id_participation WHERE d.id_projet=$1 AND r.id_corrigee IS NULL AND r.statut<>'VALIDEE' AND d.nature='LELA_VOLA'",[p.id]);
 const confie=await first('SELECT coalesce(sum(f.capacite),0)::text AS montant FROM tetikasa_fonds_affectations f JOIN tetikasa_finance_receptions s ON s.racine=f.racine WHERE f.id_projet=$1 AND s.id_projet IS NULL',[p.id]);
 const movements=await first("SELECT coalesce(sum(montant) FILTER(WHERE id_projet=$1 AND id_reaffectation_origine IS NULL),0)::text AS sortant,coalesce(sum(montant) FILTER(WHERE id_destination=$1),0)::text AS entrant FROM tetikasa_reaffectation WHERE statut='VALIDEE' AND (id_projet=$1 OR id_destination=$1)",[p.id]);
 return{reaffecte_sortant:movements.sortant,reaffecte_entrant:movements.entrant,affectations_historiques:money(cents(totals.monnaie)+cents(movements.sortant)),en_attente:pending.montant,...totals,...coverage(budget.total,totals.monnaie,totals.valeur_non_monetaire,budget.lignes>0),devise:p.devise,soldes:balance,avances:avance.restant,retours:retours.montant,sorties_nettes:balance?money(cents(balance.decaisse)-cents(retours.montant)):null,tahirim_affecte:confie.montant};
}
export async function indicators(auth,projectId){
 return database.transaction(async()=>{
  await database.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const{p}=await project(auth,projectId);
  return{projet:{id:p.id,realisation_etat:p.realisation_etat,cloture_etat:p.cloture_etat},avancement:physicalProgress(await actions(p.id)),finances:await summary(auth,p)};
 });
}
export async function overview(auth,projectId){
 return database.transaction(async()=>{
  await database.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const{a,p}=await project(auth,projectId),actionRows=await actions(p.id);
  const privileged=manager(a)||p.principal,financial=manager(a);
  return{projet:{id:p.id,titre:p.titre,statut:p.statut,realisation_etat:p.realisation_etat,cloture_etat:p.cloture_etat,date_debut_reelle:p.date_debut_reelle,date_fin_reelle:p.date_fin_reelle,revision:p.realisation_revision},
   destinations:financial?await rows("SELECT p.id,p.titre FROM tetikasa p JOIN statut_tetikasa s ON s.id=p.id_statut_tetikasa WHERE p.id<>$1 AND p.perimetre_financier=$2 AND p.devise=$3 AND s.code='MISOKATRA' AND p.cloture_etat<>'CLOTURE' ORDER BY p.titre,p.id",[p.id,p.perimetre_financier,p.devise]):[],
   permissions:{suivre:privileged&&p.cloture_etat!=='CLOTURE',gerer:manager(a),cloturer:manager(a)&&p.cloture_etat!=='CLOTURE'},
   actions:actionRows,avancement:physicalProgress(actionRows),finances:await summary(auth,p),materiel:await materials(p.id),
   utilisations:await rows('SELECT id,origine,id_origine,quantite::text,unite,date_utilisation,id_action,commentaire,motif_correction,revision FROM tetikasa_materiel_utilisation WHERE id_projet=$1 ORDER BY date_utilisation DESC,id',[p.id]),
   rapports:await rows('SELECT id,date_rapport,titre,description,resultats,difficultes,etapes_suivantes FROM tetikasa_compte_rendu WHERE id_projet=$1 ORDER BY date_rapport DESC,id',[p.id]),
   pieces:await rows(`SELECT id,id_action,id_rapport,categorie,date_document,legende,nom,mime,taille FROM tetikasa_suivi_piece WHERE id_projet=$1 AND etat='DISPONIBLE' AND ($2::boolean OR categorie<>'JUSTIFICATIF' OR id_auteur=$3::uuid) ORDER BY date_document DESC,id`,[p.id,financial,a.id]),
   clotures:(await rows('SELECT * FROM tetikasa_cloture WHERE id_projet=$1 ORDER BY date_creation DESC,id',[p.id])).map(c=>financial?c:({id:c.id,reference:c.reference,statut:c.statut,resultats:c.resultats,date_creation:c.date_creation,date_validation:c.date_validation,revision:c.revision,...(c.statut==='VALIDEE'?{signatures:c.signatures,bilan:{projet:c.bilan.projet,budget_initial:c.bilan.budget_initial,budget:c.bilan.budget,responsables:c.bilan.responsables,materiel:c.bilan.materiel,finances:c.bilan.finances,actions:c.bilan.actions,avancement:c.bilan.avancement,rapports:c.bilan.rapports,documents:c.bilan.documents.filter(f=>f.categorie!=='JUSTIFICATIF')}}:{})})),
   reaffectations:financial?await rows('SELECT * FROM tetikasa_reaffectation WHERE id_projet=$1 ORDER BY date_creation DESC,id',[p.id]):[],
   fonds_attente:financial?await waitingFunds(p.id):[],
   lots:financial&&p.perimetre_financier?await fundingLots(p.id,p.perimetre_financier,p.devise):[],
   blocages:financial?await rows('SELECT * FROM tetikasa_cloture_blocages($1)',[p.id]):[],
   regularisations:financial?await rows(`SELECT h.id,h.action,h.date_action,
    h.donnees_apres->>'montant' AS montant,h.donnees_apres->>'quantite' AS quantite
    FROM tetikasa_participation_historique h JOIN tetikasa_cloture c ON c.id_projet=$1 AND c.statut='VALIDEE'
    WHERE h.date_action>c.date_validation AND h.action<>'TET_D_CLOTURE_VALIDEE' AND
    (h.id_projet=$1 OR EXISTS(SELECT 1 FROM tetikasa_depense q WHERE q.id=h.id_depense AND q.id_projet=$1)
     OR EXISTS(SELECT 1 FROM tetikasa_participation d WHERE d.id=h.id_participation AND d.id_projet=$1))
    ORDER BY h.date_action DESC,h.id DESC LIMIT 50`,[p.id]):[],
   historique:financial?await rows("SELECT action,date_action,donnees_avant,donnees_apres FROM tetikasa_participation_historique WHERE id_projet=$1 AND action LIKE 'TET_D_%' ORDER BY date_action DESC,id LIMIT 100",[p.id]):[]};
 });
}
export async function lifecycle(auth,key,projectId,body){
 fields(body,['action','revision','date','commentaire','pin']);if(!['COMMENCER','TERMINER'].includes(body.action))throw fail('TET_D_INVALID');
 return write(auth,key,projectId,body.action,body,async(a,p,b)=>{
  revision({revision:p.realisation_revision},b.revision);const day=date(b.date);
  if(b.action==='COMMENCER'&&(p.realisation_etat!=='NON_COMMENCE'||p.statut!=='MISOKATRA'))throw fail('TET_D_STATE',409);
  if(b.action==='TERMINER'){
   if(p.realisation_etat!=='EN_COURS'||day<new Date(p.date_debut_reelle).toISOString().slice(0,10))throw fail('TET_D_DATES_INVALID');
   const state=await actions(p.id);if(!state.length||state.some(x=>x.realisation_etat!=='TERMINE'||String(x.avancement)!=='100.00'&&String(x.avancement)!=='100'))throw fail('TET_D_UNFINISHED_ACTIONS',409);
   if(state.some(x=>x.date_fin_reelle>day))throw fail('TET_D_DATES_INVALID');
  }
  const updated=await first(`UPDATE tetikasa SET realisation_etat=$2,budget_initial=CASE WHEN $2='EN_COURS' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'designation',b.designation,'quantite',b.quantite::text,'prix_unitaire_estime',b.prix_unitaire_estime::text) ORDER BY b.ordre,b.id),'[]'::jsonb) FROM tetikasa_ligne_budget b WHERE b.id_tetikasa=tetikasa.id) ELSE budget_initial END,date_debut_reelle=CASE WHEN $2='EN_COURS' THEN $3::date ELSE date_debut_reelle END,date_fin_reelle=CASE WHEN $2='TERMINE' THEN $3::date ELSE NULL END,realisation_revision=realisation_revision+1 WHERE id=$1 RETURNING realisation_etat,date_debut_reelle,date_fin_reelle,realisation_revision`,[p.id,b.action==='COMMENCER'?'EN_COURS':'TERMINE',day]);
  await event(a,p,b.action==='COMMENCER'?'TRAVAUX_COMMENCES':'TRAVAUX_TERMINES',{etat:p.realisation_etat},{...updated,commentaire:text(b.commentaire,10000,b.action==='TERMINER')},updated.realisation_revision);return updated;
 },{pin:true,management:true});
}
export async function updateAction(auth,key,projectId,actionId,body){
 fields(body,['revision','etat','avancement','date_debut','date_fin','commentaire','difficultes']);const v=progression(body);
 return write(auth,key,projectId,'ACTION',bodyWithId(body,actionId),async(a,p,b)=>{
  if(p.realisation_etat!=='EN_COURS')throw fail('TET_D_STATE',409);
  const old=await first('SELECT * FROM tetikasa_action WHERE id=$1 AND id_tetikasa=$2 FOR UPDATE',[id(actionId),p.id]);if(!old)throw fail('TET_D_NOT_FOUND',404);revision({revision:old.revision_realisation},b.revision);
  if(v.debut&&v.debut<new Date(p.date_debut_reelle).toISOString().slice(0,10))throw fail('TET_D_DATES_INVALID');
  const before=[old.realisation_etat,unscaled(scaled(old.avancement,2),2),old.date_debut_reelle?new Date(old.date_debut_reelle).toISOString().slice(0,10):null,old.date_fin_reelle?new Date(old.date_fin_reelle).toISOString().slice(0,10):null,old.commentaire_realisation,old.difficultes];
  const after=[v.etat,v.avancement,v.debut,v.fin,v.commentaire,v.difficultes];if(JSON.stringify(before)===JSON.stringify(after))return old;
  const updated=await first('UPDATE tetikasa_action SET realisation_etat=$2,avancement=$3,date_debut_reelle=$4,date_fin_reelle=$5,commentaire_realisation=$6,difficultes=$7,revision_realisation=revision_realisation+1 WHERE id=$1 RETURNING *',[old.id,...after]);
  await event(a,p,'ACTION_ACTUALISEE',old,updated,updated.revision_realisation);return updated;
 });
}
const bodyWithId=(body,element)=>({...body,element});
async function checkAction(projectId,actionId){if(actionId&&!await first('SELECT id FROM tetikasa_action WHERE id=$1 AND id_tetikasa=$2',[id(actionId),projectId]))throw fail('TET_D_ACTION_INVALID')}
export async function report(auth,key,projectId,body){
 fields(body,['date','titre','description','resultats','difficultes','etapes_suivantes','actions']);if(!Array.isArray(body.actions)||body.actions.length>100)throw fail('TET_D_INVALID');
 return write(auth,key,projectId,'RAPPORT',body,async(a,p,b)=>{
  const unique=[...new Set(b.actions)];for(const actionId of unique)await checkAction(p.id,actionId);
  const r=await first('INSERT INTO tetikasa_compte_rendu(id_projet,date_rapport,titre,description,resultats,difficultes,etapes_suivantes,id_auteur) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[p.id,date(b.date),text(b.titre,300,true),text(b.description,10000,true),text(b.resultats),text(b.difficultes),text(b.etapes_suivantes),a.id]);
  for(const actionId of unique)await database.query('INSERT INTO tetikasa_rapport_action(id_rapport,id_action) VALUES($1,$2)',[r.id,id(actionId)]);
  await event(a,p,'COMPTE_RENDU',null,{...r,actions:unique});return r;
 });
}
export async function useMaterial(auth,key,projectId,body,usageId=null){
 fields(body,usageId?['revision','quantite','motif']:['origine','id_origine','quantite','unite','date','id_action','id_piece','commentaire']);
 return write(auth,key,projectId,usageId?'UTILISATION_CORRECTION':'UTILISATION',bodyWithId(body,usageId),async(a,p,b)=>{
  const old=usageId?await first('SELECT * FROM tetikasa_materiel_utilisation WHERE id=$1 AND id_projet=$2 FOR UPDATE',[id(usageId),p.id]):null;
  if(usageId&&!old)throw fail('TET_D_NOT_FOUND',404);if(old)revision(old,b.revision);
  const origin=old?.origine??b.origine,originId=old?.id_origine??id(b.id_origine);
  const sources=await materials(p.id),source=sources.find(x=>x.origine===origin&&x.id===originId);if(!source||source.quantite==null)throw fail('TET_D_MATERIAL_UNAVAILABLE',409);
  const quantity=decimal(b.quantite,12,3,!!old),unit=old?.unite??text(b.unite,100,true);
  if(unit!==source.unite||scaled(quantity,3)>scaled(source.restant,3)+scaled(old?.quantite??'0',3))throw fail('TET_D_MATERIAL_EXCEEDED',409);
  await checkAction(p.id,b.id_action);
  if(b.id_piece&&!await first("SELECT id FROM tetikasa_suivi_piece WHERE id=$1 AND id_projet=$2 AND etat='DISPONIBLE' AND (categorie<>'JUSTIFICATIF' OR id_auteur=$3 OR $4::boolean)",[id(b.id_piece),p.id,a.id,manager(a)]))throw fail('TET_D_FILE_INVALID');
  const result=old?await first('UPDATE tetikasa_materiel_utilisation SET quantite=$2,motif_correction=$3,revision=revision+1 WHERE id=$1 RETURNING *',[old.id,quantity,text(b.motif,2000,true)]):
   await first('INSERT INTO tetikasa_materiel_utilisation(id_projet,origine,id_origine,quantite,unite,date_utilisation,id_action,commentaire,id_auteur,id_piece) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *',[p.id,origin,originId,quantity,unit,date(b.date),b.id_action?id(b.id_action):null,text(b.commentaire,2000,true),a.id,b.id_piece?id(b.id_piece):null]);
  await event(a,p,old?'UTILISATION_CORRIGEE':'MATERIEL_UTILISE',old,result,result.revision);return result;
 });
}

export async function uploadFollowup(auth,key,projectId,meta,bytes,mime,name){
 const {a}=await project(auth,projectId,{manage:true});
 if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>10485760)throw fail('TET_D_FILE_INVALID');
 const signature=mime==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:
 mime==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):
 mime==='image/webp'?bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP':
 mime==='application/pdf'?bytes.toString('ascii',0,5)==='%PDF-':false;
 if(!signature||!['AVANT','PENDANT','APRES','JUSTIFICATIF'].includes(meta.categorie)||mime==='application/pdf'&&meta.categorie!=='JUSTIFICATIF')throw fail('TET_D_FILE_INVALID');
 const info=await getStorageBucketInfo(bucket);if(info.public!==false)throw fail('TET_D_STORAGE_UNSAFE',503);
 const digest=createHash('sha256').update(bytes).digest('hex');
 const prepared=await write(auth,key,projectId,'PIECE',{...meta,mime,nom:text(name,250,true),empreinte:digest},async(_,p,b)=>{
  await checkAction(p.id,b.id_action);if(b.id_rapport&&!await first('SELECT id FROM tetikasa_compte_rendu WHERE id=$1 AND id_projet=$2',[id(b.id_rapport),p.id]))throw fail('TET_D_REPORT_INVALID');
  return first('INSERT INTO tetikasa_suivi_piece(id_projet,id_action,id_rapport,categorie,date_document,legende,id_auteur,nom,mime,taille,empreinte,chemin) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *',
   [p.id,b.id_action?id(b.id_action):null,b.id_rapport?id(b.id_rapport):null,b.categorie,date(b.date),text(b.legende,1000)??'',a.id,b.nom,mime,bytes.length,digest,`${p.id}/${randomUUID()}`]);
 },{closed:meta.categorie==='JUSTIFICATIF'&&manager(a)});
 const current=await first('SELECT * FROM tetikasa_suivi_piece WHERE id=$1',[prepared.id]);
 if(current.etat!=='DISPONIBLE'){
  try{await uploadStorageObject(bucket,current.chemin,bytes,mime)}catch(error){
   let existing;try{existing=await downloadStorageObject(bucket,current.chemin)}catch{throw error}
   if(createHash('sha256').update(existing).digest('hex')!==digest)throw error;
  }
  await database.transaction(async()=>{
   const{p}=await project(auth,projectId,{write:true,manage:true,closed:meta.categorie==='JUSTIFICATIF'&&manager(a)});
   const locked=await first('SELECT * FROM tetikasa_suivi_piece WHERE id=$1 FOR UPDATE',[current.id]);
   if(locked.etat==='DISPONIBLE')return;
   await database.query("UPDATE tetikasa_suivi_piece SET etat='DISPONIBLE' WHERE id=$1",[current.id]);
   await event(a,p,'DOCUMENT_SUIVI',null,{id:current.id,categorie:current.categorie,empreinte:digest});
  });
 }
 return{id:current.id,etat:'DISPONIBLE'};
}
export async function readFollowup(auth,pieceId){
 const piece=await first("SELECT * FROM tetikasa_suivi_piece WHERE id=$1 AND etat='DISPONIBLE'",[id(pieceId)]);
 if(!piece)throw fail('TET_D_NOT_FOUND',404);const{a,p}=await project(auth,piece.id_projet);
 if(piece.categorie==='JUSTIFICATIF'&&!manager(a)&&piece.id_auteur!==a.id)throw fail('TET_D_NOT_FOUND',404);
 if((await getStorageBucketInfo(bucket)).public!==false)throw fail('TET_D_STORAGE_UNSAFE',503);
 return{bytes:await downloadStorageObject(bucket,piece.chemin),mime:piece.mime,nom:piece.nom};
}
async function closureSnapshot(auth,p){
 const finances=await summary(auth,p),actionRows=await actions(p.id);
 return{projet:{id:p.id,titre:p.titre,objectif:p.objectif,description:p.description,statut:p.statut,realisation_etat:p.realisation_etat,date_debut_prevue:p.date_debut_prevue,date_fin_prevue:p.date_fin_prevue,date_debut_reelle:p.date_debut_reelle,date_fin_reelle:p.date_fin_reelle,revision:p.realisation_revision,devise:p.devise},
  budget_initial:p.budget_initial??null,
  responsables:await rows('SELECT r.id,r.id_personne,r.type_responsabilite,p.nom,p.prenom FROM tetikasa_responsable r JOIN personne p ON p.id=r.id_personne WHERE r.id_tetikasa=$1 ORDER BY r.id',[p.id]),
  budget:await rows('SELECT id,designation,quantite::text,prix_unitaire_estime::text FROM tetikasa_ligne_budget WHERE id_tetikasa=$1 ORDER BY ordre,id',[p.id]),
  finances,actions:actionRows,avancement:physicalProgress(actionRows),materiel:await materials(p.id),
  rapports:await rows('SELECT id,date_rapport,titre,description,resultats,difficultes,etapes_suivantes FROM tetikasa_compte_rendu WHERE id_projet=$1 ORDER BY id',[p.id]),
  documents:await rows("SELECT id,categorie,date_document,legende,empreinte FROM tetikasa_suivi_piece WHERE id_projet=$1 AND etat='DISPONIBLE' ORDER BY id",[p.id]),
  receptions:await rows('SELECT r.id,r.revision,r.statut FROM tetikasa_participation_reception r JOIN tetikasa_participation d ON d.id=r.id_participation WHERE d.id_projet=$1 ORDER BY r.id',[p.id]),
  paiements:await rows('SELECT e.id,e.revision,e.statut FROM tetikasa_depense_paiement e JOIN tetikasa_depense q ON q.id=e.id_depense WHERE q.id_projet=$1 ORDER BY e.id',[p.id]),
  tonona:await rows('SELECT id,statut,revision,reliquat_annule,realise_montant::text,realise_quantite::text FROM tonona WHERE id_tetikasa=$1 ORDER BY id',[p.id]),
  reaffectations:await rows('SELECT id,statut,revision,id_affectation,id_destination,id_reaffectation_origine,montant::text FROM tetikasa_reaffectation WHERE id_projet=$1 ORDER BY id',[p.id])};
}
function checkMaterialTreatment(sources,treatments){
 if(!Array.isArray(treatments)||treatments.length>500)throw fail('TET_D_INVALID');
 for(const source of sources.filter(x=>x.restant==null||scaled(x.restant,3)>0n)){
  const treatment=treatments.find(x=>x.id===source.id&&x.origine===source.origine);
  // No unapproved stock transfer workflow: retain in place with an explicit
  // accountable destination, or block for a specific business arbitration.
  if(!treatment||treatment.decision!=='CONSERVATION_PROJET'||!text(treatment.motif,2000,true))throw fail('TET_D_MATERIAL_TREATMENT_REQUIRED',409);
 }
}
export async function proposeClosure(auth,key,projectId,body){
 fields(body,['revision','motif','resultats','traitement_materiel']);
 return write(auth,key,projectId,'CLOTURE_DEMANDER',body,async(a,p,b)=>{
  revision({revision:p.realisation_revision},b.revision);
  if(await first("SELECT id FROM tetikasa_cloture WHERE id_projet=$1 AND statut<>'REFUSEE'",[p.id]))throw fail('TET_D_STATE',409);
  const snapshot=await closureSnapshot(auth,p);
  const dossier=await first('INSERT INTO tetikasa_cloture(id_projet,motif,resultats,traitement_materiel,bilan,empreinte,id_initiateur,personne_initiateur,signatures) VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8,$9::jsonb) RETURNING *',
   [p.id,text(b.motif,2000,true),text(b.resultats,10000,true),JSON.stringify(b.traitement_materiel??[]),JSON.stringify(snapshot),hash(snapshot),a.id,a.personne,JSON.stringify({initiateur:{...await first('SELECT nom,prenom FROM personne WHERE id=$1',[a.personne]),role:a.role}})]);
  await database.query("UPDATE tetikasa SET cloture_etat='PREPARATION' WHERE id=$1",[p.id]);
  await event(a,p,'CLOTURE_DEMANDEE',null,dossier,1);return dossier;
 },{management:true});
}
export async function refreshClosure(auth,key,projectId,closureId,body){
 fields(body,['revision','resultats','motif','traitement_materiel']);
 return write(auth,key,projectId,'CLOTURE_ACTUALISER',bodyWithId(body,closureId),async(a,p,b)=>{
  const old=await first("SELECT * FROM tetikasa_cloture WHERE id=$1 AND id_projet=$2 AND statut='PREPARATION' FOR UPDATE",[id(closureId),p.id]);
  if(!old)throw fail('TET_D_NOT_FOUND',404);revision(old,b.revision);
  if(old.personne_initiateur!==a.personne)throw fail('TET_D_FORBIDDEN',403);
  const snapshot=await closureSnapshot(auth,p);
  const dossier=await first('UPDATE tetikasa_cloture SET motif=$2,resultats=$3,traitement_materiel=$4::jsonb,bilan=$5::jsonb,empreinte=$6,revision=revision+1 WHERE id=$1 RETURNING *',[old.id,text(b.motif,2000,true),text(b.resultats,10000,true),JSON.stringify(b.traitement_materiel??[]),JSON.stringify(snapshot),hash(snapshot)]);
  await event(a,p,'CLOTURE_ACTUALISEE',old,dossier,dossier.revision);return dossier;
 },{management:true});
}
export async function decideClosure(auth,key,projectId,closureId,body){
 fields(body,['revision','action','motif','pin']);if(!['VALIDER','REFUSER'].includes(body.action))throw fail('TET_D_INVALID');
 return write(auth,key,projectId,'CLOTURE_DECIDER',bodyWithId(body,closureId),async(a,p,b)=>{
  const old=await first('SELECT * FROM tetikasa_cloture WHERE id=$1 AND id_projet=$2 FOR UPDATE',[id(closureId),p.id]);if(!old)throw fail('TET_D_NOT_FOUND',404);
  revision(old,b.revision);independent(a,old.personne_initiateur);if(old.statut!=='PREPARATION')throw fail('TET_D_STATE',409);
  if(b.action==='VALIDER'){
   const snapshot=await closureSnapshot(auth,p);if(hash(snapshot)!==old.empreinte)throw fail('TET_D_BALANCE_STALE',409);
   const blockers=await rows('SELECT * FROM tetikasa_cloture_blocages($1)',[p.id]);if(blockers.length)throw Object.assign(fail('TET_D_CLOSURE_BLOCKED',409),{blocages:blockers});
   checkMaterialTreatment(snapshot.materiel,old.traitement_materiel);
  }else text(b.motif,2000,true);
  const result=await first('UPDATE tetikasa_cloture SET statut=$2,id_validateur=$3,personne_validateur=$4,date_validation=clock_timestamp(),signatures=signatures||$5::jsonb,revision=revision+1 WHERE id=$1 RETURNING *',[old.id,b.action==='VALIDER'?'VALIDEE':'REFUSEE',a.id,a.personne,JSON.stringify({validateur:{...await first('SELECT nom,prenom FROM personne WHERE id=$1',[a.personne]),role:a.role}})]);
  await database.query('UPDATE tetikasa SET cloture_etat=$2 WHERE id=$1',[p.id,b.action==='VALIDER'?'CLOTURE':'OUVERT']);
  await event(a,p,b.action==='VALIDER'?'CLOTURE_VALIDEE':'CLOTURE_REFUSEE',old,{...result,motif_decision:text(b.motif,2000)},result.revision);return result;
 },{pin:true,management:true});
}
export async function proposeTransfer(auth,key,projectId,body){
 fields(body,['id_affectation','id_destination','id_reaffectation_origine','revision_origine','montant','motif','autorisation_destination','id_piece_autorisation','pin']);
 return write(auth,key,projectId,'REAFFECTATION_PROPOSER',body,async(a,p,b)=>{
  if(p.realisation_etat!=='TERMINE')throw fail('TET_D_STATE',409);
  const lot=(await fundingLots(p.id,p.perimetre_financier,p.devise)).find(x=>x.id===id(b.id_affectation));
  const amount=decimal(b.montant),waiting=b.id_reaffectation_origine?(await waitingFunds(p.id)).find(x=>x.id===id(b.id_reaffectation_origine)):null;
  if(b.id_reaffectation_origine){if(!waiting||waiting.id_affectation!==lot?.id||!b.id_destination)throw fail('TET_D_SOURCE_INVALID',409);revision(waiting,b.revision_origine)}
  if(!lot||lot.objet_flux!=='DON'||cents(amount)>cents(waiting?waiting.disponible:lot.libre))throw fail('TET_D_FUNDS_ENGAGED',409);
  const m=await first('INSERT INTO tetikasa_reaffectation(id_projet,id_affectation,id_destination,montant,motif,autorisation_destination,id_piece_autorisation,id_initiateur,personne_initiateur,id_reaffectation_origine) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *',
   [p.id,lot.id,b.id_destination?id(b.id_destination):null,amount,text(b.motif,2000,true),text(b.autorisation_destination,4000,true),id(b.id_piece_autorisation),a.id,a.personne,waiting?.id??null]);
  await event(a,p,'REAFFECTATION_PROPOSEE',null,m,m.revision);return m;
 },{pin:true,management:true,closed:true});
}
export async function decideTransfer(auth,key,projectId,transferId,body){
 fields(body,['revision','action','motif','pin']);if(!['VALIDER','REFUSER'].includes(body.action))throw fail('TET_D_INVALID');
 return write(auth,key,projectId,'REAFFECTATION_DECIDER',bodyWithId(body,transferId),async(a,p,b)=>{
  const m=await first('SELECT * FROM tetikasa_reaffectation WHERE id=$1 AND id_projet=$2 FOR UPDATE',[id(transferId),p.id]);if(!m)throw fail('TET_D_NOT_FOUND',404);revision(m,b.revision);independent(a,m.personne_initiateur);
  if(m.statut!=='PROPOSEE')throw fail('TET_D_STATE',409);
  if(b.action==='VALIDER'){
   const lots=await fundingLots(p.id,p.perimetre_financier,p.devise),lot=lots.find(x=>x.id===m.id_affectation);
   const waiting=m.id_reaffectation_origine?(await waitingFunds(p.id)).find(x=>x.id===m.id_reaffectation_origine):null;
   if(!lot||m.id_reaffectation_origine&&!waiting||cents(m.montant)>cents(waiting?waiting.disponible:lot.libre))throw fail('TET_D_FUNDS_ENGAGED',409);
   if(m.id_destination){const{p:target}=await project(auth,m.id_destination,{write:true});if(target.statut!=='MISOKATRA'||target.devise!==p.devise||target.perimetre_financier!==p.perimetre_financier)throw fail('TET_D_DESTINATION_INVALID',409)}
  }else text(b.motif,2000,true);
  const result=await first('UPDATE tetikasa_reaffectation SET statut=$2,id_validateur=$3,personne_validateur=$4,date_validation=clock_timestamp(),revision=revision+1 WHERE id=$1 RETURNING *',[m.id,b.action==='VALIDER'?'VALIDEE':'REFUSEE',a.id,a.personne]);
  if(b.action==='VALIDER'&&m.id_destination){const source=await first('SELECT id_reception FROM tetikasa_participation_affectation WHERE id=$1',[m.id_affectation]);await database.query('INSERT INTO tetikasa_participation_affectation(id_reception,id_projet,montant,id_acteur,id_reaffectation) VALUES($1,$2,$3,$4,$5)',[source.id_reception,m.id_destination,m.montant,a.id,m.id]);}
  await event(a,p,'REAFFECTATION_'+b.action,m,{...result,motif_decision:text(b.motif,2000)},result.revision);return result;
 },{pin:true,management:true,closed:true});
}

const visible=`($1::boolean OR s.code='MISOKATRA')`;
export async function transparency(auth,kind,query={}){
 const a=actor(auth);if(!['projets','entrees','sorties'].includes(kind))throw fail('TET_D_INVALID');
 const pag=pagination(query),all=manager(a)||a.role==='BUREAU_ZANAKA_AMPIELEZANA';
 const projectId=query.projet?id(query.projet):null;
 if(query.perimetre&&!['EGLISE','ZA'].includes(query.perimetre))throw fail('TET_D_INVALID');
 if(query.devise&&!/^[A-Z]{3}$/.test(query.devise))throw fail('TET_D_INVALID');
 const args=[all,projectId,query.perimetre??null,query.devise??null,'%'+pag.search+'%'];
 const where=`${visible} AND ($2::uuid IS NULL OR t.id=$2) AND ($3::text IS NULL OR t.perimetre_financier=$3) AND ($4::text IS NULL OR t.devise=$4)`;
 return database.transaction(async()=>{
  await database.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  if(kind==='projets'){
   const count=await first(`SELECT count(*)::integer AS total FROM tetikasa t JOIN statut_tetikasa s ON s.id=t.id_statut_tetikasa WHERE ${where} AND t.titre ILIKE $5`,args);
   const pageRows=await rows(`SELECT t.*,s.code AS statut FROM tetikasa t JOIN statut_tetikasa s ON s.id=t.id_statut_tetikasa WHERE ${where} AND t.titre ILIKE $5 ORDER BY t.date_creation ${pag.sort},t.id ${pag.sort} LIMIT 20 OFFSET $6`,[...args,pag.offset]);
   if(query.compact==='1')return{items:pageRows.map(p=>({id:p.id,titre:p.titre})),pagination:{page:pag.page,limit:20,total:count.total}};
   const items=[];for(const p of pageRows){items.push({id:p.id,titre:p.titre,statut:p.statut,realisation_etat:p.realisation_etat,cloture_etat:p.cloture_etat,avancement:physicalProgress(await actions(p.id)),finances:await summary(auth,p)})}
   // Exact aggregates by currency and scope. Never add currencies together.
   const groupes=await rows(`SELECT t.devise,t.perimetre_financier,count(*)::integer AS projets,
    coalesce(sum((SELECT sum(b.quantite*b.prix_unitaire_estime) FROM tetikasa_ligne_budget b WHERE b.id_tetikasa=t.id)),0)::text AS budget,
    coalesce(sum((SELECT sum(f.capacite) FROM tetikasa_fonds_affectations f WHERE f.id_projet=t.id AND f.objet_flux='DON')),0)::text AS monetaire_affecte,
    coalesce(sum((SELECT sum(f.valeur_non_monetaire) FROM tetikasa_participation_affectation f JOIN tetikasa_participation_reception r ON r.id=f.id_reception WHERE f.id_projet=t.id AND r.montant IS NULL AND r.statut='VALIDEE' AND NOT r.annulation_rectificative AND NOT EXISTS(SELECT 1 FROM tetikasa_participation_reception c WHERE c.id_corrigee=r.id AND c.statut='VALIDEE'))),0)::text AS non_monetaire_affecte,
    coalesce(sum((SELECT count(*) FROM tetikasa_participation_affectation f JOIN tetikasa_participation_reception r ON r.id=f.id_reception WHERE f.id_projet=t.id AND r.montant IS NULL AND r.valeur_non_monetaire IS NULL AND r.statut='VALIDEE' AND NOT r.annulation_rectificative AND NOT EXISTS(SELECT 1 FROM tetikasa_participation_reception c WHERE c.id_corrigee=r.id AND c.statut='VALIDEE'))),0)::integer AS valeurs_inconnues
    FROM tetikasa t JOIN statut_tetikasa s ON s.id=t.id_statut_tetikasa WHERE ${where} AND t.titre ILIKE $5 GROUP BY t.devise,t.perimetre_financier ORDER BY t.devise,t.perimetre_financier`,args);
   const treasury=[];for(const g of groupes)if(g.perimetre_financier){
    const balances=await cashBalances(g.perimetre_financier,g.devise);
    const waiting=await first("SELECT coalesce(sum(m.montant-coalesce((SELECT sum(c.montant) FROM tetikasa_reaffectation c WHERE c.id_reaffectation_origine=m.id AND c.statut='VALIDEE'),0)),0)::text AS montant FROM tetikasa_reaffectation m JOIN tetikasa t ON t.id=m.id_projet WHERE m.statut='VALIDEE' AND m.id_destination IS NULL AND t.perimetre_financier=$1 AND t.devise=$2",[g.perimetre_financier,g.devise]);
    treasury.push(manager(a)?{...balances,reaffecte_en_attente:waiting.montant}:{perimetre:g.perimetre_financier,devise:g.devise,confie:balances.confie,confie_affecte:balances.confie_affecte,non_affecte:balances.non_affecte,reaffecte_en_attente:waiting.montant});
   }
   return{items,pagination:{page:pag.page,limit:20,total:count.total},groupes,tresorerie:treasury};
  }
  const isIn=kind==='entrees';
  const source=isIn?`tetikasa_participation_reception r JOIN tetikasa_participation d ON d.id=r.id_participation LEFT JOIN tetikasa t ON t.id=d.id_projet LEFT JOIN statut_tetikasa s ON s.id=t.id_statut_tetikasa`:
   `tetikasa_depense_paiement r JOIN tetikasa_depense q ON q.id=r.id_depense JOIN tetikasa t ON t.id=q.id_projet JOIN statut_tetikasa s ON s.id=t.id_statut_tetikasa`;
  const flow=isIn?'d.objet_flux':"'DECAISSEMENT'",nature=isIn?'d.nature':"'LELA_VOLA'";
  const time=isIn?'coalesce(r.date_validation,r.date_confirmation)':'r.date_paiement';
  const sourceWhere=isIn?`(${where} OR (t.id IS NULL AND $1::boolean AND $2::uuid IS NULL AND ($3::text IS NULL OR d.perimetre_financier=$3) AND ($4::text IS NULL OR d.devise=$4)))`:
   `r.statut IN ('EFFECTUE','VALIDEE') AND ${where}`;
  const filter=`${sourceWhere} AND (coalesce(t.titre,'') ILIKE $5 OR ${isIn?'r.reference_recu':'r.reference'} ILIKE $5)
   AND ($6::date IS NULL OR ${time}::date >=$6) AND ($7::date IS NULL OR ${time}::date<=$7)
   AND ($8::text IS NULL OR ${nature}=$8) AND ($9::text IS NULL OR ${flow}=$9)
   AND ($10::text IS NULL OR r.mode=$10) AND ($11::text IS NULL OR r.statut=$11)`;
  const vals=[...args,pag.start,pag.end,query.nature??null,query.flux??null,query.mode??null,query.statut??null];
  const count=await first(`SELECT count(*)::integer AS total FROM ${source} WHERE ${filter}`,vals);
  const projection=isIn?`r.id,r.reference_recu AS reference,coalesce(r.date_validation,r.date_confirmation) AS date,r.id_corrigee AS correction_de,r.statut,r.montant::text,r.quantite::text,r.unite,r.valeur_non_monetaire::text,r.annulation_rectificative,${nature} AS nature,${flow} AS flux,d.devise,
   r.statut='VALIDEE' AND NOT EXISTS(SELECT 1 FROM tetikasa_participation_reception c WHERE c.id_corrigee=r.id AND c.statut='VALIDEE') AS officielle,
   CASE WHEN r.statut='VALIDEE' AND ($13::boolean OR d.id_contributeur=$14::uuid) THEN r.id ELSE NULL END AS id_recu`:
   `r.id,r.reference,r.date_paiement AS date,r.id_corrige AS correction_de,r.statut,r.montant::text,q.devise,q.objet,q.type_depense,q.id_ligne_budget,r.mode,
   NOT EXISTS(SELECT 1 FROM tetikasa_depense_paiement c WHERE c.id_corrige=r.id AND c.statut='VALIDEE') AS officielle,
   (SELECT coalesce(sum(j.montant),0)::text FROM tetikasa_depense_justification j WHERE j.id_paiement=tetikasa_paiement_racine(r.id) AND j.statut='VALIDEE') AS justifie,
   CASE WHEN $13::boolean OR q.id_demandeur=$15::uuid OR q.id_beneficiaire=$14::uuid OR EXISTS(SELECT 1 FROM tetikasa_responsable rp WHERE rp.id_tetikasa=t.id AND rp.id_personne=$14 AND rp.type_responsabilite='PRINCIPAL') THEN q.id ELSE NULL END AS id_depense`;
  // Explicit safe projection: no donor names, phone numbers, external payment
  // references, storage paths or original documents are sent to ordinary members.
  const items=await rows(`SELECT ${projection},t.id AS id_projet,t.titre FROM ${source} WHERE ${filter} ORDER BY ${time} ${pag.sort},r.id ${pag.sort} LIMIT 20 OFFSET $12`,[...vals,pag.offset,manager(a),a.personne,...(isIn?[]:[a.id])]);
  return{items,pagination:{page:pag.page,limit:20,total:count.total}};
 });
}
