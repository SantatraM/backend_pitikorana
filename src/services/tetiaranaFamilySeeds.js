// Additive integration with the existing family reconciler. Tetiarana links are
// retained as explicit evidence, never used to propagate parenthood to a spouse.
export async function preserveTetiaranaSeeds(database, personIds, expected, rows, types) {
  const available = await database.query("SELECT to_regclass('public.tetiarana_justification') AS present");
  if (!available.rows[0]?.present) return; // Existing behavior before manual SQL 34.
  const { rows: seeds } = await database.query(`SELECT DISTINCT parent_id,enfant_id
    FROM tetiarana_justification WHERE parent_id=ANY($1::uuid[]) OR enfant_id=ANY($1::uuid[])`, [personIds]);
  for (const seed of seeds) {
    for (const [source, target, code] of [[seed.parent_id, seed.enfant_id, "ENFANT"], [seed.enfant_id, seed.parent_id, "PARENT"]]) {
      const key = `${source}:${target}`;
      const current = rows.find(r => r.id_personne_source === source && r.id_personne_cible === target);
      if (!current || current.code !== code || (expected.has(key) && expected.get(key).code !== code)) {
        throw Object.assign(new Error("Une association Tetiarana dépend de cette filiation ; résolution administrative requise."), { code: "FAMILY_PROPAGATION_CONFLICT" });
      }
      if (!expected.has(key)) expected.set(key, { ...current, id_type_relation: types.byCode.get(code).id, proofKeys: [], tetiaranaJustified: true });
    }
  }
}
