ALTER TABLE soso_kevitra
  ADD COLUMN categorie_code text,
  ADD CONSTRAINT soso_kevitra_categorie_code_check
    CHECK (categorie_code IN ('TETIKASA', 'ASA', 'FAMPAHAFANTARANA', 'FANDRAISAN_ANJARA', 'HAFA'));
