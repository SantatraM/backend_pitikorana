import {readParticipationList} from './tetikasaParticipationRead.js';
import database from '../config/db.js';
import {createHash,randomUUID} from 'node:crypto';
import {assertTetikasaOpenToParticipation} from './tetikasaParticipation.policy.js';
import {financePinService} from './tetikasaFinancePin.service.js';
import {actor,manager,id,text,date,decimal,product,scaled,unscaled,revision,independent,fields,natures,fail,realization} from './tetikasaFinance.policy.js';
import {uploadStorageObject,downloadStorageObject,getStorageBucketInfo} from './storage.service.js';
import {lockCash,expenseAccess,assertReceiptCapacity,recordArbitrage} from './tetikasaCashLedger.js';
import {receptionModes,receptionProof,receptionReference} from './tetikasaReception.policy.js';
import {assertReceptionMode,authorizedReceptionDestination,publishedReceptionAccounts} from './tetikasaReception.repository.js';

const bucket='tetikasa-participations-prive';
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>[k,canonical(v[k])])):v;
const hash=v=>createHash('sha256').update(typeof v==='string'?v:JSON.stringify(canonical(v))).digest('hex');
const civilDates=row=>{if(!row)return row;const copy={...row};for(const key of ['date_declaree','date_reception','date_valeur','date_prevue'])if(copy[key] instanceof Date){const d=copy[key];copy[key]=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}return copy;};
const one=async(sql,a=[])=> civilDates((await database.query(sql,a)).rows[0]);
const list=async(sql,a=[])=> (await database.query(sql,a)).rows.map(civilDates);
export async function command(auth,key,action,input,work){
 const a=actor(auth),cle=id(key),empreinte=hash({action,input});
 return database.transaction(async()=>{
  await database.query('INSERT INTO tetikasa_participation_commande(id_compte,cle,action,empreinte) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[a.id,cle,action,empreinte]);
  const previous=await one('SELECT * FROM tetikasa_participation_commande WHERE id_compte=$1 AND cle=$2 FOR UPDATE',[a.id,cle]);
  if(previous.empreinte!==empreinte)throw fail('PART_IDEMPOTENCY_CONFLICT',409);
  if(previous.reponse!==null)return previous.reponse;
  const result=await work(a);await database.query('UPDATE tetikasa_participation_commande SET reponse=$3::jsonb WHERE id_compte=$1 AND cle=$2',[a.id,cle,JSON.stringify(result)]);return result;
 });
}
export async function audit(a,action,{participation=null,reception=null,habilitation=null,projet=null,depense=null},before,after,rev=null){
 const event=await one('INSERT INTO tetikasa_participation_historique(id_participation,id_reception,id_habilitation,id_projet,action,id_acteur,donnees_avant,donnees_apres,revision,id_depense) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10) RETURNING id',[participation,reception,habilitation,projet,action,a.id,before?JSON.stringify(before):null,after?JSON.stringify(after):null,rev,depense]);
 if(participation)await database.query(`INSERT INTO tetikasa_participation_notification(id_evenement,id_compte)
 SELECT $1,c.id FROM tetikasa_participation p JOIN compte_membre c ON c.id_personne=p.id_contributeur WHERE p.id=$2 ON CONFLICT DO NOTHING`,[event.id,participation]);
 if(depense)await database.query(`INSERT INTO tetikasa_participation_notification(id_evenement,id_compte) SELECT $1,c.id FROM tetikasa_depense q JOIN compte_membre c ON c.id=q.id_demandeur OR c.id_personne=q.id_beneficiaire WHERE q.id=$2 ON CONFLICT DO NOTHING`,[event.id,depense]);
 return event.id;
}
async function project(projectId){const p=await one('SELECT t.*,s.code AS statut FROM tetikasa t JOIN statut_tetikasa s ON s.id=t.id_statut_tetikasa WHERE t.id=$1 FOR UPDATE OF t',[id(projectId)]);if(!p)throw fail('PART_NOT_FOUND',404);return p;}
async function financialContext(d,{locked=true}={}){
 if(d.id_projet){if(locked)return project(d.id_projet);const p=await one('SELECT t.*,s.code AS statut FROM tetikasa t JOIN statut_tetikasa s ON s.id=t.id_statut_tetikasa WHERE t.id=$1',[d.id_projet]);if(!p)throw fail('PART_NOT_FOUND',404);return p;}
 if(!['EGLISE','ZA'].includes(d.perimetre_financier)||!/^([A-Z]{3})$/.test(d.devise??''))throw fail('FIN_SCOPE_REQUIRED',409);
 return{id:null,titre:null,perimetre_financier:d.perimetre_financier,devise:d.devise};
}
async function authorized(a,p,financial){
 if(!p.perimetre_financier)throw fail('PART_SCOPE_REQUIRED',409);
 if(manager(a))return;
 if(financial){if(await one("SELECT id FROM tetikasa_habilitation WHERE id_compte=$1 AND perimetre=$2 AND etat='ACTIF' FOR SHARE",[a.id,p.perimetre_financier]))return;}
 else if(await one("SELECT id FROM tetikasa_responsable WHERE id_tetikasa=$1 AND id_personne=$2 AND type_responsabilite='PRINCIPAL' FOR SHARE",[p.id,a.personne]))return;
 throw fail('PART_FORBIDDEN',403);
}
async function canRead(a,p){
 if(manager(a)||p.id_compte_auteur===a.id||p.id_contributeur===a.personne)return true;
 if(!p.id_projet)return !!await one("SELECT id FROM tetikasa_habilitation WHERE id_compte=$1 AND perimetre=$2 AND etat='ACTIF'",[a.id,p.perimetre_financier]);
 return !!await one(`SELECT 1 FROM tetikasa t WHERE t.id=$1 AND (
 EXISTS(SELECT 1 FROM tetikasa_habilitation h WHERE h.id_compte=$2 AND h.perimetre=t.perimetre_financier AND h.etat='ACTIF')
 OR ($3::boolean AND EXISTS(SELECT 1 FROM tetikasa_responsable r WHERE r.id_tetikasa=t.id AND r.id_personne=$4 AND r.type_responsabilite='PRINCIPAL')))`,[p.id_projet,a.id,p.nature!=='LELA_VOLA',a.personne]);
}
async function dossier(a,participationId){const p=await one('SELECT * FROM tetikasa_participation WHERE id=$1',[id(participationId)]);if(!p||!await canRead(a,p))throw fail('PART_NOT_FOUND',404);return p;}
async function personName(person){if(!person)return null;const p=await one('SELECT nom,prenom FROM personne WHERE id=$1',[person]);if(!p)throw fail('PART_INVALID');return[p.nom,p.prenom].filter(Boolean).join(' ');}
async function scope(a){if(!manager(a))throw fail('PART_FORBIDDEN',403);}
async function pin(auth,value,action){await financePinService.verifyPersonalPin({actor:actor(auth),pin:value,context:{action}});}
const ref=receptionReference;

export async function financeContext(auth){
 const a=actor(auth);
 const habilitations=await list(`SELECT h.*,p.nom,p.prenom FROM tetikasa_habilitation h JOIN compte_membre c ON c.id=h.id_compte JOIN personne p ON p.id=c.id_personne WHERE $1::boolean OR h.id_compte=$2 ORDER BY date_attribution DESC`,[manager(a),a.id]);
 return{gestionnaire:manager(a),habilitations,comptes_reception:await publishedReceptionAccounts(a),pin_eligible:manager(a)||habilitations.some(h=>h.etat==='ACTIF'),historique_habilitations:manager(a)?await list('SELECT action,date_action,id_acteur,donnees_avant,donnees_apres FROM tetikasa_participation_historique WHERE id_habilitation IS NOT NULL ORDER BY date_action DESC LIMIT 100'):[]};
}
export async function searchFinanceAccounts(auth,query){const a=actor(auth);await scope(a);const term=text(query,100,true);if(term.length<2)return[];return list(`SELECT c.id,p.nom,p.prenom,r.code AS role FROM compte_membre c JOIN personne p ON p.id=c.id_personne JOIN role r ON r.id=c.id_role JOIN statut_compte_membre s ON s.id=c.id_statut_compte WHERE s.code='ACTIF' AND (p.nom ILIKE $1 OR p.prenom ILIKE $1) ORDER BY p.nom LIMIT 20`,['%'+term+'%']);}
export async function searchContributors(auth,projectId,query,nature){const a=actor(auth),p=await project(projectId);await authorized(a,p,nature==='LELA_VOLA');const term=text(query,100,true);if(term.length<2)return[];return list('SELECT id,nom,prenom FROM personne WHERE nom ILIKE $1 OR prenom ILIKE $1 ORDER BY nom LIMIT 20',['%'+term+'%']);}
export async function searchTrustContributors(auth,perimetre,query){const a=actor(auth),p=await financialContext({perimetre_financier:perimetre,devise:'MGA'});await authorized(a,p,true);const term=text(query,100,true);return term.length<2?[]:list('SELECT id,nom,prenom FROM personne WHERE nom ILIKE $1 OR prenom ILIKE $1 ORDER BY nom LIMIT 20',['%'+term+'%']);}
export async function manageHabilitation(auth,key,body,revokeId=null){
 fields(body,revokeId?['revision','motif','pin']:['id_compte','perimetre','pin']);const a=actor(auth);await scope(a);
 await pin(auth,body.pin,revokeId?'TET_HABILITATION_REVOQUER':'TET_HABILITATION_ATTRIBUER');
 const {pin:_,...data}=body;
 return command(auth,key,revokeId?'HAB_REVOQUER':'HAB_ATTRIBUER',{id:revokeId,...data},async()=>{
  if(revokeId){const h=await one('SELECT * FROM tetikasa_habilitation WHERE id=$1 FOR UPDATE',[id(revokeId)]);if(!h)throw fail('PART_NOT_FOUND',404);revision(h,body.revision);if(h.etat!=='ACTIF')throw fail('PART_STATE',409);
   const updated=await one("UPDATE tetikasa_habilitation SET etat='REVOQUE',date_revocation=clock_timestamp(),id_revocation=$2,motif_revocation=$3,revision=revision+1 WHERE id=$1 RETURNING *",[h.id,a.id,text(body.motif,1000,true)]);await audit(a,'HABILITATION_REVOQUEE',{habilitation:h.id},h,updated,updated.revision);return updated;}
  if(!['EGLISE','ZA'].includes(data.perimetre))throw fail('PART_INVALID');
  const active=await one("SELECT c.id FROM compte_membre c JOIN statut_compte_membre s ON s.id=c.id_statut_compte WHERE c.id=$1 AND s.code='ACTIF' FOR SHARE OF c",[id(data.id_compte)]);if(!active)throw fail('PART_INVALID');
  const h=await one('INSERT INTO tetikasa_habilitation(id_compte,perimetre,id_attribution) VALUES($1,$2,$3) RETURNING *',[active.id,data.perimetre,a.id]);await audit(a,'HABILITATION_ATTRIBUEE',{habilitation:h.id},null,h,1);return h;
 });
}
export async function setProjectScope(auth,key,projectId,body){
 fields(body,['revision','perimetre']);const a=actor(auth);await scope(a);if(!['EGLISE','ZA'].includes(body.perimetre))throw fail('PART_INVALID');
 return command(auth,key,'PERIMETRE',{projectId,...body},async()=>{
  const p=await project(projectId),r=await one(`SELECT to_char(date_modification AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS revision FROM tetikasa WHERE id=$1`,[p.id]);
  if(r.revision!==body.revision)throw fail('PART_REVISION_CONFLICT',409);
  if(p.perimetre_financier===body.perimetre)return{id:p.id,perimetre_financier:body.perimetre};
  // Scope cannot be changed after real receipts; prevents moving authority retroactively.
  if(await one('SELECT r.id FROM tetikasa_participation_reception r JOIN tetikasa_participation d ON d.id=r.id_participation WHERE d.id_projet=$1 LIMIT 1',[p.id]))throw fail('PART_SCOPE_FROZEN',409);
  if(await one('SELECT id FROM tetikasa_depense WHERE id_projet=$1 LIMIT 1',[p.id])||await one('SELECT id FROM tetikasa_participation_affectation WHERE id_projet=$1 LIMIT 1',[p.id]))throw fail('PART_SCOPE_FROZEN',409);
  await database.query("UPDATE tetikasa SET perimetre_financier=$2,date_modification=GREATEST(clock_timestamp(),date_modification+interval '1 microsecond') WHERE id=$1",[p.id,body.perimetre]);
  await audit(a,'PERIMETRE_PROJET',{projet:p.id},{perimetre:p.perimetre_financier},{perimetre:body.perimetre});return{id:p.id,perimetre_financier:body.perimetre};
 });
}

export async function declareParticipation(auth,key,body){
 fields(body,['id_projet','perimetre_financier','devise','objet_flux','id_paiement_origine','nature','id_contributeur','donateur_externe','intermediaire','designation','description','montant_declare','quantite_declaree','unite','mode','reference_externe_declaree','date_declaree','id_compte_reception','id_ressource','id_ligne_budget','id_tonona','precision_moyen']);
 return command(auth,key,'DECLARER',body,async a=>{
  const source=body.id_tonona?await one('SELECT * FROM tonona WHERE id=$1 FOR UPDATE',[id(body.id_tonona)]):null;
  let origin=null;
  const flow=body.objet_flux??'DON';if(!['DON','RESTITUTION','REMBOURSEMENT'].includes(flow))throw fail('PART_INVALID');
  if(flow!=='DON'){
   origin=await one('SELECT * FROM tetikasa_depense_paiements_effectifs WHERE racine=$1',[id(body.id_paiement_origine)]);if(!origin||body.nature!=='LELA_VOLA'||body.id_tonona)throw fail('FIN_RETURN_ORIGIN_INVALID');
   const access=await expenseAccess(a,origin.id_depense);if(!access.operator&&!access.principal&&access.q.id_beneficiaire!==a.personne)throw fail('PART_FORBIDDEN',403);
   if(body.id_projet&&body.id_projet!==origin.id_projet)throw fail('FIN_RETURN_ORIGIN_INVALID');
  }else if(body.id_paiement_origine)throw fail('FIN_RETURN_ORIGIN_INVALID');
  const projectId=origin?.id_projet??body.id_projet??null;
  const p=projectId?await project(projectId):await financialContext({perimetre_financier:body.perimetre_financier,devise:body.devise??'MGA'});
  if(projectId&&flow==='DON')assertTetikasaOpenToParticipation(p.statut,p.cloture_etat);
  if(!projectId&&(body.nature!=='LELA_VOLA'||body.id_tonona||body.id_ressource||body.id_ligne_budget))throw fail('PART_INVALID');
  if(origin&&(origin.perimetre!==p.perimetre_financier||origin.devise!==p.devise))throw fail('FIN_RETURN_ORIGIN_INVALID');
  if(!natures.includes(body.nature))throw fail('PART_INVALID');
  let contributeur=body.id_contributeur?id(body.id_contributeur):a.personne,externe=text(body.donateur_externe,250);
  if(externe)contributeur=null;
  if(contributeur!==a.personne){await authorized(a,p,body.nature==='LELA_VOLA');}
  if(contributeur)await personName(contributeur);
  const monetary=body.nature==='LELA_VOLA',montant=monetary?decimal(body.montant_declare):null;
  const quantite=!monetary&&body.quantite_declaree?decimal(body.quantite_declaree,12,3):null,unite=!monetary?text(body.unite,100):null;
  if(!!quantite!==!!unite||monetary&&!receptionModes.includes(body.mode))throw fail('PART_INVALID');
  if(monetary)await assertReceptionMode(body.mode,p.perimetre_financier);
  // A declaration records what the member reports, not a verified encashment.
  // Coordinates may be absent/unpublished; destination is mandatory at confirmation.
  const compte=monetary&&body.mode!=='ESPECES'&&body.id_compte_reception?id(body.id_compte_reception):null;
  if(compte)await authorizedReceptionDestination(compte,body.mode,p.perimetre_financier,p.devise);
  const precision=monetary&&body.mode==='AUTRE'?text(body.precision_moyen,500,true):null;
  if(body.id_tonona&&(!source||source.id_personne!==contributeur||source.id_tetikasa!==p.id||source.nature!==body.nature||source.statut==='ANNULE'||source.reliquat_annule))throw fail('PART_TONONA_INVALID');
  if(source&&(source.unite&&source.unite!==unite||source.id_ressource&&source.id_ressource!==body.id_ressource||source.id_ligne_budget&&source.id_ligne_budget!==body.id_ligne_budget))throw fail('PART_TONONA_INVALID');
  if(source&&!source.date_prevue)throw fail('PART_TONONA_DATE_REQUIRED',409);
  const d=await one(`INSERT INTO tetikasa_participation(id_projet,id_compte_auteur,id_contributeur,donateur_externe,intermediaire,nature,designation,description,montant_declare,quantite_declaree,unite,mode,reference_externe_declaree,date_declaree,id_compte_reception,id_ressource,id_ligne_budget,id_tonona,devise,perimetre_financier,objet_flux,id_paiement_origine,precision_moyen)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING *`,[p.id,a.id,contributeur,externe,text(body.intermediaire,250),body.nature,text(body.designation,300),text(body.description),montant,quantite,unite,monetary?body.mode:null,monetary?ref(body.reference_externe_declaree):null,date(body.date_declaree),compte,body.id_ressource?id(body.id_ressource):null,body.id_ligne_budget?id(body.id_ligne_budget):null,source?.id??null,p.devise,p.perimetre_financier,flow,origin?.racine??null,precision]);
  await audit(a,'DECLARATION',{participation:d.id},null,d,1);return d;
 });
}

export async function getParticipation(auth,participationId){
 const a=actor(auth),d=await dossier(a,participationId),p=await financialContext(d,{locked:false});
 let confirmer=false;try{await authorized(a,{...p,id:d.id_projet},d.nature==='LELA_VOLA');confirmer=true}catch{}
 const receptions=await list("SELECT r.*,to_char(r.date_reception,'YYYY-MM-DD') AS date_reception,coalesce(r.recu_snapshot->>'confirmateur',nullif(concat_ws(' ',pc.nom,pc.prenom),'')) AS confirmateur_nom,coalesce(r.recu_snapshot->>'validateur',nullif(concat_ws(' ',pv.nom,pv.prenom),'')) AS validateur_nom FROM tetikasa_participation_reception r LEFT JOIN personne pc ON pc.id=r.id_confirmateur LEFT JOIN personne pv ON pv.id=r.id_validateur WHERE r.id_participation=$1 ORDER BY r.date_confirmation,r.id",[d.id]);
 const source=d.id_tonona?await one('SELECT nature,quantite,revision,statut FROM tonona WHERE id=$1',[d.id_tonona]):null;
 return{...d,projet:{titre:p.titre,perimetre_financier:p.perimetre_financier,statut:p.statut,cloture_etat:p.cloture_etat},tonona_non_quantifiee:!!source&&source.nature!=='LELA_VOLA'&&source.quantite==null,tonona_revision:source?.revision??null,tonona_statut:source?.statut??null,contributeur:await personName(d.id_contributeur)??d.donateur_externe,receptions,permissions:{confirmer,valider:manager(a)},pieces:await list("SELECT id,nom,mime,taille,etat,id_auteur FROM tetikasa_participation_piece WHERE id_participation=$1 AND etat='DISPONIBLE' AND ($2::boolean OR id_auteur=$3)",[d.id,confirmer,a.id]),historique:await list('SELECT action,date_action,donnees_avant,donnees_apres,revision FROM tetikasa_participation_historique WHERE id_participation=$1 ORDER BY date_action,id',[d.id])};
}
export async function listParticipations(auth,options={}){return readParticipationList(database,auth,options);}

async function valuation(d,body,correction=false){
 if(body.annulation_totale&&!correction)throw fail('PART_STATE',409);
 if(d.nature==='LELA_VOLA')return{montant:body.annulation_totale?'0':decimal(body.montant,18,2,correction),quantite:null,unite:null,prix:null,valeur:null,source:null,justification:null};
 if(body.annulation_totale)return{montant:null,quantite:null,unite:null,prix:null,valeur:null,source:'INCONNUE',justification:text(body.justification_valeur,2000)};
 const q=body.quantite?decimal(body.quantite,12,3,correction):null,u=text(body.unite,100);
 if(!!q!==!!u||d.unite&&d.unite!==u)throw fail('PART_UNIT_INVALID');
 if(!['BUDGET','MARCHE','INCONNUE'].includes(body.source_valeur))throw fail('PART_INVALID');
 const justification=text(body.justification_valeur,2000);
 let prix=null;
 if(body.source_valeur==='BUDGET'){
  if(!d.id_ligne_budget||body.prix_budget_applicable!==true)throw fail('PART_BUDGET_UNIT_REQUIRED');
  const b=await one('SELECT prix_unitaire_estime FROM tetikasa_ligne_budget WHERE id=$1 AND id_tetikasa=$2 FOR SHARE',[d.id_ligne_budget,d.id_projet]);if(!b||!q)throw fail('PART_INVALID');prix=decimal(String(b.prix_unitaire_estime),18,2,true);
 }else if(body.source_valeur==='MARCHE'){
  if(!justification||!q)throw fail('PART_VALUE_PROOF_REQUIRED');prix=decimal(body.prix_unitaire,18,2,true);
 }else if(body.prix_unitaire!=null&&body.prix_unitaire!=='')throw fail('PART_INVALID');
 if(d.id_ligne_budget&&body.source_valeur!=='BUDGET'&&!justification)throw fail('PART_VALUE_PROOF_REQUIRED');
 return{montant:null,quantite:q,unite:u,prix,valeur:prix===null?null:product(q,prix),source:body.source_valeur,justification};
}
const receptionFields=['revision','pin','montant','quantite','unite','date_reception','mode','id_compte_reception','reference_externe','source_valeur','prix_unitaire','justification_valeur','prix_budget_applicable','id_piece','credit_reel_verifie','recu_signe_verifie','realisation_constatee','motif_correction','annulation_totale','absence_reception_verifiee','encaissement_effectif_verifie','reception_effective_verifiee','precision_moyen'];
export async function confirmReception(auth,key,participationId,body,{regularise=null,corrige=null}={}){
 fields(body,receptionFields);const a=actor(auth),d=await dossier(a,participationId);
 for(const k of ['credit_reel_verifie','recu_signe_verifie','realisation_constatee','prix_budget_applicable','annulation_totale','absence_reception_verifiee','encaissement_effectif_verifie','reception_effective_verifiee'])if(body[k]!==undefined&&typeof body[k]!=='boolean')throw fail('PART_INVALID');
 const prior=regularise?await one('SELECT * FROM tetikasa_participation_reception WHERE id=$1 AND id_participation=$2',[id(regularise),d.id]):null;
 const correctionRequest=!!corrige||!!prior?.id_corrigee;
 if(d.nature==='LELA_VOLA'||correctionRequest)await pin(auth,body.pin,correctionRequest?'TET_CORRECTION':'TET_CONFIRMATION');
 const {pin:_,...data}=body;
 return command(auth,key,'CONFIRMER',{participationId,regularise,corrige,...data},async()=>{
  if(d.id_tonona)await one('SELECT id FROM tonona WHERE id=$1 FOR UPDATE',[d.id_tonona]);
  const p=await financialContext(d);
  if(d.perimetre_financier&&p.perimetre_financier!==d.perimetre_financier)throw fail('FIN_SCOPE_MISMATCH',409);
  if(p.devise!==d.devise)throw fail('PART_CURRENCY_CHANGED',409);
  const current=regularise?await one('SELECT * FROM tetikasa_participation_reception WHERE id=$1 AND id_participation=$2 FOR UPDATE',[id(regularise),d.id]):null;
  const original=corrige?await one('SELECT * FROM tetikasa_participation_reception WHERE id=$1 AND id_participation=$2 FOR UPDATE',[id(corrige),d.id]):null;
  if(current?.id_corrigee&&!correctionRequest)throw fail('PART_REVISION_CONFLICT',409);
  await authorized(a,p,d.nature==='LELA_VOLA'||correctionRequest);
  if(regularise){if(!current)throw fail('PART_NOT_FOUND',404);revision(current,body.revision);if(!['A_CORRIGER','REFUSEE'].includes(current.statut))throw fail('PART_STATE',409)}
  else if(corrige){if(!original)throw fail('PART_NOT_FOUND',404);revision(original,body.revision);if(original.statut!=='VALIDEE'||await one('SELECT id FROM tetikasa_participation_reception WHERE id_corrigee=$1',[original.id]))throw fail('PART_STATE',409);text(body.motif_correction,2000,true)}
  else if(d.id_projet&&(d.objet_flux??'DON')==='DON')assertTetikasaOpenToParticipation(p.statut,p.cloture_etat);
  if(d.statut!=='DECLAREE')throw fail('PART_STATE',409);
  const isCorrection=!!original||!!current?.id_corrigee;
  const v=await valuation(d,body,isCorrection),financial=d.nature==='LELA_VOLA';
  const annulation=isCorrection&&(body.annulation_totale===true||v.montant==='0'||v.quantite==='0');
  const immutableSource=original??(current?.id_corrigee?current:null);
  const mode=immutableSource?.mode??(financial?body.mode:null);
  if(financial&&!receptionModes.includes(mode))throw fail('PART_INVALID');
  const compte=immutableSource?immutableSource.id_compte_reception:(financial&&mode!=='ESPECES'&&body.id_compte_reception?id(body.id_compte_reception):null);
  if(financial&&!isCorrection){
   // Disabling a means forbids NEW declarations, not settlement of an existing
   // declaration already made while it was enabled. A newly changed means must
   // still be enabled. The effective destination always remains controlled.
   if(mode!==d.mode&&(!current||mode!==current.mode))await assertReceptionMode(mode,p.perimetre_financier);
   if(mode!=='ESPECES')await authorizedReceptionDestination(compte,mode,p.perimetre_financier,p.devise);
  }
  const preuve=financial?receptionProof(mode,body,{zero:annulation}):null;
  if(annulation&&body.absence_reception_verifiee!==true)throw fail('PART_ACTUAL_RECEIPT_REQUIRED');
  if(!annulation&&mode==='ESPECES'&&body.recu_signe_verifie!==true)throw fail('PART_SIGNED_PROOF_REQUIRED');
  if(!annulation&&!financial&&body.realisation_constatee!==true)throw fail('PART_ACTUAL_RECEIPT_REQUIRED');
  const piece=await one("SELECT id FROM tetikasa_participation_piece WHERE id=$1 AND id_participation=$2 AND id_auteur=$3 AND etat='DISPONIBLE' FOR SHARE",[id(body.id_piece),d.id,a.id]);
  if(!piece)throw fail('PART_RECEIPT_PROOF_REQUIRED');
  const values=[v.montant,v.quantite,v.unite,v.prix,v.valeur,v.source,v.justification,mode,compte,financial?(immutableSource?.reference_externe??ref(body.reference_externe)):null,annulation?(original??current).date_reception:date(body.date_reception),a.personne,a.id];
  let r;
  if(current)r=await one(`UPDATE tetikasa_participation_reception SET montant=$1,quantite=$2,unite=$3,prix_unitaire=$4,valeur_non_monetaire=$5,source_valeur=$6,justification_valeur=$7,mode=$8,id_compte_reception=$9,reference_externe=$10,date_reception=$11,id_confirmateur=$12,id_compte_confirmateur=$13,date_confirmation=clock_timestamp(),date_valeur=CASE WHEN $6::text IS NOT NULL THEN current_date ELSE NULL END,
   statut='A_VALIDER',motif_decision=NULL,id_validateur=NULL,id_compte_validateur=NULL,date_validation=NULL,annulation_rectificative=$14,motif_correction=$15,preuve_reception=$17::jsonb,revision=revision+1 WHERE id=$16 RETURNING *`,[...values,annulation,current.id_corrigee?text(body.motif_correction,2000,true):null,current.id,preuve?JSON.stringify(preuve):null]);
  else r=await one(`INSERT INTO tetikasa_participation_reception(montant,quantite,unite,prix_unitaire,valeur_non_monetaire,source_valeur,justification_valeur,mode,id_compte_reception,reference_externe,date_reception,id_confirmateur,id_compte_confirmateur,id_participation,id_corrigee,motif_correction,annulation_rectificative,preuve_reception,date_valeur)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,CASE WHEN $6::text IS NOT NULL THEN current_date ELSE NULL END) RETURNING *`,[...values,d.id,original?.id??null,original?text(body.motif_correction,2000,true):null,annulation,preuve?JSON.stringify(preuve):null]);
  await database.query('INSERT INTO tetikasa_reception_piece(id_reception,id_piece) VALUES($1,$2) ON CONFLICT DO NOTHING',[r.id,piece.id]);
  await audit(a,current?'REGULARISATION':original?'CORRECTION_PROPOSEE':'RECEPTION_CONFIRMEE',{participation:d.id,reception:r.id},current??original,r,r.revision);return r;
 });
}

async function reconcile(a,d,complete,correction){
 if(!d.id_tonona)return;
 const t=await one('SELECT * FROM tonona WHERE id=$1 FOR UPDATE',[d.id_tonona]);
 const totals=await one(`SELECT coalesce(sum(r.montant),0)::text AS montant,coalesce(sum(r.quantite),0)::text AS quantite,count(*)::integer AS n
 FROM tetikasa_participation_reception r JOIN tetikasa_participation p ON p.id=r.id_participation
 WHERE p.id_tonona=$1 AND r.statut='VALIDEE' AND NOT r.annulation_rectificative AND NOT EXISTS(SELECT 1 FROM tetikasa_participation_reception c WHERE c.id_corrigee=r.id AND c.statut='VALIDEE')`,[t.id]);
 const explicit=complete||(!correction&&t.completion_explicitement_confirmee);
 if(complete&&(t.nature==='LELA_VOLA'||t.quantite!=null))throw fail('PART_COMPLETION_INVALID');
 const state=realization(t,totals.montant,totals.quantite,totals.n>0,explicit);
  const row=await one(`UPDATE tonona SET realise_montant=$2,realise_quantite=$3,statut=$4,completion_explicitement_confirmee=$5,reliquat_annule=reliquat_annule OR (statut='ANNULE'),engagement_verrouille=true,revision=revision+1,date_modification=GREATEST(clock_timestamp(),date_modification+interval '1 microsecond') WHERE id=$1 RETURNING *,to_char(date_prevue,'YYYY-MM-DD') AS date_prevue`,[t.id,totals.montant,t.quantite==null?null:totals.quantite,state.statut,explicit]);
 await database.query('INSERT INTO tonona_historique(id_tonona,action,donnees_avant,donnees_apres,id_compte_acteur,revision) VALUES($1,$2,$3::jsonb,$4::jsonb,$5,$6)',[t.id,'REALISATION',JSON.stringify(t),JSON.stringify(row),a.id,row.revision]);
 return row;
}
export async function decideReception(auth,key,receptionId,body){
 fields(body,['revision','action','motif','pin','clore_tonona']);const a=actor(auth);await scope(a);
 if(body.clore_tonona!==undefined&&typeof body.clore_tonona!=='boolean')throw fail('PART_INVALID');
 if(!['VALIDER','REFUSER','CORRIGER'].includes(body.action))throw fail('PART_INVALID');
 await pin(auth,body.pin,'TET_VALIDATION');const{pin:_,...data}=body;
 return command(auth,key,'DECIDER',{receptionId,...data},async()=>{
  const read=await one('SELECT id_participation FROM tetikasa_participation_reception WHERE id=$1',[id(receptionId)]);if(!read)throw fail('PART_NOT_FOUND',404);
  const d=await dossier(a,read.id_participation);
  if(d.id_tonona)await one('SELECT id FROM tonona WHERE id=$1 FOR UPDATE',[d.id_tonona]);
  {const context=await financialContext(d,{locked:false});await lockCash(context.perimetre_financier,d.devise);}
  const p=await financialContext(d); // received money remains regularisable after closure
  if(p.devise!==d.devise)throw fail('PART_CURRENCY_CHANGED',409);
  const r=await one('SELECT * FROM tetikasa_participation_reception WHERE id=$1 FOR UPDATE',[id(receptionId)]);
  revision(r,body.revision);independent(a,r.id_confirmateur);if(r.statut!=='A_VALIDER')throw fail('PART_STATE',409);
  if(r.id_corrigee){const parent=await one('SELECT * FROM tetikasa_participation_reception WHERE id=$1 FOR UPDATE',[r.id_corrigee]);if(parent.statut!=='VALIDEE'||await one("SELECT id FROM tetikasa_participation_reception WHERE id_corrigee=$1 AND statut='VALIDEE'",[parent.id]))throw fail('PART_STATE',409)}
  const approved=body.action==='VALIDER',status=approved?'VALIDEE':body.action==='REFUSER'?'REFUSEE':'A_CORRIGER';
  if(approved&&d.nature==='LELA_VOLA'&&r.preuve_reception)receptionProof(r.mode,r.preuve_reception,{zero:r.annulation_rectificative});
  if(approved&&d.nature==='LELA_VOLA'&&!r.id_corrigee&&r.mode!=='ESPECES')await authorizedReceptionDestination(r.id_compte_reception,r.mode,p.perimetre_financier,p.devise);
  if(approved&&d.nature==='LELA_VOLA')await assertReceiptCapacity(d,r,r.annulation_rectificative?'0':r.montant);
  if(approved&&d.nature==='FITAOVANA_ZAVATRA'&&r.id_corrigee){
   const used=await one("SELECT coalesce(sum(quantite),0)::text AS quantite FROM tetikasa_materiel_utilisation WHERE origine='DON' AND id_origine=tetikasa_reception_racine($1)",[r.id]);
   if(scaled(used.quantite,3)>scaled(r.annulation_rectificative?'0':r.quantite??'0',3))throw fail('FIN_ARBITRAGE_REQUIRED',409);
  }
  if(r.annulation_rectificative&&body.clore_tonona)throw fail('PART_COMPLETION_INVALID');
  const motif=approved?text(body.motif,2000):text(body.motif,2000,true);
  if(!await one('SELECT 1 FROM tetikasa_reception_piece rp JOIN tetikasa_participation_piece p ON p.id=rp.id_piece WHERE rp.id_reception=$1 AND p.etat=\'DISPONIBLE\' AND p.id_auteur=$2',[r.id,r.id_compte_confirmateur]))throw fail('PART_RECEIPT_PROOF_REQUIRED');
  const refRecu=approved?(r.id_corrigee?'RECT-':'ROS-')+r.id.replaceAll('-','').toUpperCase():null;
  const correctionReference=r.id_corrigee?(await one('SELECT * FROM tetikasa_participation_reception WHERE id=$1',[r.id_corrigee])).reference_recu:null;
  const snapshot=approved?{identite:'PITIK’ORANA / FJKM Falimanjaka',reference:refRecu,participation:d.reference,contributeur:await personName(d.id_contributeur)??d.donateur_externe,projet:p.titre,objet_flux:d.objet_flux??'DON',id_paiement_origine:d.id_paiement_origine??null,nature:d.nature,mode:r.mode,destination:r.destination_snapshot??null,montant:r.montant,devise:p.devise,quantite:r.quantite,unite:r.unite,valeur_non_monetaire:r.valeur_non_monetaire,source_valeur:r.source_valeur,prix_unitaire:r.prix_unitaire,date_reception:r.date_reception,confirmateur:await personName(r.id_confirmateur),validateur:await personName(a.personne),correction_de:correctionReference,motif_rectification:r.motif_correction,annulation_rectificative:r.annulation_rectificative}:null;
  const updated=await one("UPDATE tetikasa_participation_reception SET statut=$2,motif_decision=$3,id_validateur=$4,id_compte_validateur=$5,date_validation=CASE WHEN $2='VALIDEE' THEN clock_timestamp() ELSE NULL END,date_valeur=CASE WHEN $2='VALIDEE' AND source_valeur IS NOT NULL THEN current_date ELSE date_valeur END,revision=revision+1,reference_recu=$6,recu_snapshot=$7::jsonb WHERE id=$1 RETURNING *",[r.id,status,motif,a.personne,a.id,refRecu,snapshot?JSON.stringify(snapshot):null]);
  if(approved){
   if(!r.annulation_rectificative&&d.id_projet&&!(d.nature==='LELA_VOLA'&&r.id_corrigee))await database.query('INSERT INTO tetikasa_participation_affectation(id_reception,id_projet,id_ressource,id_ligne_budget,montant,quantite,unite,valeur_non_monetaire,id_acteur) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[r.id,p.id,d.id_ressource,d.id_ligne_budget,r.montant,r.quantite,r.unite,r.valeur_non_monetaire,a.id]);
   const promise=await reconcile(a,d,body.clore_tonona===true,!!r.id_corrigee);
   if(promise)await audit(a,promise.statut==='REALISE'?'TONONA_REALISE':promise.statut==='PARTIELLEMENT_REALISE'?'TONONA_PARTIELLEMENT_REALISE':'TONONA_REGULARISEE',{participation:d.id,reception:r.id},null,{id:promise.id,statut:promise.statut,realise_montant:promise.realise_montant,realise_quantite:promise.realise_quantite});
  }
  await audit(a,approved?'RECEPTION_VALIDEE':status==='REFUSEE'?'RECEPTION_REFUSEE':'RECEPTION_A_CORRIGER',{participation:d.id,reception:r.id},r,updated,updated.revision);
  return updated;
 }).catch(async e=>{if(e.code==='FIN_ARBITRAGE_REQUIRED')await recordArbitrage(auth,key,e.code,{id_reception:receptionId,revision:body.revision});throw e;});
}

export async function preparePiece(auth,key,participationId,bytes,mime,name){const d=await dossier(actor(auth),participationId);return storePrivatePiece(auth,key,{participation:d.id},bytes,mime,name)}
export async function storePrivatePiece(auth,key,owner,bytes,mime,name){
 const a=actor(auth),d={id:owner.participation??owner.depense};if(!Buffer.isBuffer(bytes)||bytes.length<1||bytes.length>10485760)throw fail('PART_FILE_INVALID');
 const valid=(mime==='image/png'&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))||(mime==='image/jpeg'&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)||(mime==='application/pdf'&&bytes.subarray(0,5).toString()==='%PDF-');
 if(!valid)throw fail('PART_FILE_INVALID');
 const nom=text(name,250,true).replace(/[\r\n\/\\]/g,'_'),empreinte=createHash('sha256').update(bytes).digest('hex');
 const info=await getStorageBucketInfo(bucket);if(info.public!==false)throw fail('PART_STORAGE_UNSAFE',503);
 const piece=await command(auth,key,'PIECE',owner.participation?{participationId:owner.participation,mime,nom,empreinte}:{depenseId:owner.depense,mime,nom,empreinte},async()=>{
  const pieceId=randomUUID();if(owner.depense)return one('INSERT INTO tetikasa_participation_piece(id,id_depense,id_auteur,nom,mime,taille,empreinte,chemin) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,etat,chemin',[pieceId,d.id,a.id,nom,mime,bytes.length,empreinte,'depenses/'+d.id+'/'+pieceId]);return one('INSERT INTO tetikasa_participation_piece(id,id_participation,id_auteur,nom,mime,taille,empreinte,chemin) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,etat,chemin',[pieceId,d.id,a.id,nom,mime,bytes.length,empreinte,d.id+'/'+pieceId]);
 });
 let stored=await one('SELECT * FROM tetikasa_participation_piece WHERE id=$1 AND id_auteur=$2',[piece.id,a.id]);
 if(stored.etat==='DISPONIBLE')return{id:stored.id,etat:stored.etat};
 try{await uploadStorageObject(bucket,stored.chemin,bytes,mime)}catch{
  // A retry can meet an uploaded object after a lost response; verify its bytes.
  const existing=await downloadStorageObject(bucket,stored.chemin);if(createHash('sha256').update(existing).digest('hex')!==empreinte)throw fail('PART_STORAGE_CONFLICT',409);
 }
 await database.transaction(async()=>{const current=await one('SELECT etat FROM tetikasa_participation_piece WHERE id=$1 FOR UPDATE',[stored.id]);if(current.etat==='DISPONIBLE')return;await database.query("UPDATE tetikasa_participation_piece SET etat='DISPONIBLE' WHERE id=$1",[stored.id]);await audit(a,'PIECE_DEPOSEE',owner,null,{id:stored.id,nom,mime,taille:bytes.length});});
 return{id:stored.id,etat:'DISPONIBLE'};
}
export async function readPiece(auth,pieceId){
 const a=actor(auth),p=await one("SELECT * FROM tetikasa_participation_piece WHERE id=$1 AND etat='DISPONIBLE'",[id(pieceId)]);if(!p)throw fail('PART_NOT_FOUND',404);
 if(p.id_depense){const access=await expenseAccess(a,p.id_depense);if(p.id_auteur!==a.id&&!access.operator)throw fail('PART_FORBIDDEN',403);const info=await getStorageBucketInfo(bucket);if(info.public!==false)throw fail('PART_STORAGE_UNSAFE',503);return{bytes:await downloadStorageObject(bucket,p.chemin),mime:p.mime,nom:p.nom}}
 const d=await dossier(a,p.id_participation);
 // A donor's view cannot expose another operator's original financial evidence.
 if(p.id_auteur!==a.id){const projectRow=await financialContext(d);await authorized(a,projectRow,d.nature==='LELA_VOLA');}
 const b=await getStorageBucketInfo(bucket);if(b.public!==false)throw fail('PART_STORAGE_UNSAFE',503);
 return{bytes:await downloadStorageObject(bucket,p.chemin),mime:p.mime,nom:p.nom};
}
export async function getReceipt(auth,receptionId){const a=actor(auth),r=await one("SELECT * FROM tetikasa_participation_reception WHERE id=$1 AND statut='VALIDEE'",[id(receptionId)]);if(!r)throw fail('PART_NOT_FOUND',404);await dossier(a,r.id_participation);if(!r.recu_snapshot?.reference)throw fail('PART_RECEIPT_UNAVAILABLE',503);
 const original=await one("SELECT donnees_apres->>'designation' AS designation,donnees_apres->>'description' AS description FROM tetikasa_participation_historique WHERE id_participation=$1 AND action='DECLARATION' ORDER BY date_action,id LIMIT 1",[r.id_participation]);
 const previous=r.id_corrigee?await one("SELECT recu_snapshot FROM tetikasa_participation_reception WHERE id=$1 AND id_participation=$2 AND statut='VALIDEE'",[r.id_corrigee,r.id_participation]):null;
 const old=previous?.recu_snapshot;
 return{...r.recu_snapshot,date_validation:r.date_validation,reference_reception:r.reference,document:{reference_externe:r.reference_externe,date_confirmation:r.date_confirmation,designation_declaree:original?.designation??null,description_declaree:original?.description??null,valeurs_precedentes:old?{reference:old.reference,montant:old.montant,quantite:old.quantite,unite:old.unite,devise:old.devise,valeur_non_monetaire:old.valeur_non_monetaire}:null}};}
export async function participationTotals(auth,projectId){
 const a=actor(auth),p=await one('SELECT t.id,t.devise,s.code FROM tetikasa t JOIN statut_tetikasa s ON s.id=t.id_statut_tetikasa WHERE t.id=$1',[id(projectId)]);
 if(!p||!manager(a)&&a.role!=='BUREAU_ZANAKA_AMPIELEZANA'&&p.code!=='MISOKATRA')throw fail('PART_NOT_FOUND',404);
 const monetary=await one("SELECT coalesce(sum(capacite),0)::text AS monnaie,count(*) FILTER(WHERE capacite>0)::integer AS receptions FROM tetikasa_fonds_affectations WHERE id_projet=$1 AND objet_flux='DON'",[p.id]);
 const other=await one(`SELECT coalesce(sum(f.valeur_non_monetaire),0)::text AS valeur_non_monetaire,count(*) FILTER(WHERE r.valeur_non_monetaire IS NULL)::integer AS valeurs_inconnues,count(*)::integer AS receptions FROM tetikasa_participation_affectation f JOIN tetikasa_participation_reception r ON r.id=f.id_reception WHERE f.id_projet=$1 AND r.montant IS NULL AND r.statut='VALIDEE' AND NOT r.annulation_rectificative AND NOT EXISTS(SELECT 1 FROM tetikasa_participation_reception c WHERE c.id_corrigee=r.id AND c.statut='VALIDEE')`,[p.id]);
 return{monnaie:monetary.monnaie,valeur_non_monetaire:other.valeur_non_monetaire,valeurs_inconnues:other.valeurs_inconnues,receptions:monetary.receptions+other.receptions};
}
export async function notifications(auth){const a=actor(auth);return list('SELECT n.id,n.date_lecture,h.action,h.date_action,h.id_participation,h.id_depense,h.id_projet FROM tetikasa_participation_notification n JOIN tetikasa_participation_historique h ON h.id=n.id_evenement WHERE n.id_compte=$1 ORDER BY h.date_action DESC LIMIT 50',[a.id]);}
export async function readNotification(auth,notificationId){const a=actor(auth);return one('UPDATE tetikasa_participation_notification SET date_lecture=coalesce(date_lecture,clock_timestamp()) WHERE id=$1 AND id_compte=$2 RETURNING id',[id(notificationId),a.id]);}
export async function receptionCommand(auth,key,receptionId,body,correction){const a=actor(auth),r=await one('SELECT id_participation FROM tetikasa_participation_reception WHERE id=$1',[id(receptionId)]);if(!r)throw fail('PART_NOT_FOUND',404);await dossier(a,r.id_participation);return confirmReception(auth,key,r.id_participation,body,correction?{corrige:receptionId}:{regularise:receptionId});}
export async function personalReceipts(auth,page=1){const a=actor(auth);if(!Number.isSafeInteger(page)||page<1)throw fail('PART_INVALID');return list(`SELECT r.id,r.reference_recu,r.recu_snapshot,r.date_validation FROM tetikasa_participation_reception r JOIN tetikasa_participation d ON d.id=r.id_participation WHERE d.id_contributeur=$1 AND d.objet_flux='DON' AND r.statut='VALIDEE' AND NOT r.annulation_rectificative AND NOT EXISTS(SELECT 1 FROM tetikasa_participation_reception c WHERE c.id_corrigee=r.id AND c.statut='VALIDEE') ORDER BY r.date_validation DESC,r.id LIMIT 20 OFFSET $2`,[a.personne,(page-1)*20]);}
export async function completeUnquantifiedTonona(auth,key,tononaId,body){
 fields(body,['revision','id_reception','pin']);const a=actor(auth);await scope(a);await pin(auth,body.pin,'TET_TONONA_COMPLETION');
 return command(auth,key,'TONONA_COMPLETION',{tononaId,revision:body.revision,id_reception:body.id_reception},async()=>{
  const t=await one('SELECT * FROM tonona WHERE id=$1 FOR UPDATE',[id(tononaId)]);if(!t)throw fail('PART_NOT_FOUND',404);revision(t,body.revision);
  if(t.nature==='LELA_VOLA'||t.quantite!=null||t.statut!=='PARTIELLEMENT_REALISE'||t.reliquat_annule)throw fail('PART_COMPLETION_INVALID');
  await project(t.id_tetikasa);
  const r=await one("SELECT * FROM tetikasa_participation_reception WHERE id=$1 AND statut='VALIDEE' FOR UPDATE",[id(body.id_reception)]);if(!r||r.annulation_rectificative)throw fail('PART_COMPLETION_INVALID');
  const d=await dossier(a,r.id_participation);if(d.id_tonona!==t.id||await one("SELECT id FROM tetikasa_participation_reception WHERE id_corrigee=$1 AND statut='VALIDEE'",[r.id]))throw fail('PART_COMPLETION_INVALID');
  independent(a,r.id_confirmateur);
  const result=await reconcile(a,d,true,false);await audit(a,'TONONA_REALISE',{participation:d.id,reception:r.id},{statut:t.statut},{id:t.id,statut:result.statut});
  return{id:t.id,statut:result.statut,revision:result.revision};
 });
}
export function receiptHtml(r){
 const escape=v=>String(v??'—').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
 const labels={reference:'Référence / Laharana',participation:'Participation / Fandraisana',contributeur:'Contributeur / Mpanome',projet:'Projet / Tetikasa',nature:'Nature / Karazana',mode:'Moyen / Fomba',montant:'Montant / Vola',devise:'Devise',quantite:'Quantité / Habetsahana',unite:'Unité / Singany',valeur_non_monetaire:'Valeur non monétaire / Sandan’ny fanomezana',source_valeur:'Source / Loharano',date_reception:'Réception / Fandraisana',date_validation:'Validation / Fanamarinana',confirmateur:'Confirmateur / Mpandray',validateur:'Validateur / Mpanamarina',motif_rectification:'Motif de rectification / Antony fanitsiana',correction_de:'Correction de / Fanitsiana'};
 const title=r.objet_flux&&r.objet_flux!=='DON'?'Retour financier — aucune donation / Vola naverina — tsy fanomezana':r.annulation_rectificative?'Rectification à zéro — aucune réception, aucun nouvel encaissement, aucun remboursement / Fanitsiana ho aotra — tsy nisy fanomezana voaray, tsy misy famerenam-bola':r.correction_de?'Document de rectification — aucun nouvel encaissement / Fanitsiana — tsy fandraisana vaovao':r.nature==='LELA_VOLA'?'Reçu financier / Rosia ara-bola':'Reçu non monétaire — sans encaissement / Rosia fanomezana hafa — tsy vola';
 return'<!doctype html><html lang="fr"><meta charset="utf-8"><title>'+escape(r.reference)+'</title><style>body{font:16px system-ui;color:#20354d;max-width:850px;margin:30px auto;padding:24px;border:1px solid #e2e8f0}h1{color:#005bcb}dt{font-weight:600}dd{margin:4px 0 16px;overflow-wrap:anywhere}@media print{body{border:0}}</style><h1>PITIK’ORANA</h1><h2>FJKM Falimanjaka</h2><p>'+title+'</p><dl>'+Object.entries(labels).map(([k,label])=>'<dt>'+escape(label)+'</dt><dd>'+escape(k==='valeur_non_monetaire'&&r.nature!=='LELA_VOLA'&&r[k]==null?'Valeur à déterminer / Sanda mbola hofaritana':k==='projet'&&r[k]==null?'Tahirim-pitokisana':r[k])+'</dd>').join('')+'</dl></html>';
}
