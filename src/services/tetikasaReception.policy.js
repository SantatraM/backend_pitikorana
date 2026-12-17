import {fail,fields,text} from './tetikasaFinance.policy.js';

// Existing identifiers ESPECES/MVOLA are unchanged; no new contribution nature.
export const receptionModes=Object.freeze(['ESPECES','MVOLA','ORANGE_MONEY','AIRTEL_MONEY','VIREMENT_BANCAIRE','CHEQUE','AUTRE']);
export function receptionMode(mode){if(!receptionModes.includes(mode))throw fail('PART_INVALID');return mode;}
export function receptionScope(scope){if(!['EGLISE','ZA'].includes(scope))throw fail('PART_SCOPE_REQUIRED',409);return scope;}
export function receptionReference(value){return text(value,160,true).normalize('NFKC').replace(/\s+/g,'').toUpperCase();}
export function receptionProof(mode,body,{zero=false}={}){
 receptionMode(mode);
 if(zero){if(body.absence_reception_verifiee!==true)throw fail('PART_ACTUAL_RECEIPT_REQUIRED');return{absence_reception_verifiee:true};}
 if(mode==='ESPECES'){if(body.recu_signe_verifie!==true)throw fail('PART_SIGNED_PROOF_REQUIRED');return{recu_signe_verifie:true};}
 if(mode==='CHEQUE'){if(body.encaissement_effectif_verifie!==true)throw fail('PART_CHEQUE_NOT_CASHED');return{encaissement_effectif_verifie:true};}
 if(mode==='AUTRE'){const precision=text(body.precision_moyen,500,true);if(body.reception_effective_verifiee!==true)throw fail('PART_ACTUAL_RECEIPT_REQUIRED');return{reception_effective_verifiee:true,precision_moyen:precision};}
 if(body.credit_reel_verifie!==true)throw fail('PART_CREDIT_PROOF_REQUIRED');return{credit_reel_verifie:true};
}
export function configurationData(kind,data){
 if(kind==='MOYEN'){
  fields(data,['mode','perimetre','actif']);receptionMode(data.mode);receptionScope(data.perimetre);
  if(typeof data.actif!=='boolean')throw fail('PART_INVALID');return{mode:data.mode,perimetre:data.perimetre,actif:data.actif};
 }
 if(kind!=='DESTINATION')throw fail('PART_INVALID');
 fields(data,['mode','perimetre','devise','libelle','identifiant_prive','coordonnees_publiques','titulaire','instructions','actif','publie']);
 receptionMode(data.mode);receptionScope(data.perimetre);
 if(data.devise!=null&&!/^[A-Z]{3}$/.test(data.devise)||typeof data.actif!=='boolean'||typeof data.publie!=='boolean')throw fail('PART_INVALID');
 const normalized={mode:data.mode,perimetre:data.perimetre,devise:data.devise??null,libelle:text(data.libelle,250,true),identifiant_prive:text(data.identifiant_prive,500,true).normalize('NFKC'),coordonnees_publiques:text(data.coordonnees_publiques,2000),titulaire:text(data.titulaire,250,true),instructions:text(data.instructions,2000),actif:data.actif,publie:data.publie};
 if(normalized.publie&&(!normalized.actif||!normalized.coordonnees_publiques))throw fail('PART_PUBLICATION_INVALID');
 return normalized;
}
