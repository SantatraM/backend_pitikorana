-- TET-005006-IMP. PREPAREE UNIQUEMENT ; application manuelle sur TEST.
-- Prerequis SQL36,37,38,39. Aucun changement aux anciennes migrations.
begin;

alter table public.tetikasa_participation
 add column perimetre_financier text check(perimetre_financier in ('EGLISE','ZA')),
 add column objet_flux text not null default 'DON' check(objet_flux in ('DON','RESTITUTION','REMBOURSEMENT')),
 add column id_paiement_origine uuid;
alter table public.tetikasa_participation add constraint tetikasa_tahirim_perimetre_explicit
 check(id_projet is not null or (perimetre_financier is not null and nature='LELA_VOLA'));
alter table public.tetikasa_participation add constraint tetikasa_retour_origine
 check((objet_flux='DON' and id_paiement_origine is null) or (objet_flux<>'DON' and id_paiement_origine is not null and id_projet is not null and nature='LELA_VOLA' and id_tonona is null));

create table public.tetikasa_caisse_verrou (
 perimetre text not null check(perimetre in ('EGLISE','ZA')), devise varchar(3) not null check(devise ~ '^[A-Z]{3}$'),
 primary key(perimetre,devise)
);
-- One scope/currency mutex, acquired before projects/requests/reservations.
create table public.tetikasa_depense (
 id uuid primary key default gen_random_uuid(),
 reference text generated always as ('DEP-'||upper(replace(id::text,'-',''))) stored unique,
 id_projet uuid not null references public.tetikasa on delete restrict,
 perimetre text not null check(perimetre in ('EGLISE','ZA')), devise varchar(3) not null check(devise ~ '^[A-Z]{3}$'),
 id_ligne_budget uuid references public.tetikasa_ligne_budget on delete restrict,
 id_ressource uuid references public.tetikasa_ressource on delete restrict,
 objet text not null check(btrim(objet)<>''), motif text not null check(btrim(motif)<>''),
 montant numeric(18,2) not null check(montant>0 and montant<>'NaN'::numeric),
 beneficiaire text not null check(btrim(beneficiaire)<>''), id_beneficiaire uuid references public.personne on delete restrict,
 type_depense text not null check(type_depense in ('DIRECTE','AVANCE')),
 date_prevue date not null, date_regularisation date,
 designation_achat text, quantite_achat numeric(12,3), unite_achat text,
 id_demandeur uuid not null references public.compte_membre on delete restrict,
 id_autorisateur uuid references public.compte_membre on delete restrict,
 personne_autorisateur uuid references public.personne on delete restrict,
 statut text not null default 'DEMANDEE' check(statut in ('DEMANDEE','AUTORISEE','REFUSEE','ANNULEE')),
 motif_decision text, date_decision timestamptz,
 revision integer not null default 1 check(revision>0), date_creation timestamptz not null default clock_timestamp(),
 check(id_ligne_budget is null or id_ressource is null),
 check(statut not in ('AUTORISEE','ANNULEE') or (id_autorisateur is not null and personne_autorisateur is not null and date_decision is not null)),
 check(type_depense<>'AVANCE' or (id_beneficiaire is not null and date_regularisation is not null)),
 check((quantite_achat is null and unite_achat is null) or (quantite_achat is not null and quantite_achat>0 and quantite_achat<>'NaN'::numeric and unite_achat is not null and btrim(unite_achat)<>''))
);
create index tetikasa_depense_projet on public.tetikasa_depense(id_projet,date_creation desc);
alter table public.tetikasa_participation_piece alter column id_participation drop not null;
alter table public.tetikasa_participation_piece add column id_depense uuid references public.tetikasa_depense on delete restrict;
alter table public.tetikasa_participation_piece add constraint tetikasa_piece_un_seul_dossier check(num_nonnulls(id_participation,id_depense)=1);
create index tetikasa_piece_depense on public.tetikasa_participation_piece(id_depense);

alter table public.tetikasa_participation_affectation drop constraint tetikasa_participation_affectation_id_reception_key;
alter table public.tetikasa_participation_affectation
 add column revision integer not null default 1 check(revision>0),
 add column montant_annule numeric(18,2) not null default 0 check(montant_annule>=0 and montant_annule<>'NaN'::numeric),
 add column annulation_demandee numeric(18,2),
 add column annulation_motif text,
 add column annulation_initiateur uuid references public.personne on delete restrict,
 add column annulation_controleur uuid references public.personne on delete restrict;
