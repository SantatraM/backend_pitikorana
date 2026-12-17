-- GEN-009R. Vérification consolidée après application MANUELLE de SQL44. Lecture seule.
-- Chaque bloc est une lecture seule ; conserver les résultats avant/après séparément.
BEGIN READ ONLY;
SELECT current_database() AS base,current_user AS acteur,
 current_setting('server_version') AS version_postgresql;
SELECT count(*) AS personnes FROM personne;
SELECT count(*) AS elements FROM element;
SELECT count(*) AS associations FROM tetiarana_association;
SELECT count(*) AS relations,
 md5(coalesce(string_agg(concat_ws('|',r.id,r.id_personne_source,r.id_personne_cible,r.id_type_relation,r.origine),E'\n' ORDER BY r.id),'')) AS empreinte_relations
FROM relation_personne r;
SELECT count(*) AS justifications_classement FROM tetiarana_justification;
SELECT count(*) AS paires_historiques FROM tetiarana_relation_generee;
SELECT version_commande,etat,count(*) FROM tetiarana_intention_initialisation GROUP BY version_commande,etat ORDER BY 1,2;
COMMIT;

-- Après application manuelle de SQL43.
BEGIN READ ONLY;
SELECT n.nspname,c.relname,c.relrowsecurity,
 has_table_privilege(current_user,c.oid,'SELECT') AS lecture_runtime,
 has_table_privilege(current_user,c.oid,'INSERT') AS insertion_runtime,
 has_table_privilege('anon',c.oid,'SELECT') AS lecture_anon,
 has_table_privilege('authenticated',c.oid,'SELECT') AS lecture_browser
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN (
 'tetiarana_confidentialite','tetiarana_confidentialite_historique','tetiarana_correction',
 'tetiarana_correction_evenement','tetiarana_correction_commande','tetiarana_correction_piece')
ORDER BY c.relname;
SELECT p.oid,p.proname,pg_get_userbyid(p.proowner) AS proprietaire,p.prosecdef,p.proconfig,p.proacl,
 has_function_privilege(current_user,p.oid,'EXECUTE') AS executable_runtime,pg_get_functiondef(p.oid) AS definition,md5(pg_get_functiondef(p.oid)) AS empreinte_brute
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('tetiarana_person_visible','tetiarana_document_immuable','tetiarana_proteger_hierarchie');
SELECT t.tgname,c.relname,pg_get_triggerdef(t.oid) AS definition
FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
WHERE NOT t.tgisinternal AND t.tgname IN ('tetiarana_hierarchie_protegee','tetiarana_evenement_immuable','tetiarana_piece_immuable','tetiarana_confidentialite_immuable');
SELECT conname,pg_get_constraintdef(oid) FROM pg_constraint
WHERE conrelid='public.tetiarana_intention_initialisation'::regclass;
SELECT count(*) AS preferences FROM tetiarana_confidentialite;
SELECT count(*) AS corrections FROM tetiarana_correction;
SELECT count(*) AS pieces FROM tetiarana_correction_piece;
-- Ces lectures ne demandent aucune suppression des données éventuellement présentes.
-- Rejouer aussi le premier bloc : empreinte/volumes historiques identiques attendus.
COMMIT;

-- Comparaison des corps : empreinte brute conservée, seule CRLF vers LF est normalisée.
BEGIN READ ONLY;
WITH attendu(signature,empreinte_lf) AS (VALUES
 ('tetiarana_document_immuable()','750a18ca78996186c8cb10dd14bb7093'),
 ('tetiarana_person_visible(uuid,boolean)','2d7292963b64ae406ce727ef3fd7ee04'),
 ('tetiarana_proteger_hierarchie()','ee65582562db5d8cfd8c7776c972916d'))
SELECT a.signature,a.empreinte_lf,md5(p.prosrc) AS empreinte_brute,
 md5(replace(p.prosrc,E'\r\n',E'\n')) AS empreinte_lf,
 coalesce(md5(replace(p.prosrc,E'\r\n',E'\n'))=a.empreinte_lf,false) AS corps_attendu
FROM attendu a LEFT JOIN pg_proc p ON p.oid=to_regprocedure('public.'||a.signature);
COMMIT;

