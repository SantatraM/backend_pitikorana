import database from '../config/db.js';
import {id,fail} from './tetikasaFinance.policy.js';
import {receptionMode,receptionScope} from './tetikasaReception.policy.js';

// Locks serialize a declaration/confirmation with a configuration decision.
export async function assertReceptionMode(mode,scope){
 receptionMode(mode);receptionScope(scope);
 const {rows}=await database.query('SELECT actif FROM tetikasa_reception_moyen WHERE mode=$1 AND perimetre=$2 FOR SHARE',[mode,scope]);
 if(!rows[0]?.actif)throw fail('PART_MODE_DISABLED',409);
}
export async function authorizedReceptionDestination(account,mode,scope,currency){
 if(!account)throw fail('PART_DESTINATION_UNAVAILABLE',409);
 const {rows}=await database.query('SELECT * FROM tetikasa_compte_reception WHERE id=$1 AND actif AND perimetre=$2 AND mode=$3 AND (devise IS NULL OR devise=$4) FOR SHARE',[id(account),scope,mode,currency]);
 if(!rows[0])throw fail('PART_DESTINATION_UNAVAILABLE',409);return rows[0];
}
export async function publishedReceptionAccounts(a){
 // Backward-compatible MVOLA choice list. An authorized financial operator may
 // also confirm to an unpublished destination; private identifiers stay private.
 const {rows}=await database.query("SELECT c.id,c.libelle,c.perimetre FROM tetikasa_compte_reception c JOIN tetikasa_reception_moyen m ON m.mode=c.mode AND m.perimetre=c.perimetre WHERE c.actif AND m.actif AND c.mode='MVOLA' AND (c.publie OR $1::boolean OR EXISTS(SELECT 1 FROM tetikasa_habilitation h WHERE h.id_compte=$2 AND h.perimetre=c.perimetre AND h.etat='ACTIF')) ORDER BY c.libelle,c.id",[['ADMIN','PASTEUR'].includes(a.role),a.id]);return rows;
}
