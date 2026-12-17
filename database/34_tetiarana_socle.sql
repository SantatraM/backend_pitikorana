-- GEN-003. STRUCTURE ONLY. Apply MANUALLY after 01..09 and 31, never from app startup.
-- No historical person, association or filiation is initialized here.
BEGIN;
SET LOCAL search_path TO public, pg_temp;

CREATE TABLE tetiarana_operation (
  id uuid PRIMARY KEY,
  acteur_id uuid NOT NULL REFERENCES compte_membre(id) ON DELETE RESTRICT,
  action varchar(40) NOT NULL,
  empreinte char(64) NOT NULL,
  resultat jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tetiarana_association (
  element_id uuid PRIMARY KEY REFERENCES element(id) ON DELETE RESTRICT,
  personne_id uuid NOT NULL UNIQUE REFERENCES personne(id) ON DELETE RESTRICT,
  origine varchar(20) NOT NULL CHECK (origine IN ('CREATION','SELECTION','INITIALISATION')),
  operation_id uuid NOT NULL REFERENCES tetiarana_operation(id) DEFERRABLE INITIALLY DEFERRED,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Ownership of newly inserted AUTO pairs, not ownership of pre-existing relations.
CREATE TABLE tetiarana_relation_generee (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id uuid NOT NULL REFERENCES personne(id) ON DELETE RESTRICT,
  enfant_id uuid NOT NULL REFERENCES personne(id) ON DELETE RESTRICT,
  relation_parent_id uuid REFERENCES relation_personne(id) ON DELETE SET NULL,
  relation_enfant_id uuid REFERENCES relation_personne(id) ON DELETE SET NULL,
  operation_id uuid NOT NULL REFERENCES tetiarana_operation(id) DEFERRABLE INITIALLY DEFERRED,
  CHECK (parent_id <> enfant_id),
  UNIQUE(parent_id, enfant_id)
);
CREATE TABLE tetiarana_justification (
  element_enfant_id uuid PRIMARY KEY REFERENCES element(id) ON DELETE RESTRICT,
  element_parent_id uuid NOT NULL REFERENCES element(id) ON DELETE RESTRICT,
  parent_id uuid NOT NULL REFERENCES personne(id) ON DELETE RESTRICT,
  enfant_id uuid NOT NULL REFERENCES personne(id) ON DELETE RESTRICT,
  CHECK (element_enfant_id <> element_parent_id),
  CHECK (parent_id <> enfant_id)
);
CREATE INDEX tetiarana_justification_parent_idx ON tetiarana_justification(element_parent_id);
CREATE INDEX tetiarana_justification_pair_idx ON tetiarana_justification(parent_id, enfant_id);
CREATE TABLE tetiarana_historique (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operation_id uuid NOT NULL REFERENCES tetiarana_operation(id) DEFERRABLE INITIALLY DEFERRED,
  acteur_id uuid NOT NULL REFERENCES compte_membre(id) ON DELETE RESTRICT,
  action varchar(40) NOT NULL,
  element_id uuid, -- durable history even after later lawful deletion of an unassociated element
  avant jsonb,
  apres jsonb,
  motif varchar(1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tetiarana_historique_element_idx ON tetiarana_historique(element_id, id DESC);
CREATE INDEX tetiarana_historique_operation_idx ON tetiarana_historique(operation_id);

-- A legacy hierarchy edit must not silently invalidate confirmed identities/filiation.
CREATE FUNCTION tetiarana_proteger_hierarchie() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.rattachement_sup IS DISTINCT FROM OLD.rattachement_sup
      OR NEW.id_type_element IS DISTINCT FROM OLD.id_type_element)
     AND (EXISTS(SELECT 1 FROM tetiarana_association WHERE element_id=OLD.id)
       OR EXISTS(SELECT 1 FROM tetiarana_justification WHERE element_parent_id=OLD.id OR element_enfant_id=OLD.id)) THEN
    RAISE EXCEPTION 'TETIARANA_HIERARCHIE_ASSOCIEE: retirer ou résoudre les associations avant de modifier la hiérarchie';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tetiarana_proteger_hierarchie() FROM PUBLIC;
CREATE TRIGGER tetiarana_hierarchie_protegee BEFORE UPDATE OF rattachement_sup,id_type_element
ON element FOR EACH ROW EXECUTE FUNCTION tetiarana_proteger_hierarchie();

-- No direct browser/PostgREST access. Runtime SQL role must be verified manually.
DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tetiarana_operation','tetiarana_association','tetiarana_relation_generee','tetiarana_justification','tetiarana_historique'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC', t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON SEQUENCE tetiarana_historique_id_seq FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION tetiarana_proteger_hierarchie() FROM %I', r);
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON SEQUENCE tetiarana_historique_id_seq FROM PUBLIC;
COMMIT;
