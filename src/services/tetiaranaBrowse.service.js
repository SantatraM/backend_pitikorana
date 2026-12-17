import database from '../config/db.js';
import {actor,id,text,integer,fault} from './tetiarana.policy.js';
import {setReader} from './tetiaranaPrivacy.js';
const edges=`SELECT DISTINCT CASE WHEN t.code='PARENT' THEN r.id_personne_cible ELSE r.id_personne_source END AS parent,CASE WHEN t.code='PARENT' THEN r.id_personne_source ELSE r.id_personne_cible END AS child FROM relation_personne r JOIN type_relation t ON t.id=r.id_type_relation WHERE t.code IN ('PARENT','ENFANT') AND tetiarana_person_visible(r.id_personne_source,true) AND tetiarana_person_visible(r.id_personne_cible,true)`;
export async function genealogyCatalogue(auth,q={}){
 actor(auth);const type=q.type??'RAZAMBE',page=integer(q.page,1,100000),search=text(q.q,100)??'';if(!['RAZAMBE','TARANAKA','SAMPANA','PERSONNE','FAMILLE'].includes(type))throw fault('INVALID','Catégorie invalide.',400);
 return database.transaction(async()=>{await setReader(auth);await database.query("SET LOCAL statement_timeout='8s'");
 const {rows}=await database.query(`WITH family AS (
 SELECT e.id AS element_id,e.nom AS libelle,t.code AS type,a.personne_id,p.nom,p.prenom,
 (SELECT count(*)::integer FROM element ch JOIN type_element ct ON ct.id=ch.id_type_element WHERE ch.rattachement_sup=e.id AND ct.code='TARANAKA' AND NOT EXISTS(SELECT 1 FROM tetiarana_association ca WHERE ca.element_id=ch.id AND NOT tetiarana_person_visible(ca.personne_id))) AS taranaka,
 (SELECT count(*)::integer FROM element ch JOIN type_element ct ON ct.id=ch.id_type_element LEFT JOIN element par ON par.id=ch.rattachement_sup WHERE (ch.rattachement_sup=e.id OR par.rattachement_sup=e.id) AND ct.code='SAMPANA' AND NOT EXISTS(SELECT 1 FROM tetiarana_association ca WHERE ca.element_id=ch.id AND NOT tetiarana_person_visible(ca.personne_id))) AS sampana,
 (SELECT count(*)::integer FROM personne fp LEFT JOIN element fe ON fe.id=fp.id_element LEFT JOIN element pe ON pe.id=fe.rattachement_sup WHERE (fe.id=e.id OR fe.rattachement_sup=e.id OR pe.rattachement_sup=e.id) AND tetiarana_person_visible(fp.id)) AS personnes
 FROM element e JOIN type_element t ON t.id=e.id_type_element LEFT JOIN tetiarana_association a ON a.element_id=e.id LEFT JOIN personne p ON p.id=a.personne_id WHERE t.code IN ('RAZAMBE','TARANAKA','SAMPANA') AND (p.id IS NULL OR tetiarana_person_visible(p.id))
 ), all_people AS (SELECT p.id,p.nom,p.prenom FROM personne p WHERE tetiarana_person_visible(p.id)), matches AS (
 SELECT element_id,libelle,type,personne_id,nom,prenom,taranaka,sampana,personnes FROM family WHERE (type=$1 OR $1='FAMILLE')
 UNION ALL SELECT NULL::uuid,concat_ws(' ',nom,prenom),'PERSONNE',id,nom,prenom,NULL::integer,NULL::integer,NULL::integer FROM all_people WHERE $1='PERSONNE'
 ), filtered AS (SELECT * FROM matches WHERE $2='' OR position(lower($2) in lower(concat_ws(' ',libelle,nom,prenom)))>0), page_rows AS (SELECT * FROM filtered ORDER BY libelle,coalesce(element_id,personne_id) LIMIT 20 OFFSET $3)
 SELECT (SELECT count(*)::integer FROM filtered) AS total,
 jsonb_build_object('personnes',(SELECT count(*) FROM all_people),'razambe',(SELECT count(*) FROM family WHERE type='RAZAMBE'),'taranaka',(SELECT count(*) FROM family WHERE type='TARANAKA'),'sampana',(SELECT count(*) FROM family WHERE type='SAMPANA')) AS indicateurs,
 coalesce((SELECT jsonb_agg(p) FROM page_rows p),'[]') AS items`,[type,search,(page-1)*20]);return{...rows[0],page,limit:20};});
}
export async function searchGenealogyTree(auth,element,q={}){
 actor(auth);const key=id(element),search=text(q.q,100,true);
 return database.transaction(async()=>{await setReader(auth);await database.query("SET LOCAL statement_timeout='8s'");
 const {rows}=await database.query(`WITH RECURSIVE edges AS (${edges}), root AS (SELECT personne_id FROM tetiarana_association WHERE element_id=$1 AND tetiarana_person_visible(personne_id)), reachable(id) AS (SELECT personne_id FROM root UNION SELECT e.child FROM edges e JOIN reachable r ON e.parent=r.id)
 SELECT p.id,p.nom,p.prenom FROM personne p JOIN reachable r ON r.id=p.id WHERE tetiarana_person_visible(p.id) AND position(lower($2) in lower(concat_ws(' ',p.nom,p.prenom)))>0 ORDER BY p.nom,p.prenom,p.id LIMIT 21`,[key,search]);return{items:rows.slice(0,20),limite_atteinte:rows.length>20};});
}
