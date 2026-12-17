-- READ ONLY, AFTER manual application of SQL42 on independently confirmed TEST.
-- Compare with tetikasa-moyens-reception-avant.sql saved results. Never migrate here.
select current_database(),current_user,current_setting('server_version') as version;
-- Comparison of the complete expected body; only CRLF pairs become LF.
with attendu as (select replace($corps_sql42$
declare v_participation public.tetikasa_participation; v_tonona public.tonona; v_reception_parent public.tetikasa_participation_reception; v_depense public.tetikasa_depense;
begin
 if tg_table_name='tetikasa_participation' then
  v_participation:=new;
  if tg_op='UPDATE' and exists(select 1 from public.tetikasa_participation_reception r_liee where r_liee.id_participation=old.id) and
   (new.id_projet,new.id_contributeur,new.donateur_externe,new.nature,new.devise,new.id_tonona,new.id_ressource,new.id_ligne_budget,new.perimetre_financier,new.objet_flux,new.id_paiement_origine) is distinct from
   (old.id_projet,old.id_contributeur,old.donateur_externe,old.nature,old.devise,old.id_tonona,old.id_ressource,old.id_ligne_budget,old.perimetre_financier,old.objet_flux,old.id_paiement_origine) then raise exception 'PART_DECLARATION_FROZEN'; end if;
  if new.id_projet is not null and new.perimetre_financier is not null and not exists(select 1 from public.tetikasa p_projet where p_projet.id=new.id_projet and p_projet.perimetre_financier=new.perimetre_financier and p_projet.devise=new.devise) then raise exception 'FIN_PROJECT_SCOPE_INVALID'; end if;
  if new.id_ressource is not null and not exists(select 1 from public.tetikasa_ressource r_besoin where r_besoin.id=new.id_ressource and r_besoin.id_tetikasa=new.id_projet) then raise exception 'PART_NEED_INVALID'; end if;
  if new.id_ligne_budget is not null and not exists(select 1 from public.tetikasa_ligne_budget b_ligne where b_ligne.id=new.id_ligne_budget and b_ligne.id_tetikasa=new.id_projet) then raise exception 'PART_NEED_INVALID'; end if;
  if new.id_tonona is not null then
   select t_promesse.* into v_tonona from public.tonona t_promesse where t_promesse.id=new.id_tonona;
   if not found or v_tonona.id_tetikasa<>new.id_projet or v_tonona.id_personne is distinct from new.id_contributeur or v_tonona.nature<>new.nature or
    (v_tonona.unite is not null and v_tonona.unite is distinct from new.unite) or (v_tonona.id_ressource is not null and v_tonona.id_ressource is distinct from new.id_ressource) or (v_tonona.id_ligne_budget is not null and v_tonona.id_ligne_budget is distinct from new.id_ligne_budget) then raise exception 'PART_TONONA_INVALID'; end if;
  end if;
  if new.id_paiement_origine is not null then
   select q.* into v_depense from public.tetikasa_depense q join public.tetikasa_depense_paiement p_origine on p_origine.id_depense=q.id where p_origine.id=new.id_paiement_origine and p_origine.id_corrige is null;
   if not found or new.id_projet<>v_depense.id_projet or new.devise<>v_depense.devise or new.perimetre_financier is distinct from v_depense.perimetre then raise exception 'FIN_RETURN_ORIGIN_INVALID'; end if;
  end if;
 elsif tg_table_name='tetikasa_participation_reception' then
  if tg_op='UPDATE' and old.statut='VALIDEE' then raise exception 'PART_RECEIPT_FROZEN'; end if;
  select d_dossier.* into v_participation from public.tetikasa_participation d_dossier where d_dossier.id=new.id_participation;
  if not exists(select 1 from public.compte_membre c_acteur where c_acteur.id=new.id_compte_confirmateur and c_acteur.id_personne=new.id_confirmateur) or
    (new.id_validateur is not null and not exists(select 1 from public.compte_membre c_validateur where c_validateur.id=new.id_compte_validateur and c_validateur.id_personne=new.id_validateur)) then raise exception 'PART_ACTOR_INVALID'; end if;
  if (v_participation.nature='LELA_VOLA') is distinct from (new.montant is not null) then raise exception 'PART_NATURE_INVALID'; end if;
  if new.id_corrigee is not null then
   select r_parent.* into v_reception_parent from public.tetikasa_participation_reception r_parent where r_parent.id=new.id_corrigee;
   if not found or v_reception_parent.statut<>'VALIDEE' or v_reception_parent.id_participation<>new.id_participation or
    (new.mode,new.id_compte_reception,new.reference_externe) is distinct from (v_reception_parent.mode,v_reception_parent.id_compte_reception,v_reception_parent.reference_externe) then raise exception 'PART_CORRECTION_INVALID'; end if;
  end if;
  -- Destination/proof enforced by tetikasa_moy_reception_garde (all seven means).
 elsif tg_table_name='tetikasa_participation_affectation' then
  if new.id_reaffectation is not null then
   if not exists(select 1 from public.tetikasa_reaffectation m_transfert
    join public.tetikasa_participation_affectation f_origine on f_origine.id=m_transfert.id_affectation
    where m_transfert.id=new.id_reaffectation and m_transfert.statut='VALIDEE'
    and m_transfert.id_destination=new.id_projet and m_transfert.montant=new.montant
    and f_origine.id_reception=new.id_reception and new.id_ressource is null and new.id_ligne_budget is null
    and new.quantite is null and new.unite is null and new.valeur_non_monetaire is null and new.montant_annule=0)
   then raise exception 'TET_D_TRANSFER_INVALID' using errcode='23514'; end if;
   return new;
  end if;
  select r_parent.* into v_reception_parent from public.tetikasa_participation_reception r_parent where r_parent.id=new.id_reception for update;
  select d_dossier.* into v_participation from public.tetikasa_participation d_dossier where d_dossier.id=v_reception_parent.id_participation;
  if v_reception_parent.statut<>'VALIDEE' then raise exception 'PART_ASSIGNMENT_INVALID'; end if;
  if v_participation.id_projet is not null then
   if v_participation.id_projet<>new.id_projet or (v_participation.id_ressource,v_participation.id_ligne_budget) is distinct from (new.id_ressource,new.id_ligne_budget) or (v_reception_parent.montant,v_reception_parent.quantite,v_reception_parent.unite,v_reception_parent.valeur_non_monetaire) is distinct from (new.montant,new.quantite,new.unite,new.valeur_non_monetaire) then raise exception 'PART_ASSIGNMENT_INVALID'; end if;
  else
   if new.montant is null or new.montant<=0 or new.quantite is not null or new.valeur_non_monetaire is not null or v_reception_parent.id_corrigee is not null or not exists(select 1 from public.tetikasa p_cible join public.statut_tetikasa s_cible on s_cible.id=p_cible.id_statut_tetikasa where p_cible.id=new.id_projet and p_cible.perimetre_financier=v_participation.perimetre_financier and p_cible.devise=v_participation.devise and (tg_op<>'INSERT' or s_cible.code='MISOKATRA')) then raise exception 'FIN_ASSIGNMENT_TARGET_INVALID'; end if;
   if new.id_ligne_budget is not null and not exists(select 1 from public.tetikasa_ligne_budget b_cible where b_cible.id=new.id_ligne_budget and b_cible.id_tetikasa=new.id_projet) then raise exception 'FIN_NEED_INVALID'; end if;
   if new.id_ressource is not null and not exists(select 1 from public.tetikasa_ressource r_cible where r_cible.id=new.id_ressource and r_cible.id_tetikasa=new.id_projet) then raise exception 'FIN_NEED_INVALID'; end if;
  end if;
 end if;
 return new;
end; $corps_sql42$,chr(13)||chr(10),chr(10)) as corps_lf)
select p.oid,p.proname,pg_get_function_identity_arguments(p.oid) as arguments,pg_get_function_result(p.oid) as resultat,
 pg_get_userbyid(p.proowner) as proprietaire,p.proacl,p.prosecdef,p.proconfig,p.provolatile,p.proparallel,p.procost,
 md5(p.prosrc) as corps_md5_brut,
 encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') as corps_sha256_brut,
 md5(attendu.corps_lf) as corps_md5_attendu_lf,
 md5(replace(p.prosrc,chr(13)||chr(10),chr(10))) as corps_md5_normalise,
 replace(p.prosrc,chr(13)||chr(10),chr(10))=attendu.corps_lf as corps_sql42_attendu
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join attendu where n.nspname='public' and p.proname='tetikasa_participation_integrite';
-- OID/owner/ACL/signature and attributes above must match BEFORE. TEST reference
-- OID35093/postgres, invoker, search_path public,pg_temp, volatile v, parallel u, cost100.
select p.proname,p.prosecdef,p.proconfig,pg_get_function_identity_arguments(p.oid),p.proacl from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'tetikasa_moy_%' order by p.proname;
select c.relname,c.relrowsecurity,c.relacl,has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') as anon_autorise,
 has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') as navigateur_autorise
 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in
 ('tetikasa_reception_moyen','tetikasa_reception_configuration','tetikasa_reception_configuration_historique','tetikasa_reception_destination_legacy','tetikasa_compte_reception') order by c.relname;
