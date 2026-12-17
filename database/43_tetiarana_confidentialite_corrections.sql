-- GEN-DEC-026..030. PREPARATION ONLY: owner applies manually after SQL34/35.
-- No historical relationship, identity, association or permission is rewritten.
BEGIN;
SET LOCAL search_path TO public, pg_temp;
CREATE TABLE tetiarana_confidentialite (
 personne_id uuid PRIMARY KEY REFERENCES personne(id) ON DELETE RESTRICT,
 identite_visible boolean NOT NULL DEFAULT true,
 relations_visibles boolean NOT NULL DEFAULT true,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tetiarana_confidentialite_historique (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 personne_id uuid NOT NULL REFERENCES personne(id) ON DELETE RESTRICT,
 acteur_id uuid NOT NULL REFERENCES compte_membre(id) ON DELETE RESTRICT,
 avant jsonb NOT NULL, apres jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tetiarana_correction (
 id uuid PRIMARY KEY,
 demandeur_id uuid NOT NULL REFERENCES compte_membre(id) ON DELETE RESTRICT,
 personne_id uuid NOT NULL REFERENCES personne(id) ON DELETE RESTRICT,
 nature varchar(24) NOT NULL CHECK(nature IN ('IDENTITE','AJOUT_FILIATION','RETRAIT_FILIATION','INFORMATION')),
 proposition jsonb NOT NULL CHECK(jsonb_typeof(proposition)='object'),
 avant jsonb NOT NULL,
 motif text NOT NULL CHECK(length(motif) BETWEEN 1 AND 4000),
 statut varchar(24) NOT NULL DEFAULT 'EN_ATTENTE' CHECK(statut IN ('EN_ATTENTE','COMPLEMENT_DEMANDE','ACCEPTEE','REFUSEE')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tetiarana_correction_traitement ON tetiarana_correction(statut,created_at DESC,id);
CREATE INDEX tetiarana_correction_demandeur ON tetiarana_correction(demandeur_id,created_at DESC,id);
CREATE TABLE tetiarana_correction_evenement (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 correction_id uuid NOT NULL REFERENCES tetiarana_correction(id) ON DELETE RESTRICT,
 acteur_id uuid NOT NULL REFERENCES compte_membre(id) ON DELETE RESTRICT,
 action varchar(32) NOT NULL,
 avant jsonb, apres jsonb, motif text,
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX tetiarana_correction_evenement_dossier ON tetiarana_correction_evenement(correction_id,id);
CREATE TABLE tetiarana_correction_commande (
 id uuid PRIMARY KEY, acteur_id uuid NOT NULL REFERENCES compte_membre(id) ON DELETE RESTRICT,
 empreinte char(64) NOT NULL, resultat jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tetiarana_correction_piece (
 id uuid PRIMARY KEY, correction_id uuid NOT NULL REFERENCES tetiarana_correction(id) ON DELETE RESTRICT,
 auteur_id uuid NOT NULL REFERENCES compte_membre(id) ON DELETE RESTRICT,
 nom varchar(180) NOT NULL, mime varchar(40) NOT NULL CHECK(mime IN ('image/jpeg','image/png','application/pdf')),
 taille integer NOT NULL CHECK(taille BETWEEN 1 AND 10485760),
 contenu bytea NOT NULL CHECK(octet_length(contenu)=taille),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tetiarana_correction_piece_dossier ON tetiarana_correction_piece(correction_id,created_at,id);
CREATE INDEX tetiarana_confidentialite_historique_personne ON tetiarana_confidentialite_historique(personne_id,id);
-- Bytea uses existing private backend/database channel; no public storage URL/bucket.
CREATE FUNCTION tetiarana_document_immuable() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 RAISE EXCEPTION 'TETIARANA_IMMUABLE';
END $$;
CREATE TRIGGER tetiarana_evenement_immuable BEFORE UPDATE OR DELETE ON tetiarana_correction_evenement FOR EACH ROW EXECUTE FUNCTION tetiarana_document_immuable();
CREATE TRIGGER tetiarana_confidentialite_immuable BEFORE UPDATE OR DELETE ON tetiarana_confidentialite_historique FOR EACH ROW EXECUTE FUNCTION tetiarana_document_immuable();
CREATE TRIGGER tetiarana_piece_immuable BEFORE UPDATE OR DELETE ON tetiarana_correction_piece FOR EACH ROW EXECUTE FUNCTION tetiarana_document_immuable();
CREATE FUNCTION tetiarana_person_visible(target uuid,relations boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
 SELECT target IS NOT NULL AND (
 current_setting('app.tetiarana_admin',true)='true'
 OR target::text=current_setting('app.tetiarana_personne',true)
 OR (coalesce((SELECT c.identite_visible FROM tetiarana_confidentialite c WHERE c.personne_id=target),true)
 AND (NOT relations OR coalesce((SELECT c.relations_visibles FROM tetiarana_confidentialite c WHERE c.personne_id=target),true)))
 )
$$;
ALTER TABLE tetiarana_intention_initialisation DROP CONSTRAINT tetiarana_intention_initialisation_version_commande_check;
ALTER TABLE tetiarana_intention_initialisation ADD CONSTRAINT tetiarana_intention_initialisation_version_commande_check CHECK(version_commande IN (1,2));
ALTER TABLE tetiarana_intention_initialisation ALTER COLUMN version_commande SET DEFAULT 2;
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['tetiarana_confidentialite','tetiarana_confidentialite_historique','tetiarana_correction','tetiarana_correction_evenement','tetiarana_correction_commande','tetiarana_correction_piece'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',tab);
 END LOOP;
END $$;
REVOKE ALL ON SEQUENCE tetiarana_confidentialite_historique_id_seq FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE tetiarana_correction_evenement_id_seq FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION tetiarana_document_immuable() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION tetiarana_person_visible(uuid,boolean) FROM PUBLIC,anon,authenticated;
-- Preserve associations and all historic evidence; only community hierarchy is checked.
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
COMMIT;
