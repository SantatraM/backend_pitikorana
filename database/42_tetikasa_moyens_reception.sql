-- TET-MOY-001A. PREPARED ONLY. Owner applies manually on TEST, never by app.
-- Prerequisites SQL36-41; preserves old functions' OID, owner and ACL.
begin;

create table public.tetikasa_reception_moyen (
 mode text not null check(mode in ('ESPECES','MVOLA','ORANGE_MONEY','AIRTEL_MONEY','VIREMENT_BANCAIRE','CHEQUE','AUTRE')),
 perimetre text not null check(perimetre in ('EGLISE','ZA')),
 actif boolean not null default false, revision integer not null default 1 check(revision>0),
 id_decision uuid, primary key(mode,perimetre)
);
-- Only the TWO pre-existing means retain their existing availability.
-- No coordinates, destination or new enabled means are invented.
insert into public.tetikasa_reception_moyen(mode,perimetre,actif)
 select x_mode,x_scope,x_mode in ('ESPECES','MVOLA')
 from unnest(array['ESPECES','MVOLA','ORANGE_MONEY','AIRTEL_MONEY','VIREMENT_BANCAIRE','CHEQUE','AUTRE']) as modes(x_mode)
 cross join unnest(array['EGLISE','ZA']) as scopes(x_scope);

alter table public.tetikasa_compte_reception add column mode text not null default 'MVOLA';
alter table public.tetikasa_compte_reception
 add constraint tetikasa_destination_moyen foreign key(mode,perimetre) references public.tetikasa_reception_moyen(mode,perimetre),
 add column devise text check(devise ~ '^[A-Z]{3}$'),
 add column titulaire text,
 add column coordonnees_publiques text,
 add column instructions text,
 add column publie boolean not null default false,
 add column revision integer not null default 1 check(revision>0),
 add column id_decision uuid,
 add constraint tetikasa_destination_publication check(not publie or (actif and nullif(btrim(coordonnees_publiques),'') is not null and nullif(btrim(titulaire),'') is not null));
-- Identity is globally unique, including equivalent Unicode representations.
create unique index tetikasa_destination_identite_normalisee on public.tetikasa_compte_reception(normalize(btrim(identifiant_prive),NFKC));

create table public.tetikasa_reception_configuration (
 id uuid primary key default gen_random_uuid(),
 type text not null check(type in ('MOYEN','DESTINATION')),
 id_destination uuid, mode text not null, perimetre text not null,
 revision_cible integer check(revision_cible>0), avant jsonb, donnees jsonb not null,
 motif text not null check(nullif(btrim(motif),'') is not null),
 id_auteur uuid not null references public.compte_membre on delete restrict,
 personne_auteur uuid not null references public.personne on delete restrict,
 date_creation timestamptz not null default clock_timestamp(),
 statut text not null default 'A_VALIDER' check(statut in ('A_VALIDER','VALIDEE','REFUSEE')),
 id_validateur uuid references public.compte_membre on delete restrict,
 personne_validateur uuid references public.personne on delete restrict,
 motif_decision text, date_decision timestamptz,
 revision integer not null default 1 check(revision>0),
 foreign key(mode,perimetre) references public.tetikasa_reception_moyen(mode,perimetre),
 check((type='MOYEN' and id_destination is null and revision_cible is not null) or (type='DESTINATION' and id_destination is not null)),
 check((statut='A_VALIDER' and id_validateur is null and personne_validateur is null and motif_decision is null and date_decision is null) or
 (statut<>'A_VALIDER' and id_validateur is not null and personne_validateur is not null and personne_validateur<>personne_auteur and id_validateur<>id_auteur and nullif(btrim(motif_decision),'') is not null and date_decision is not null))
);
alter table public.tetikasa_compte_reception add foreign key(id_decision) references public.tetikasa_reception_configuration on delete restrict;
alter table public.tetikasa_reception_moyen add foreign key(id_decision) references public.tetikasa_reception_configuration on delete restrict;
create index tetikasa_moy_configuration_file on public.tetikasa_reception_configuration(statut,date_creation desc,id);
create table public.tetikasa_reception_configuration_historique (
 id uuid primary key default gen_random_uuid(),
 id_proposition uuid not null references public.tetikasa_reception_configuration on delete restrict,
 action text not null check(action in ('PROPOSEE','VALIDEE','REFUSEE')),
 id_acteur uuid not null references public.compte_membre on delete restrict,
 avant jsonb, apres jsonb not null, date_action timestamptz not null default clock_timestamp(),
 unique(id_proposition,action)
);

