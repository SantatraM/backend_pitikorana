import database from '../config/db.js';
import {actor,manager,id,fail,scaled,unscaled} from './tetikasaFinance.policy.js';

export const cents=value=>scaled(String(value??'0'),2);
export const money=value=>unscaled(value,2);
const civil=row=>{if(!row)return row;const result={...row};for(const key of ['date_prevue','date_regularisation','date_paiement','date_debut_reelle','date_fin_reelle','date_rapport','date_document','date_utilisation'])if(result[key] instanceof Date){const d=result[key];result[key]=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}return result};
export const first=async(sql,args=[])=> civil((await database.query(sql,args)).rows[0]);
export const rows=async(sql,args=[])=> (await database.query(sql,args)).rows.map(civil);
export async function lockCash(perimetre,devise){
 if(!['EGLISE','ZA'].includes(perimetre)||!/^([A-Z]{3})$/.test(devise??''))throw fail('FIN_SCOPE_REQUIRED',409);
 await database.query('INSERT INTO tetikasa_caisse_verrou(perimetre,devise) VALUES($1,$2) ON CONFLICT DO NOTHING',[perimetre,devise]);
 await first('SELECT perimetre FROM tetikasa_caisse_verrou WHERE perimetre=$1 AND devise=$2 FOR UPDATE',[perimetre,devise]);
}
export async function financialOperator(a,perimetre){
 if(manager(a))return true;
 return !!await first("SELECT id FROM tetikasa_habilitation WHERE id_compte=$1 AND perimetre=$2 AND etat='ACTIF' FOR SHARE",[a.id,perimetre]);
}
export async function expenseAccess(auth,expenseId,{locked=false}={}){
 const a=auth.compte?actor(auth):auth;
 const q=await first('SELECT * FROM tetikasa_depense WHERE id=$1'+(locked?' FOR UPDATE':''),[id(expenseId)]);if(!q)throw fail('FIN_NOT_FOUND',404);
 const operator=await financialOperator(a,q.perimetre);
 const principal=!!await first("SELECT id FROM tetikasa_responsable WHERE id_tetikasa=$1 AND id_personne=$2 AND type_responsabilite='PRINCIPAL'",[q.id_projet,a.personne]);
 if(!operator&&!principal&&q.id_demandeur!==a.id&&q.id_beneficiaire!==a.personne)throw fail('FIN_NOT_FOUND',404);
 return{q,operator,principal,a};
}
export async function fundingLots(projectId,perimetre,devise){
 return rows(`SELECT f.*,r_origine.reference_recu AS reference_origine,coalesce((SELECT sum(r.actif+r.consomme) FROM tetikasa_reservations_soldes r WHERE r.id_affectation=f.id),0)::text AS engage,
 (f.capacite-coalesce((SELECT sum(r.actif+r.consomme) FROM tetikasa_reservations_soldes r WHERE r.id_affectation=f.id),0))::text AS libre
 FROM tetikasa_fonds_affectations f JOIN tetikasa_finance_receptions s_origine ON s_origine.racine=f.racine JOIN tetikasa_participation_reception r_origine ON r_origine.id=s_origine.id WHERE f.id_projet=$1 AND f.perimetre=$2 AND f.devise=$3 ORDER BY f.id`,[projectId,perimetre,devise]);
}
export async function cashBalances(perimetre,devise,projectId=null){
 const scope=await first(`SELECT
 coalesce((SELECT sum(r.montant) FROM tetikasa_participation_reception r JOIN tetikasa_participation d ON d.id=r.id_participation LEFT JOIN tetikasa p ON p.id=d.id_projet WHERE coalesce(d.perimetre_financier,p.perimetre_financier)=$1 AND d.devise=$2 AND r.id_corrigee IS NULL AND r.statut<>'VALIDEE' AND d.nature='LELA_VOLA'),0)::text AS en_attente,
 coalesce((SELECT sum(s.montant) FROM tetikasa_finance_receptions s WHERE s.id_projet IS NULL AND s.perimetre=$1 AND s.devise=$2),0)::text AS confie,
 coalesce((SELECT sum(m.montant-coalesce((SELECT sum(mc.montant) FROM tetikasa_reaffectation mc WHERE mc.id_reaffectation_origine=m.id AND mc.statut='VALIDEE'),0)) FROM tetikasa_reaffectation m JOIN tetikasa_participation_affectation mf ON mf.id=m.id_affectation JOIN tetikasa_finance_receptions ms ON ms.racine=tetikasa_reception_racine(mf.id_reception) WHERE m.statut='VALIDEE' AND m.id_destination IS NULL AND ms.id_projet IS NULL AND ms.perimetre=$1 AND ms.devise=$2),0)::text AS attente_confie,
 coalesce((SELECT sum(s.montant) FROM tetikasa_finance_receptions s WHERE s.perimetre=$1 AND s.devise=$2),0)::text AS recu,
 coalesce((SELECT sum(p.montant) FROM tetikasa_depense_paiements_effectifs p WHERE p.perimetre=$1 AND p.devise=$2),0)::text AS decaisse,
 coalesce((SELECT sum(r.actif) FROM tetikasa_reservations_soldes r JOIN tetikasa_depense q ON q.id=r.id_depense WHERE q.perimetre=$1 AND q.devise=$2),0)::text AS reserve,
 coalesce((SELECT sum(s.montant) FROM tetikasa_finance_receptions s WHERE s.perimetre=$1 AND s.devise=$2 AND s.objet_flux<>'DON'),0)::text AS restitue,
 (coalesce((SELECT sum(s.montant)-coalesce((SELECT sum(f.capacite) FROM tetikasa_fonds_affectations f JOIN tetikasa_finance_receptions f_source ON f_source.racine=f.racine WHERE f_source.id_projet IS NULL AND f.perimetre=$1 AND f.devise=$2),0) FROM tetikasa_finance_receptions s WHERE s.id_projet IS NULL AND s.perimetre=$1 AND s.devise=$2),0)-coalesce((SELECT sum(m.montant-coalesce((SELECT sum(mc.montant) FROM tetikasa_reaffectation mc WHERE mc.id_reaffectation_origine=m.id AND mc.statut='VALIDEE'),0)) FROM tetikasa_reaffectation m JOIN tetikasa_participation_affectation mf ON mf.id=m.id_affectation JOIN tetikasa_finance_receptions ms ON ms.racine=tetikasa_reception_racine(mf.id_reception) WHERE m.statut='VALIDEE' AND m.id_destination IS NULL AND ms.id_projet IS NULL AND ms.perimetre=$1 AND ms.devise=$2),0))::text AS non_affecte`,[perimetre,devise]);
 const real=cents(scope.recu)-cents(scope.decaisse),free=real-cents(scope.reserve);
 const result={...scope,confie_affecte:money(cents(scope.confie)-cents(scope.non_affecte)-cents(scope.attente_confie??'0')),tresorerie:money(real),disponible_perimetre:money(free),perimetre,devise};
 if(projectId){
  const p=await first(`SELECT coalesce((SELECT sum(f.capacite) FROM tetikasa_fonds_affectations f WHERE f.id_projet=$1 AND f.perimetre=$2 AND f.devise=$3),0)::text AS affecte,
 coalesce((SELECT sum(d.montant) FROM tetikasa_depense_paiements_effectifs d WHERE d.id_projet=$1 AND d.perimetre=$2 AND d.devise=$3),0)::text AS decaisse,
 coalesce((SELECT sum(r.actif) FROM tetikasa_reservations_soldes r JOIN tetikasa_depense q ON q.id=r.id_depense WHERE q.id_projet=$1 AND q.perimetre=$2 AND q.devise=$3),0)::text AS reserve,
 coalesce((SELECT sum(j.montant) FROM tetikasa_depense_justification j JOIN tetikasa_depense_paiement p ON p.id=j.id_paiement JOIN tetikasa_depense q ON q.id=p.id_depense WHERE q.id_projet=$1 AND q.perimetre=$2 AND q.devise=$3 AND j.statut='VALIDEE'),0)::text AS justifie`,[projectId,perimetre,devise]);
  result.projet={...p,solde:money(cents(p.affecte)-cents(p.decaisse)),disponible:money(cents(p.affecte)-cents(p.decaisse)-cents(p.reserve))};
 }
 return result;
}
export async function assertReceiptCapacity(d,receipt,newAmount){
 const root=await first('SELECT tetikasa_reception_racine($1) AS id',[receipt.id]);
 if(!d.id_projet){
  const allocated=await first(`SELECT (coalesce((SELECT sum(capacite) FROM tetikasa_fonds_affectations WHERE racine=$1),0)+coalesce((SELECT sum(m.montant-coalesce((SELECT sum(mc.montant) FROM tetikasa_reaffectation mc WHERE mc.id_reaffectation_origine=m.id AND mc.statut='VALIDEE'),0)) FROM tetikasa_reaffectation m JOIN tetikasa_participation_affectation mf ON mf.id=m.id_affectation WHERE tetikasa_reception_racine(mf.id_reception)=$1 AND m.id_destination IS NULL AND m.statut='VALIDEE'),0))::text AS montant`,[root.id]);
  if(cents(allocated.montant)>cents(newAmount))throw fail('FIN_ARBITRAGE_REQUIRED',409);
 }else{
  const lot=await first('SELECT id FROM tetikasa_fonds_affectations WHERE racine=$1 AND id IN (SELECT f.id FROM tetikasa_participation_affectation f WHERE f.id_reaffectation IS NULL) ORDER BY id LIMIT 1',[root.id]);
  if(lot){const used=await first(`SELECT (coalesce((SELECT sum(actif+consomme) FROM tetikasa_reservations_soldes WHERE id_affectation=$1),0)+coalesce((SELECT sum(m.montant) FROM tetikasa_reaffectation m WHERE m.id_affectation=$1 AND m.id_reaffectation_origine IS NULL AND m.statut='VALIDEE'),0))::text AS montant`,[lot.id]);if(cents(used.montant)>cents(newAmount))throw fail('FIN_ARBITRAGE_REQUIRED',409);}
 }
 if(d.id_paiement_origine){
  const origin=await first('SELECT montant FROM tetikasa_depense_paiements_effectifs WHERE racine=$1',[d.id_paiement_origine]);
  const other=await first('SELECT coalesce(sum(montant),0)::text AS montant FROM tetikasa_finance_receptions WHERE id_paiement_origine=$1 AND racine<>$2',[d.id_paiement_origine,root.id]);
  if(!origin||cents(newAmount)+cents(other.montant)>cents(origin.montant))throw fail('FIN_RETURN_EXCEEDED',409);
 }
}
export async function recordArbitrage(auth,key,code,data){
 const a=actor(auth);await database.query('INSERT INTO tetikasa_finance_anomalie(id_compte,cle,code,donnees) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT DO NOTHING',[a.id,id(key),code,JSON.stringify(data)]);
}
