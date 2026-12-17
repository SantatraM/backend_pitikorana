import database from '../config/db.js';
import {command,audit,storePrivatePiece} from './tetikasaParticipation.service.js';
import {financePinService} from './tetikasaFinancePin.service.js';
import {actor,manager,id,text,date,decimal,revision,independent,fields,fail} from './tetikasaFinance.policy.js';
import {first,rows,cents,money,lockCash,financialOperator,expenseAccess,fundingLots,cashBalances,recordArbitrage} from './tetikasaCashLedger.js';

const requireManager=a=>{if(!manager(a))throw fail('FIN_FORBIDDEN',403)};
async function verify(auth,pin,action){await financePinService.verifyPersonalPin({actor:actor(auth),pin,context:{action}})}
const currency=v=>{if(typeof v!=='string'||!/^[A-Z]{3}$/.test(v))throw fail('FIN_INVALID');return v};
const scope=v=>{if(!['EGLISE','ZA'].includes(v))throw fail('FIN_SCOPE_REQUIRED',409);return v};
async function project(projectId,locked=true){const p=await first('SELECT t.*,s.code AS statut FROM tetikasa t JOIN statut_tetikasa s ON s.id=t.id_statut_tetikasa WHERE t.id=$1'+(locked?' FOR UPDATE OF t':''),[id(projectId)]);if(!p)throw fail('FIN_NOT_FOUND',404);scope(p.perimetre_financier);return p}
async function need(p,b){if(b.id_ligne_budget&&b.id_ressource)throw fail('FIN_NEED_INVALID');for(const [key,table]of [['id_ligne_budget','tetikasa_ligne_budget'],['id_ressource','tetikasa_ressource']])if(b[key]&&!await first(`SELECT id FROM ${table} WHERE id=$1 AND id_tetikasa=$2`,[id(b[key]),p]))throw fail('FIN_NEED_INVALID')}
async function prove(a,expenseId,pieceId,{own=false}={}){const p=await first("SELECT * FROM tetikasa_participation_piece WHERE id=$1 AND id_depense=$2 AND etat='DISPONIBLE'",[id(pieceId),expenseId]);if(!p||own&&p.id_auteur!==a.id)throw fail('FIN_PROOF_REQUIRED');return p}
async function operation(auth,key,name,body,work){
 const {pin,...data}=body;await verify(auth,pin,'TET_'+name);
 return command(auth,key,name,data,work).catch(async e=>{if(e.code==='FIN_ARBITRAGE_REQUIRED')await recordArbitrage(auth,key,e.code,{operation:name,...Object.fromEntries(Object.entries(data).filter(([k])=>['id','revision','montant'].includes(k)))});throw e});
}
async function currentPayment(root){const p=await first('SELECT * FROM tetikasa_depense_paiements_effectifs WHERE racine=$1',[id(root)]);if(!p)throw fail('FIN_NOT_FOUND',404);return p}
async function paymentRoot(paymentId){const root=await first('SELECT tetikasa_paiement_racine($1) AS id',[id(paymentId)]);if(!root?.id)throw fail('FIN_NOT_FOUND',404);return root.id}
async function lockedExpense(auth,expenseId){const initial=await expenseAccess(auth,expenseId);await lockCash(initial.q.perimetre,initial.q.devise);await project(initial.q.id_projet);return expenseAccess(auth,expenseId,{locked:true})}

