import database from '../config/db.js';
import {randomUUID} from 'node:crypto';
import {actor,manager,id,text,fields,revision,independent,fail} from './tetikasaFinance.policy.js';
import {financePinService} from './tetikasaFinancePin.service.js';
import {command} from './tetikasaParticipation.service.js';
import {configurationData,receptionScope} from './tetikasaReception.policy.js';

const one=async(sql,args=[])=>(await database.query(sql,args)).rows[0];
const list=async(sql,args=[])=>(await database.query(sql,args)).rows;
const management=auth=>{const a=actor(auth);if(!manager(a))throw fail('PART_FORBIDDEN',403);return a;};
const pin=async(auth,value,action)=>financePinService.verifyPersonalPin({actor:actor(auth),pin:value,context:{action}});
function page(value){if(!Number.isSafeInteger(value)||value<1)throw fail('PART_INVALID');return(value-1)*20;}

export async function receptionMeans(auth,scope){actor(auth);receptionScope(scope);return list('SELECT mode,perimetre,actif,revision FROM tetikasa_reception_moyen WHERE perimetre=$1 ORDER BY mode',[scope]);}
export async function receptionDestinations(auth,{perimetre,gestion=false}={}){
 const a=actor(auth);if(perimetre)receptionScope(perimetre);
 if(gestion){management(auth);return list('SELECT * FROM tetikasa_compte_reception WHERE ($1::text IS NULL OR perimetre=$1) ORDER BY libelle,id',[perimetre??null]);}
 // A scope-authorized operator may choose an unpublished destination, without
 // exposing its private identifier. Members see only approved published data.
 return list(`SELECT c.id,c.libelle,c.mode,c.perimetre,c.devise,c.titulaire,
 CASE WHEN c.publie THEN c.coordonnees_publiques ELSE NULL END AS coordonnees_publiques,
 CASE WHEN c.publie THEN c.instructions ELSE NULL END AS instructions,c.publie
 FROM tetikasa_compte_reception c JOIN tetikasa_reception_moyen m ON m.mode=c.mode AND m.perimetre=c.perimetre
 WHERE c.actif AND m.actif AND ($1::text IS NULL OR c.perimetre=$1) AND (c.publie OR $2::boolean OR EXISTS(
 SELECT 1 FROM tetikasa_habilitation h WHERE h.id_compte=$3 AND h.perimetre=c.perimetre AND h.etat='ACTIF')) ORDER BY c.libelle,c.id`,[perimetre??null,manager(a),a.id]);
}
export async function configurationProposals(auth,p=1){management(auth);return{items:await list('SELECT * FROM tetikasa_reception_configuration ORDER BY date_creation DESC,id DESC LIMIT 20 OFFSET $1',[page(p)]),page:p};}
export async function configurationHistory(auth,p=1){management(auth);return{items:await list('SELECT * FROM tetikasa_reception_configuration_historique ORDER BY date_action DESC,id DESC LIMIT 20 OFFSET $1',[page(p)]),page:p};}
export async function proposeReceptionConfiguration(auth,key,body){
 fields(body,['type','id_destination','revision','donnees','motif','pin']);management(auth);
 const data=configurationData(body.type,body.donnees),motif=text(body.motif,2000,true);
 if(body.type==='MOYEN'&&body.id_destination)throw fail('PART_INVALID');
 if(body.type==='DESTINATION'&&!body.id_destination&&body.revision!==undefined)throw fail('PART_INVALID');
 await pin(auth,body.pin,'TET_MOY_PROPOSER');
 const {pin:_,...input}=body;
 return command(auth,key,'MOY_CONFIGURATION_PROPOSER',input,async a=>{
  let before=null,target=null;
  if(body.type==='MOYEN')before=await one('SELECT * FROM tetikasa_reception_moyen WHERE mode=$1 AND perimetre=$2 FOR UPDATE',[data.mode,data.perimetre]);
  else if(body.id_destination){target=id(body.id_destination);before=await one('SELECT * FROM tetikasa_compte_reception WHERE id=$1 FOR UPDATE',[target]);}
  else target=randomUUID();
  if(body.type==='MOYEN'||body.id_destination){if(!before)throw fail('PART_NOT_FOUND',404);revision(before,body.revision);}
  // Identity is stable once created: changing coordinates creates a new
  // destination instead. Historical snapshots and uniqueness remain valid.
  if(before&&body.type==='DESTINATION'&&['mode','perimetre','devise','identifiant_prive'].some(k=>data[k]!==before[k]))throw fail('PART_DESTINATION_IDENTITY_FROZEN',409);
  return one(`INSERT INTO tetikasa_reception_configuration(type,id_destination,mode,perimetre,revision_cible,avant,donnees,motif,id_auteur,personne_auteur)
   VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10) RETURNING *`,[body.type,target,data.mode,data.perimetre,before?.revision??null,before?JSON.stringify(before):null,JSON.stringify(data),motif,a.id,a.personne]);
 });
}
export async function decideReceptionConfiguration(auth,key,proposalId,body){
 fields(body,['revision','action','motif','pin']);management(auth);
 if(!['VALIDER','REFUSER'].includes(body.action))throw fail('PART_INVALID');
 const motif=text(body.motif,2000,true);await pin(auth,body.pin,'TET_MOY_DECIDER');
 const {pin:_,...input}=body;
 return command(auth,key,'MOY_CONFIGURATION_DECIDER',{proposalId,...input},async a=>{
  const proposal=await one('SELECT * FROM tetikasa_reception_configuration WHERE id=$1 FOR UPDATE',[id(proposalId)]);
  if(!proposal)throw fail('PART_NOT_FOUND',404);revision(proposal,body.revision);independent(a,proposal.personne_auteur);
  if(proposal.statut!=='A_VALIDER')throw fail('PART_STATE',409);
  if(body.action==='VALIDER'){
   const current=proposal.type==='MOYEN'?await one('SELECT * FROM tetikasa_reception_moyen WHERE mode=$1 AND perimetre=$2 FOR UPDATE',[proposal.mode,proposal.perimetre]):await one('SELECT * FROM tetikasa_compte_reception WHERE id=$1 FOR UPDATE',[proposal.id_destination]);
   if(proposal.revision_cible===null){if(current)throw fail('PART_REVISION_CONFLICT',409);}
   else if(!current||current.revision!==proposal.revision_cible)throw fail('PART_REVISION_CONFLICT',409);
  }
  // SQL42 applies the approved live change and before/after journal atomically.
  return one(`UPDATE tetikasa_reception_configuration SET statut=$2,id_validateur=$3,personne_validateur=$4,motif_decision=$5,date_decision=clock_timestamp(),revision=revision+1 WHERE id=$1 RETURNING *`,[proposal.id,body.action==='VALIDER'?'VALIDEE':'REFUSEE',a.id,a.personne,motif]);
 });
}