-- Préservation comparée exclusivement au relevé POST-SQL43 GEN-009A.
BEGIN READ ONLY;
SELECT current_database(),current_user,session_user;
-- Relever les définitions : les nombres seuls ne prouvent pas la conformité.
SELECT c.relname,a.attname,format_type(a.atttypid,a.atttypmod) AS type_exact,a.attnotnull,a.attidentity,pg_get_expr(d.adbin,d.adrelid) AS valeur_defaut FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum WHERE c.relnamespace='public'::regnamespace AND c.relname IN ('tetiarana_confidentialite','tetiarana_confidentialite_historique','tetiarana_correction','tetiarana_correction_evenement','tetiarana_correction_commande','tetiarana_correction_piece') ORDER BY c.relname,a.attnum;
SELECT c.relname,k.conname,k.convalidated,pg_get_constraintdef(k.oid) AS definition FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid WHERE c.relnamespace='public'::regnamespace AND c.relname IN ('tetiarana_confidentialite','tetiarana_confidentialite_historique','tetiarana_correction','tetiarana_correction_evenement','tetiarana_correction_commande','tetiarana_correction_piece') ORDER BY c.relname,k.conname;
SELECT c.relname,pg_get_indexdef(i.indexrelid) AS definition,i.indisvalid,i.indisready FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid WHERE c.relnamespace='public'::regnamespace AND c.relname IN ('tetiarana_confidentialite','tetiarana_confidentialite_historique','tetiarana_correction','tetiarana_correction_evenement','tetiarana_correction_commande','tetiarana_correction_piece') ORDER BY c.relname,i.indexrelid;
SELECT count(*)=0 AS aucune_politique_browser FROM pg_policies WHERE schemaname='public' AND tablename IN ('tetiarana_confidentialite','tetiarana_confidentialite_historique','tetiarana_correction','tetiarana_correction_evenement','tetiarana_correction_commande','tetiarana_correction_piece');
WITH attendues(nom) AS (VALUES ('tetiarana_confidentialite'),('tetiarana_confidentialite_historique'),('tetiarana_correction'),('tetiarana_correction_evenement'),('tetiarana_correction_commande'),('tetiarana_correction_piece'))
SELECT count(c.oid)=6 AS six_tables_presentes,
 coalesce(bool_and(c.relrowsecurity AND pg_get_userbyid(c.relowner)='postgres'),false) AS proprietaire_rls,
 coalesce(bool_and(NOT has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),false) AS aucun_droit_browser,
 coalesce(bool_and(has_table_privilege(current_user,c.oid,'SELECT') AND has_table_privilege(current_user,c.oid,'INSERT')),false) AS lecture_insertion_runtime
FROM attendues a LEFT JOIN pg_class c ON c.oid=to_regclass('public.'||a.nom);
WITH tables AS (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN ('tetiarana_confidentialite','tetiarana_confidentialite_historique','tetiarana_correction','tetiarana_correction_evenement','tetiarana_correction_commande','tetiarana_correction_piece'))
SELECT count(*)=25 AS vingt_cinq_contraintes,count(*) FILTER(WHERE contype='p')=6 AS six_pk,count(*) FILTER(WHERE contype='f')=10 AS dix_fk,count(*) FILTER(WHERE contype='c')=9 AS neuf_check,bool_and(convalidated) AS toutes_validees FROM pg_constraint WHERE conrelid IN (SELECT oid FROM tables);
SELECT count(*)=11 AS onze_index,bool_and(indisvalid AND indisready) AS tous_valides FROM pg_index WHERE indrelid IN (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN ('tetiarana_confidentialite','tetiarana_confidentialite_historique','tetiarana_correction','tetiarana_correction_evenement','tetiarana_correction_commande','tetiarana_correction_piece'));
SELECT c.relname,has_sequence_privilege('anon',c.oid,'USAGE,SELECT,UPDATE') AS anon_interdit,has_sequence_privilege('authenticated',c.oid,'USAGE,SELECT,UPDATE') AS authenticated_interdit FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='S' AND c.relname IN ('tetiarana_confidentialite_historique_id_seq','tetiarana_correction_evenement_id_seq');
SELECT md5(coalesce(string_agg(concat_ws('|',r.id,r.id_personne_source,r.id_personne_cible,r.id_type_relation,r.origine),E'\n' ORDER BY r.id),''))='a502df7903dd471aa0ffe181ee3168cd' AS relations_identiques_gen009a FROM relation_personne r;
SELECT md5(coalesce(string_agg(to_jsonb(a)::text,E'\n' ORDER BY a.element_id),''))='98df4583abbf78b8ca4a062cfa360208' AS associations_identiques_gen009a FROM tetiarana_association a;
SELECT c.relname,i.indisvalid,i.indisready,pg_get_indexdef(i.indexrelid) AS definition FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE c.relname IN ('tetiarana_confidentialite_historique_pkey','tetiarana_confidentialite_historique_personne','tetiarana_correction_evenement_dossier','tetiarana_correction_piece_dossier');
SELECT tgname,tgtype=27 AS protection_update_delete,tgenabled='O' AS actif FROM pg_trigger WHERE tgname IN ('tetiarana_evenement_immuable','tetiarana_confidentialite_immuable') AND NOT tgisinternal;
SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='tetiarana_correction_evenement' AND column_name='lu_at') AS lu_at_conservee;
COMMIT;
