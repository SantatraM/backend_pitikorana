import {actor,manager,id,text,date,natures,fail} from './tetikasaFinance.policy.js';
import {receptionModes} from './tetikasaReception.policy.js';
export const workCategories=['receptionner','valider','regulariser','validees','tous'];
export function participationListQuery(auth,input={}){
 const a=actor(auth),{gestion=false,official=false,projectId=null,page=1}=input;
 if(!Number.isSafeInteger(page)||page<1)throw fail('PART_INVALID');
 const category=input.category??'tous',nature=input.nature||null,mode=input.mode||null,status=input.status||null;
 if(!workCategories.includes(category)||nature&&!natures.includes(nature)||mode&&!receptionModes.includes(mode)||status&&!['DECLAREE','ANNULEE','A_VALIDER','A_CORRIGER','REFUSEE','VALIDEE'].includes(status))throw fail('PART_INVALID');
 const from=input.from?date(input.from):null,to=input.to?date(input.to):null;if(from&&to&&from>to)throw fail('PART_INVALID');
 const values=[projectId?id(projectId):null,a.personne,a.id,gestion,manager(a),official,category,text(input.q,150),text(input.contributor,150),text(input.reference,160),text(input.projectText,200),nature,mode,status,from,to,(page-1)*20];
 // Authorization predicate is the existing list predicate; filtering never broadens it.
 const sql=`WITH authorized AS (
 SELECT d.id,d.reference,d.id_projet,t.titre,d.nature,d.statut,d.date_creation,d.date_declaree,d.objet_flux,d.devise,d.mode,d.montant_declare::text,d.quantite_declaree::text,d.unite,d.reference_externe_declaree,
 coalesce(nullif(concat_ws(' ',p.nom,p.prenom),''),d.donateur_externe) AS contributeur,
 EXISTS(SELECT 1 FROM tetikasa_participation_reception r WHERE r.id_participation=d.id AND r.statut='VALIDEE' AND NOT r.annulation_rectificative AND NOT EXISTS(SELECT 1 FROM tetikasa_participation_reception c WHERE c.id_corrigee=r.id AND c.statut='VALIDEE')) AS officielle,
 EXISTS(SELECT 1 FROM tetikasa_participation_reception r WHERE r.id_participation=d.id AND r.id_corrigee IS NULL) AS has_reception,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'reference',r.reference,'statut',r.statut,'montant',r.montant::text,'quantite',r.quantite::text,'unite',r.unite,'mode',r.mode,'reference_externe',r.reference_externe,'reference_recu',r.reference_recu,'id_corrigee',r.id_corrigee,'annulation_rectificative',r.annulation_rectificative,'version_officielle',r.statut='VALIDEE' AND NOT EXISTS(SELECT 1 FROM tetikasa_participation_reception c WHERE c.id_corrigee=r.id AND c.statut='VALIDEE')) ORDER BY r.date_confirmation,r.id) FROM tetikasa_participation_reception r WHERE r.id_participation=d.id),'[]'::jsonb) AS receptions_resume
 FROM tetikasa_participation d LEFT JOIN tetikasa t ON t.id=d.id_projet LEFT JOIN personne p ON p.id=d.id_contributeur
 WHERE ($1::uuid IS NULL OR t.id=$1) AND
 (d.id_contributeur=$2 OR d.id_compte_auteur=$3 OR ($4::boolean AND ($5::boolean OR
 EXISTS(SELECT 1 FROM tetikasa_habilitation h WHERE h.id_compte=$3 AND h.etat='ACTIF' AND h.perimetre=coalesce(d.perimetre_financier,t.perimetre_financier)) OR
 (d.nature<>'LELA_VOLA' AND EXISTS(SELECT 1 FROM tetikasa_responsable r WHERE r.id_tetikasa=t.id AND r.id_personne=$2 AND r.type_responsabilite='PRINCIPAL')))))
 ), filtered AS (
 SELECT * FROM authorized x WHERE (NOT $6::boolean OR x.officielle)
 AND ($7='tous' OR $7='receptionner' AND x.statut='DECLAREE' AND NOT x.has_reception
 OR $7='valider' AND EXISTS(SELECT 1 FROM jsonb_array_elements(x.receptions_resume) z WHERE z->>'statut'='A_VALIDER')
 OR $7='regulariser' AND EXISTS(SELECT 1 FROM jsonb_array_elements(x.receptions_resume) z WHERE z->>'statut' IN ('REFUSEE','A_CORRIGER'))
 OR $7='validees' AND EXISTS(SELECT 1 FROM jsonb_array_elements(x.receptions_resume) z WHERE z->>'version_officielle'='true'))
 AND ($8::text IS NULL OR position(lower($8) in lower(concat_ws(' ',x.reference,x.reference_externe_declaree,x.contributeur,x.titre)))>0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(x.receptions_resume) z WHERE position(lower($8) in lower(concat_ws(' ',z->>'reference',z->>'reference_recu',z->>'reference_externe')))>0))
 AND ($9::text IS NULL OR position(lower($9) in lower(coalesce(x.contributeur,'')))>0)
 AND ($10::text IS NULL OR position(lower($10) in lower(concat_ws(' ',x.reference,x.reference_externe_declaree)))>0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(x.receptions_resume) z WHERE position(lower($10) in lower(concat_ws(' ',z->>'reference',z->>'reference_recu',z->>'reference_externe')))>0))
 AND ($11::text IS NULL OR position(lower($11) in lower(coalesce(x.titre,'Tahirim-pitokisana')))>0)
 AND ($12::text IS NULL OR x.nature=$12) AND ($13::text IS NULL OR x.mode=$13 OR EXISTS(SELECT 1 FROM jsonb_array_elements(x.receptions_resume) z WHERE z->>'mode'=$13))
 AND ($14::text IS NULL OR x.statut=$14 OR EXISTS(SELECT 1 FROM jsonb_array_elements(x.receptions_resume) z WHERE z->>'statut'=$14))
 AND ($15::date IS NULL OR x.date_declaree >= $15) AND ($16::date IS NULL OR x.date_declaree <= $16)
 ), paged AS (SELECT * FROM filtered ORDER BY date_creation DESC,id LIMIT 20 OFFSET $17)
 SELECT (SELECT count(*)::integer FROM filtered) AS total,coalesce((SELECT jsonb_agg(to_jsonb(paged)-'has_reception' ORDER BY date_creation DESC,id) FROM paged),'[]'::jsonb) AS items`;
 return {sql,values,page};
}
export async function readParticipationList(database,auth,input){const q=participationListQuery(auth,input),result=(await database.query(q.sql,q.values)).rows[0];return{items:result?.items??[],page:q.page,page_size:20,total:result?.total??0};}