alter table public.tetikasa_participation_affectation add constraint tetikasa_affectation_annulation_coherente
 check((montant is null and montant_annule=0 and annulation_demandee is null) or (montant>=montant_annule and (annulation_demandee is null or (annulation_demandee>0 and annulation_demandee<>'NaN'::numeric and annulation_motif is not null and btrim(annulation_motif)<>'' and annulation_initiateur is not null))));
create index tetikasa_affectation_source on public.tetikasa_participation_affectation(id_reception);

create table public.tetikasa_depense_reservation (
 id uuid primary key default gen_random_uuid(),
 id_depense uuid not null references public.tetikasa_depense on delete restrict,
 id_affectation uuid not null references public.tetikasa_participation_affectation on delete restrict,
 montant numeric(18,2) not null check(montant>0 and montant<>'NaN'::numeric),
 libere numeric(18,2) not null default 0 check(libere>=0 and libere<>'NaN'::numeric and libere<=montant),
 unique(id_depense,id_affectation)
);
create table public.tetikasa_depense_paiement (
 id uuid primary key default gen_random_uuid(),
 reference text generated always as ('PAY-'||upper(replace(id::text,'-',''))) stored unique,
 id_depense uuid not null references public.tetikasa_depense on delete restrict,
 id_corrige uuid unique references public.tetikasa_depense_paiement on delete restrict,
 montant numeric(18,2) not null check(montant<>'NaN'::numeric and (montant>0 or (id_corrige is not null and montant=0))),
 date_paiement date not null, beneficiaire text not null check(btrim(beneficiaire)<>''),
 mode text not null check(mode in ('ESPECES','MVOLA')),
 id_compte_paiement uuid references public.tetikasa_compte_reception on delete restrict,
 reference_externe text not null check(btrim(reference_externe)<>''),
 id_piece uuid not null references public.tetikasa_participation_piece on delete restrict,
 id_auteur uuid not null references public.compte_membre on delete restrict,
 personne_auteur uuid not null references public.personne on delete restrict,
 statut text not null check(statut in ('EFFECTUE','PROPOSEE','VALIDEE','REFUSEE')),
 motif text, id_validateur uuid references public.compte_membre on delete restrict,
 personne_validateur uuid references public.personne on delete restrict,
 date_creation timestamptz not null default clock_timestamp(), date_validation timestamptz,
 revision integer not null default 1 check(revision>0),
 check((id_corrige is null and statut='EFFECTUE') or (id_corrige is not null and motif is not null and btrim(motif)<>'' and statut<>'EFFECTUE')),
 check(personne_validateur is null or personne_validateur<>personne_auteur),
 check(statut<>'VALIDEE' or (id_validateur is not null and personne_validateur is not null and date_validation is not null)),
 check((mode='MVOLA' and id_compte_paiement is not null) or (mode='ESPECES' and id_compte_paiement is null))
);
create unique index tetikasa_depense_reference_unique on public.tetikasa_depense_paiement(mode,coalesce(id_compte_paiement,'00000000-0000-0000-0000-000000000000'::uuid),upper(regexp_replace(reference_externe,'[[:space:]]','','g'))) where id_corrige is null;
create index tetikasa_paiement_depense on public.tetikasa_depense_paiement(id_depense);
alter table public.tetikasa_participation add constraint tetikasa_retour_paiement_fk foreign key(id_paiement_origine) references public.tetikasa_depense_paiement on delete restrict;

create table public.tetikasa_depense_imputation (
 id_paiement uuid not null references public.tetikasa_depense_paiement on delete restrict,
 id_reservation uuid not null references public.tetikasa_depense_reservation on delete restrict,
 montant numeric(18,2) not null check(montant>0 and montant<>'NaN'::numeric),
 primary key(id_paiement,id_reservation)
);
create table public.tetikasa_depense_justification (
 id uuid primary key default gen_random_uuid(),
 reference text generated always as ('JUS-'||upper(replace(id::text,'-',''))) stored unique,
 id_paiement uuid not null references public.tetikasa_depense_paiement on delete restrict,
 montant numeric(18,2) not null check(montant>0 and montant<>'NaN'::numeric),
 id_piece uuid not null references public.tetikasa_participation_piece on delete restrict,
 description text not null check(btrim(description)<>''),
 id_auteur uuid not null references public.compte_membre on delete restrict,
 statut text not null default 'PROPOSEE' check(statut in ('PROPOSEE','VALIDEE','A_REGULARISER')),
 id_validateur uuid references public.compte_membre on delete restrict,
 motif_decision text, date_creation timestamptz not null default clock_timestamp(), date_validation timestamptz,
 revision integer not null default 1 check(revision>0),
 check(statut='PROPOSEE' or (id_validateur is not null and date_validation is not null)),
 check(statut<>'A_REGULARISER' or (motif_decision is not null and btrim(motif_decision)<>''))
);
create index tetikasa_justification_paiement on public.tetikasa_depense_justification(id_paiement);
alter table public.tetikasa_participation_historique add column id_depense uuid references public.tetikasa_depense on delete restrict;
do $$ declare v_constraint text; begin
 for v_constraint in select conname from pg_constraint where conrelid='public.tetikasa_participation_historique'::regclass and contype='c' and pg_get_constraintdef(oid) like '%num_nonnulls%' loop
 execute format('alter table public.tetikasa_participation_historique drop constraint %I',v_constraint);
 end loop;
