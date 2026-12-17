-- TET-004-IMP : contrôles manuels en lecture seule, après SQL38 sur TEST confirmé.
-- Ne contient ni migration, ni données fictives, ni secret. Ne pas exécuter en production.
begin read only;
select c.relname,c.relrowsecurity,c.relforcerowsecurity
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and (c.relname like 'tetikasa_participation%' or c.relname in ('tetikasa_habilitation','tetikasa_compte_reception','tetikasa_reception_piece'))
and c.relkind='r' order by c.relname;
select table_name,column_name,data_type,numeric_precision,numeric_scale,is_nullable
from information_schema.columns where table_schema='public'
and (table_name like 'tetikasa_participation%' or table_name in ('tetikasa_habilitation','tetikasa_compte_reception','tetikasa_reception_piece')
or table_name='tonona' and column_name in ('realise_montant','realise_quantite','reliquat_annule','engagement_verrouille','completion_explicitement_confirmee')
or table_name='tetikasa' and column_name='perimetre_financier') order by table_name,ordinal_position;
select conrelid::regclass as objet,conname,pg_get_constraintdef(oid) as definition
from pg_constraint where connamespace='public'::regnamespace and
(conrelid::regclass::text like 'tetikasa_participation%' or conrelid in ('public.tetikasa_habilitation'::regclass,'public.tetikasa_reception_piece'::regclass,'public.tonona'::regclass)) order by objet,conname;
select tablename,indexname,indexdef from pg_indexes where schemaname='public'
and (tablename like 'tetikasa_participation%' or tablename='tetikasa_habilitation') order by tablename,indexname;
select event_object_table,trigger_name,event_manipulation,action_statement from information_schema.triggers
where trigger_schema='public' and (event_object_table like 'tetikasa_participation%' or event_object_table='tonona');
-- Ces lignes doivent indiquer false pour les deux rôles navigateur.
select c.relname,r.role,has_table_privilege(r.role,c.oid,'SELECT,INSERT,UPDATE,DELETE') as acces_direct
from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join (values('anon'),('authenticated')) r(role)
where n.nspname='public' and c.relkind='r' and (c.relname like 'tetikasa_participation%' or c.relname in ('tetikasa_habilitation','tetikasa_compte_reception','tetikasa_reception_piece'));
select id,public,file_size_limit,allowed_mime_types from storage.buckets where id='tetikasa-participations-prive';
select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check from pg_policies
where schemaname='storage' and tablename='objects' and policyname='tetikasa_pieces_privees';
rollback;