alter table public.tetikasa_participation drop constraint tetikasa_participation_mode_check;
alter table public.tetikasa_participation_reception drop constraint tetikasa_participation_reception_mode_check;
alter table public.tetikasa_participation
 add constraint tetikasa_participation_mode_check check(mode in ('ESPECES','MVOLA','ORANGE_MONEY','AIRTEL_MONEY','VIREMENT_BANCAIRE','CHEQUE','AUTRE')),
 add column precision_moyen text,
 add constraint tetikasa_autre_precision check(mode is distinct from 'AUTRE' or nullif(btrim(precision_moyen),'') is not null);
alter table public.tetikasa_participation_reception
 add constraint tetikasa_participation_reception_mode_check check(mode in ('ESPECES','MVOLA','ORANGE_MONEY','AIRTEL_MONEY','VIREMENT_BANCAIRE','CHEQUE','AUTRE')),
 add column preuve_reception jsonb,
 add column destination_snapshot jsonb;
create unique index tetikasa_reception_reference_support_unique on public.tetikasa_participation_reception
 (mode,coalesce(id_compte_reception::text,'CAISSE'),upper(regexp_replace(normalize(reference_externe,NFKC),'[[:space:]]','','g')))
 where montant is not null and id_corrigee is null;

-- Preserve historical destinations WITHOUT updating or thawing old receipts.
-- Legacy marker is not an invented proof of credit; old independent validation
-- and private-document rules still apply. New confirmations persist proof flags.
create table public.tetikasa_reception_destination_legacy (
 id_reception uuid primary key references public.tetikasa_participation_reception on delete restrict,
 destination_snapshot jsonb not null
);
insert into public.tetikasa_reception_destination_legacy(id_reception,destination_snapshot)
 select r_historique.id,jsonb_build_object('mode',r_historique.mode,'id_compte_reception',r_historique.id_compte_reception,
 'perimetre',coalesce(d_historique.perimetre_financier,p_historique.perimetre_financier),'devise',d_historique.devise,
 'libelle',c_historique.libelle,'titulaire',c_historique.titulaire,'historique_sql38_41',true)
 from public.tetikasa_participation_reception r_historique
 join public.tetikasa_participation d_historique on d_historique.id=r_historique.id_participation
 left join public.tetikasa p_historique on p_historique.id=d_historique.id_projet
 left join public.tetikasa_compte_reception c_historique on c_historique.id=r_historique.id_compte_reception
 where r_historique.montant is not null;

create function public.tetikasa_moy_immuable() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
begin
 raise exception 'PART_CONFIGURATION_IMMUTABLE' using errcode='23514';
end;
$function$;
create trigger tetikasa_moy_historique_immuable before update or delete on public.tetikasa_reception_configuration_historique for each row execute function public.tetikasa_moy_immuable();
create trigger tetikasa_moy_legacy_immuable before insert or update or delete on public.tetikasa_reception_destination_legacy for each row execute function public.tetikasa_moy_immuable();

create function public.tetikasa_moy_gestionnaire(p_compte uuid,p_personne uuid) returns boolean language sql stable security invoker set search_path=public,pg_temp as $function$
 select exists(select 1 from public.compte_membre c_gestion
 join public.role r_gestion on r_gestion.id=c_gestion.id_role
 join public.statut_compte_membre s_gestion on s_gestion.id=c_gestion.id_statut_compte
 where c_gestion.id=p_compte and c_gestion.id_personne=p_personne and r_gestion.code in ('ADMIN','PASTEUR') and s_gestion.code='ACTIF');
$function$;

