-- GEN-004B. STRUCTURE ONLY. Manual application AFTER SQL 34; never from startup.
-- No historical intention, person, association or filiation is created here.
BEGIN;
SET LOCAL search_path TO public, pg_temp;

CREATE TABLE tetiarana_intention_initialisation (
  operation_id uuid PRIMARY KEY,
  acteur_id uuid NOT NULL REFERENCES compte_membre(id) ON DELETE RESTRICT,
  version_commande smallint NOT NULL DEFAULT 1 CHECK (version_commande = 1),
  empreinte char(64) NOT NULL CHECK (empreinte ~ '^[a-f0-9]{64}$'),
  empreinte_simulation char(64) NOT NULL CHECK (empreinte_simulation ~ '^[a-f0-9]{64}$'),
  commande jsonb NOT NULL,
  etat varchar(20) NOT NULL CHECK (etat IN ('EN_ATTENTE','EN_COURS','TERMINEE','ECHOUEE','INTERROMPUE','NON_CONFIRME')),
  generation integer NOT NULL DEFAULT 0 CHECK (generation >= 0),
  resultat_id uuid UNIQUE REFERENCES tetiarana_operation(id) ON DELETE RESTRICT,
  code_echec varchar(80) CHECK (code_echec IS NULL OR code_echec ~ '^TETIARANA_[A-Z_]+$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  cloturee_at timestamptz,
  CHECK (resultat_id IS NULL OR resultat_id = operation_id),
  CHECK ((etat = 'TERMINEE') = (resultat_id IS NOT NULL)),
  CHECK (etat <> 'TERMINEE' OR cloturee_at IS NULL),
  CHECK (jsonb_typeof(commande) = 'object'
    AND commande ?& ARRAY['empreinte','absences_confirmees','sauvegarde_reference']
    AND commande - ARRAY['empreinte','absences_confirmees','sauvegarde_reference'] = '{}'::jsonb
    AND jsonb_typeof(commande->'empreinte') = 'string'
    AND commande->>'empreinte' = empreinte_simulation
    AND jsonb_typeof(commande->'absences_confirmees') = 'array'
    AND jsonb_array_length(commande->'absences_confirmees') <= 50
    AND jsonb_typeof(commande->'sauvegarde_reference') = 'string'
    AND length(btrim(commande->>'sauvegarde_reference')) BETWEEN 1 AND 255)
);

-- One unresolved intention globally, including a proven failure awaiting explicit abandonment.
CREATE UNIQUE INDEX tetiarana_initialisation_slot_unique
  ON tetiarana_intention_initialisation ((true))
  WHERE cloturee_at IS NULL AND etat <> 'TERMINEE';
CREATE INDEX tetiarana_initialisation_acteur_idx
  ON tetiarana_intention_initialisation(acteur_id, created_at DESC, operation_id DESC);

ALTER TABLE tetiarana_intention_initialisation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE tetiarana_intention_initialisation FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON TABLE tetiarana_intention_initialisation FROM %I', r);
    END IF;
  END LOOP;
END $$;
-- The owner validates the actual backend SQL role/RLS strategy, as for SQL 34.
-- No browser policy, shared GRANT or automatic configuration is installed.
COMMIT;
