-- TET-007008009. PREPAREE, NON EXECUTEE. PostgreSQL 15+, SQL36--40 requis.
-- Le proprietaire applique manuellement sur TEST, jamais automatiquement.
begin;

alter table public.tetikasa
 add column realisation_etat text not null default 'NON_COMMENCE' check(realisation_etat in ('NON_COMMENCE','EN_COURS','TERMINE')),
 add column date_debut_reelle date,
 add column date_fin_reelle date,
 add column budget_initial jsonb,
 add column realisation_revision integer not null default 1 check(realisation_revision>0),
 add column cloture_etat text not null default 'OUVERT' check(cloture_etat in ('OUVERT','PREPARATION','CLOTURE')),
 add constraint tetikasa_dates_reelles check((realisation_etat='NON_COMMENCE' and date_debut_reelle is null and date_fin_reelle is null) or
 (realisation_etat='EN_COURS' and date_debut_reelle is not null and date_fin_reelle is null) or
 (realisation_etat='TERMINE' and date_debut_reelle is not null and date_fin_reelle>=date_debut_reelle)),
 add constraint tetikasa_cloture_fin_physique check(cloture_etat<>'CLOTURE' or realisation_etat='TERMINE');
alter table public.tetikasa_action
 add column realisation_etat text not null default 'NON_COMMENCE' check(realisation_etat in ('NON_COMMENCE','EN_COURS','TERMINE')),
 add column avancement numeric(5,2) not null default 0 check(avancement>=0 and avancement<=100 and avancement<>'NaN'::numeric),
 add column date_debut_reelle date, add column date_fin_reelle date,
 add column commentaire_realisation text, add column difficultes text,
 add column revision_realisation integer not null default 1 check(revision_realisation>0),
 add constraint tetikasa_action_progression check(
 (realisation_etat='NON_COMMENCE' and avancement=0 and date_debut_reelle is null and date_fin_reelle is null) or
 (realisation_etat='EN_COURS' and avancement<100 and date_debut_reelle is not null and date_fin_reelle is null) or
 (realisation_etat='TERMINE' and avancement=100 and date_debut_reelle is not null and date_fin_reelle>=date_debut_reelle));

create table public.tetikasa_compte_rendu (
 id uuid primary key default gen_random_uuid(), id_projet uuid not null references public.tetikasa on delete restrict,
 date_rapport date not null, titre text not null check(btrim(titre)<>''), description text not null check(btrim(description)<>''),
 resultats text, difficultes text, etapes_suivantes text,
 id_auteur uuid not null references public.compte_membre on delete restrict,
 date_creation timestamptz not null default clock_timestamp()
);
create table public.tetikasa_rapport_action (
 id_rapport uuid not null references public.tetikasa_compte_rendu on delete restrict,
 id_action uuid not null references public.tetikasa_action on delete restrict, primary key(id_rapport,id_action)
);
create table public.tetikasa_suivi_piece (
 id uuid primary key default gen_random_uuid(), id_projet uuid not null references public.tetikasa on delete restrict,
 id_action uuid references public.tetikasa_action on delete restrict,
 id_rapport uuid references public.tetikasa_compte_rendu on delete restrict,
 categorie text not null check(categorie in ('AVANT','PENDANT','APRES','JUSTIFICATIF')),
 date_document date not null, legende text not null,
 id_auteur uuid not null references public.compte_membre on delete restrict,
 nom text not null, mime text not null check(mime in ('image/jpeg','image/png','image/webp','application/pdf')),
 taille integer not null check(taille between 1 and 10485760), empreinte text not null,
 chemin text not null unique, etat text not null default 'PREPARATION' check(etat in ('PREPARATION','DISPONIBLE')),
 date_creation timestamptz not null default clock_timestamp(), check(categorie='JUSTIFICATIF' or mime<>'application/pdf')
);

-- One immutable origin per received material or justified purchase, no merged units.
create view public.tetikasa_materiel_origines with (security_invoker=true) as
 select public.tetikasa_reception_racine(r.id) as id,'DON'::text as origine,f.id_projet,
 d.designation,r.quantite,r.unite,d.id_ligne_budget,d.id_ressource,r.reference_recu as reference
 from public.tetikasa_participation_affectation f join public.tetikasa_participation_reception r on r.id=f.id_reception
 join public.tetikasa_participation d on d.id=r.id_participation
 where d.nature='FITAOVANA_ZAVATRA' and r.statut='VALIDEE' and not r.annulation_rectificative
 and not exists(select 1 from public.tetikasa_participation_reception r_suivante where r_suivante.id_corrigee=r.id and r_suivante.statut='VALIDEE')
 union all
 select q.id,'ACHAT'::text,q.id_projet,q.designation_achat,q.quantite_achat,q.unite_achat,q.id_ligne_budget,q.id_ressource,q.reference
 from public.tetikasa_depense q where q.designation_achat is not null and q.quantite_achat is not null
 and coalesce((select sum(p.montant) from public.tetikasa_depense_paiements_effectifs p where p.id_depense=q.id),0)>=q.montant
 and coalesce((select sum(j.montant) from public.tetikasa_depense_justification j join public.tetikasa_depense_paiement p on p.id=j.id_paiement where p.id_depense=q.id and j.statut='VALIDEE'),0)>=q.montant;