create function public.tetikasa_moy_configuration_garde() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
declare v_moyen public.tetikasa_reception_moyen; v_destination public.tetikasa_compte_reception; v_attendu jsonb;
begin
 if tg_op='DELETE' then raise exception 'PART_CONFIGURATION_IMMUTABLE' using errcode='23514'; end if;
 if tg_op='INSERT' then
  if new.statut<>'A_VALIDER' or new.revision<>1 or not public.tetikasa_moy_gestionnaire(new.id_auteur,new.personne_auteur) then raise exception 'PART_FORBIDDEN' using errcode='23514'; end if;
 else
  if old.statut<>'A_VALIDER' or new.statut not in ('VALIDEE','REFUSEE') or new.revision<>old.revision+1 or
   (new.type,new.id_destination,new.mode,new.perimetre,new.revision_cible,new.avant,new.donnees,new.motif,new.id_auteur,new.personne_auteur,new.date_creation,new.id) is distinct from
   (old.type,old.id_destination,old.mode,old.perimetre,old.revision_cible,old.avant,old.donnees,old.motif,old.id_auteur,old.personne_auteur,old.date_creation,old.id)
   then raise exception 'PART_CONFIGURATION_IMMUTABLE' using errcode='23514'; end if;
  if not public.tetikasa_moy_gestionnaire(new.id_validateur,new.personne_validateur) or new.personne_validateur=new.personne_auteur or new.id_validateur=new.id_auteur then raise exception 'PART_SELF_VALIDATION' using errcode='23514'; end if;
 end if;
 if jsonb_typeof(new.donnees)<>'object' or new.donnees->>'mode' is distinct from new.mode or new.donnees->>'perimetre' is distinct from new.perimetre or jsonb_typeof(new.donnees->'actif') is distinct from 'boolean' then raise exception 'PART_INVALID' using errcode='23514'; end if;
 if new.type='MOYEN' then
  if new.donnees-array['mode','perimetre','actif']<>'{}'::jsonb then raise exception 'PART_INVALID' using errcode='23514'; end if;
  select m_config.* into v_moyen from public.tetikasa_reception_moyen m_config where m_config.mode=new.mode and m_config.perimetre=new.perimetre for update;
  if new.statut<>'REFUSEE' and (not found or v_moyen.revision is distinct from new.revision_cible or to_jsonb(v_moyen) is distinct from new.avant) then raise exception 'PART_REVISION_CONFLICT' using errcode='23514'; end if;
 else
  if new.donnees-array['mode','perimetre','devise','libelle','identifiant_prive','coordonnees_publiques','titulaire','instructions','actif','publie']<>'{}'::jsonb or
   jsonb_typeof(new.donnees->'publie') is distinct from 'boolean' or nullif(btrim(new.donnees->>'libelle'),'') is null or nullif(btrim(new.donnees->>'identifiant_prive'),'') is null or nullif(btrim(new.donnees->>'titulaire'),'') is null
   then raise exception 'PART_INVALID' using errcode='23514'; end if;
  select c_config.* into v_destination from public.tetikasa_compte_reception c_config where c_config.id=new.id_destination for update;
  if new.statut<>'REFUSEE' then
   if new.revision_cible is null then
    if found or new.avant is not null then raise exception 'PART_REVISION_CONFLICT' using errcode='23514'; end if;
   elsif not found or v_destination.revision<>new.revision_cible or to_jsonb(v_destination) is distinct from new.avant then raise exception 'PART_REVISION_CONFLICT' using errcode='23514';
   elsif (v_destination.mode,v_destination.perimetre,v_destination.devise,v_destination.identifiant_prive) is distinct from
    (new.mode,new.perimetre,new.donnees->>'devise',new.donnees->>'identifiant_prive') then raise exception 'PART_DESTINATION_IDENTITY_FROZEN' using errcode='23514'; end if;
  end if;
 end if;
 return new;
end;
$function$;
create trigger tetikasa_moy_configuration_garde before insert or update or delete on public.tetikasa_reception_configuration for each row execute function public.tetikasa_moy_configuration_garde();

