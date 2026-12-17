import database from '../config/db.js';
import {privacyRules} from './tetiaranaPrivacy.js';
const failure=(code,message,status=409)=>Object.assign(new Error(message),{code,status});
export function authorizeRegistrationReview(auth){if(!auth?.compte?.id||!['ADMIN','PASTEUR','BUREAU_ZANAKA_AMPIELEZANA'].includes(auth.compte.role))throw failure('REGISTRATION_REVIEW_FORBIDDEN','Examen non autorisé.',403)}
// Only community labels, never representative identities or genealogical relationships.
export async function publicFamilyReferences(db=database){
 const {rows}=await db.query(`WITH RECURSIVE hidden(id) AS (
 SELECT a.element_id FROM tetiarana_association a JOIN tetiarana_confidentialite c ON c.personne_id=a.personne_id WHERE NOT c.identite_visible OR NOT c.relations_visibles
 UNION SELECT e.id FROM element e JOIN hidden h ON e.rattachement_sup=h.id
 ) SELECT e.id,e.nom,t.id AS type_id,t.libelle AS type_label,t.code AS type_code,e.rattachement_sup AS parent_id
 FROM element e JOIN type_element t ON t.id=e.id_type_element WHERE t.code IN ('RAZAMBE','TARANAKA','SAMPANA') AND NOT EXISTS(SELECT 1 FROM hidden h WHERE h.id=e.id)
 ORDER BY t.code,e.nom,e.id LIMIT 1001`);
 if(rows.length>1000)throw failure('REGISTRATION_REFERENCES_UNAVAILABLE','Référentiel temporairement indisponible.',503);
 const byId=new Map(rows.map(r=>[r.id,r]));return rows.map(r=>({id:r.id,nom:r.nom,id_type_element:r.type_id,type_element:{id:r.type_id,code:r.type_code,libelle:r.type_label},parent:byId.has(r.parent_id)?{id:r.parent_id,nom:byId.get(r.parent_id).nom}:null}));
}
export async function registrationCandidates(auth,draft,db=database){
 authorizeRegistrationReview(auth);if(!draft?.nom?.trim())return [];
 const privacy=await privacyRules(auth,db);
 const {rows}=await db.query(`/* GEN009R_MATCH */ SELECT p.id,p.nom,p.prenom,p.date_naissance::text,p.annee_naissance,
 EXISTS(SELECT 1 FROM compte_membre cm WHERE cm.id_personne=p.id) AS compte_existant
 FROM personne p WHERE lower(btrim(p.nom))=lower(btrim($1)) AND lower(coalesce(btrim(p.prenom),''))=lower(btrim(coalesce($2,'')))
 AND p.id <> ALL($3::uuid[]) AND ($4::date IS NULL OR p.date_naissance IS NULL OR p.date_naissance=$4::date) AND ($5::integer IS NULL OR p.annee_naissance IS NULL OR p.annee_naissance=$5::integer) ORDER BY p.id LIMIT 21`,[draft.nom,draft.prenom??null,[...privacy.hidden],draft.date_naissance??null,draft.annee_naissance??null]);
 return rows.filter(p=>!draft.date_naissance||!p.date_naissance||p.date_naissance===draft.date_naissance).filter(p=>!draft.annee_naissance||!p.annee_naissance||p.annee_naissance===draft.annee_naissance);
}
export async function resolveRegistrationChoice(auth,demande,input,db=database){
 authorizeRegistrationReview(auth);if(demande.id_personne)return demande.id_personne;
 const candidates=await registrationCandidates(auth,demande.donnees?.personne,db);
 const selected=input.personne_existante_id;
 if(selected){
  if(input.identite_confirmee!==true)throw failure('REGISTRATION_MATCH_CONFIRMATION','Confirmez l’identité avant rapprochement.');
  const target=candidates.find(p=>p.id===selected);if(!target||target.compte_existant)throw failure('REGISTRATION_MATCH_INVALID','Rapprochement indisponible ou devenu incompatible.');
  if(Object.values(demande.donnees?.origine_declaree??{}).some(v=>v?.representant_demandeur))throw failure('REGISTRATION_MATCH_REPRESENTATIVE','Une association représentante existante exige son parcours protégé distinct.');
  await db.query('SELECT id FROM personne WHERE id=$1 FOR UPDATE',[selected]);const fresh=(await registrationCandidates(auth,demande.donnees?.personne,db)).find(p=>p.id===selected);if(!fresh||fresh.compte_existant)throw failure('REGISTRATION_MATCH_INVALID','Rapprochement devenu incompatible.');return selected;
 }
 if(candidates.length&&(input.creation_distincte_confirmee!==true||!input.commentaire_admin?.trim()))throw failure('REGISTRATION_MATCH_REQUIRED','Examinez les rapprochements ou motivez une création distincte.');
 return null;
}