create table public.tetikasa_materiel_utilisation (
 id uuid primary key default gen_random_uuid(), id_projet uuid not null references public.tetikasa on delete restrict,
 origine text not null check(origine in ('DON','ACHAT')), id_origine uuid not null,
 quantite numeric(12,3) not null check(quantite>=0 and quantite<>'NaN'::numeric), unite text not null,
 date_utilisation date not null, id_action uuid references public.tetikasa_action on delete restrict,
 id_piece uuid references public.tetikasa_suivi_piece on delete restrict,
 commentaire text not null check(btrim(commentaire)<>''), motif_correction text,
 id_auteur uuid not null references public.compte_membre on delete restrict,
 revision integer not null default 1 check(revision>0), date_creation timestamptz not null default clock_timestamp(),
 check(quantite>0 or (revision>1 and motif_correction is not null))
);
create index tetikasa_usage_origine on public.tetikasa_materiel_utilisation(id_projet,origine,id_origine);

create table public.tetikasa_cloture (
 id uuid primary key default gen_random_uuid(), id_projet uuid not null references public.tetikasa on delete restrict,
 reference text generated always as ('CLO-'||upper(replace(id::text,'-',''))) stored unique,
 statut text not null default 'PREPARATION' check(statut in ('PREPARATION','VALIDEE','REFUSEE')),
 motif text not null check(btrim(motif)<>''), resultats text not null check(btrim(resultats)<>''),
 traitement_materiel jsonb not null default '[]', bilan jsonb not null, empreinte text not null,
 signatures jsonb not null default '{}',
 id_initiateur uuid not null references public.compte_membre on delete restrict,
 personne_initiateur uuid not null references public.personne on delete restrict,
 id_validateur uuid references public.compte_membre on delete restrict,
 personne_validateur uuid references public.personne on delete restrict,
 revision integer not null default 1 check(revision>0), date_creation timestamptz not null default clock_timestamp(), date_validation timestamptz,
 check(personne_validateur is null or personne_validateur<>personne_initiateur),
 check(statut<>'VALIDEE' or (id_validateur is not null and personne_validateur is not null and date_validation is not null))
);
create unique index tetikasa_cloture_active on public.tetikasa_cloture(id_projet) where statut<>'REFUSEE';

-- Explicit, independently controlled internal movements; never receipts/payments.
create table public.tetikasa_reaffectation (
 id uuid primary key default gen_random_uuid(),
 reference text generated always as ('RFA-'||upper(replace(id::text,'-',''))) stored unique, id_projet uuid not null references public.tetikasa on delete restrict,
 id_affectation uuid not null references public.tetikasa_participation_affectation on delete restrict,
 id_reaffectation_origine uuid references public.tetikasa_reaffectation on delete restrict,
 id_destination uuid references public.tetikasa on delete restrict,
 montant numeric(18,2) not null check(montant>0 and montant<>'NaN'::numeric),
 motif text not null check(btrim(motif)<>''), autorisation_destination text not null check(btrim(autorisation_destination)<>''),
 id_piece_autorisation uuid not null references public.tetikasa_suivi_piece on delete restrict,
 statut text not null default 'PROPOSEE' check(statut in ('PROPOSEE','VALIDEE','REFUSEE')),
 id_initiateur uuid not null references public.compte_membre on delete restrict, personne_initiateur uuid not null references public.personne on delete restrict,
 id_validateur uuid references public.compte_membre on delete restrict, personne_validateur uuid references public.personne on delete restrict,
 revision integer not null default 1 check(revision>0), date_creation timestamptz not null default clock_timestamp(), date_validation timestamptz,
 check(id_destination is null or id_destination<>id_projet),
 check(personne_validateur is null or personne_validateur<>personne_initiateur),
 check(statut<>'VALIDEE' or (id_validateur is not null and personne_validateur is not null and date_validation is not null))
);
alter table public.tetikasa_participation_affectation add column id_reaffectation uuid unique references public.tetikasa_reaffectation on delete restrict;

-- Preserve view identity, columns, ACL and the original stable lot identifiers.
create or replace view public.tetikasa_fonds_affectations with (security_invoker=true) as
 select f.id,s.racine,s.id_participation,s.objet_flux,s.perimetre,s.devise,f.id_projet,f.id_ligne_budget,f.id_ressource,
 (case when f.id_reaffectation is not null then f.montant
       when s.id_projet is not null then s.montant else f.montant-f.montant_annule end)
 -coalesce((select sum(m.montant) from public.tetikasa_reaffectation m where m.id_affectation=f.id and m.id_reaffectation_origine is null and m.statut='VALIDEE'),0) as capacite
 from public.tetikasa_participation_affectation f join public.tetikasa_finance_receptions s on public.tetikasa_reception_racine(f.id_reception)=s.racine
 where (f.id_reaffectation is not null and exists(select 1 from public.tetikasa_reaffectation m where m.id=f.id_reaffectation and m.statut='VALIDEE'))
 or (f.id_reaffectation is null and ((s.id_projet is null and f.id_reception=s.racine) or (s.id_projet is not null and f.id=(
 select f_origine.id from public.tetikasa_participation_affectation f_origine where f_origine.id_reaffectation is null and public.tetikasa_reception_racine(f_origine.id_reception)=s.racine
 order by (f_origine.id_reception=s.racine) desc,f_origine.date_affectation,f_origine.id limit 1))));

