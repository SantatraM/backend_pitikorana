-- VAO-TEST-003B-1 — Bucket prive VAOVAO, application manuelle uniquement.
-- Prerequis : Supabase Storage installe ; role SQL de migration habilite.
-- Creation SQL des buckets documentee par Supabase :
-- https://supabase.com/docs/guides/storage/buckets/creating-buckets
-- Aucun objet, role, fonction, grant ou policy n'est cree/modifie ici.

begin;
set local search_path = pg_catalog, public;

do $vaovao_storage$
declare
    bucket record;
    configuration jsonb;
    mimes_attendus constant text[] := array[
        'application/pdf', 'image/jpeg', 'image/png', 'image/webp'
    ];
begin
    if to_regclass('storage.buckets') is null
        or to_regclass('storage.objects') is null then
        raise exception 'VAOVAO_STORAGE_SCHEMA_ABSENT'
            using errcode = '23514',
                  hint = 'Installer Supabase Storage avant cette migration.';
    end if;

    if exists (
        select 1
        from (values
            ('id', 'text'), ('name', 'text'), ('public', 'bool'),
            ('file_size_limit', 'int8'), ('allowed_mime_types', '_text')
        ) as attendu(nom, type_interne)
        where not exists (
            select 1 from pg_attribute a
            join pg_type t on t.oid = a.atttypid
            where a.attrelid = 'storage.buckets'::regclass
                and a.attname = attendu.nom and not a.attisdropped
                and a.attnum > 0 and t.typname = attendu.type_interne
        )
    ) then
        raise exception 'VAOVAO_STORAGE_SCHEMA_INCOMPATIBLE'
            using errcode = '23514',
                  hint = 'Verifier les colonnes de storage.buckets sans modifier le schema gere par Supabase.';
    end if;

    if exists (
        select 1 from pg_class c
        where c.oid in ('storage.buckets'::regclass, 'storage.objects'::regclass)
            and not c.relrowsecurity
    ) then
        raise exception 'VAOVAO_STORAGE_RLS_REQUISE' using errcode = '23514';
    end if;

    if (select count(*) from pg_roles where rolname in ('anon', 'authenticated')) <> 2
        or exists (
            select 1 from pg_roles
            where rolname in ('anon', 'authenticated') and (rolsuper or rolbypassrls)
        ) then
        raise exception 'VAOVAO_STORAGE_ROLES_CLIENTS_INCOMPATIBLES' using errcode = '23514';
    end if;

    -- Aucun acces client direct n'est necessaire : le serveur utilise sa cle
    -- privilegiee apres controle des droits applicatifs. Une policy permissive
    -- existante pourrait couvrir le nouveau bucket. Ne pas la modifier ni tenter
    -- d'interpreter son expression automatiquement : arreter pour revue ciblee.
    -- Ce controle peut aussi bloquer une policy limitee a un autre bucket.
    if exists (
        select 1 from pg_policy p
        where p.polrelid in ('storage.buckets'::regclass, 'storage.objects'::regclass)
            and p.polpermissive
            and (
                0::oid = any(p.polroles)
                or exists (
                    select 1 from pg_roles r
                    where r.oid = any(p.polroles)
                        and (pg_has_role('anon', r.rolname, 'MEMBER')
                            or pg_has_role('authenticated', r.rolname, 'MEMBER'))
                )
            )
    ) then
        raise exception 'VAOVAO_STORAGE_POLICIES_CLIENTS_A_REVOIR'
            using errcode = '23514',
                  hint = 'Faire examiner les policies Storage par le coordinateur ; aucune policy existante n''est modifiee.';
    end if;

    if exists (
        select 1 from storage.buckets
        where name = 'vaovao_medias' and id <> 'vaovao_medias'
    ) then
        raise exception 'VAOVAO_STORAGE_NOM_DEJA_UTILISE' using errcode = '23514';
    end if;

    -- Limite globale de 10 Mo decimaux pour autoriser les PDF. Le backend
    -- conserve la limite image de 5 000 000 octets, le controle des signatures,
    -- le traitement WebP, le quota de dix fichiers et les autorisations.
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('vaovao_medias', 'vaovao_medias', false, 10000000, mimes_attendus)
    on conflict (id) do nothing;

    select b.* into strict bucket
    from storage.buckets b where b.id = 'vaovao_medias'
    for update;

    -- Ne pas ecraser un bucket existant, y compris son horodatage.
    -- L'ordre des MIME est indifferent ; NULL, doublons et formats supplementaires
    -- sont incompatibles avec la liste exacte attendue.
    if bucket.name is distinct from 'vaovao_medias'
        or bucket.public is distinct from false
        or bucket.file_size_limit is distinct from 10000000::bigint
        or array(select mime from unnest(bucket.allowed_mime_types) as t(mime) order by mime)
            is distinct from mimes_attendus then
        raise exception 'VAOVAO_STORAGE_BUCKET_CONFIGURATION_INCOMPATIBLE'
            using errcode = '23514',
                  hint = 'Attendu : id/name vaovao_medias, prive, 10000000 octets, JPEG/PNG/WebP/PDF uniquement. Aucune correction automatique.';
    end if;

    -- Compatibilite avec les versions Storage recentes sans imposer ces
    -- colonnes aux versions anciennes. Aucun cycle de suppression programmee.
    configuration := to_jsonb(bucket);
    if coalesce(configuration ->> 'type', 'STANDARD') <> 'STANDARD'
        or coalesce(configuration ->> 'versioning_status', 'DISABLED') <> 'DISABLED'
        or coalesce(configuration -> 'lifecycle_configuration', 'null'::jsonb) <> 'null'::jsonb
        or coalesce(configuration -> 'lifecycle_configuration_generation', 'null'::jsonb) <> 'null'::jsonb then
        raise exception 'VAOVAO_STORAGE_BUCKET_CYCLE_INCOMPATIBLE'
            using errcode = '23514',
                  hint = 'Le bucket doit etre STANDARD, sans versioning ni regle de cycle de vie. Aucune modification automatique.';
    end if;
end;
$vaovao_storage$;

commit;