end $$;
alter table public.tetikasa_participation_historique add constraint tetikasa_evenement_un_seul_dossier check(num_nonnulls(id_participation,id_habilitation,id_projet,id_depense)=1);
create index tetikasa_evenement_depense on public.tetikasa_participation_historique(id_depense,date_action);
create table public.tetikasa_finance_anomalie (
 id uuid primary key default gen_random_uuid(), id_compte uuid not null references public.compte_membre,
 cle uuid not null, code text not null, donnees jsonb not null, date_creation timestamptz not null default clock_timestamp(), unique(id_compte,cle)
);

create function public.tetikasa_reception_racine(p_identifiant uuid) returns uuid language sql stable security invoker set search_path=public,pg_temp as $$
 with recursive ascendance as (
 select r.id,r.id_corrigee from public.tetikasa_participation_reception r where r.id=p_identifiant
 union all select r_parent.id,r_parent.id_corrigee from public.tetikasa_participation_reception r_parent join ascendance a_reception on a_reception.id_corrigee=r_parent.id
 ) select a_origine.id from ascendance a_origine where a_origine.id_corrigee is null
$$;
create function public.tetikasa_paiement_racine(p_identifiant uuid) returns uuid language sql stable security invoker set search_path=public,pg_temp as $$
 with recursive ascendance as (
 select p.id,p.id_corrige from public.tetikasa_depense_paiement p where p.id=p_identifiant
 union all select p_parent.id,p_parent.id_corrige from public.tetikasa_depense_paiement p_parent join ascendance a_paiement on a_paiement.id_corrige=p_parent.id
 ) select a_origine.id from ascendance a_origine where a_origine.id_corrige is null
$$;
create view public.tetikasa_finance_receptions with (security_invoker=true) as
 with recursive versions as (
 select r.*,r.id as racine,0 as niveau from public.tetikasa_participation_reception r where r.id_corrigee is null and r.statut='VALIDEE'
 union all select r_suivante.*,v_precedente.racine,v_precedente.niveau+1 from public.tetikasa_participation_reception r_suivante join versions v_precedente on r_suivante.id_corrigee=v_precedente.id where r_suivante.statut='VALIDEE'
 ), dernieres as (select distinct on(v.racine) v.* from versions v order by v.racine,v.niveau desc)
 select v.id,v.racine,v.id_participation,d.id_projet,d.objet_flux,d.id_paiement_origine,d.devise,
 coalesce(d.perimetre_financier,t.perimetre_financier) as perimetre,
 case when v.annulation_rectificative then 0::numeric else v.montant end as montant
 from dernieres v join public.tetikasa_participation d on d.id=v.id_participation left join public.tetikasa t on t.id=d.id_projet where d.nature='LELA_VOLA';
create view public.tetikasa_fonds_affectations with (security_invoker=true) as
 select f.id,s.racine,s.id_participation,s.objet_flux,s.perimetre,s.devise,f.id_projet,f.id_ligne_budget,f.id_ressource,
 case when s.id_projet is not null then s.montant else f.montant-f.montant_annule end as capacite
 from public.tetikasa_participation_affectation f join public.tetikasa_finance_receptions s on public.tetikasa_reception_racine(f.id_reception)=s.racine
 where (s.id_projet is null and f.id_reception=s.racine) or (s.id_projet is not null and f.id=(
 select f_origine.id from public.tetikasa_participation_affectation f_origine where public.tetikasa_reception_racine(f_origine.id_reception)=s.racine
 order by (f_origine.id_reception=s.racine) desc,f_origine.date_affectation,f_origine.id limit 1));