create function public.tetikasa_d_immutable() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
begin
 raise exception 'TET_D_IMMUTABLE' using errcode='23514';
end; $function$;
create trigger tetikasa_rapport_immutable before update or delete on public.tetikasa_compte_rendu for each row execute function public.tetikasa_d_immutable();
create trigger tetikasa_rapport_action_immutable before update or delete on public.tetikasa_rapport_action for each row execute function public.tetikasa_d_immutable();

create function public.tetikasa_d_liens() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
declare v_projet uuid;
begin
 v_projet:=new.id_projet;
 if new.id_action is not null and not exists(select 1 from public.tetikasa_action a_lien where a_lien.id=new.id_action and a_lien.id_tetikasa=v_projet) then raise exception 'TET_D_ACTION_INVALID' using errcode='23514'; end if;
 if (to_jsonb(new)->>'id_rapport') is not null and not exists(select 1 from public.tetikasa_compte_rendu r_lien where r_lien.id=(to_jsonb(new)->>'id_rapport')::uuid and r_lien.id_projet=v_projet) then raise exception 'TET_D_REPORT_INVALID' using errcode='23514'; end if;
 return new;
end; $function$;
create trigger tetikasa_piece_liens before insert or update on public.tetikasa_suivi_piece for each row execute function public.tetikasa_d_liens();
create trigger tetikasa_usage_liens before insert or update on public.tetikasa_materiel_utilisation for each row execute function public.tetikasa_d_liens();

create function public.tetikasa_d_usage_garde() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
begin
 if tg_op='DELETE' then raise exception 'TET_D_IMMUTABLE' using errcode='23514'; end if;
 if tg_op='INSERT' then
  if new.revision<>1 or new.quantite<=0 then raise exception 'TET_D_MATERIAL_CORRECTION_INVALID' using errcode='23514'; end if;
  return new;
 end if;
 if new.revision<>old.revision+1 or new.motif_correction is null or btrim(new.motif_correction)='' or
 (new.id_projet,new.origine,new.id_origine,new.unite,new.date_utilisation,new.id_action,new.id_piece,new.commentaire,new.id_auteur,new.date_creation) is distinct from
 (old.id_projet,old.origine,old.id_origine,old.unite,old.date_utilisation,old.id_action,old.id_piece,old.commentaire,old.id_auteur,old.date_creation)
 then raise exception 'TET_D_MATERIAL_CORRECTION_INVALID' using errcode='23514'; end if;
 return new;
end; $function$;
create trigger tetikasa_usage_correction before insert or update or delete on public.tetikasa_materiel_utilisation for each row execute function public.tetikasa_d_usage_garde();

create function public.tetikasa_d_rapport_action_garde() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
begin
 if not exists(select 1 from public.tetikasa_compte_rendu r_rapport join public.tetikasa_action a_action on a_action.id_tetikasa=r_rapport.id_projet where r_rapport.id=new.id_rapport and a_action.id=new.id_action)
 then raise exception 'TET_D_ACTION_INVALID' using errcode='23514'; end if;
 return new;
end; $function$;
create trigger tetikasa_rapport_action_lien before insert on public.tetikasa_rapport_action for each row execute function public.tetikasa_d_rapport_action_garde();

-- Deferred: correcting a receipt/purchase cannot erase already used quantities.
create function public.tetikasa_materiel_coherence() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
begin
 if exists(select 1 from public.tetikasa_materiel_utilisation u_usage
 left join public.tetikasa_materiel_origines o_origine on (o_origine.id_projet,o_origine.origine,o_origine.id)=(u_usage.id_projet,u_usage.origine,u_usage.id_origine)
 group by u_usage.id_projet,u_usage.origine,u_usage.id_origine,u_usage.unite,o_origine.quantite,o_origine.unite
 having sum(u_usage.quantite)>0 and (o_origine.quantite is null or u_usage.unite is distinct from o_origine.unite or sum(u_usage.quantite)>o_origine.quantite))
 then raise exception 'TET_D_MATERIAL_ARBITRAGE' using errcode='23514'; end if;
 return null;
end; $function$;
do $block$ declare v_table text; begin
 foreach v_table in array array['tetikasa_materiel_utilisation','tetikasa_participation_reception','tetikasa_depense_paiement','tetikasa_depense_justification','tetikasa_depense'] loop
 execute format('create constraint trigger tetikasa_materiel_coherence after insert or update or delete on public.%I deferrable initially deferred for each row execute function public.tetikasa_materiel_coherence()',v_table);
 end loop;
end; $block$;

create index tetikasa_rapport_projet on public.tetikasa_compte_rendu(id_projet,date_rapport desc,id);
create index tetikasa_suivi_piece_projet on public.tetikasa_suivi_piece(id_projet,date_document desc,id);
create index tetikasa_reaffectation_attente on public.tetikasa_reaffectation(id_reaffectation_origine,statut);
create index tetikasa_reaffectation_projet on public.tetikasa_reaffectation(id_projet,statut);
create index tetikasa_reaffectation_destination on public.tetikasa_reaffectation(id_destination,statut);
create index tetikasa_reaffectation_source on public.tetikasa_reaffectation(id_affectation,statut);
create index tetikasa_cloture_projet on public.tetikasa_cloture(id_projet,date_creation desc);
create index tetikasa_action_suivi on public.tetikasa_action(id_tetikasa,ordre,id);
create index tetikasa_reception_transparence on public.tetikasa_participation_reception(date_validation desc,id) where statut='VALIDEE';

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('tetikasa-suivi-prive','tetikasa-suivi-prive',false,10485760,array['image/jpeg','image/png','image/webp','application/pdf'])
 on conflict(id) do nothing;