create function public.tetikasa_moy_destination_garde() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
declare v_decision public.tetikasa_reception_configuration; v_contenu jsonb;
begin
 if tg_op='DELETE' then raise exception 'PART_CONFIGURATION_IMMUTABLE' using errcode='23514'; end if;
 select q_decision.* into v_decision from public.tetikasa_reception_configuration q_decision where q_decision.id=new.id_decision and q_decision.statut='VALIDEE';
 if not found or (tg_op='UPDATE' and new.id_decision is not distinct from old.id_decision) then raise exception 'PART_CONFIGURATION_APPROVAL_REQUIRED' using errcode='23514'; end if;
 if tg_table_name='tetikasa_reception_moyen' then
  if tg_op<>'UPDATE' or v_decision.type<>'MOYEN' or new.revision<>old.revision+1 or
   (new.mode,new.perimetre) is distinct from (old.mode,old.perimetre) or v_decision.avant is distinct from to_jsonb(old)
   then raise exception 'PART_CONFIGURATION_APPROVAL_REQUIRED' using errcode='23514'; end if;
  v_contenu:=jsonb_build_object('mode',new.mode,'perimetre',new.perimetre,'actif',new.actif);
 else
  if v_decision.type<>'DESTINATION' or v_decision.id_destination<>new.id or
   (tg_op='INSERT' and (new.revision<>1 or v_decision.avant is not null)) or
   (tg_op='UPDATE' and (new.revision<>old.revision+1 or v_decision.avant is distinct from to_jsonb(old) or
    (new.id,new.mode,new.perimetre,new.devise,new.identifiant_prive) is distinct from (old.id,old.mode,old.perimetre,old.devise,old.identifiant_prive))) then raise exception 'PART_CONFIGURATION_APPROVAL_REQUIRED' using errcode='23514'; end if;
  v_contenu:=to_jsonb(new)-array['id','revision','id_decision'];
 end if;
 if v_contenu is distinct from v_decision.donnees then raise exception 'PART_CONFIGURATION_APPROVAL_REQUIRED' using errcode='23514'; end if;
 return new;
end;
$function$;
create trigger tetikasa_moy_destination_garde before insert or update or delete on public.tetikasa_compte_reception for each row execute function public.tetikasa_moy_destination_garde();
create trigger tetikasa_moy_activation_garde before insert or update or delete on public.tetikasa_reception_moyen for each row execute function public.tetikasa_moy_destination_garde();

create function public.tetikasa_moy_configuration_appliquer() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
declare v_apres jsonb; v_destination public.tetikasa_compte_reception; v_moyen public.tetikasa_reception_moyen;
begin
 if new.statut='VALIDEE' then
  if new.type='MOYEN' then
   update public.tetikasa_reception_moyen m_actuel set actif=(new.donnees->>'actif')::boolean,revision=m_actuel.revision+1,id_decision=new.id
    where m_actuel.mode=new.mode and m_actuel.perimetre=new.perimetre returning m_actuel.* into v_moyen;
   v_apres:=to_jsonb(v_moyen);
  elsif new.revision_cible is null then
   insert into public.tetikasa_compte_reception(id,mode,perimetre,devise,libelle,identifiant_prive,coordonnees_publiques,titulaire,instructions,actif,publie,id_decision)
    values(new.id_destination,new.mode,new.perimetre,new.donnees->>'devise',new.donnees->>'libelle',new.donnees->>'identifiant_prive',new.donnees->>'coordonnees_publiques',new.donnees->>'titulaire',new.donnees->>'instructions',(new.donnees->>'actif')::boolean,(new.donnees->>'publie')::boolean,new.id) returning * into v_destination;
   v_apres:=to_jsonb(v_destination);
  else
   update public.tetikasa_compte_reception c_actuel set libelle=new.donnees->>'libelle',coordonnees_publiques=new.donnees->>'coordonnees_publiques',titulaire=new.donnees->>'titulaire',instructions=new.donnees->>'instructions',actif=(new.donnees->>'actif')::boolean,publie=(new.donnees->>'publie')::boolean,revision=c_actuel.revision+1,id_decision=new.id
    where c_actuel.id=new.id_destination returning c_actuel.* into v_destination;
   v_apres:=to_jsonb(v_destination);
  end if;
 else v_apres:=to_jsonb(new);
 end if;
 insert into public.tetikasa_reception_configuration_historique(id_proposition,action,id_acteur,avant,apres)
 values(new.id,case when new.statut='A_VALIDER' then 'PROPOSEE' else new.statut end,case when new.statut='A_VALIDER' then new.id_auteur else new.id_validateur end,new.avant,v_apres);
 return new;
