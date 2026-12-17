-- TET-005006 : CONTROLES UNIQUEMENT EN LECTURE SEULE.
-- A executer manuellement sur TEST, apres SQL40 et confirmation de cible.
begin read only;
select current_database() as base,current_user as connexion,version() as version_postgresql;
select c.relname,c.relkind,c.relrowsecurity,c.reloptions,pg_get_userbyid(c.relowner) as proprietaire
from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in
('tetikasa_caisse_verrou','tetikasa_depense','tetikasa_depense_reservation','tetikasa_depense_paiement','tetikasa_depense_imputation','tetikasa_depense_justification','tetikasa_finance_anomalie','tetikasa_finance_receptions','tetikasa_fonds_affectations','tetikasa_depense_paiements_effectifs','tetikasa_reservations_soldes') order by c.relname;
select table_name,column_name,data_type,numeric_precision,numeric_scale,is_nullable from information_schema.columns
where table_schema='public' and (table_name like 'tetikasa_depense%' or (table_name='tetikasa_participation' and column_name in ('objet_flux','perimetre_financier','id_paiement_origine'))) order by table_name,ordinal_position;
select c.conrelid::regclass as objet,c.conname,pg_get_constraintdef(c.oid) as definition,c.convalidated from pg_constraint c
where c.connamespace='public'::regnamespace and (c.conrelid::regclass::text like 'tetikasa_depense%' or c.conname in ('tetikasa_tahirim_perimetre_explicit','tetikasa_retour_origine','tetikasa_retour_paiement_fk','tetikasa_affectation_annulation_coherente','tetikasa_evenement_un_seul_dossier','tetikasa_piece_un_seul_dossier')) order by objet,c.conname;
select tablename,indexname,indexdef from pg_indexes where schemaname='public' and (tablename like 'tetikasa_depense%' or indexname in ('tetikasa_affectation_source','tetikasa_evenement_depense','tetikasa_piece_depense')) order by tablename,indexname;
select c.relname,t.tgname,t.tgenabled,t.tgdeferrable,t.tginitdeferred,t.tgfoid::regprocedure,pg_get_triggerdef(t.oid)
from pg_trigger t join pg_class c on c.oid=t.tgrelid where not t.tgisinternal and (t.tgname like 'tetikasa_%integrite' or t.tgname='tetikasa_finance_coherence') order by c.relname,t.tgname;
select p.oid,p.oid::regprocedure,pg_get_userbyid(p.proowner) as proprietaire,p.proacl,p.prosecdef,p.proconfig,pg_get_functiondef(p.oid)
from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('tetikasa_reception_racine','tetikasa_paiement_racine','tetikasa_finance_coherence','tetikasa_depense_integrite','tetikasa_participation_integrite','tetikasa_caisse_projet_integrite');
-- Aucun droit navigateur aux nouveaux objets ; verifier aussi les objets SQL38 avec son script existant.
select r.rolname,c.relname,has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE') as acces_direct
from pg_roles r cross join pg_class c join pg_namespace n on n.oid=c.relnamespace
where r.rolname in ('anon','authenticated') and n.nspname='public' and c.relname in
('tetikasa_caisse_verrou','tetikasa_depense','tetikasa_depense_reservation','tetikasa_depense_paiement','tetikasa_depense_imputation','tetikasa_depense_justification','tetikasa_finance_anomalie','tetikasa_finance_receptions','tetikasa_fonds_affectations','tetikasa_depense_paiements_effectifs','tetikasa_reservations_soldes') order by r.rolname,c.relname;
select id,public from storage.buckets where id='tetikasa-participations-prive';
select policyname,roles,cmd,qual,with_check from pg_policies where schemaname='storage' and tablename='objects';
-- Resultats attendus : zero pour chaque anomalie. Aucun identifiant personnel affiche.
select 'reservation_negative' as controle,count(*) as anomalies from public.tetikasa_reservations_soldes where actif<0
union all select 'source_sur_affectee',count(*) from public.tetikasa_finance_receptions s where s.id_projet is null and s.montant<(select coalesce(sum(f.capacite),0) from public.tetikasa_fonds_affectations f where f.racine=s.racine)
union all select 'lot_sur_engage',count(*) from public.tetikasa_fonds_affectations f where f.capacite<(select coalesce(sum(r.actif+r.consomme),0) from public.tetikasa_reservations_soldes r where r.id_affectation=f.id)
union all select 'paiement_sans_imputation',count(*) from public.tetikasa_depense_paiements_effectifs p where p.montant<>(select coalesce(sum(i.montant),0) from public.tetikasa_depense_imputation i where i.id_paiement=p.id);
rollback;