do $block$ begin
 if not exists(select 1 from storage.buckets b_verifie where b_verifie.id='tetikasa-suivi-prive' and b_verifie.public=false) then raise exception 'TET_D_STORAGE_UNSAFE'; end if;
end; $block$;

-- New bucket only: a restrictive guard also covers installations that already
-- have a broad permissive storage policy. Existing buckets/policies unchanged.
create policy tetikasa_suivi_prive_navigateur on storage.objects as restrictive
 for all to anon,authenticated
 using (bucket_id<>'tetikasa-suivi-prive')
 with check (bucket_id<>'tetikasa-suivi-prive');

do $block$ declare v_table text; begin
 foreach v_table in array array['tetikasa_compte_rendu','tetikasa_rapport_action','tetikasa_suivi_piece','tetikasa_materiel_utilisation','tetikasa_cloture','tetikasa_reaffectation'] loop
 execute format('alter table public.%I enable row level security',v_table);
 execute format('revoke all on public.%I from public,anon,authenticated',v_table);
 end loop;
end; $block$;
revoke all on public.tetikasa_materiel_origines from public,anon,authenticated;
revoke all on function public.tetikasa_d_immutable(),public.tetikasa_d_liens(),public.tetikasa_materiel_coherence(),public.tetikasa_d_usage_garde(),public.tetikasa_d_rapport_action_garde() from public,anon,authenticated;

create function public.tetikasa_cloture_blocages(p_projet uuid) returns table(code text,detail text)
language sql stable security invoker set search_path=public,pg_temp as $function$
 select 'TRAVAUX',p.id::text from public.tetikasa p where p.id=p_projet and p.realisation_etat<>'TERMINE'
 union all select 'RESERVATION',r.id::text from public.tetikasa_reservations_soldes r join public.tetikasa_depense q on q.id=r.id_depense where q.id_projet=p_projet and r.actif>0
 union all select 'PAIEMENT_NON_REGULARISE',e.racine::text from public.tetikasa_depense_paiements_effectifs e
 where e.id_projet=p_projet and e.montant>coalesce((select sum(j.montant) from public.tetikasa_depense_justification j where j.id_paiement=e.racine and j.statut='VALIDEE'),0)
 +coalesce((select sum(s.montant) from public.tetikasa_finance_receptions s where s.id_paiement_origine=e.racine),0)
 union all select 'AFFECTATION_ANNULATION',f.id::text from public.tetikasa_participation_affectation f where f.id_projet=p_projet and f.annulation_demandee is not null
 union all select 'TONONA_RELIQUAT',t_promesse.id::text from public.tonona t_promesse where t_promesse.id_tetikasa=p_projet and t_promesse.statut in ('EN_ATTENTE','PARTIELLEMENT_REALISE') and not t_promesse.reliquat_annule
 union all select 'RECEPTION_EN_ATTENTE',r.id::text from public.tetikasa_participation_reception r join public.tetikasa_participation d on d.id=r.id_participation where d.id_projet=p_projet and r.statut in ('A_VALIDER','A_CORRIGER')
 union all select 'PAIEMENT_CORRECTION',p_correction.id::text from public.tetikasa_depense_paiement p_correction join public.tetikasa_depense q on q.id=p_correction.id_depense where q.id_projet=p_projet and p_correction.statut='PROPOSEE'
 union all select 'DEPENSE_NON_TRAITEE',q.id::text from public.tetikasa_depense q where q.id_projet=p_projet and q.statut='DEMANDEE'
 union all select 'REAFFECTATION_EN_ATTENTE',m.id::text from public.tetikasa_reaffectation m where m.id_projet=p_projet and m.statut='PROPOSEE'
 union all select 'SOLDE_MONETAIRE',p_projet::text where
 coalesce((select sum(f.capacite) from public.tetikasa_fonds_affectations f where f.id_projet=p_projet),0)
 <>coalesce((select sum(e.montant) from public.tetikasa_depense_paiements_effectifs e where e.id_projet=p_projet),0)
 union all select 'ANOMALIE_FINANCIERE',a_anomalie.id::text from public.tetikasa_finance_anomalie a_anomalie where
 exists(select 1 from public.tetikasa_participation_reception r join public.tetikasa_participation d on d.id=r.id_participation where d.id_projet=p_projet and r.id::text=a_anomalie.donnees->>'id_reception')
 or exists(select 1 from public.tetikasa_depense_paiement e join public.tetikasa_depense q on q.id=e.id_depense where q.id_projet=p_projet and e.id::text=a_anomalie.donnees->>'id')
 or exists(select 1 from public.tetikasa_depense q where q.id_projet=p_projet and q.id::text=a_anomalie.donnees->>'id');
$function$;

