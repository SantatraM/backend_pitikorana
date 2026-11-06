import database from "../config/db.js";
export function createRecoveryRepository(db=database){
 const one=async(sql,params=[]) => (await db.query(sql,params)).rows[0]??null;
 const all=async(sql,params=[]) => (await db.query(sql,params)).rows;
 const repo={
 transaction:fn=>db.transaction(()=>fn(repo)),
 request:id=>one("SELECT * FROM public.recuperation_demande WHERE id=$1 FOR UPDATE",[id]),
 async createRequest(r){const row=await one(`INSERT INTO public.recuperation_demande(id,suivi_hash,declaration) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`,[r.id,r.suivi_hash,r.declaration]);return row?repo.request(r.id):null;},
 async saveRequest(r){await db.query(`UPDATE public.recuperation_demande SET suivi_hash=$2,declaration=$3,id_compte_cible=$4,id_auth_cible=$5,etat=$6,code_hash=$7,code_version=$8,code_expiration=$9,essais=$10,date_modification=now(),date_cloture=$11,date_purge=$12 WHERE id=$1`,[r.id,r.suivi_hash,r.declaration,r.id_compte_cible,r.id_auth_cible,r.etat,r.code_hash,r.code_version,r.code_expiration,r.essais,r.date_cloture,r.date_purge]);},
 account:(id,lock=false)=>one(`SELECT cm.id,cm.id_auth_user,r.code AS role,scm.code AS statut,p.nom,p.prenom FROM public.compte_membre cm JOIN public.role r ON r.id=cm.id_role JOIN public.statut_compte_membre scm ON scm.id=cm.id_statut_compte JOIN public.personne p ON p.id=cm.id_personne WHERE cm.id=$1 ${lock?"FOR UPDATE OF cm":""}`,[id]),
 accountByAuth:id=>one(`SELECT cm.id,cm.id_auth_user,r.code AS role,scm.code AS statut FROM public.compte_membre cm JOIN public.role r ON r.id=cm.id_role JOIN public.statut_compte_membre scm ON scm.id=cm.id_statut_compte WHERE cm.id_auth_user=$1`,[id]),
 eligibleEmail:email=>one(`SELECT cm.id,cm.id_auth_user,r.code AS role,s.code AS statut FROM public.compte_membre cm JOIN auth.users u ON u.id=cm.id_auth_user JOIN public.role r ON r.id=cm.id_role JOIN public.statut_compte_membre s ON s.id=cm.id_statut_compte WHERE LOWER(u.email)=LOWER($1) AND r.code<>'ADMIN' AND s.code='ACTIF' LIMIT 1`,[email]),
 accounts:q=>all(`SELECT cm.id,p.nom,p.prenom,r.code AS role,scm.code AS statut FROM public.compte_membre cm JOIN public.personne p ON p.id=cm.id_personne JOIN public.role r ON r.id=cm.id_role JOIN public.statut_compte_membre scm ON scm.id=cm.id_statut_compte WHERE p.nom ILIKE $1 OR p.prenom ILIKE $1 ORDER BY p.nom,p.prenom,cm.id LIMIT 20`,[`%${q}%`]),
 approvals:id=>all(`SELECT a.* FROM public.recuperation_approbation a JOIN public.compte_membre cm ON cm.id=a.id_admin JOIN public.role r ON r.id=cm.id_role JOIN public.statut_compte_membre s ON s.id=cm.id_statut_compte WHERE a.id_demande=$1 AND r.code='ADMIN' AND s.code='ACTIF' ORDER BY date_verification`,[id]),
 async approve(id,actor,method,note){return one(`INSERT INTO public.recuperation_approbation(id_demande,id_admin,methode,note) VALUES($1,$2,$3,$4) ON CONFLICT(id_demande,id_admin) DO NOTHING RETURNING id_admin`,[id,actor,method,note]);},
 event:(id,actor,action)=>db.query("INSERT INTO public.recuperation_evenement(id_demande,id_admin,action) VALUES($1,$2,$3)",[id,actor,action]),
 events:id=>all("SELECT id,action,date_creation,id_admin FROM public.recuperation_evenement WHERE id_demande=$1 ORDER BY date_creation,id",[id]),
 async insertGrant(g){return one(`INSERT INTO public.recuperation_autorisation(id,token_hash,id_compte,id_auth_user,id_demande,origine,code_version,session_chiffree,expiration) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING id`,[g.id,g.token_hash,g.id_compte,g.id_auth_user,g.id_demande,g.origine,g.code_version,g.session_chiffree,g.expiration]);},
 grant:(hash,lock=true)=>one(`SELECT * FROM public.recuperation_autorisation WHERE token_hash=$1 ${lock?"FOR UPDATE":""}`,[hash]),
 consumeGrant:id=>db.query("UPDATE public.recuperation_autorisation SET consommee=true,session_chiffree=null WHERE id=$1",[id]),
 invalidateGrants:id=>db.query("UPDATE public.recuperation_autorisation SET consommee=true,session_chiffree=null WHERE id_demande=$1",[id]),
 operation:id=>one("SELECT * FROM public.recuperation_operation WHERE id=$1",[id]),
 activeOperation:account=>one("SELECT id FROM public.recuperation_operation WHERE id_compte=$1 AND etat IN ('EN_EXECUTION','A_RECONCILIER')",[account]),
 insertOperation:o=>one("INSERT INTO public.recuperation_operation(id,id_autorisation,id_compte,etat) VALUES($1,$2,$3,'EN_EXECUTION') ON CONFLICT DO NOTHING RETURNING id",[o.id,o.id_autorisation,o.id_compte]),
 saveOperation:(id,state)=>db.query("UPDATE public.recuperation_operation SET etat=$2,date_modification=now() WHERE id=$1",[id,state]),
 invalidateAccountRequests:account=>db.query("UPDATE public.recuperation_demande SET etat='ANNULEE',code_hash=null,code_version=code_version+1,date_cloture=now(),date_modification=now() WHERE id_compte_cible=$1 AND etat IN ('EN_ATTENTE','APPROUVEE','CODE_EMIS','AUTORISEE')",[account]),
 invalidateAccountGrants:account=>db.query("UPDATE public.recuperation_autorisation SET consommee=true,session_chiffree=null WHERE id_compte=$1",[account]),
 async list({search,state,page}){const where="($1='' OR declaration::text ILIKE $2) AND ($3='' OR etat=$3)";const params=[search,`%${search}%`,state];const total=await one(`SELECT count(*)::integer AS total FROM public.recuperation_demande WHERE ${where}`,params);const rows=await all(`SELECT id,declaration,etat,date_creation,date_modification,date_purge FROM public.recuperation_demande WHERE ${where} ORDER BY date_creation DESC,id DESC LIMIT 20 OFFSET $4`,[...params,(page-1)*20]);return {demandes:rows,total:total.total,page,total_pages:Math.ceil(total.total/20)};},
 registerCode:(hash,id)=>one("INSERT INTO public.recuperation_code_empreinte(empreinte,id_demande) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING empreinte",[hash,id]),
 queueEmail:(id,payload)=>db.query("INSERT INTO public.recuperation_email_envoi(id,adresse_chiffree) VALUES($1,$2)",[id,payload]),
 async claimEmail(){const row=await one("SELECT * FROM public.recuperation_email_envoi WHERE etat='EN_ATTENTE' AND date_creation>now()-interval '1 hour' ORDER BY date_creation LIMIT 1 FOR UPDATE SKIP LOCKED");if(row)await db.query("UPDATE public.recuperation_email_envoi SET etat='ENVOI',date_traitement=now() WHERE id=$1",[row.id]);return row;},
 endEmail:(id,state)=>db.query("UPDATE public.recuperation_email_envoi SET etat=$2,adresse_chiffree=null,date_traitement=now() WHERE id=$1",[id,state]),
 async purge(){
 await db.query(`UPDATE public.recuperation_demande SET etat='EXPIREE',code_hash=null,date_cloture=now(),date_modification=now() WHERE id IN (SELECT id FROM public.recuperation_demande WHERE date_creation<now()-interval '7 days' AND etat IN ('EN_ATTENTE','APPROUVEE','CODE_EMIS','AUTORISEE') ORDER BY date_creation LIMIT 100 FOR UPDATE SKIP LOCKED)`);
 const rows=await all(`SELECT id FROM public.recuperation_demande WHERE date_cloture<now()-interval '90 days' AND date_purge IS NULL AND etat IN ('REFUSEE','UTILISEE','EXPIREE','BLOQUEE','ANNULEE') ORDER BY date_cloture LIMIT 100 FOR UPDATE SKIP LOCKED`);
 for(const {id} of rows){await db.query("DELETE FROM public.recuperation_code_empreinte WHERE id_demande=$1",[id]);await db.query("UPDATE public.recuperation_approbation SET note=null WHERE id_demande=$1",[id]);await db.query("UPDATE public.recuperation_demande SET declaration='{}'::jsonb,suivi_hash=null,id_compte_cible=null,id_auth_cible=null,code_hash=null,code_expiration=null,date_purge=now() WHERE id=$1",[id]);}
 await db.query(`DELETE FROM public.recuperation_operation WHERE id IN (SELECT id FROM public.recuperation_operation WHERE etat IN ('TERMINEE','REFUSEE') AND date_modification<now()-interval '90 days' LIMIT 100)`);
 await db.query(`DELETE FROM public.recuperation_autorisation WHERE id IN (SELECT g.id FROM public.recuperation_autorisation g WHERE g.expiration<now()-interval '1 day' AND NOT EXISTS(SELECT 1 FROM public.recuperation_operation o WHERE o.id_autorisation=g.id) LIMIT 100)`);
 await db.query("UPDATE public.recuperation_email_envoi SET etat='INCERTAIN',adresse_chiffree=null WHERE id IN (SELECT id FROM public.recuperation_email_envoi WHERE etat='ENVOI' AND date_traitement<now()-interval '10 minutes' LIMIT 100 FOR UPDATE SKIP LOCKED)");
 await db.query("UPDATE public.recuperation_email_envoi SET etat='ECHEC',adresse_chiffree=null,date_traitement=now() WHERE id IN (SELECT id FROM public.recuperation_email_envoi WHERE etat='EN_ATTENTE' AND date_creation<now()-interval '1 hour' LIMIT 100 FOR UPDATE SKIP LOCKED)");
 await db.query("DELETE FROM public.recuperation_email_envoi WHERE id IN (SELECT id FROM public.recuperation_email_envoi WHERE etat IN ('TERMINE','ECHEC','INCERTAIN') AND date_creation<now()-interval '1 day' LIMIT 100)");
 return rows.length;
 }
 };return repo;
}
export const recoveryRepository=createRecoveryRepository();
