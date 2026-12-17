-- READ ONLY. Owner must confirm Supabase TEST independently BEFORE connecting.
-- Save these results before applying SQL42 manually. Do not replay SQL36-41.
select current_database(),current_user,current_setting('server_version') as version,current_setting('server_encoding') as encodage;
select to_regclass('public.tonona') as sql36,to_regclass('public.tonona_historique') as historique,
 to_regclass('public.tetikasa_participation') as sql38,to_regclass('public.tetikasa_depense') as sql40,
 to_regclass('public.tetikasa_cloture') as sql41,
 to_regclass('public.tetikasa_reception_moyen') as sql42_doit_etre_absente;
select p.oid,p.proname,pg_get_function_identity_arguments(p.oid) as arguments,pg_get_function_result(p.oid) as resultat,
 pg_get_userbyid(p.proowner) as proprietaire,p.proacl,p.prosecdef,p.proconfig,p.provolatile,p.proparallel,p.procost,md5(p.prosrc) as corps_md5,
 md5(p.prosrc)='a50adf9567207fd685afed318bc75b38' as corps_sql41_attendu
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='tetikasa_participation_integrite';
select c.conname,pg_get_constraintdef(c.oid) from pg_constraint c
 where c.conrelid in ('public.tetikasa_participation'::regclass,'public.tetikasa_participation_reception'::regclass) and c.conname like '%mode%';
-- Both known CHECK names must exist. UTF8 is required for normalize(...,NFKC).
-- Each count below must be zero; on conflict STOP, do not alter old data.
select count(*) as doublons_destinations_normalisees from (
 select normalize(btrim(c.identifiant_prive),NFKC) from public.tetikasa_compte_reception c
 group by normalize(btrim(c.identifiant_prive),NFKC) having count(*)>1) x;
select count(*) as doublons_references_normalisees from (
 select r.mode,coalesce(r.id_compte_reception::text,'CAISSE'),upper(regexp_replace(normalize(r.reference_externe,NFKC),'[[:space:]]','','g'))
 from public.tetikasa_participation_reception r where r.montant is not null and r.id_corrigee is null
 group by r.mode,coalesce(r.id_compte_reception::text,'CAISSE'),upper(regexp_replace(normalize(r.reference_externe,NFKC),'[[:space:]]','','g')) having count(*)>1) x;
select count(*) as receptions_historiques_monetaires from public.tetikasa_participation_reception r where r.montant is not null;
-- Preserve these independent aggregate baselines; SQL42 must not change them.
select r.perimetre,r.devise,r.objet_flux,count(*) as receptions,sum(r.montant)::text as montant from public.tetikasa_finance_receptions r group by r.perimetre,r.devise,r.objet_flux order by 1,2,3;
select p.perimetre,p.devise,count(*) as paiements,sum(p.montant)::text as montant from public.tetikasa_depense_paiements_effectifs p group by p.perimetre,p.devise order by 1,2;
select c.relname,c.oid,c.relacl,c.relrowsecurity,c.reloptions from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relname in ('tetikasa_fonds_affectations','tetikasa_finance_receptions','tetikasa_depense_paiements_effectifs');
select p.oid,p.proname,pg_get_userbyid(p.proowner),p.proacl,p.prosecdef,p.proconfig,md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='tetikasa_finance_coherence';
