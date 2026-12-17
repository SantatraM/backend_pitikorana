-- GEN-009R / SQL44. PREPARATION UNIQUEMENT. Application manuelle TEST après revue/sauvegarde.
-- Source : constat réel GEN-009A du 16/12/2026. Ne pas rejouer SQL43.
-- Les empreintes ci-dessous sont POST-SQL43 : aucune comparaison antérieure à SQL43 prétendue.
-- Si une précondition échoue : ROLLBACK, examiner le nouvel état, ne pas ignorer la garde.
BEGIN;
SET LOCAL search_path TO public,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SELECT pg_advisory_xact_lock(741044,1);
LOCK TABLE personne,element,type_element,relation_personne,tetiarana_association,tetiarana_justification,
 tetiarana_relation_generee,tetiarana_confidentialite,tetiarana_correction,tetiarana_correction_evenement,
 tetiarana_correction_commande,tetiarana_correction_piece IN SHARE MODE;
DO $preconditions$
DECLARE observed text[]; definition text; name text;
BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' THEN RAISE EXCEPTION 'SQL44_MANUAL_OWNER_CONTEXT_REQUIRED'; END IF;
 IF to_regclass('public.tetiarana_confidentialite_historique') IS NOT NULL THEN RAISE EXCEPTION 'SQL44_STOP_EXISTING_AUDIT_TABLE: already applied or divergent, inspect definitions'; END IF;
 FOREACH name IN ARRAY ARRAY['tetiarana_correction_evenement_dossier','tetiarana_correction_piece_dossier','tetiarana_confidentialite_historique_personne'] LOOP
  IF to_regclass('public.'||name) IS NOT NULL THEN RAISE EXCEPTION 'SQL44_STOP_EXISTING_INDEX: %',name; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('tetiarana_correction_evenement') AND is_identity='YES' AND identity_generation IS DISTINCT FROM 'ALWAYS') THEN RAISE EXCEPTION 'SQL44_IDENTITY_DIVERGENT'; END IF;
 IF EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='tetiarana_confidentialite_immuable' AND NOT tgisinternal) THEN RAISE EXCEPTION 'SQL44_STOP_EXISTING_TRIGGER'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('tetiarana_confidentialite','tetiarana_correction','tetiarana_correction_evenement','tetiarana_correction_commande','tetiarana_correction_piece') AND (NOT c.relrowsecurity OR pg_get_userbyid(c.relowner)<>'postgres' OR has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))) THEN RAISE EXCEPTION 'SQL44_EXISTING_PERMISSIONS_DIVERGENT'; END IF;
  SELECT array_agg(column_name||':'||data_type||':'||is_nullable||':'||coalesce(column_default,'')||':'||is_identity ORDER BY ordinal_position) INTO observed FROM information_schema.columns WHERE table_schema='public' AND table_name='tetiarana_confidentialite';
  IF observed IS DISTINCT FROM ARRAY['personne_id:uuid:NO::NO','identite_visible:boolean:NO:true:NO','relations_visibles:boolean:NO:true:NO','revision:integer:NO:1:NO','updated_at:timestamp with time zone:NO:now():NO']::text[] THEN RAISE EXCEPTION 'SQL44_SCHEMA_DIVERGENT: tetiarana_confidentialite'; END IF;
  SELECT array_agg(column_name||':'||data_type||':'||is_nullable||':'||coalesce(column_default,'')||':'||is_identity ORDER BY ordinal_position) INTO observed FROM information_schema.columns WHERE table_schema='public' AND table_name='tetiarana_correction';
  IF observed IS DISTINCT FROM ARRAY['id:uuid:NO::NO','demandeur_id:uuid:NO::NO','personne_id:uuid:NO::NO','nature:character varying:NO::NO','proposition:jsonb:NO::NO','avant:jsonb:NO::NO','motif:text:NO::NO','statut:character varying:NO:''EN_ATTENTE''::character varying:NO','revision:integer:NO:1:NO','created_at:timestamp with time zone:NO:now():NO','updated_at:timestamp with time zone:NO:now():NO']::text[] THEN RAISE EXCEPTION 'SQL44_SCHEMA_DIVERGENT: tetiarana_correction'; END IF;
  SELECT array_agg(column_name||':'||data_type||':'||is_nullable||':'||coalesce(column_default,'')||':'||is_identity ORDER BY ordinal_position) INTO observed FROM information_schema.columns WHERE table_schema='public' AND table_name='tetiarana_correction_commande';
  IF observed IS DISTINCT FROM ARRAY['id:uuid:NO::NO','acteur_id:uuid:NO::NO','empreinte:character:NO::NO','resultat:jsonb:NO::NO','created_at:timestamp with time zone:NO:now():NO']::text[] THEN RAISE EXCEPTION 'SQL44_SCHEMA_DIVERGENT: tetiarana_correction_commande'; END IF;
  SELECT array_agg(column_name||':'||data_type||':'||is_nullable||':'||coalesce(column_default,'')||':'||is_identity ORDER BY ordinal_position) INTO observed FROM information_schema.columns WHERE table_schema='public' AND table_name='tetiarana_correction_evenement';
  IF observed IS DISTINCT FROM ARRAY['id:bigint:NO::YES','correction_id:uuid:NO::NO','acteur_id:uuid:NO::NO','action:character varying:NO::NO','avant:jsonb:YES::NO','apres:jsonb:YES::NO','motif:text:YES::NO','created_at:timestamp with time zone:NO:now():NO','lu_at:timestamp with time zone:YES::NO']::text[] THEN RAISE EXCEPTION 'SQL44_SCHEMA_DIVERGENT: tetiarana_correction_evenement'; END IF;
  SELECT array_agg(column_name||':'||data_type||':'||is_nullable||':'||coalesce(column_default,'')||':'||is_identity ORDER BY ordinal_position) INTO observed FROM information_schema.columns WHERE table_schema='public' AND table_name='tetiarana_correction_piece';
  IF observed IS DISTINCT FROM ARRAY['id:uuid:NO::NO','correction_id:uuid:NO::NO','auteur_id:uuid:NO::NO','nom:character varying:NO::NO','mime:character varying:NO::NO','taille:integer:NO::NO','contenu:bytea:NO::NO','created_at:timestamp with time zone:NO:now():NO']::text[] THEN RAISE EXCEPTION 'SQL44_SCHEMA_DIVERGENT: tetiarana_correction_piece'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_confidentialite'::regclass AND k.conname='tetiarana_confidentialite_personne_id_fkey' AND k.convalidated;
  IF definition IS DISTINCT FROM 'FOREIGN KEY (personne_id) REFERENCES personne(id) ON DELETE RESTRICT' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_confidentialite_personne_id_fkey'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_confidentialite'::regclass AND k.conname='tetiarana_confidentialite_pkey' AND k.convalidated;
  IF definition IS DISTINCT FROM 'PRIMARY KEY (personne_id)' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_confidentialite_pkey'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_confidentialite'::regclass AND k.conname='tetiarana_confidentialite_revision_check' AND k.convalidated;
  IF definition IS DISTINCT FROM 'CHECK ((revision > 0))' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_confidentialite_revision_check'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction'::regclass AND k.conname='tetiarana_correction_demandeur_id_fkey' AND k.convalidated;
  IF definition IS DISTINCT FROM 'FOREIGN KEY (demandeur_id) REFERENCES compte_membre(id) ON DELETE RESTRICT' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_demandeur_id_fkey'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction'::regclass AND k.conname='tetiarana_correction_motif_check' AND k.convalidated;
  IF definition IS DISTINCT FROM 'CHECK (((length(motif) >= 1) AND (length(motif) <= 4000)))' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_motif_check'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction'::regclass AND k.conname='tetiarana_correction_nature_check' AND k.convalidated;
  IF definition IS DISTINCT FROM 'CHECK (((nature)::text = ANY ((ARRAY[''IDENTITE''::character varying, ''AJOUT_FILIATION''::character varying, ''RETRAIT_FILIATION''::character varying, ''INFORMATION''::character varying])::text[])))' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_nature_check'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction'::regclass AND k.conname='tetiarana_correction_personne_id_fkey' AND k.convalidated;
  IF definition IS DISTINCT FROM 'FOREIGN KEY (personne_id) REFERENCES personne(id) ON DELETE RESTRICT' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_personne_id_fkey'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction'::regclass AND k.conname='tetiarana_correction_pkey' AND k.convalidated;
  IF definition IS DISTINCT FROM 'PRIMARY KEY (id)' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_pkey'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction'::regclass AND k.conname='tetiarana_correction_proposition_check' AND k.convalidated;
  IF definition IS DISTINCT FROM 'CHECK ((jsonb_typeof(proposition) = ''object''::text))' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_proposition_check'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction'::regclass AND k.conname='tetiarana_correction_revision_check' AND k.convalidated;
  IF definition IS DISTINCT FROM 'CHECK ((revision > 0))' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_revision_check'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction'::regclass AND k.conname='tetiarana_correction_statut_check' AND k.convalidated;
  IF definition IS DISTINCT FROM 'CHECK (((statut)::text = ANY ((ARRAY[''EN_ATTENTE''::character varying, ''COMPLEMENT_DEMANDE''::character varying, ''ACCEPTEE''::character varying, ''REFUSEE''::character varying])::text[])))' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_statut_check'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction_commande'::regclass AND k.conname='tetiarana_correction_commande_acteur_id_fkey' AND k.convalidated;
  IF definition IS DISTINCT FROM 'FOREIGN KEY (acteur_id) REFERENCES compte_membre(id) ON DELETE RESTRICT' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_commande_acteur_id_fkey'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction_commande'::regclass AND k.conname='tetiarana_correction_commande_pkey' AND k.convalidated;
  IF definition IS DISTINCT FROM 'PRIMARY KEY (id)' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_commande_pkey'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction_evenement'::regclass AND k.conname='tetiarana_correction_evenement_acteur_id_fkey' AND k.convalidated;
  IF definition IS DISTINCT FROM 'FOREIGN KEY (acteur_id) REFERENCES compte_membre(id) ON DELETE RESTRICT' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_evenement_acteur_id_fkey'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction_evenement'::regclass AND k.conname='tetiarana_correction_evenement_correction_id_fkey' AND k.convalidated;
  IF definition IS DISTINCT FROM 'FOREIGN KEY (correction_id) REFERENCES tetiarana_correction(id) ON DELETE RESTRICT' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_evenement_correction_id_fkey'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction_evenement'::regclass AND k.conname='tetiarana_correction_evenement_pkey' AND k.convalidated;
  IF definition IS DISTINCT FROM 'PRIMARY KEY (id)' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_evenement_pkey'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction_piece'::regclass AND k.conname='tetiarana_correction_piece_auteur_id_fkey' AND k.convalidated;
  IF definition IS DISTINCT FROM 'FOREIGN KEY (auteur_id) REFERENCES compte_membre(id) ON DELETE RESTRICT' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_piece_auteur_id_fkey'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction_piece'::regclass AND k.conname='tetiarana_correction_piece_check' AND k.convalidated;
  IF definition IS DISTINCT FROM 'CHECK ((octet_length(contenu) = taille))' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_piece_check'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction_piece'::regclass AND k.conname='tetiarana_correction_piece_correction_id_fkey' AND k.convalidated;
  IF definition IS DISTINCT FROM 'FOREIGN KEY (correction_id) REFERENCES tetiarana_correction(id) ON DELETE RESTRICT' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_piece_correction_id_fkey'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction_piece'::regclass AND k.conname='tetiarana_correction_piece_mime_check' AND k.convalidated;
  IF definition IS DISTINCT FROM 'CHECK (((mime)::text = ANY ((ARRAY[''image/jpeg''::character varying, ''image/png''::character varying, ''application/pdf''::character varying])::text[])))' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_piece_mime_check'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction_piece'::regclass AND k.conname='tetiarana_correction_piece_pkey' AND k.convalidated;
  IF definition IS DISTINCT FROM 'PRIMARY KEY (id)' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_piece_pkey'; END IF;
  SELECT pg_get_constraintdef(k.oid) INTO definition FROM pg_constraint k WHERE k.conrelid='public.tetiarana_correction_piece'::regclass AND k.conname='tetiarana_correction_piece_taille_check' AND k.convalidated;
  IF definition IS DISTINCT FROM 'CHECK (((taille >= 1) AND (taille <= 10485760)))' THEN RAISE EXCEPTION 'SQL44_CONSTRAINT_DIVERGENT: tetiarana_correction_piece_taille_check'; END IF;
  SELECT pg_get_indexdef(i.indexrelid) INTO definition FROM pg_index i WHERE i.indexrelid=to_regclass('public.tetiarana_confidentialite_pkey') AND i.indisvalid AND i.indisready;
  IF definition IS DISTINCT FROM 'CREATE UNIQUE INDEX tetiarana_confidentialite_pkey ON public.tetiarana_confidentialite USING btree (personne_id)' THEN RAISE EXCEPTION 'SQL44_INDEX_DIVERGENT: tetiarana_confidentialite_pkey'; END IF;
  SELECT pg_get_indexdef(i.indexrelid) INTO definition FROM pg_index i WHERE i.indexrelid=to_regclass('public.tetiarana_correction_demandeur') AND i.indisvalid AND i.indisready;
  IF definition IS DISTINCT FROM 'CREATE INDEX tetiarana_correction_demandeur ON public.tetiarana_correction USING btree (demandeur_id, created_at DESC, id)' THEN RAISE EXCEPTION 'SQL44_INDEX_DIVERGENT: tetiarana_correction_demandeur'; END IF;
  SELECT pg_get_indexdef(i.indexrelid) INTO definition FROM pg_index i WHERE i.indexrelid=to_regclass('public.tetiarana_correction_pkey') AND i.indisvalid AND i.indisready;
  IF definition IS DISTINCT FROM 'CREATE UNIQUE INDEX tetiarana_correction_pkey ON public.tetiarana_correction USING btree (id)' THEN RAISE EXCEPTION 'SQL44_INDEX_DIVERGENT: tetiarana_correction_pkey'; END IF;
  SELECT pg_get_indexdef(i.indexrelid) INTO definition FROM pg_index i WHERE i.indexrelid=to_regclass('public.tetiarana_correction_traitement') AND i.indisvalid AND i.indisready;
  IF definition IS DISTINCT FROM 'CREATE INDEX tetiarana_correction_traitement ON public.tetiarana_correction USING btree (statut, created_at DESC, id)' THEN RAISE EXCEPTION 'SQL44_INDEX_DIVERGENT: tetiarana_correction_traitement'; END IF;
  SELECT pg_get_indexdef(i.indexrelid) INTO definition FROM pg_index i WHERE i.indexrelid=to_regclass('public.tetiarana_correction_commande_pkey') AND i.indisvalid AND i.indisready;
  IF definition IS DISTINCT FROM 'CREATE UNIQUE INDEX tetiarana_correction_commande_pkey ON public.tetiarana_correction_commande USING btree (id)' THEN RAISE EXCEPTION 'SQL44_INDEX_DIVERGENT: tetiarana_correction_commande_pkey'; END IF;
  SELECT pg_get_indexdef(i.indexrelid) INTO definition FROM pg_index i WHERE i.indexrelid=to_regclass('public.tetiarana_correction_evenement_pkey') AND i.indisvalid AND i.indisready;
  IF definition IS DISTINCT FROM 'CREATE UNIQUE INDEX tetiarana_correction_evenement_pkey ON public.tetiarana_correction_evenement USING btree (id)' THEN RAISE EXCEPTION 'SQL44_INDEX_DIVERGENT: tetiarana_correction_evenement_pkey'; END IF;
  SELECT pg_get_indexdef(i.indexrelid) INTO definition FROM pg_index i WHERE i.indexrelid=to_regclass('public.tetiarana_correction_piece_pkey') AND i.indisvalid AND i.indisready;
  IF definition IS DISTINCT FROM 'CREATE UNIQUE INDEX tetiarana_correction_piece_pkey ON public.tetiarana_correction_piece USING btree (id)' THEN RAISE EXCEPTION 'SQL44_INDEX_DIVERGENT: tetiarana_correction_piece_pkey'; END IF;
  SELECT md5(replace(p.prosrc,E'\r\n',E'\n')) INTO definition FROM pg_proc p WHERE p.oid=to_regprocedure('public.tetiarana_document_immuable()') AND NOT p.prosecdef AND pg_get_userbyid(p.proowner)='postgres' AND p.proconfig=ARRAY['search_path=public, pg_temp']::text[];
  IF definition IS DISTINCT FROM '750a18ca78996186c8cb10dd14bb7093' THEN RAISE EXCEPTION 'SQL44_FUNCTION_DIVERGENT: tetiarana_document_immuable()'; END IF;
  SELECT md5(replace(p.prosrc,E'\r\n',E'\n')) INTO definition FROM pg_proc p WHERE p.oid=to_regprocedure('public.tetiarana_person_visible(uuid,boolean)') AND NOT p.prosecdef AND pg_get_userbyid(p.proowner)='postgres' AND p.proconfig=ARRAY['search_path=public, pg_temp']::text[];
  IF definition IS DISTINCT FROM '2d7292963b64ae406ce727ef3fd7ee04' THEN RAISE EXCEPTION 'SQL44_FUNCTION_DIVERGENT: tetiarana_person_visible(uuid,boolean)'; END IF;
  SELECT md5(replace(p.prosrc,E'\r\n',E'\n')) INTO definition FROM pg_proc p WHERE p.oid=to_regprocedure('public.tetiarana_proteger_hierarchie()') AND NOT p.prosecdef AND pg_get_userbyid(p.proowner)='postgres' AND p.proconfig=ARRAY['search_path=public, pg_temp']::text[];
  IF definition IS DISTINCT FROM '660fe1e549ca53fd5611f4c245be122b' THEN RAISE EXCEPTION 'SQL44_FUNCTION_DIVERGENT: tetiarana_proteger_hierarchie()'; END IF;
  SELECT pg_get_triggerdef(t.oid) INTO definition FROM pg_trigger t WHERE t.tgname='tetiarana_evenement_immuable' AND t.tgrelid='public.tetiarana_correction_evenement'::regclass AND t.tgenabled='O';
  IF definition IS DISTINCT FROM 'CREATE TRIGGER tetiarana_evenement_immuable BEFORE DELETE ON public.tetiarana_correction_evenement FOR EACH ROW EXECUTE FUNCTION tetiarana_document_immuable()' THEN RAISE EXCEPTION 'SQL44_TRIGGER_DIVERGENT: tetiarana_evenement_immuable'; END IF;
  SELECT pg_get_triggerdef(t.oid) INTO definition FROM pg_trigger t WHERE t.tgname='tetiarana_hierarchie_protegee' AND t.tgrelid='public.element'::regclass AND t.tgenabled='O';
  IF definition IS DISTINCT FROM 'CREATE TRIGGER tetiarana_hierarchie_protegee BEFORE UPDATE OF rattachement_sup, id_type_element ON public.element FOR EACH ROW EXECUTE FUNCTION tetiarana_proteger_hierarchie()' THEN RAISE EXCEPTION 'SQL44_TRIGGER_DIVERGENT: tetiarana_hierarchie_protegee'; END IF;
  SELECT pg_get_triggerdef(t.oid) INTO definition FROM pg_trigger t WHERE t.tgname='tetiarana_piece_immuable' AND t.tgrelid='public.tetiarana_correction_piece'::regclass AND t.tgenabled='O';
  IF definition IS DISTINCT FROM 'CREATE TRIGGER tetiarana_piece_immuable BEFORE DELETE OR UPDATE ON public.tetiarana_correction_piece FOR EACH ROW EXECUTE FUNCTION tetiarana_document_immuable()' THEN RAISE EXCEPTION 'SQL44_TRIGGER_DIVERGENT: tetiarana_piece_immuable'; END IF;
  SELECT md5(coalesce(string_agg(concat_ws('|',r.id,r.id_personne_source,r.id_personne_cible,r.id_type_relation,r.origine),E'\n' ORDER BY r.id),'')) INTO definition FROM relation_personne r;
  IF definition IS DISTINCT FROM 'a502df7903dd471aa0ffe181ee3168cd' THEN RAISE EXCEPTION 'SQL44_RELATIONS_CHANGED_SINCE_GEN009A'; END IF;
  SELECT md5(coalesce(string_agg(to_jsonb(a)::text,E'\n' ORDER BY a.element_id),'')) INTO definition FROM tetiarana_association a;
  IF definition IS DISTINCT FROM '98df4583abbf78b8ca4a062cfa360208' THEN RAISE EXCEPTION 'SQL44_ASSOCIATIONS_CHANGED_SINCE_GEN009A'; END IF;