create view public.tetikasa_depense_paiements_effectifs with (security_invoker=true) as
 with recursive versions as (
 select p.*,p.id as racine,0 as niveau from public.tetikasa_depense_paiement p where p.id_corrige is null and p.statut='EFFECTUE'
 union all select p_suivant.*,v_precedent.racine,v_precedent.niveau+1 from public.tetikasa_depense_paiement p_suivant join versions v_precedent on p_suivant.id_corrige=v_precedent.id where p_suivant.statut='VALIDEE'
 ) select distinct on(v.racine) v.id,v.racine,v.id_depense,v.montant,v.personne_auteur,v.id_auteur,v.date_paiement,q.id_projet,q.perimetre,q.devise
 from versions v join public.tetikasa_depense q on q.id=v.id_depense order by v.racine,v.niveau desc;
create view public.tetikasa_reservations_soldes with (security_invoker=true) as
 select r.*,coalesce((select sum(i.montant) from public.tetikasa_depense_imputation i join public.tetikasa_depense_paiements_effectifs p on p.id=i.id_paiement where i.id_reservation=r.id),0) as consomme,
 r.montant-r.libere-coalesce((select sum(i.montant) from public.tetikasa_depense_imputation i join public.tetikasa_depense_paiements_effectifs p on p.id=i.id_paiement where i.id_reservation=r.id),0) as actif
 from public.tetikasa_depense_reservation r;

-- Deferred checks see the complete operation (payment + funding + history).
create function public.tetikasa_finance_coherence() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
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
  if coalesce((select sum(f.capacite) from public.tetikasa_fonds_affectations f where f.racine=v_source.racine),0)>v_source.montant then raise exception 'FIN_SOURCE_OVERALLOCATED' using errcode='23514'; end if;
 end loop;
 for v_lot in select f.* from public.tetikasa_fonds_affectations f where f.perimetre=v_perimetre and f.devise=v_devise loop
  if coalesce((select sum(r.actif+r.consomme) from public.tetikasa_reservations_soldes r where r.id_affectation=v_lot.id),0)>v_lot.capacite then raise exception 'FIN_ALLOCATED_FUNDS_CONSUMED' using errcode='23514'; end if;
 end loop;
 if exists(select 1 from public.tetikasa_depense_reservation r join public.tetikasa_depense q on q.id=r.id_depense left join public.tetikasa_fonds_affectations f on f.id=r.id_affectation where f.id is null or (q.id_projet,q.perimetre,q.devise) is distinct from (f.id_projet,f.perimetre,f.devise) or (f.id_ligne_budget is not null and f.id_ligne_budget is distinct from q.id_ligne_budget) or (f.id_ressource is not null and f.id_ressource is distinct from q.id_ressource)) then raise exception 'FIN_WRONG_FUNDING_TARGET' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_depense q where coalesce((select sum(r.montant-r.libere) from public.tetikasa_depense_reservation r where r.id_depense=q.id),0)>q.montant) then raise exception 'FIN_AUTHORIZATION_EXCEEDED' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_reservations_soldes r where r.actif<0) then raise exception 'FIN_RESERVATION_EXCEEDED' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_depense_paiements_effectifs p where p.montant<>coalesce((select sum(i.montant) from public.tetikasa_depense_imputation i where i.id_paiement=p.id),0)) then raise exception 'FIN_PAYMENT_FUNDING_MISMATCH' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_depense_imputation i join public.tetikasa_depense_paiement p on p.id=i.id_paiement join public.tetikasa_depense_reservation r on r.id=i.id_reservation where p.id_depense<>r.id_depense) then raise exception 'FIN_WRONG_RESERVATION' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_depense_paiements_effectifs e join public.tetikasa_depense_paiement p on p.id=e.id group by p.mode,p.id_compte_paiement,upper(regexp_replace(p.reference_externe,'[[:space:]]','','g')) having count(*)>1) then raise exception 'FIN_DUPLICATE_PAYMENT_REFERENCE' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_finance_receptions s where s.id_paiement_origine is not null group by s.id_paiement_origine having sum(s.montant)>coalesce((select p.montant from public.tetikasa_depense_paiements_effectifs p where p.racine=s.id_paiement_origine),0)) then raise exception 'FIN_RETURN_EXCEEDED' using errcode='23514'; end if;
 if exists(select 1 from public.tetikasa_depense_paiements_effectifs p where coalesce((select sum(j.montant) from public.tetikasa_depense_justification j where j.id_paiement=p.racine and j.statut='VALIDEE'),0)>p.montant) then raise exception 'FIN_JUSTIFICATION_EXCEEDED' using errcode='23514'; end if;
 return null;