create function public.tetikasa_d_projet_garde() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
begin
 if tg_op='DELETE' then
  if exists(select 1 from public.tetikasa_participation d where d.id_projet=old.id) or exists(select 1 from public.tetikasa_depense q where q.id_projet=old.id) or old.realisation_etat<>'NON_COMMENCE' then raise exception 'TET_D_PROJECT_RETAINED' using errcode='23514'; end if;
  return old;
 end if;
 if old.budget_initial is not null and new.budget_initial is distinct from old.budget_initial then raise exception 'TET_D_INITIAL_BUDGET_FROZEN' using errcode='23514'; end if;
 if (new.realisation_etat,new.date_debut_reelle,new.date_fin_reelle) is distinct from (old.realisation_etat,old.date_debut_reelle,old.date_fin_reelle) then
  if new.realisation_revision<>old.realisation_revision+1 or not ((old.realisation_etat='NON_COMMENCE' and new.realisation_etat='EN_COURS') or (old.realisation_etat='EN_COURS' and new.realisation_etat='TERMINE')) then raise exception 'TET_D_STATE' using errcode='23514'; end if;
  if new.realisation_etat='TERMINE' and (not exists(select 1 from public.tetikasa_action a_action where a_action.id_tetikasa=new.id)
   or exists(select 1 from public.tetikasa_action a_action where a_action.id_tetikasa=new.id and (a_action.realisation_etat<>'TERMINE' or a_action.avancement<>100 or a_action.date_fin_reelle>new.date_fin_reelle))) then raise exception 'TET_D_UNFINISHED_ACTIONS' using errcode='23514'; end if;
 end if;
 if old.cloture_etat='CLOTURE' and new is distinct from old then raise exception 'TET_D_CLOSED' using errcode='23514'; end if;
 if new.cloture_etat='CLOTURE' and old.cloture_etat<>'CLOTURE' then
  if exists(select 1 from public.tetikasa_cloture_blocages(new.id)) or not exists(select 1 from public.tetikasa_cloture c_dossier where c_dossier.id_projet=new.id and c_dossier.statut='VALIDEE') then raise exception 'TET_D_CLOSURE_BLOCKED' using errcode='23514'; end if;
 end if;
 return new;
end; $function$;
create trigger tetikasa_d_projet_garde before update or delete on public.tetikasa for each row execute function public.tetikasa_d_projet_garde();

-- Every new ordinary operation serializes on the project. Exceptional returns,
-- existing corrections and justifications remain possible after closure.
create function public.tetikasa_d_fermeture_garde() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
declare v_ligne jsonb; v_projet uuid; v_etat text; v_ordinaire boolean:=false;
begin
 v_ligne:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 if tg_table_name in ('tetikasa_action','tetikasa_responsable','tetikasa_ressource','tetikasa_ligne_budget','tonona') then v_projet:=(v_ligne->>'id_tetikasa')::uuid;
 elsif tg_table_name='tetikasa_depense_paiement' then
  select q.id_projet into v_projet from public.tetikasa_depense q where q.id=(v_ligne->>'id_depense')::uuid;
 elsif tg_table_name='tetikasa_participation_reception' then
  select d.id_projet into v_projet from public.tetikasa_participation d where d.id=(v_ligne->>'id_participation')::uuid;
 else v_projet:=(v_ligne->>'id_projet')::uuid;
 end if;
 if v_projet is null then return new; end if;
 -- SHARE is compatible with existing SHARE readers (TONONA); closure uses
 -- FOR UPDATE, so insertion can never commit across definitive closure.
 select p.cloture_etat into v_etat from public.tetikasa p where p.id=v_projet for share;
 if tg_table_name='tetikasa_participation' then v_ordinaire:=tg_op='INSERT' and v_ligne->>'objet_flux'='DON';
 elsif tg_table_name='tetikasa_participation_reception' then
  v_ordinaire:=(v_ligne->>'id_corrigee') is null and exists(select 1 from public.tetikasa_participation d where d.id=(v_ligne->>'id_participation')::uuid and d.objet_flux='DON')
   and not (tg_op='UPDATE' and (to_jsonb(old)->>'statut') in ('REFUSEE','A_CORRIGER'))
   and not exists(select 1 from public.tetikasa_participation_historique h_regularisation where h_regularisation.id_reception=(v_ligne->>'id')::uuid and h_regularisation.action='REGULARISATION');
 elsif tg_table_name='tonona' then v_ordinaire:=tg_op='INSERT' or (to_jsonb(new)->'nature',to_jsonb(new)->'montant',to_jsonb(new)->'quantite',to_jsonb(new)->'date_prevue') is distinct from (to_jsonb(old)->'nature',to_jsonb(old)->'montant',to_jsonb(old)->'quantite',to_jsonb(old)->'date_prevue');
 elsif tg_table_name='tetikasa_depense' then v_ordinaire:=tg_op='INSERT' or ((v_ligne->>'statut')='AUTORISEE' and (to_jsonb(old)->>'statut') is distinct from 'AUTORISEE');
 elsif tg_table_name='tetikasa_depense_paiement' then v_ordinaire:=tg_op='INSERT' and (v_ligne->>'id_corrige') is null;
 elsif tg_table_name='tetikasa_participation_affectation' then
  v_ordinaire:=exists(select 1 from public.tetikasa_participation_reception r join public.tetikasa_participation d on d.id=r.id_participation where r.id=(v_ligne->>'id_reception')::uuid and d.objet_flux='DON' and r.id_corrigee is null and not exists(select 1 from public.tetikasa_participation_historique h_regularisation where h_regularisation.id_reception=r.id and h_regularisation.action='REGULARISATION'));
 elsif tg_table_name='tetikasa_suivi_piece' then v_ordinaire:=(v_ligne->>'categorie')<>'JUSTIFICATIF';
 else v_ordinaire:=true;
 end if;
 if v_etat='CLOTURE' and v_ordinaire then raise exception 'TET_D_CLOSED' using errcode='23514'; end if;
 if tg_table_name='tetikasa_action' and tg_op in ('INSERT','DELETE') and exists(select 1 from public.tetikasa p where p.id=v_projet and p.realisation_etat<>'NON_COMMENCE') then raise exception 'TET_D_ACTION_RETAINED' using errcode='23514'; end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end; $function$;
