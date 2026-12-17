-- GEN-006/007/008. Script préparé, jamais exécuté par Codex.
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
-- Avant activation des nouvelles interfaces, ces trois tables doivent être vides.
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
