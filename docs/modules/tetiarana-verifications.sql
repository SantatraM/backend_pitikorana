-- GEN-003. OPTIONAL MANUAL VERIFICATION ONLY. No migrations or initialization here.
-- Do not execute from the application. Owner confirms target before manual execution.
-- POINT D'ARRET 1: confirm database/environment outside this script (no connection strings).
SELECT current_user AS role_sql;
SELECT rolname, rolbypassrls, rolsuper FROM pg_roles WHERE rolname=current_user;
SELECT name, to_regclass('public.' || name) AS objet
FROM unnest(ARRAY['personne','element','type_element','type_relation','relation_personne',
  'relation_personne_justification','compte_membre','securite_pin_compte']) AS name;
SELECT table_name,column_name,data_type,is_nullable FROM information_schema.columns
WHERE table_schema='public' AND ((table_name='personne' AND column_name IN ('id','nom','prenom','id_element','id_compte_createur'))
  OR (table_name='relation_personne' AND column_name IN ('id','id_personne_source','id_personne_cible','id_type_relation','origine','id_compte_createur')))
ORDER BY table_name,ordinal_position;
-- No personal rows or PIN/credential data are selected.
SELECT code, count(*) AS nombre FROM type_element
WHERE code IN ('RAZAMBE','TARANAKA','SAMPANA') GROUP BY code ORDER BY code;
SELECT t.code, i.code AS inverse FROM type_relation t
LEFT JOIN type_relation i ON i.id=t.id_inverse_defaut WHERE t.code IN ('PARENT','ENFANT','CONJOINT','FRATRIE');
-- POINT D'ARRET 2: before structural migration, these objects must all be absent.
-- If any exists, stop; never rerun SQL 34 speculatively.
SELECT name,to_regclass('public.' || name) AS objet
FROM unnest(ARRAY['tetiarana_operation','tetiarana_association','tetiarana_relation_generee',
  'tetiarana_justification','tetiarana_historique']) AS name;
-- POINT D'ARRET 3: following checks are AFTER manual SQL 34 only.
SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c
JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('tetiarana_operation','tetiarana_association',
 'tetiarana_relation_generee','tetiarana_justification','tetiarana_historique');
SELECT c.relname,con.conname,pg_get_constraintdef(con.oid) AS definition FROM pg_constraint con
JOIN pg_class c ON c.oid=con.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname LIKE 'tetiarana_%' ORDER BY c.relname,con.conname;
SELECT schemaname,tablename,policyname,roles,cmd FROM pg_policies
WHERE schemaname='public' AND tablename LIKE 'tetiarana_%';
SELECT table_name,grantee,privilege_type FROM information_schema.role_table_grants
WHERE table_schema='public' AND table_name LIKE 'tetiarana_%' ORDER BY table_name,grantee;
SELECT tgname,pg_get_triggerdef(oid) AS definition FROM pg_trigger
WHERE tgname='tetiarana_hierarchie_protegee' AND NOT tgisinternal;
-- Verify runtime permissions under the actual backend SQL role separately.
-- SQL editor current_user does not prove the backend connection's effective role.