select t.tgname,t.tgenabled,t.tgfoid::regprocedure,t.tgrelid::regclass,pg_get_triggerdef(t.oid) from pg_trigger t
 where not t.tgisinternal and (t.tgname like 'tetikasa_moy_%' or t.tgname in ('tetikasa_participation_integrite','tetikasa_reception_integrite','tetikasa_affectation_integrite')) order by t.tgname;
select c.conrelid::regclass,c.conname,pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid in
 ('public.tetikasa_reception_moyen'::regclass,'public.tetikasa_reception_configuration'::regclass,'public.tetikasa_compte_reception'::regclass,'public.tetikasa_participation'::regclass,'public.tetikasa_participation_reception'::regclass) order by c.conrelid::regclass::text,c.conname;
select indexname,indexdef from pg_indexes where schemaname='public' and (indexname like 'tetikasa_%reference%unique' or indexname='tetikasa_destination_identite_normalisee');
-- Immediately after migration: 14 rows; only historical ESPECES/MVOLA enabled.
select mode,perimetre,actif,revision,id_decision from public.tetikasa_reception_moyen order by mode,perimetre;
select count(*) as publications_automatiques_doit_etre_zero from public.tetikasa_compte_reception where publie;
select count(*) as archives_destinations from public.tetikasa_reception_destination_legacy;
select count(*) as receptions_monetaires_sans_archive from public.tetikasa_participation_reception r
 where r.montant is not null and r.preuve_reception is null and not exists(select 1 from public.tetikasa_reception_destination_legacy l where l.id_reception=r.id);
-- Totals must match BEFORE, not sums of a paginated API list.
select r.perimetre,r.devise,r.objet_flux,count(*) as receptions,sum(r.montant)::text as montant from public.tetikasa_finance_receptions r group by r.perimetre,r.devise,r.objet_flux order by 1,2,3;
select p.perimetre,p.devise,count(*) as paiements,sum(p.montant)::text as montant from public.tetikasa_depense_paiements_effectifs p group by p.perimetre,p.devise order by 1,2;
select c.relname,c.oid,c.relacl,c.relrowsecurity,c.reloptions from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('tetikasa_fonds_affectations','tetikasa_finance_receptions','tetikasa_depense_paiements_effectifs');
select p.oid,p.proname,pg_get_userbyid(p.proowner),p.proacl,p.prosecdef,p.proconfig,md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='tetikasa_finance_coherence';
select id,public from storage.buckets where id in ('tetikasa-participations-prive','tetikasa-suivi-prive');
-- Never interpret catalog presence as successful execution. A separately
-- authorized real TEST campaign must exercise each trigger/COMMIT/rollback.