do $block$ declare v_table text; begin
 foreach v_table in array array['tetikasa_action','tetikasa_responsable','tetikasa_ressource','tetikasa_ligne_budget','tonona','tetikasa_participation','tetikasa_participation_reception','tetikasa_participation_affectation','tetikasa_depense','tetikasa_depense_paiement','tetikasa_compte_rendu','tetikasa_suivi_piece','tetikasa_materiel_utilisation'] loop
 execute format('create trigger tetikasa_d_fermeture_garde before insert or update or delete on public.%I for each row execute function public.tetikasa_d_fermeture_garde()',v_table);
 end loop;
end; $block$;

create function public.tetikasa_d_action_garde() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
declare v_projet public.tetikasa;
begin
 select p.* into v_projet from public.tetikasa p where p.id=new.id_tetikasa for share;
 if v_projet.realisation_etat<>'NON_COMMENCE' and
 (new.id_tetikasa,new.titre,new.description,new.id_responsable,new.date_debut_prevue,new.date_fin_prevue,new.ordre) is distinct from
 (old.id_tetikasa,old.titre,old.description,old.id_responsable,old.date_debut_prevue,old.date_fin_prevue,old.ordre) then raise exception 'TET_D_ACTION_STRUCTURE_FROZEN' using errcode='23514'; end if;
 if (new.realisation_etat,new.avancement,new.date_debut_reelle,new.date_fin_reelle,new.commentaire_realisation,new.difficultes) is distinct from
 (old.realisation_etat,old.avancement,old.date_debut_reelle,old.date_fin_reelle,old.commentaire_realisation,old.difficultes) then
  if v_projet.realisation_etat<>'EN_COURS' or new.revision_realisation<>old.revision_realisation+1 or new.date_debut_reelle<v_projet.date_debut_reelle then raise exception 'TET_D_PROGRESS_INVALID' using errcode='23514'; end if;
 end if;
 return new;
end; $function$;
create trigger tetikasa_d_action_garde before update on public.tetikasa_action for each row execute function public.tetikasa_d_action_garde();

create function public.tetikasa_d_decision_garde() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
declare v_init uuid; v_val uuid; v_projet public.tetikasa; v_lot record; v_destination public.tetikasa; v_attente public.tetikasa_reaffectation; v_disponible numeric;
begin
 if tg_op='DELETE' then raise exception 'TET_D_IMMUTABLE' using errcode='23514'; end if;
 if tg_op='UPDATE' then
  if old.statut in ('VALIDEE','REFUSEE') or new.revision<>old.revision+1 then raise exception 'TET_D_IMMUTABLE' using errcode='23514'; end if;
  if (new.id_projet,new.id_initiateur,new.personne_initiateur,new.date_creation) is distinct from (old.id_projet,old.id_initiateur,old.personne_initiateur,old.date_creation) then raise exception 'TET_D_IMMUTABLE' using errcode='23514'; end if;
 end if;
 select c.id_personne into v_init from public.compte_membre c join public.role r on r.id=c.id_role where c.id=new.id_initiateur and r.code in ('ADMIN','PASTEUR');
 if v_init is distinct from new.personne_initiateur then raise exception 'TET_D_FORBIDDEN' using errcode='23514'; end if;
 if new.statut='VALIDEE' then
  select c.id_personne into v_val from public.compte_membre c join public.role r on r.id=c.id_role where c.id=new.id_validateur and r.code in ('ADMIN','PASTEUR');
  if v_val is distinct from new.personne_validateur or v_val=v_init then raise exception 'TET_D_SELF_VALIDATION' using errcode='23514'; end if;
 end if;
 if tg_table_name='tetikasa_reaffectation' then
  select p.* into v_projet from public.tetikasa p where p.id=new.id_projet;
  select f.* into v_lot from public.tetikasa_fonds_affectations f where f.id=new.id_affectation;
  if v_lot.id_projet is distinct from new.id_projet or v_lot.objet_flux<>'DON' then raise exception 'TET_D_SOURCE_INVALID' using errcode='23514'; end if;
  if tg_op='UPDATE' and (new.id_affectation,new.id_destination,new.id_reaffectation_origine,new.montant,new.motif,new.autorisation_destination,new.id_piece_autorisation) is distinct from (old.id_affectation,old.id_destination,old.id_reaffectation_origine,old.montant,old.motif,old.autorisation_destination,old.id_piece_autorisation) then raise exception 'TET_D_IMMUTABLE' using errcode='23514'; end if;
  if new.id_destination is not null and new.statut<>'REFUSEE' then
   select p.* into v_destination from public.tetikasa p join public.statut_tetikasa s on s.id=p.id_statut_tetikasa where p.id=new.id_destination and s.code='MISOKATRA' and p.cloture_etat<>'CLOTURE';
   if not found or (v_destination.perimetre_financier,v_destination.devise) is distinct from (v_projet.perimetre_financier,v_projet.devise) then raise exception 'TET_D_DESTINATION_INVALID' using errcode='23514'; end if;
  end if;
  if not exists(select 1 from public.tetikasa_suivi_piece f_preuve where f_preuve.id=new.id_piece_autorisation and f_preuve.id_projet=new.id_projet and f_preuve.categorie='JUSTIFICATIF' and f_preuve.etat='DISPONIBLE' and exists(select 1 from public.compte_membre c_deposant join public.role r_deposant on r_deposant.id=c_deposant.id_role where c_deposant.id=f_preuve.id_auteur and r_deposant.code in ('ADMIN','PASTEUR'))) then raise exception 'TET_D_AUTHORIZATION_REQUIRED' using errcode='23514'; end if;
  if new.id_reaffectation_origine is not null then
   select m_attente.* into v_attente from public.tetikasa_reaffectation m_attente where m_attente.id=new.id_reaffectation_origine;
   if not found or v_attente.statut<>'VALIDEE' or v_attente.id_destination is not null or new.id_destination is null
    or (v_attente.id_projet,v_attente.id_affectation) is distinct from (new.id_projet,new.id_affectation) then raise exception 'TET_D_SOURCE_INVALID' using errcode='23514'; end if;
   select v_attente.montant-coalesce(sum(m_deja.montant),0) into v_disponible from public.tetikasa_reaffectation m_deja where m_deja.id_reaffectation_origine=v_attente.id and m_deja.statut='VALIDEE';
  else
   select v_lot.capacite-coalesce(sum(r.actif+r.consomme),0) into v_disponible from public.tetikasa_reservations_soldes r where r.id_affectation=v_lot.id;
  end if;
  if new.statut='VALIDEE' and new.montant>v_disponible then raise exception 'TET_D_FUNDS_ENGAGED' using errcode='23514'; end if;
 end if;
 return new;
