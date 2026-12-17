-- TET-007008009 : LECTURE SEULE. Le responsable confirme TEST avant connexion.
-- PRE : enregistrer les résultats catalogues/attributs avant SQL41.
-- POST : relancer après application MANUELLE de SQL41 ; comparer OID/owner/ACL.
begin read only;
select current_database(),current_user,inet_server_addr(),inet_server_port(),version();
select nom,to_regclass('public.'||nom) as objet from unnest(array[
 'tonona','tonona_historique','tetikasa_participation','tetikasa_participation_reception',
 'tetikasa_finance_receptions','tetikasa_fonds_affectations','tetikasa_depense',
 'tetikasa_depense_paiements_effectifs','tetikasa_reservations_soldes',
 'tetikasa_compte_rendu','tetikasa_rapport_action','tetikasa_suivi_piece',
 'tetikasa_materiel_origines','tetikasa_materiel_utilisation','tetikasa_cloture','tetikasa_reaffectation'
]) nom;
select p.oid,p.proname,pg_get_function_identity_arguments(p.oid) as signature,
 pg_get_userbyid(p.proowner) as proprietaire,p.proacl,p.prosecdef,p.proconfig,p.provolatile,p.proparallel,p.procost,
 md5(pg_get_functiondef(p.oid)) as empreinte_definition
from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and
 (p.proname in ('tetikasa_participation_integrite','tetikasa_finance_coherence','tetikasa_materiel_coherence','tetikasa_cloture_blocages') or p.proname like 'tetikasa_d_%') order by p.proname;
-- Référence TEST connue avant SQL41 : participation_integrite OID35093,
-- postgres, ACL postgres=X/postgres et service_role=X/postgres, SECURITY INVOKER,
-- search_path public,pg_temp, volatile v, parallel u, cost100. Ne pas les modifier.
select p.proname,pg_get_functiondef(p.oid) as definition
from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
and p.proname in ('tetikasa_participation_integrite','tetikasa_finance_coherence');
select table_name,column_name,data_type,numeric_precision,numeric_scale,column_default,is_nullable
from information_schema.columns where table_schema='public' and
 (table_name in ('tetikasa_compte_rendu','tetikasa_rapport_action','tetikasa_suivi_piece','tetikasa_materiel_utilisation','tetikasa_cloture','tetikasa_reaffectation')
 or table_name in ('tetikasa','tetikasa_action') and column_name in ('realisation_etat','avancement','date_debut_reelle','date_fin_reelle','realisation_revision','revision_realisation','cloture_etat','budget_initial'))
order by table_name,ordinal_position;
select c.relname,con.conname,con.contype,con.convalidated,con.condeferrable,con.condeferred,pg_get_constraintdef(con.oid)
from pg_constraint con join pg_class c on c.oid=con.conrelid where c.relnamespace='public'::regnamespace
and (c.relname in ('tetikasa_cloture','tetikasa_reaffectation','tetikasa_materiel_utilisation','tetikasa_suivi_piece','tetikasa_compte_rendu','tetikasa_rapport_action') or con.conname like 'tetikasa_%progression' or con.conname='tetikasa_cloture_fin_physique') order by c.relname,con.conname;
select c.relname,t.tgname,t.tgenabled,t.tgdeferrable,t.tginitdeferred,p.proname,p.oid as fonction_oid,pg_get_triggerdef(t.oid)
from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
where not t.tgisinternal and c.relnamespace='public'::regnamespace and (t.tgname like 'tetikasa_d_%' or t.tgname like 'tetikasa_%coherence' or t.tgname in ('tetikasa_usage_correction','tetikasa_cloture_decision','tetikasa_reaffectation_decision','tetikasa_rapport_action_lien')) order by c.relname,t.tgname;
select tablename,indexname,indexdef from pg_indexes where schemaname='public' and
tablename in ('tetikasa_cloture','tetikasa_reaffectation','tetikasa_materiel_utilisation','tetikasa_suivi_piece','tetikasa_compte_rendu','tetikasa_rapport_action') order by tablename,indexname;
select c.relname,c.relrowsecurity,c.reloptions,pg_get_userbyid(c.relowner) as proprietaire,c.relacl
from pg_class c where c.relnamespace='public'::regnamespace and
c.relname in ('tetikasa_cloture','tetikasa_reaffectation','tetikasa_materiel_utilisation','tetikasa_suivi_piece','tetikasa_compte_rendu','tetikasa_rapport_action','tetikasa_materiel_origines','tetikasa_fonds_affectations');
select r.rolname,c.relname,has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE') as acces_direct
from pg_roles r cross join pg_class c where r.rolname in ('anon','authenticated') and c.relnamespace='public'::regnamespace
and c.relname in ('tetikasa_cloture','tetikasa_reaffectation','tetikasa_materiel_utilisation','tetikasa_suivi_piece','tetikasa_compte_rendu','tetikasa_rapport_action','tetikasa_materiel_origines');
select schemaname,tablename,policyname,roles,cmd from pg_policies where schemaname='public' and tablename like 'tetikasa_%';
select id,public,file_size_limit,allowed_mime_types from storage.buckets where id in ('tetikasa-participations-prive','tetikasa-suivi-prive');
select policyname,roles,cmd,qual,with_check from pg_policies where schemaname='storage' and tablename='objects';
-- Les politiques existantes ne doivent pas donner de lecture anonyme/authenticated
-- du bucket privé. En cas de doute, BLOQUER la recette documentaire, sans corriger
-- les politiques pendant le contrôle.
rollback;

-- POST SQL41, dans une transaction READ ONLY séparée, sur les SEULES fixtures :
-- select * from tetikasa_cloture_blocages('<UUID_FIXTURE>');
-- select * from tetikasa_materiel_origines where id_projet='<UUID_FIXTURE>';
-- select * from tetikasa_fonds_affectations where id_projet='<UUID_FIXTURE>';
-- Comparer cashBalances/API aux vues officielles, pas à la somme d'une page.
-- La présence des objets et leurs attributs ne prouvent pas l'exécution métier.