end;
$function$;
create trigger tetikasa_moy_configuration_appliquer after insert or update on public.tetikasa_reception_configuration for each row execute function public.tetikasa_moy_configuration_appliquer();

create or replace function public.tetikasa_participation_integrite() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $integrite$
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
end; $integrite$;

create function public.tetikasa_moy_reception_garde() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
declare v_dossier public.tetikasa_participation; v_destination public.tetikasa_compte_reception; v_parent public.tetikasa_participation_reception; v_perimetre text; v_actif boolean; v_legacy jsonb;
begin
 if new.montant is null then
  if new.preuve_reception is not null or new.destination_snapshot is not null then raise exception 'PART_NATURE_INVALID' using errcode='23514'; end if;
  return new;
 end if;
 select d_moy.* into v_dossier from public.tetikasa_participation d_moy where d_moy.id=new.id_participation;
 select coalesce(v_dossier.perimetre_financier,p_moy.perimetre_financier) into v_perimetre from (select 1) as singleton left join public.tetikasa p_moy on p_moy.id=v_dossier.id_projet;
 if new.id_corrigee is not null then
  select r_moy.* into v_parent from public.tetikasa_participation_reception r_moy where r_moy.id=new.id_corrigee;
  select l_moy.destination_snapshot into v_legacy from public.tetikasa_reception_destination_legacy l_moy where l_moy.id_reception=v_parent.id;
  new.destination_snapshot:=coalesce(v_parent.destination_snapshot,v_legacy);
 else
  select m_moy.actif into v_actif from public.tetikasa_reception_moyen m_moy where m_moy.mode=new.mode and m_moy.perimetre=v_perimetre for share;
  -- Disablement forbids new declarations. Previously declared/confirmed means
  -- remain regularisable; a newly changed means must still be enabled.
  if new.statut not in ('REFUSEE','A_CORRIGER') and new.mode is distinct from v_dossier.mode and
   (tg_op='INSERT' or new.mode is distinct from old.mode) and v_actif is distinct from true then raise exception 'PART_MODE_DISABLED' using errcode='23514'; end if;
  if new.mode<>'ESPECES' then
   select c_moy.* into v_destination from public.tetikasa_compte_reception c_moy where c_moy.id=new.id_compte_reception and c_moy.mode=new.mode and c_moy.perimetre=v_perimetre and (c_moy.devise is null or c_moy.devise=v_dossier.devise) for share;
   if not found or (new.statut not in ('REFUSEE','A_CORRIGER') and not v_destination.actif) then raise exception 'PART_DESTINATION_INVALID' using errcode='23514'; end if;
  elsif new.id_compte_reception is not null then raise exception 'PART_DESTINATION_INVALID' using errcode='23514'; end if;
  if tg_op='UPDATE' and (new.mode,new.id_compte_reception) is not distinct from (old.mode,old.id_compte_reception) then
   select l_moy.destination_snapshot into v_legacy from public.tetikasa_reception_destination_legacy l_moy where l_moy.id_reception=old.id;
   new.destination_snapshot:=coalesce(old.destination_snapshot,v_legacy);
  else new.destination_snapshot:=null;
  end if;
  new.destination_snapshot:=coalesce(new.destination_snapshot,jsonb_build_object('mode',new.mode,'id_compte_reception',new.id_compte_reception,'perimetre',v_perimetre,'devise',v_dossier.devise,'libelle',v_destination.libelle,'titulaire',v_destination.titulaire,'revision_destination',v_destination.revision));
 end if;
 if new.destination_snapshot is null then raise exception 'PART_DESTINATION_INVALID' using errcode='23514'; end if;
 -- Only unchanged confirmations captured BEFORE SQL42 may lack persisted flags.
 if tg_op='UPDATE' and new.id_corrigee is null and new.preuve_reception is null and v_legacy is not null and
  (new.montant,new.mode,new.id_compte_reception,new.reference_externe,new.date_reception,new.id_confirmateur,new.id_compte_confirmateur) is not distinct from
  (old.montant,old.mode,old.id_compte_reception,old.reference_externe,old.date_reception,old.id_confirmateur,old.id_compte_confirmateur) then return new; end if;
 if new.annulation_rectificative then
  if new.preuve_reception->'absence_reception_verifiee' is distinct from 'true'::jsonb then raise exception 'PART_ACTUAL_RECEIPT_REQUIRED' using errcode='23514'; end if;
 elsif new.mode='ESPECES' then
  if new.preuve_reception->'recu_signe_verifie' is distinct from 'true'::jsonb then raise exception 'PART_SIGNED_PROOF_REQUIRED' using errcode='23514'; end if;
 elsif new.mode='CHEQUE' then
  if new.preuve_reception->'encaissement_effectif_verifie' is distinct from 'true'::jsonb then raise exception 'PART_CHEQUE_NOT_CASHED' using errcode='23514'; end if;
 elsif new.mode='AUTRE' then
  if new.preuve_reception->'reception_effective_verifiee' is distinct from 'true'::jsonb or nullif(btrim(new.preuve_reception->>'precision_moyen'),'') is null then raise exception 'PART_ACTUAL_RECEIPT_REQUIRED' using errcode='23514'; end if;
 elsif new.preuve_reception->'credit_reel_verifie' is distinct from 'true'::jsonb then raise exception 'PART_CREDIT_PROOF_REQUIRED' using errcode='23514'; end if;
 return new;