end; $function$;
create trigger tetikasa_cloture_decision before insert or update or delete on public.tetikasa_cloture for each row execute function public.tetikasa_d_decision_garde();
create trigger tetikasa_reaffectation_decision before insert or update or delete on public.tetikasa_reaffectation for each row execute function public.tetikasa_d_decision_garde();
revoke all on function public.tetikasa_cloture_blocages(uuid),public.tetikasa_d_projet_garde(),public.tetikasa_d_fermeture_garde(),public.tetikasa_d_decision_garde(),public.tetikasa_d_action_garde() from public,anon,authenticated;

-- The SQL40 integrity function is reproduced below with one explicit additive
-- transfer branch. CREATE OR REPLACE preserves its OID/owner/ACL.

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
  if new.mode='MVOLA' and (new.id_compte_reception is null or not exists(select 1 from public.tetikasa_compte_reception c_mobile left join public.tetikasa p_projet on p_projet.id=v_participation.id_projet where c_mobile.id=new.id_compte_reception and c_mobile.actif and c_mobile.perimetre=coalesce(v_participation.perimetre_financier,p_projet.perimetre_financier))) then raise exception 'PART_DESTINATION_INVALID'; end if;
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


create or replace function public.tetikasa_finance_coherence() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $coherence$
declare v_portee record; v_source record; v_lot record; v_ligne jsonb; v_perimetre text; v_devise text;
begin
 if tg_table_name='tetikasa_participation_reception' and tg_op<>'DELETE' then
  if new.statut<>'VALIDEE' then return null; end if; -- Pending receipts change no cash and must not invert scope/project lock order.
 end if;
 v_ligne:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 if tg_table_name='tetikasa_participation_reception' then
  select coalesce(d.perimetre_financier,p.perimetre_financier),d.devise into v_perimetre,v_devise from public.tetikasa_participation d left join public.tetikasa p on p.id=d.id_projet where d.id=(v_ligne->>'id_participation')::uuid;
 elsif tg_table_name='tetikasa_participation_affectation' then
  select coalesce(d.perimetre_financier,p.perimetre_financier),d.devise into v_perimetre,v_devise from public.tetikasa_participation_reception r join public.tetikasa_participation d on d.id=r.id_participation left join public.tetikasa p on p.id=d.id_projet where r.id=(v_ligne->>'id_reception')::uuid;
 elsif tg_table_name='tetikasa_reaffectation' then
  select p_projet.perimetre_financier,p_projet.devise into v_perimetre,v_devise from public.tetikasa p_projet where p_projet.id=(v_ligne->>'id_projet')::uuid;
 elsif tg_table_name in ('tetikasa_depense_reservation','tetikasa_depense_paiement') then
  select q.perimetre,q.devise into v_perimetre,v_devise from public.tetikasa_depense q where q.id=(v_ligne->>'id_depense')::uuid;
 else
  select q.perimetre,q.devise into v_perimetre,v_devise from public.tetikasa_depense_paiement p join public.tetikasa_depense q on q.id=p.id_depense where p.id=(v_ligne->>'id_paiement')::uuid;
 end if;
 for v_portee in select v_perimetre as perimetre,v_devise as devise where v_perimetre is not null loop
  insert into public.tetikasa_caisse_verrou(perimetre,devise) values(v_portee.perimetre,v_portee.devise) on conflict do nothing;
  perform 1 from public.tetikasa_caisse_verrou c_mutex where c_mutex.perimetre=v_portee.perimetre and c_mutex.devise=v_portee.devise for update;
  if coalesce((select sum(r.montant) from public.tetikasa_finance_receptions r where r.perimetre=v_portee.perimetre and r.devise=v_portee.devise),0)
    < coalesce((select sum(p.montant) from public.tetikasa_depense_paiements_effectifs p where p.perimetre=v_portee.perimetre and p.devise=v_portee.devise),0)
     +coalesce((select sum(r.actif) from public.tetikasa_reservations_soldes r join public.tetikasa_depense q on q.id=r.id_depense where q.perimetre=v_portee.perimetre and q.devise=v_portee.devise),0) then raise exception 'FIN_CASH_INTEGRITY' using errcode='23514'; end if;
 end loop;
 for v_source in select s.* from public.tetikasa_finance_receptions s where s.id_projet is null and s.perimetre=v_perimetre and s.devise=v_devise loop
  if coalesce((select sum(f.capacite) from public.tetikasa_fonds_affectations f where f.racine=v_source.racine),0)+coalesce((select sum(m.montant-coalesce((select sum(m_enfant.montant) from public.tetikasa_reaffectation m_enfant where m_enfant.id_reaffectation_origine=m.id and m_enfant.statut='VALIDEE'),0)) from public.tetikasa_reaffectation m join public.tetikasa_participation_affectation f_source on f_source.id=m.id_affectation where public.tetikasa_reception_racine(f_source.id_reception)=v_source.racine and m.id_destination is null and m.statut='VALIDEE'),0)>v_source.montant then raise exception 'FIN_SOURCE_OVERALLOCATED' using errcode='23514'; end if;
 end loop;
 for v_lot in select f.* from public.tetikasa_fonds_affectations f where f.perimetre=v_perimetre and f.devise=v_devise loop
  if coalesce((select sum(r.actif+r.consomme) from public.tetikasa_reservations_soldes r where r.id_affectation=v_lot.id),0)>v_lot.capacite then raise exception 'FIN_ALLOCATED_FUNDS_CONSUMED' using errcode='23514'; end if;
 end loop;
 if exists(select 1 from public.tetikasa_reaffectation m_attente where m_attente.id_destination is null and m_attente.statut='VALIDEE' and (select coalesce(sum(m_enfant.montant),0) from public.tetikasa_reaffectation m_enfant where m_enfant.id_reaffectation_origine=m_attente.id and m_enfant.statut='VALIDEE')>m_attente.montant) then raise exception 'TET_D_WAIT_OVERALLOCATED' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_depense_reservation r join public.tetikasa_depense q on q.id=r.id_depense left join public.tetikasa_fonds_affectations f on f.id=r.id_affectation where f.id is null or (q.id_projet,q.perimetre,q.devise) is distinct from (f.id_projet,f.perimetre,f.devise) or (f.id_ligne_budget is not null and f.id_ligne_budget is distinct from q.id_ligne_budget) or (f.id_ressource is not null and f.id_ressource is distinct from q.id_ressource)) then raise exception 'FIN_WRONG_FUNDING_TARGET' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_depense q where coalesce((select sum(r.montant-r.libere) from public.tetikasa_depense_reservation r where r.id_depense=q.id),0)>q.montant) then raise exception 'FIN_AUTHORIZATION_EXCEEDED' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_reservations_soldes r where r.actif<0) then raise exception 'FIN_RESERVATION_EXCEEDED' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_depense_paiements_effectifs p where p.montant<>coalesce((select sum(i.montant) from public.tetikasa_depense_imputation i where i.id_paiement=p.id),0)) then raise exception 'FIN_PAYMENT_FUNDING_MISMATCH' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_depense_imputation i join public.tetikasa_depense_paiement p on p.id=i.id_paiement join public.tetikasa_depense_reservation r on r.id=i.id_reservation where p.id_depense<>r.id_depense) then raise exception 'FIN_WRONG_RESERVATION' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_depense_paiements_effectifs e join public.tetikasa_depense_paiement p on p.id=e.id group by p.mode,p.id_compte_paiement,upper(regexp_replace(p.reference_externe,'[[:space:]]','','g')) having count(*)>1) then raise exception 'FIN_DUPLICATE_PAYMENT_REFERENCE' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_finance_receptions s where s.id_paiement_origine is not null group by s.id_paiement_origine having sum(s.montant)>coalesce((select p.montant from public.tetikasa_depense_paiements_effectifs p where p.racine=s.id_paiement_origine),0)) then raise exception 'FIN_RETURN_EXCEEDED' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_depense_paiements_effectifs p where coalesce((select sum(j.montant) from public.tetikasa_depense_justification j where j.id_paiement=p.racine and j.statut='VALIDEE'),0)>p.montant) then raise exception 'FIN_JUSTIFICATION_EXCEEDED' using errcode='23514'; end if;
 return null;
end; $coherence$;

create constraint trigger tetikasa_finance_coherence after insert or update or delete on public.tetikasa_reaffectation deferrable initially deferred for each row execute function public.tetikasa_finance_coherence();
commit;
