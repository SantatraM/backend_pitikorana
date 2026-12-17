import database from '../config/db.js';
import { createSecurityPinService } from './securityPin.service.js';
import { securityPinRepository } from './securityPin.repository.js';
import { manager } from './tetikasaFinance.policy.js';

export async function financePinEligible(a){
 if(a?.statut!=='ACTIF')return false;
 if(manager(a))return true;
 const {rows}=await database.query("SELECT 1 FROM tetikasa_habilitation WHERE id_compte=$1 AND etat='ACTIF' LIMIT 1",[a.id]);return !!rows[0];
}
export const financePinService=createSecurityPinService({eligible:financePinEligible,repository:{...securityPinRepository,
 async getConfigured(account,authUser){
  const{rows}=await database.query('SELECT EXISTS(SELECT 1 FROM securite_pin_compte WHERE id_compte=c.id) AS configured FROM compte_membre c WHERE c.id=$1 AND c.id_auth_user=$2',[account,authUser]);return rows[0]?.configured??null;
 }
}});