end $$;
do $$ declare v_table text; begin
 foreach v_table in array array['tetikasa_participation_reception','tetikasa_participation_affectation','tetikasa_depense_reservation','tetikasa_depense_paiement','tetikasa_depense_imputation','tetikasa_depense_justification'] loop
 execute format('create constraint trigger tetikasa_finance_coherence after insert or update or delete on public.%I deferrable initially deferred for each row execute function public.tetikasa_finance_coherence()',v_table);
 end loop;
end $$;

create function public.tetikasa_depense_integrite() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_depense public.tetikasa_depense; v_parent public.tetikasa_depense_paiement; v_piece public.tetikasa_participation_piece;
begin
 if tg_table_name='tetikasa_depense' then
  if not exists(select 1 from public.tetikasa p_projet where p_projet.id=new.id_projet and p_projet.perimetre_financier=new.perimetre and p_projet.devise=new.devise) then raise exception 'FIN_PROJECT_SCOPE_INVALID'; end if;
  if new.id_ligne_budget is not null and not exists(select 1 from public.tetikasa_ligne_budget b_ligne where b_ligne.id=new.id_ligne_budget and b_ligne.id_tetikasa=new.id_projet) then raise exception 'FIN_NEED_INVALID'; end if;
  if new.id_ressource is not null and not exists(select 1 from public.tetikasa_ressource r_besoin where r_besoin.id=new.id_ressource and r_besoin.id_tetikasa=new.id_projet) then raise exception 'FIN_NEED_INVALID'; end if;
  if new.id_autorisateur is not null and not exists(select 1 from public.compte_membre c_autorisateur where c_autorisateur.id=new.id_autorisateur and c_autorisateur.id_personne=new.personne_autorisateur) then raise exception 'FIN_ACTOR_INVALID'; end if;
  if new.type_depense='AVANCE' and not exists(select 1 from public.tetikasa_responsable r_responsable where r_responsable.id_tetikasa=new.id_projet and r_responsable.id_personne=new.id_beneficiaire) then raise exception 'FIN_ADVANCE_PERSON_REQUIRED'; end if;
  if tg_op='UPDATE' then
   if new.revision<>old.revision+1 then raise exception 'FIN_REVISION_REQUIRED'; end if;
   if old.statut<>'DEMANDEE' and (new.id_projet,new.perimetre,new.devise,new.objet,new.montant,new.beneficiaire,new.id_beneficiaire,new.type_depense,new.date_prevue,new.date_regularisation,new.id_ligne_budget,new.id_ressource,new.designation_achat,new.quantite_achat,new.unite_achat) is distinct from (old.id_projet,old.perimetre,old.devise,old.objet,old.montant,old.beneficiaire,old.id_beneficiaire,old.type_depense,old.date_prevue,old.date_regularisation,old.id_ligne_budget,old.id_ressource,old.designation_achat,old.quantite_achat,old.unite_achat) then raise exception 'FIN_REQUEST_FROZEN'; end if;
  end if;
 elsif tg_table_name='tetikasa_depense_paiement' then
  if tg_op='UPDATE' and old.statut in ('EFFECTUE','VALIDEE') then raise exception 'FIN_PAYMENT_FROZEN'; end if;
  select q.* into v_depense from public.tetikasa_depense q where q.id=new.id_depense;
  select f.* into v_piece from public.tetikasa_participation_piece f where f.id=new.id_piece;
  if v_piece.id_depense is distinct from new.id_depense or v_piece.etat<>'DISPONIBLE' then raise exception 'FIN_PROOF_INVALID'; end if;
  if not exists(select 1 from public.compte_membre c_acteur where c_acteur.id=new.id_auteur and c_acteur.id_personne=new.personne_auteur) then raise exception 'FIN_ACTOR_INVALID'; end if;
  if new.id_corrige is null and (v_depense.statut<>'AUTORISEE' or new.personne_auteur=v_depense.personne_autorisateur) then raise exception 'FIN_SELF_DISBURSEMENT'; end if;
  if new.id_corrige is not null then
   select p.* into v_parent from public.tetikasa_depense_paiement p where p.id=new.id_corrige;
   if v_parent.id_depense is distinct from new.id_depense or v_parent.statut not in ('EFFECTUE','VALIDEE') then raise exception 'FIN_CORRECTION_INVALID'; end if;
  end if;
  if new.statut='VALIDEE' and exists(select 1 from public.tetikasa_depense_paiement p_initial where p_initial.id=public.tetikasa_paiement_racine(new.id_corrige) and p_initial.personne_auteur=new.personne_validateur) then raise exception 'FIN_SELF_VALIDATION'; end if;
  if new.statut='VALIDEE' and not exists(select 1 from public.compte_membre c_validateur where c_validateur.id=new.id_validateur and c_validateur.id_personne=new.personne_validateur) then raise exception 'FIN_ACTOR_INVALID'; end if;
  if new.mode='MVOLA' and not exists(select 1 from public.tetikasa_compte_reception c_mobile where c_mobile.id=new.id_compte_paiement and c_mobile.actif and c_mobile.perimetre=v_depense.perimetre) then raise exception 'FIN_MVOLA_UNAVAILABLE'; end if;
 elsif tg_table_name='tetikasa_depense_justification' then
  if tg_op='UPDATE' and old.statut='VALIDEE' then raise exception 'FIN_JUSTIFICATION_FROZEN'; end if;
  select p.* into v_parent from public.tetikasa_depense_paiement p where p.id=new.id_paiement;
  select f.* into v_piece from public.tetikasa_participation_piece f where f.id=new.id_piece;
  if v_parent.id_corrige is not null or v_piece.id_depense is distinct from v_parent.id_depense or v_piece.etat<>'DISPONIBLE' then raise exception 'FIN_PROOF_INVALID'; end if;
  if new.statut='VALIDEE' and exists(select 1 from public.compte_membre c_validateur join public.tetikasa_depense_paiements_effectifs p_effectif on p_effectif.racine=new.id_paiement where c_validateur.id=new.id_validateur and c_validateur.id_personne in (v_parent.personne_auteur,p_effectif.personne_auteur)) then raise exception 'FIN_SELF_VALIDATION'; end if;
 end if;
 return new;
