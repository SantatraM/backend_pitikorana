-- TET-004-FIX-001 : correction nominale du déclencheur SQL38.
-- PRÉPARÉE UNIQUEMENT. Application manuelle par le propriétaire sur TEST confirmé.
-- Prérequis : SQL38 déjà appliquée. Ne rejouer ni SQL36, ni SQL37, ni SQL38.
-- CREATE OR REPLACE conserve l'identité, le propriétaire et les ACL de la fonction.
-- Aucun changement de déclencheur, de données, de RLS ou de variable_conflict.
begin;

do $$ begin
 if to_regprocedure('public.tetikasa_participation_integrite()') is null then
  raise exception 'SQL39_REQUIRES_SQL38';
 end if;
end $$;

create or replace function public.tetikasa_participation_integrite()
returns trigger
language plpgsql
security invoker
set search_path=public,pg_temp
as $$
declare v_participation public.tetikasa_participation; v_tonona public.tonona; v_reception_parent public.tetikasa_participation_reception;
begin
 if tg_table_name='tetikasa_participation' then
  v_participation:=new;
  if tg_op='UPDATE' and exists(select 1 from public.tetikasa_participation_reception where id_participation=old.id) and
   (new.id_projet,new.id_contributeur,new.donateur_externe,new.nature,new.devise,new.id_tonona,new.id_ressource,new.id_ligne_budget) is distinct from
   (old.id_projet,old.id_contributeur,old.donateur_externe,old.nature,old.devise,old.id_tonona,old.id_ressource,old.id_ligne_budget) then raise exception 'PART_DECLARATION_FROZEN'; end if;
  if v_participation.id_ressource is not null and not exists(select 1 from public.tetikasa_ressource where id=v_participation.id_ressource and id_tetikasa=v_participation.id_projet) then raise exception 'PART_NEED_INVALID'; end if;
  if v_participation.id_ligne_budget is not null and not exists(select 1 from public.tetikasa_ligne_budget where id=v_participation.id_ligne_budget and id_tetikasa=v_participation.id_projet) then raise exception 'PART_NEED_INVALID'; end if;
  if v_participation.id_tonona is not null then
   select * into v_tonona from public.tonona where id=v_participation.id_tonona;
   if not found or v_tonona.id_tetikasa<>v_participation.id_projet or v_tonona.id_personne is distinct from v_participation.id_contributeur or v_tonona.nature<>v_participation.nature or
    (v_tonona.unite is not null and v_tonona.unite is distinct from v_participation.unite) or (v_tonona.id_ressource is not null and v_tonona.id_ressource is distinct from v_participation.id_ressource) or (v_tonona.id_ligne_budget is not null and v_tonona.id_ligne_budget is distinct from v_participation.id_ligne_budget) then raise exception 'PART_TONONA_INVALID'; end if;
  end if;
 elsif tg_table_name='tetikasa_participation_reception' then
  if tg_op='UPDATE' and old.statut='VALIDEE' then raise exception 'PART_RECEIPT_FROZEN'; end if;
  select * into v_participation from public.tetikasa_participation where id=new.id_participation;
  if not exists(select 1 from public.compte_membre where id=new.id_compte_confirmateur and id_personne=new.id_confirmateur) or
    (new.id_validateur is not null and not exists(select 1 from public.compte_membre where id=new.id_compte_validateur and id_personne=new.id_validateur)) then raise exception 'PART_ACTOR_INVALID'; end if;
  if (v_participation.nature='LELA_VOLA') is distinct from (new.montant is not null) then raise exception 'PART_NATURE_INVALID'; end if;
  if new.id_corrigee is not null then
   select * into v_reception_parent from public.tetikasa_participation_reception where id=new.id_corrigee;
   if not found or v_reception_parent.statut<>'VALIDEE' or v_reception_parent.id_participation<>new.id_participation or
    (new.mode,new.id_compte_reception,new.reference_externe) is distinct from (v_reception_parent.mode,v_reception_parent.id_compte_reception,v_reception_parent.reference_externe) then raise exception 'PART_CORRECTION_INVALID'; end if;
  end if;
  if new.mode='MVOLA' and (new.id_compte_reception is null or not exists(select 1 from public.tetikasa_compte_reception c_reception join public.tetikasa p_tetikasa on p_tetikasa.id=v_participation.id_projet where c_reception.id=new.id_compte_reception and c_reception.actif and c_reception.perimetre=p_tetikasa.perimetre_financier)) then raise exception 'PART_DESTINATION_INVALID'; end if;
 elsif tg_table_name='tetikasa_participation_affectation' then
  select * into v_reception_parent from public.tetikasa_participation_reception where id=new.id_reception;
  select * into v_participation from public.tetikasa_participation where id=v_reception_parent.id_participation;
  if v_reception_parent.statut<>'VALIDEE' or v_participation.id_projet<>new.id_projet or (v_participation.id_ressource,v_participation.id_ligne_budget) is distinct from (new.id_ressource,new.id_ligne_budget) or
   (v_reception_parent.montant,v_reception_parent.quantite,v_reception_parent.unite,v_reception_parent.valeur_non_monetaire) is distinct from (new.montant,new.quantite,new.unite,new.valeur_non_monetaire) then raise exception 'PART_ASSIGNMENT_INVALID'; end if;
 end if;
 return new;
end $$;

commit;
