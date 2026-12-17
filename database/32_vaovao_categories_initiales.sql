-- VAO-DATA-003 — Six catégories initiales et libellés FR/MG validés pour VAOVAO.
-- Dépendances : SQL 28 et une ligne par langue fr et mg dans public.langue.
-- Application manuelle par le coordinateur sur la cible confirmée.

begin;
set local search_path = pg_catalog, public;

do $vaovao$
declare
    langue_fr uuid;
    langue_mg uuid;
    categorie record;
    categorie_id uuid;
begin
    begin
        select l.id into strict langue_fr
        from public.langue l where lower(l.code) = 'fr';

        select l.id into strict langue_mg
        from public.langue l where lower(l.code) = 'mg';
    exception
        when no_data_found then
            raise exception 'VAOVAO : les langues fr et mg doivent exister avant le peuplement.';
        when too_many_rows then
            raise exception 'VAOVAO : les codes de langue fr et mg doivent chacun identifier une seule ligne.';
    end;

    for categorie in
        select * from (values
            (1, 'FIANGONANA',       'Église',       'Fiangonana'),
            (2, 'HETSIKA',          'Événements',  'Hetsika'),
            (3, 'TETIKASA',         'Projets',     'Tetik’asa'),
            (4, 'FAMPAHAFANTARANA', 'Informations','Fampahafantarana'),
            (5, 'FANOMPOANA',       'Culte',       'Fanompoana'),
            (6, 'FIANARANA',        'Formation',   'Fianarana')
        ) as source(ordre, code, libelle_fr, libelle_mg)
        order by source.ordre
    loop
        insert into public.vaovao_categorie (code, ordre, actif)
        values (categorie.code, categorie.ordre, true)
        on conflict (code) do nothing;

        select c.id into strict categorie_id
        from public.vaovao_categorie c where c.code = categorie.code;

        insert into public.vaovao_categorie_traduction (id_categorie, id_langue, libelle)
        values (categorie_id, langue_fr, categorie.libelle_fr),
               (categorie_id, langue_mg, categorie.libelle_mg)
        on conflict (id_categorie, id_langue) do nothing;
    end loop;
end;
$vaovao$;

commit;

-- Contrôle manuel après exécution. Attendu sur un référentiel neuf :
-- 6 lignes, 2 traductions FR/MG par ligne et 12 traductions au total.
-- Les données préexistantes peuvent conserver un ordre ou un libellé différent.
--
-- select c.code, c.ordre, c.actif,
--        max(t.libelle) filter (where lower(l.code) = 'fr') as fr,
--        max(t.libelle) filter (where lower(l.code) = 'mg') as mg,
--        count(t.id) filter (where lower(l.code) in ('fr', 'mg')) as traductions_fr_mg,
--        sum(count(t.id) filter (where lower(l.code) in ('fr', 'mg'))) over () as total_fr_mg
-- from public.vaovao_categorie c
-- left join public.vaovao_categorie_traduction t on t.id_categorie = c.id
-- left join public.langue l on l.id = t.id_langue
-- where c.code in ('FIANGONANA', 'HETSIKA', 'TETIKASA',
--                  'FAMPAHAFANTARANA', 'FANOMPOANA', 'FIANARANA')
-- group by c.id, c.code, c.ordre, c.actif
-- order by c.ordre, c.code;