end $$;
create trigger tetikasa_depense_integrite before insert or update on public.tetikasa_depense for each row execute function public.tetikasa_depense_integrite();
create trigger tetikasa_paiement_integrite before insert or update on public.tetikasa_depense_paiement for each row execute function public.tetikasa_depense_integrite();
create trigger tetikasa_justification_integrite before insert or update on public.tetikasa_depense_justification for each row execute function public.tetikasa_depense_integrite();

-- The SQL39 function is replaced below with the same security attributes/ACL.
-- Additional branch: unassigned money and partial assignments, never new cash.
create or replace function public.tetikasa_participation_integrite() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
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
end $$;

-- Financial scope/currency cannot move recorded money to another perimeter.
create function public.tetikasa_caisse_projet_integrite() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $function$
begin
 if (new.perimetre_financier,new.devise) is distinct from (old.perimetre_financier,old.devise) and
 (exists(select 1 from public.tetikasa_participation_reception r_recue join public.tetikasa_participation d_dossier on d_dossier.id=r_recue.id_participation where d_dossier.id_projet=old.id)
 or exists(select 1 from public.tetikasa_participation_affectation f_affectation where f_affectation.id_projet=old.id)
 or exists(select 1 from public.tetikasa_depense q_demande where q_demande.id_projet=old.id)) then raise exception 'FIN_PROJECT_SCOPE_FROZEN'; end if;
 return new;
end; $function$;
create trigger tetikasa_caisse_projet_integrite before update of perimetre_financier,devise on public.tetikasa for each row execute function public.tetikasa_caisse_projet_integrite();

do $block$ declare v_objet text; begin
 foreach v_objet in array array['tetikasa_caisse_verrou','tetikasa_depense','tetikasa_depense_reservation','tetikasa_depense_paiement','tetikasa_depense_imputation','tetikasa_depense_justification','tetikasa_finance_anomalie'] loop
 execute format('alter table public.%I enable row level security',v_objet);
 execute format('revoke all on public.%I from public,anon,authenticated',v_objet);
 end loop;
 foreach v_objet in array array['tetikasa_finance_receptions','tetikasa_fonds_affectations','tetikasa_depense_paiements_effectifs','tetikasa_reservations_soldes'] loop
 execute format('revoke all on public.%I from public,anon,authenticated',v_objet);
 end loop;
end; $block$;
revoke all on function public.tetikasa_reception_racine(uuid),public.tetikasa_paiement_racine(uuid),public.tetikasa_finance_coherence(),public.tetikasa_depense_integrite(),public.tetikasa_caisse_projet_integrite() from public,anon,authenticated;
-- Existing function owner/ACL and private bucket/policy remain unchanged.
commit;