export async function context(auth){const a=actor(auth);return{gestionnaire:manager(a),habilitations:await rows("SELECT perimetre FROM tetikasa_habilitation WHERE id_compte=$1 AND etat='ACTIF'",[a.id]),projets:await rows(`SELECT t.id,t.titre,t.devise,t.perimetre_financier,s.code AS statut,EXISTS(SELECT 1 FROM tetikasa_responsable r_principal WHERE r_principal.id_tetikasa=t.id AND r_principal.id_personne=$2 AND r_principal.type_responsabilite='PRINCIPAL') AS principal FROM tetikasa t JOIN statut_tetikasa s ON s.id=t.id_statut_tetikasa WHERE t.perimetre_financier IS NOT NULL AND ($1::boolean OR s.code='MISOKATRA' OR EXISTS(SELECT 1 FROM tetikasa_responsable r WHERE r.id_tetikasa=t.id AND r.id_personne=$2)) ORDER BY t.titre`,[manager(a),a.personne])}}
export async function balances(auth,{perimetre,devise='MGA',projet=null}){
 const a=actor(auth);scope(perimetre);currency(devise);
 if(!await financialOperator(a,perimetre)){
  if(!projet)throw fail('FIN_FORBIDDEN',403);const lead=await first("SELECT id FROM tetikasa_responsable WHERE id_tetikasa=$1 AND id_personne=$2 AND type_responsabilite='PRINCIPAL'",[id(projet),a.personne]);if(!lead)throw fail('FIN_FORBIDDEN',403);
 }
 if(projet){const p=await project(projet,false);if(p.perimetre_financier!==perimetre||p.devise!==devise)throw fail('FIN_SCOPE_MISMATCH',409)}
 const result=await cashBalances(perimetre,devise,projet);if(!await financialOperator(a,perimetre))return{perimetre,devise,projet:result.projet};return result;
}
export async function trustFunds(auth,{perimetre,devise='MGA',page=1}){
 const a=actor(auth);scope(perimetre);currency(devise);if(!await financialOperator(a,perimetre))throw fail('FIN_FORBIDDEN',403);if(!Number.isSafeInteger(page)||page<1)throw fail('FIN_INVALID');
 return rows(`SELECT s.*,d.reference,d.id_contributeur,d.donateur_externe,r.revision,r.reference_recu,r.date_reception,r.date_validation,r.statut,
 coalesce((SELECT sum(f.capacite) FROM tetikasa_fonds_affectations f WHERE f.racine=s.racine),0)::text AS affecte,
 (s.montant-coalesce((SELECT sum(f.capacite) FROM tetikasa_fonds_affectations f WHERE f.racine=s.racine),0)
 -coalesce((SELECT sum(m.montant-coalesce((SELECT sum(mc.montant) FROM tetikasa_reaffectation mc WHERE mc.id_reaffectation_origine=m.id AND mc.statut='VALIDEE'),0)) FROM tetikasa_reaffectation m JOIN tetikasa_participation_affectation mf ON mf.id=m.id_affectation WHERE tetikasa_reception_racine(mf.id_reception)=s.racine AND m.statut='VALIDEE' AND m.id_destination IS NULL),0))::text AS disponible
 FROM tetikasa_finance_receptions s JOIN tetikasa_participation d ON d.id=s.id_participation JOIN tetikasa_participation_reception r ON r.id=s.id
 WHERE s.id_projet IS NULL AND s.perimetre=$1 AND s.devise=$2 ORDER BY r.date_validation DESC LIMIT 20 OFFSET $3`,[perimetre,devise,(page-1)*20]);
}
export async function assignments(auth,root){const a=actor(auth),s=await first('SELECT * FROM tetikasa_finance_receptions WHERE racine=$1',[id(root)]);if(!s||!await financialOperator(a,s.perimetre))throw fail('FIN_NOT_FOUND',404);return rows('SELECT f.*,t.titre,coalesce(v.capacite,0)::text AS capacite FROM tetikasa_participation_affectation f LEFT JOIN tetikasa_fonds_affectations v ON v.id=f.id JOIN tetikasa t ON t.id=f.id_projet WHERE f.id_reception=$1 ORDER BY f.date_affectation,f.id',[s.racine])}
export async function assign(auth,key,body){
 fields(body,['id_reception','revision','id_projet','id_ligne_budget','id_ressource','montant','motif','pin']);requireManager(actor(auth));
 return operation(auth,key,'AFFECTATION',body,async a=>{
  let s=await first('SELECT * FROM tetikasa_finance_receptions WHERE racine=tetikasa_reception_racine($1)',[id(body.id_reception)]);if(!s||s.id_projet||s.objet_flux!=='DON')throw fail('FIN_SOURCE_INVALID');
  await lockCash(s.perimetre,s.devise);s=await first('SELECT * FROM tetikasa_finance_receptions WHERE racine=tetikasa_reception_racine($1)',[id(body.id_reception)]);if(!s||s.id!==body.id_reception)throw fail('FIN_REVISION_CONFLICT',409);const latest=await first('SELECT id,revision FROM tetikasa_participation_reception WHERE id=$1 FOR UPDATE',[s.id]);revision(latest,body.revision);
  const p=await project(body.id_projet);if(p.statut!=='MISOKATRA'||p.cloture_etat==='CLOTURE'||p.perimetre_financier!==s.perimetre||p.devise!==s.devise)throw fail('FIN_TARGET_INELIGIBLE',409);await need(p.id,body);
  const amount=decimal(body.montant),used=await first(`SELECT (coalesce((SELECT sum(capacite) FROM tetikasa_fonds_affectations WHERE racine=$1),0)+coalesce((SELECT sum(m.montant-coalesce((SELECT sum(mc.montant) FROM tetikasa_reaffectation mc WHERE mc.id_reaffectation_origine=m.id AND mc.statut='VALIDEE'),0)) FROM tetikasa_reaffectation m JOIN tetikasa_fonds_affectations f ON f.id=m.id_affectation WHERE f.racine=$1 AND m.id_destination IS NULL AND m.statut='VALIDEE'),0))::text AS montant`,[s.racine]);if(cents(amount)>cents(s.montant)-cents(used.montant))throw fail('FIN_INSUFFICIENT',409);
  const f=await first('INSERT INTO tetikasa_participation_affectation(id_reception,id_projet,id_ligne_budget,id_ressource,montant,id_acteur) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[s.racine,p.id,body.id_ligne_budget?id(body.id_ligne_budget):null,body.id_ressource?id(body.id_ressource):null,amount,a.id]);
  // The receipt itself stays immutable; subsequent allocations use source balances plus allocation revisions.
  await audit(a,'FONDS_AFFECTES',{participation:s.id_participation},null,{...f,motif:text(body.motif,2000,true)},f.revision);return f;
 });
}
export async function cancelAssignment(auth,key,assignmentId,body){
 fields(body,['revision','action','montant','motif','pin']);requireManager(actor(auth));
 return operation(auth,key,'AFFECTATION_ANNULATION',{id:assignmentId,...body},async a=>{
  const old=await first('SELECT f.*,s.perimetre,s.devise,s.id_participation,s.id_projet AS origine_projet FROM tetikasa_participation_affectation f JOIN tetikasa_finance_receptions s ON s.racine=f.id_reception WHERE f.id=$1',[id(assignmentId)]);if(!old||old.origine_projet)throw fail('FIN_NOT_FOUND',404);if(old.id_reaffectation)throw fail('FIN_SOURCE_INVALID',409);await lockCash(old.perimetre,old.devise);const f=await first('SELECT * FROM tetikasa_participation_affectation WHERE id=$1 FOR UPDATE',[old.id]);revision(f,body.revision);
  const use=await first(`SELECT (coalesce((SELECT sum(actif+consomme) FROM tetikasa_reservations_soldes WHERE id_affectation=$1),0)+coalesce((SELECT sum(m.montant) FROM tetikasa_reaffectation m WHERE m.id_affectation=$1 AND m.id_reaffectation_origine IS NULL AND m.statut='VALIDEE'),0))::text AS montant`,[f.id]);let updated;
  if(body.action==='DEMANDER'){
   if(f.annulation_demandee)throw fail('FIN_STATE',409);const value=decimal(body.montant);if(cents(value)>cents(f.montant)-cents(f.montant_annule)-cents(use.montant))throw fail('FIN_FUNDS_ENGAGED',409);
   updated=await first('UPDATE tetikasa_participation_affectation SET annulation_demandee=$2,annulation_motif=$3,annulation_initiateur=$4,annulation_controleur=NULL,revision=revision+1 WHERE id=$1 RETURNING *',[f.id,value,text(body.motif,2000,true),a.personne]);
  }else{
   if(!f.annulation_demandee||!['VALIDER','REFUSER'].includes(body.action))throw fail('FIN_STATE',409);independent(a,f.annulation_initiateur);
   if(body.action==='VALIDER'&&cents(f.annulation_demandee)>cents(f.montant)-cents(f.montant_annule)-cents(use.montant))throw fail('FIN_FUNDS_ENGAGED',409);
   updated=await first('UPDATE tetikasa_participation_affectation SET montant_annule=montant_annule+$2,annulation_demandee=NULL,annulation_controleur=$3,revision=revision+1 WHERE id=$1 RETURNING *',[f.id,body.action==='VALIDER'?f.annulation_demandee:'0',a.personne]);
  }
  await audit(a,'AFFECTATION_'+body.action,{participation:old.id_participation},f,{...updated,motif:text(body.motif,2000,body.action==='REFUSER')},updated.revision);return updated;
 });
}

const requestFields=['id_projet','id_ligne_budget','id_ressource','objet','motif','montant','beneficiaire','id_beneficiaire','type_depense','date_prevue','date_regularisation','designation_achat','quantite_achat','unite_achat'];
function requestValues(b){
 if(!['DIRECTE','AVANCE'].includes(b.type_depense))throw fail('FIN_INVALID');if(b.type_depense==='AVANCE'&&(!b.id_beneficiaire||!b.date_regularisation))throw fail('FIN_ADVANCE_PERSON_REQUIRED');
 const q=b.quantite_achat?decimal(b.quantite_achat,12,3):null,u=text(b.unite_achat,100);if(!!q!==!!u)throw fail('FIN_INVALID');
 return[text(b.objet,300,true),text(b.motif,2000,true),decimal(b.montant),text(b.beneficiaire,250,true),b.id_beneficiaire?id(b.id_beneficiaire):null,b.type_depense,date(b.date_prevue),b.date_regularisation?date(b.date_regularisation):null,text(b.designation_achat,300),q,u];
}
export async function requestExpense(auth,key,body,expenseId=null){
 fields(body,[...requestFields,...(expenseId?['revision']:[])]);const a=actor(auth),v=requestValues(body);
 return command(auth,key,expenseId?'DEPENSE_MODIFIER':'DEPENSE_CREER',{id:expenseId,...body},async()=>{
  const p=await project(body.id_projet);if(p.cloture_etat==='CLOTURE')throw fail('FIN_PROJECT_CLOSED',409);const principal=await first("SELECT id FROM tetikasa_responsable WHERE id_tetikasa=$1 AND id_personne=$2 AND type_responsabilite='PRINCIPAL'",[p.id,a.personne]);if(!manager(a)&&!principal)throw fail('FIN_FORBIDDEN',403);await need(p.id,body);
  if(v[4]&&!await first('SELECT id FROM personne WHERE id=$1',[v[4]]))throw fail('FIN_INVALID');if(body.type_depense==='AVANCE'&&!await first('SELECT id FROM tetikasa_responsable WHERE id_tetikasa=$1 AND id_personne=$2',[p.id,v[4]]))throw fail('FIN_ADVANCE_PERSON_REQUIRED');
  let before=null,q;
  if(expenseId){({q:before}=await expenseAccess(a,expenseId,{locked:true}));revision(before,body.revision);if(before.statut!=='DEMANDEE'||before.id_projet!==p.id)throw fail('FIN_REQUEST_FROZEN',409);
   q=await first('UPDATE tetikasa_depense SET objet=$2,motif=$3,montant=$4,beneficiaire=$5,id_beneficiaire=$6,type_depense=$7,date_prevue=$8,date_regularisation=$9,designation_achat=$10,quantite_achat=$11,unite_achat=$12,id_ligne_budget=$13,id_ressource=$14,revision=revision+1 WHERE id=$1 RETURNING *',[before.id,...v,body.id_ligne_budget?id(body.id_ligne_budget):null,body.id_ressource?id(body.id_ressource):null]);
  }else q=await first('INSERT INTO tetikasa_depense(objet,motif,montant,beneficiaire,id_beneficiaire,type_depense,date_prevue,date_regularisation,designation_achat,quantite_achat,unite_achat,id_ligne_budget,id_ressource,id_projet,perimetre,devise,id_demandeur) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *',[...v,body.id_ligne_budget?id(body.id_ligne_budget):null,body.id_ressource?id(body.id_ressource):null,p.id,p.perimetre_financier,p.devise,a.id]);
  await audit(a,expenseId?'DEPENSE_MODIFIEE':'DEPENSE_DEMANDEE',{depense:q.id},before,q,q.revision);return q;
 });
}
export async function listExpenses(auth,{page=1,projet=null}={}){const a=actor(auth);if(!Number.isSafeInteger(page)||page<1)throw fail('FIN_INVALID');return rows(`SELECT q.*,t.titre FROM tetikasa_depense q JOIN tetikasa t ON t.id=q.id_projet WHERE ($1::uuid IS NULL OR q.id_projet=$1) AND ($2::boolean OR q.id_demandeur=$3 OR q.id_beneficiaire=$4 OR EXISTS(SELECT 1 FROM tetikasa_habilitation h WHERE h.id_compte=$3 AND h.perimetre=q.perimetre AND h.etat='ACTIF') OR EXISTS(SELECT 1 FROM tetikasa_responsable r WHERE r.id_tetikasa=q.id_projet AND r.id_personne=$4 AND r.type_responsabilite='PRINCIPAL')) ORDER BY q.date_creation DESC,q.id LIMIT 20 OFFSET $5`,[projet?id(projet):null,manager(a),a.id,a.personne,(page-1)*20])}
export async function expenseDetail(auth,expenseId){
 const {q,a,operator,principal}=await expenseAccess(auth,expenseId);
 const payments=await rows(`SELECT p.*,e.montant AS montant_effectif,
 coalesce((SELECT sum(j.montant) FROM tetikasa_depense_justification j WHERE j.id_paiement=p.id AND j.statut='VALIDEE'),0)::text AS justifie,
 coalesce((SELECT sum(s.montant) FROM tetikasa_finance_receptions s WHERE s.id_paiement_origine=p.id),0)::text AS restitue
 FROM tetikasa_depense_paiement p LEFT JOIN tetikasa_depense_paiements_effectifs e ON e.racine=p.id WHERE p.id_depense=$1 ORDER BY p.date_creation,p.id`,[q.id]);
 for(const p of payments)if(!p.id_corrige){const unpaid=cents(p.montant_effectif)-cents(p.justifie)-cents(p.restitue);p.reliquat_regularisation=money(unpaid>0n?unpaid:0n)}
 return{...q,paiements:payments,reservations:await rows('SELECT * FROM tetikasa_reservations_soldes WHERE id_depense=$1',[q.id]),justifications:await rows('SELECT j.* FROM tetikasa_depense_justification j JOIN tetikasa_depense_paiement p ON p.id=j.id_paiement WHERE p.id_depense=$1 ORDER BY j.date_creation',[q.id]),pieces:await rows("SELECT id,nom,id_auteur,mime,taille FROM tetikasa_participation_piece WHERE id_depense=$1 AND etat='DISPONIBLE' AND ($2::boolean OR id_auteur=$3)",[q.id,operator,a.id]),historique:await rows('SELECT action,date_action,donnees_avant,donnees_apres FROM tetikasa_participation_historique WHERE id_depense=$1 ORDER BY date_action,id',[q.id]),permissions:{modifier:q.statut==='DEMANDEE'&&(manager(a)||principal),autoriser:manager(a)&&q.statut==='DEMANDEE',annuler:manager(a)&&q.statut==='AUTORISEE',payer:operator&&q.statut==='AUTORISEE'&&q.personne_autorisateur!==a.personne,controler:manager(a),justifier:operator||principal||q.id_beneficiaire===a.personne},soldes:operator||principal?await balances(auth,{perimetre:q.perimetre,devise:q.devise,projet:q.id_projet}):null};
}
export async function decideExpense(auth,key,expenseId,body){
 fields(body,['action','revision','motif','pin']);requireManager(actor(auth));if(!['AUTORISER','REFUSER','ANNULER'].includes(body.action))throw fail('FIN_INVALID');
 return operation(auth,key,'DEPENSE_DECISION',{id:expenseId,...body},async a=>{
  const {q}=await lockedExpense(auth,expenseId);revision(q,body.revision);let status;
  if(body.action==='AUTORISER'){
   if((await project(q.id_projet)).cloture_etat==='CLOTURE')throw fail('FIN_PROJECT_CLOSED',409);if(q.statut!=='DEMANDEE')throw fail('FIN_STATE',409);const b=await cashBalances(q.perimetre,q.devise,q.id_projet);if(cents(q.montant)>cents(b.projet.disponible)||cents(q.montant)>cents(b.disponible_perimetre))throw fail('FIN_INSUFFICIENT',409);
   let left=cents(q.montant);for(const lot of await fundingLots(q.id_projet,q.perimetre,q.devise)){if(lot.id_ligne_budget&&lot.id_ligne_budget!==q.id_ligne_budget||lot.id_ressource&&lot.id_ressource!==q.id_ressource)continue;const available=cents(lot.libre),part=available<left?available:left;if(part>0n){await database.query('INSERT INTO tetikasa_depense_reservation(id_depense,id_affectation,montant) VALUES($1,$2,$3)',[q.id,lot.id,money(part)]);left-=part}if(left===0n)break}if(left!==0n)throw fail('FIN_INSUFFICIENT',409);status='AUTORISEE';
  }else if(body.action==='ANNULER'){
   if(q.statut!=='AUTORISEE')throw fail('FIN_STATE',409);text(body.motif,2000,true);await database.query('UPDATE tetikasa_depense_reservation r SET libere=r.libere+s.actif FROM tetikasa_reservations_soldes s WHERE r.id=s.id AND r.id_depense=$1',[q.id]);status='ANNULEE';
  }else{if(q.statut!=='DEMANDEE')throw fail('FIN_STATE',409);text(body.motif,2000,true);status='REFUSEE'}
  const updated=await first('UPDATE tetikasa_depense SET statut=$2,motif_decision=$3,id_autorisateur=CASE WHEN $2=\'AUTORISEE\' THEN $4 ELSE id_autorisateur END,personne_autorisateur=CASE WHEN $2=\'AUTORISEE\' THEN $5 ELSE personne_autorisateur END,date_decision=clock_timestamp(),revision=revision+1 WHERE id=$1 RETURNING *',[q.id,status,text(body.motif,2000),a.id,a.personne]);await audit(a,'DEPENSE_'+body.action,{depense:q.id},q,updated,updated.revision);return updated;
 });
}

const paymentFields=['revision','montant','date_paiement','beneficiaire','mode','id_compte_paiement','reference_externe','id_piece','paiement_effectue','decharge_verifiee','absence_paiement_verifiee','motif','pin'];
export async function pay(auth,key,expenseId,body,correctedId=null){
 fields(body,paymentFields);const zeroCorrection=!!correctedId&&/^0+(?:\.0+)?$/.test(String(body.montant??''));if(zeroCorrection?body.absence_paiement_verifiee!==true:body.paiement_effectue!==true||body.mode==='ESPECES'&&body.decharge_verifiee!==true)throw fail('FIN_REAL_PAYMENT_PROOF_REQUIRED');
 return operation(auth,key,correctedId?'PAIEMENT_CORRIGER':'DECAISSEMENT',{id:expenseId,id_corrige:correctedId,...body},async a=>{
  const {q,operator}=await lockedExpense(auth,expenseId);if(!operator)throw fail('FIN_FORBIDDEN',403);let original=null;
  if(correctedId){original=await first('SELECT * FROM tetikasa_depense_paiement WHERE id=$1 AND id_depense=$2 FOR UPDATE',[id(correctedId),q.id]);if(!original)throw fail('FIN_NOT_FOUND',404);revision(original,body.revision);if(!['EFFECTUE','VALIDEE'].includes(original.statut)||await first('SELECT id FROM tetikasa_depense_paiement WHERE id_corrige=$1',[original.id]))throw fail('FIN_STATE',409);text(body.motif,2000,true)}
  else{revision(q,body.revision);if(q.statut!=='AUTORISEE')throw fail('FIN_STATE',409);independent(a,q.personne_autorisateur)}
  const amount=decimal(body.montant,18,2,!!correctedId);if(!['ESPECES','MVOLA'].includes(body.mode))throw fail('FIN_INVALID');const account=body.mode==='MVOLA'?id(body.id_compte_paiement):null;
  if(account&&!await first('SELECT id FROM tetikasa_compte_reception WHERE id=$1 AND actif AND perimetre=$2 AND mode=\'MVOLA\' AND (devise IS NULL OR devise=$3)',[account,q.perimetre,q.devise]))throw fail('FIN_MVOLA_UNAVAILABLE',409);await prove(a,q.id,body.id_piece,{own:true});
  if(!correctedId){await checkPaymentAvailability(q,cents(amount));}
  const p=await first('INSERT INTO tetikasa_depense_paiement(id_depense,id_corrige,montant,date_paiement,beneficiaire,mode,id_compte_paiement,reference_externe,id_piece,id_auteur,personne_auteur,statut,motif) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *',[q.id,original?.id??null,amount,date(body.date_paiement),text(body.beneficiaire,250,true),body.mode,account,text(body.reference_externe,160,true).normalize('NFKC').replace(/\s+/g,'').toUpperCase(),id(body.id_piece),a.id,a.personne,correctedId?'PROPOSEE':'EFFECTUE',text(body.motif,2000,!!correctedId)]);
  if(!correctedId){await impute(q,p,cents(amount));await database.query('UPDATE tetikasa_depense SET revision=revision+1 WHERE id=$1',[q.id]);}
  await audit(a,correctedId?'PAIEMENT_CORRECTION_PROPOSEE':'DECAISSEMENT_EFFECTUE',{depense:q.id},original,p,p.revision);if(!correctedId&&q.type_depense==='AVANCE')await audit(a,'AVANCE_A_REGULARISER',{depense:q.id},null,{id_paiement:p.id,montant:p.montant,date_regularisation:q.date_regularisation},p.revision);return p;
 });
}
async function checkPaymentAvailability(q,amount){const b=await cashBalances(q.perimetre,q.devise,q.id_projet),r=await first('SELECT coalesce(sum(actif),0)::text AS montant FROM tetikasa_reservations_soldes WHERE id_depense=$1',[q.id]);if(amount>cents(r.montant)||amount>cents(b.tresorerie)||amount>cents(b.projet.solde))throw fail('FIN_INSUFFICIENT',409)}
async function impute(q,p,amount,restorePayment=null){
 let left=amount;const reservations=await rows('SELECT * FROM tetikasa_reservations_soldes WHERE id_depense=$1 ORDER BY id',[q.id]);
 for(const r of reservations){let available=cents(r.actif);if(restorePayment){const old=await first('SELECT montant FROM tetikasa_depense_imputation WHERE id_paiement=$1 AND id_reservation=$2',[restorePayment,r.id]);available+=cents(old?.montant)}const part=available<left?available:left;if(part>0n){await database.query('INSERT INTO tetikasa_depense_imputation(id_paiement,id_reservation,montant) VALUES($1,$2,$3)',[p.id,r.id,money(part)]);left-=part}if(left===0n)break}
 if(left!==0n)throw fail('FIN_INSUFFICIENT',409);
}
export async function decidePaymentCorrection(auth,key,paymentId,body){
 fields(body,['action','revision','motif','pin']);requireManager(actor(auth));if(!['VALIDER','REFUSER'].includes(body.action))throw fail('FIN_INVALID');
 return operation(auth,key,'PAIEMENT_CORRECTION_DECISION',{id:paymentId,...body},async a=>{
  const initial=await first('SELECT * FROM tetikasa_depense_paiement WHERE id=$1',[id(paymentId)]);if(!initial)throw fail('FIN_NOT_FOUND',404);const {q}=await lockedExpense(auth,initial.id_depense),p=await first('SELECT * FROM tetikasa_depense_paiement WHERE id=$1 FOR UPDATE',[initial.id]);revision(p,body.revision);if(p.statut!=='PROPOSEE'||!p.id_corrige)throw fail('FIN_STATE',409);independent(a,p.personne_auteur);
  const root=await paymentRoot(p.id_corrige),old=await currentPayment(root);if(old.id!==p.id_corrige)throw fail('FIN_REVISION_CONFLICT',409);
  const rootRow=await first('SELECT personne_auteur FROM tetikasa_depense_paiement WHERE id=$1',[root]);independent(a,rootRow.personne_auteur);
  if(body.action==='VALIDER'){
   const retained=await first("SELECT coalesce((SELECT sum(montant) FROM tetikasa_finance_receptions WHERE id_paiement_origine=$1),0)::text AS retourne,coalesce((SELECT sum(montant) FROM tetikasa_depense_justification WHERE id_paiement=$1 AND statut='VALIDEE'),0)::text AS justifie",[root]);
   if(cents(retained.retourne)>cents(p.montant)||cents(retained.justifie)>cents(p.montant))throw fail('FIN_ARBITRAGE_REQUIRED',409);
   if(q.quantite_achat){const used=await first("SELECT coalesce(sum(quantite),0)::text AS quantite FROM tetikasa_materiel_utilisation WHERE origine='ACHAT' AND id_origine=$1",[q.id]);const paid=await first('SELECT coalesce(sum(montant),0)::text AS montant FROM tetikasa_depense_paiements_effectifs WHERE id_depense=$1',[q.id]);if(used.quantite.replace(/[.0]/g,'')!==''&&cents(paid.montant)-cents(old.montant)+cents(p.montant)<cents(q.montant))throw fail('FIN_ARBITRAGE_REQUIRED',409);}
   const delta=cents(p.montant)-cents(old.montant);if(delta>0n){if(q.statut!=='AUTORISEE')throw fail('FIN_REAUTHORISATION_REQUIRED',409);await checkPaymentAvailability(q,delta)}
   await impute(q,p,cents(p.montant),old.id);
  }else text(body.motif,2000,true);
  const updated=await first('UPDATE tetikasa_depense_paiement SET statut=$2,id_validateur=$3,personne_validateur=$4,date_validation=clock_timestamp(),revision=revision+1 WHERE id=$1 RETURNING *',[p.id,body.action==='VALIDER'?'VALIDEE':'REFUSEE',a.id,a.personne]);if(body.action==='VALIDER'){if(q.statut==='ANNULEE')await database.query('UPDATE tetikasa_depense_reservation r SET libere=r.libere+s.actif FROM tetikasa_reservations_soldes s WHERE r.id=s.id AND r.id_depense=$1',[q.id]);await database.query('UPDATE tetikasa_depense SET revision=revision+1 WHERE id=$1',[q.id]);}await audit(a,'PAIEMENT_CORRECTION_'+body.action,{depense:q.id},old,{...updated,motif_decision:text(body.motif,2000)},updated.revision);return updated;
 });
}
export async function justify(auth,key,rootId,body){
 fields(body,['montant','id_piece','description']);const a=actor(auth),root=await paymentRoot(rootId);if(root!==rootId)throw fail('FIN_PAYMENT_ROOT_REQUIRED');
 return command(auth,key,'JUSTIFICATION_PROPOSER',{id:rootId,...body},async()=>{
  const initialPayment=await currentPayment(root),{q}=await lockedExpense(auth,initialPayment.id_depense),payment=await currentPayment(root);await prove(a,q.id,body.id_piece);const value=decimal(body.montant);if(cents(value)>cents(payment.montant))throw fail('FIN_INVALID');
  const j=await first('INSERT INTO tetikasa_depense_justification(id_paiement,montant,id_piece,description,id_auteur) VALUES($1,$2,$3,$4,$5) RETURNING *',[root,value,id(body.id_piece),text(body.description,2000,true),a.id]);await audit(a,'JUSTIFICATION_PROPOSEE',{depense:q.id},null,j,j.revision);return j;
 });
}
export async function decideJustification(auth,key,justificationId,body){
 fields(body,['revision','action','motif','pin']);requireManager(actor(auth));if(!['VALIDER','REGULARISER'].includes(body.action))throw fail('FIN_INVALID');
 return operation(auth,key,'JUSTIFICATION_DECISION',{id:justificationId,...body},async a=>{
  const initial=await first('SELECT * FROM tetikasa_depense_justification WHERE id=$1',[id(justificationId)]);if(!initial)throw fail('FIN_NOT_FOUND',404);const initialPayment=await currentPayment(initial.id_paiement),{q}=await lockedExpense(auth,initialPayment.id_depense),p=await currentPayment(initial.id_paiement),j=await first('SELECT * FROM tetikasa_depense_justification WHERE id=$1 FOR UPDATE',[initial.id]);revision(j,body.revision);if(j.statut==='VALIDEE')throw fail('FIN_STATE',409);
  const original=await first('SELECT personne_auteur FROM tetikasa_depense_paiement WHERE id=$1',[initial.id_paiement]);independent(a,original.personne_auteur);independent(a,p.personne_auteur);await prove(a,q.id,j.id_piece);
  if(body.action==='VALIDER'){
   const totals=await first("SELECT coalesce(sum(montant),0)::text AS montant FROM tetikasa_depense_justification WHERE id_paiement=$1 AND statut='VALIDEE'",[p.racine]);if(cents(totals.montant)+cents(j.montant)>cents(p.montant))throw fail('FIN_JUSTIFICATION_EXCEEDED',409);
  }else text(body.motif,2000,true);
  const updated=await first('UPDATE tetikasa_depense_justification SET statut=$2,id_validateur=$3,motif_decision=$4,date_validation=clock_timestamp(),revision=revision+1 WHERE id=$1 RETURNING *',[j.id,body.action==='VALIDER'?'VALIDEE':'A_REGULARISER',a.id,text(body.motif,2000),]);await audit(a,body.action==='VALIDER'?'JUSTIFICATION_VALIDEE':'JUSTIFICATION_A_REGULARISER',{depense:q.id},j,updated,updated.revision);return updated;
 });
}
export async function paymentOrigin(auth,paymentId){const root=await paymentRoot(paymentId),p=await currentPayment(root),{q}=await expenseAccess(auth,p.id_depense),projet=await project(q.id_projet,false);return{id_paiement:root,id_projet:q.id_projet,titre:projet.titre,perimetre_financier:q.perimetre,devise:q.devise}}
export async function upload(auth,key,expenseId,bytes,mime,name){await expenseAccess(auth,expenseId);return storePrivatePiece(auth,key,{depense:id(expenseId)},bytes,mime,name)}
export async function anomalies(auth){requireManager(actor(auth));return rows('SELECT id,code,donnees,date_creation FROM tetikasa_finance_anomalie ORDER BY date_creation DESC LIMIT 50')}