end;
$function$;
create trigger tetikasa_moy_reception_garde before insert or update on public.tetikasa_participation_reception for each row execute function public.tetikasa_moy_reception_garde();

create function public.tetikasa_moy_declaration_garde() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
declare v_perimetre text; v_actif boolean;
begin
 if new.nature<>'LELA_VOLA' then return new; end if;
 if tg_op='INSERT' or (new.mode,new.id_compte_reception,new.perimetre_financier,new.id_projet) is distinct from (old.mode,old.id_compte_reception,old.perimetre_financier,old.id_projet) then
  select coalesce(new.perimetre_financier,p_moy.perimetre_financier) into v_perimetre from (select 1) as singleton left join public.tetikasa p_moy on p_moy.id=new.id_projet;
  select m_moy.actif into v_actif from public.tetikasa_reception_moyen m_moy where m_moy.mode=new.mode and m_moy.perimetre=v_perimetre for share;
  if v_actif is distinct from true then raise exception 'PART_MODE_DISABLED' using errcode='23514'; end if;
 end if;
 return new;
end;
$function$;
create trigger tetikasa_moy_declaration_garde before insert or update on public.tetikasa_participation for each row execute function public.tetikasa_moy_declaration_garde();

-- The expense circuit is deliberately NOT extended to the five new supports.
-- Its existing MVOLA identifier must never accept a bank/cheque destination.
create function public.tetikasa_moy_paiement_support() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
begin
 if new.mode='MVOLA' and not exists(select 1 from public.tetikasa_compte_reception c_support
  join public.tetikasa_depense q_support on q_support.id=new.id_depense
  where c_support.id=new.id_compte_paiement and c_support.mode='MVOLA' and (c_support.devise is null or c_support.devise=q_support.devise))
  then raise exception 'FIN_MVOLA_UNAVAILABLE' using errcode='23514'; end if;
 return new;
end;
$function$;
create trigger tetikasa_moy_paiement_support before insert or update on public.tetikasa_depense_paiement for each row execute function public.tetikasa_moy_paiement_support();

-- New API-only objects; existing RLS, bucket, connection and roles unchanged.
do $block$
declare v_table text;
begin
 foreach v_table in array array['tetikasa_reception_moyen','tetikasa_reception_configuration','tetikasa_reception_configuration_historique','tetikasa_reception_destination_legacy'] loop
  execute format('alter table public.%I enable row level security',v_table);
  execute format('revoke all on public.%I from public,anon,authenticated',v_table);
 end loop;
end;
$block$;
revoke all on function public.tetikasa_moy_immuable(),public.tetikasa_moy_gestionnaire(uuid,uuid),public.tetikasa_moy_configuration_garde(),public.tetikasa_moy_destination_garde(),public.tetikasa_moy_configuration_appliquer(),public.tetikasa_moy_reception_garde(),public.tetikasa_moy_declaration_garde(),public.tetikasa_moy_paiement_support() from public,anon,authenticated;
commit;