END $preconditions$;

CREATE TABLE tetiarana_confidentialite_historique (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 personne_id uuid NOT NULL REFERENCES personne(id) ON DELETE RESTRICT,
 acteur_id uuid NOT NULL REFERENCES compte_membre(id) ON DELETE RESTRICT,
 avant jsonb NOT NULL, apres jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tetiarana_correction_evenement_dossier ON tetiarana_correction_evenement(correction_id,id);
CREATE INDEX tetiarana_correction_piece_dossier ON tetiarana_correction_piece(correction_id,created_at,id);
CREATE INDEX tetiarana_confidentialite_historique_personne ON tetiarana_confidentialite_historique(personne_id,id);
ALTER TABLE tetiarana_confidentialite_historique ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE tetiarana_confidentialite_historique FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE tetiarana_confidentialite_historique_id_seq FROM PUBLIC,anon,authenticated;
CREATE TRIGGER tetiarana_confidentialite_immuable BEFORE UPDATE OR DELETE ON tetiarana_confidentialite_historique FOR EACH ROW EXECUTE FUNCTION tetiarana_document_immuable();
DROP TRIGGER tetiarana_evenement_immuable ON tetiarana_correction_evenement;
CREATE TRIGGER tetiarana_evenement_immuable BEFORE UPDATE OR DELETE ON tetiarana_correction_evenement FOR EACH ROW EXECUTE FUNCTION tetiarana_document_immuable();
-- OR REPLACE préserve OID/propriétaire/ACL ; aucune autre fonction remplacée.
CREATE OR REPLACE FUNCTION tetiarana_proteger_hierarchie() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $hierarchie$
DECLARE kind text; parent_kind text; child_kind text;
BEGIN
 SELECT t.code INTO kind FROM type_element t WHERE t.id=NEW.id_type_element;
 IF kind IN ('RAZAMBE','TARANAKA','SAMPANA') THEN
  IF NEW.rattachement_sup=NEW.id THEN RAISE EXCEPTION 'TETIARANA_HIERARCHIE: cycle'; END IF;
  SELECT t.code INTO parent_kind FROM element e JOIN type_element t ON t.id=e.id_type_element WHERE e.id=NEW.rattachement_sup;
  IF (kind='RAZAMBE' AND NEW.rattachement_sup IS NOT NULL)
   OR (kind='TARANAKA' AND parent_kind IS DISTINCT FROM 'RAZAMBE')
   OR (kind='SAMPANA' AND parent_kind IS DISTINCT FROM 'TARANAKA') THEN
   RAISE EXCEPTION 'TETIARANA_HIERARCHIE: classement incompatible';
  END IF;
  FOR child_kind IN SELECT t.code FROM element e JOIN type_element t ON t.id=e.id_type_element WHERE e.rattachement_sup=NEW.id LOOP
   IF NOT ((kind='RAZAMBE' AND child_kind='TARANAKA') OR (kind='TARANAKA' AND child_kind='SAMPANA')) THEN
    RAISE EXCEPTION 'TETIARANA_HIERARCHIE: classement enfant incompatible';
   END IF;
  END LOOP;
 ELSIF EXISTS(SELECT 1 FROM tetiarana_association a WHERE a.element_id=NEW.id) OR EXISTS(SELECT 1 FROM element ch JOIN type_element ct ON ct.id=ch.id_type_element WHERE ch.rattachement_sup=NEW.id AND ct.code IN ('RAZAMBE','TARANAKA','SAMPANA')) THEN
  RAISE EXCEPTION 'TETIARANA_HIERARCHIE: association hors classement';
 END IF;
 RETURN NEW;
END $hierarchie$;
DO $preservation$
DECLARE definition text;
BEGIN
  SELECT md5(coalesce(string_agg(concat_ws('|',r.id,r.id_personne_source,r.id_personne_cible,r.id_type_relation,r.origine),E'\n' ORDER BY r.id),'')) INTO definition FROM relation_personne r;
  IF definition IS DISTINCT FROM 'a502df7903dd471aa0ffe181ee3168cd' THEN RAISE EXCEPTION 'SQL44_RELATIONS_CHANGED_SINCE_GEN009A'; END IF;
  SELECT md5(coalesce(string_agg(to_jsonb(a)::text,E'\n' ORDER BY a.element_id),'')) INTO definition FROM tetiarana_association a;
  IF definition IS DISTINCT FROM '98df4583abbf78b8ca4a062cfa360208' THEN RAISE EXCEPTION 'SQL44_ASSOCIATIONS_CHANGED_SINCE_GEN009A'; END IF;
 IF (SELECT count(*) FROM tetiarana_confidentialite_historique)<>0 THEN RAISE EXCEPTION 'SQL44_UNEXPECTED_AUDIT_DATA'; END IF;
END $preservation$;
-- lu_at est volontairement conservée, sans copie/suppression de données.
COMMIT;
