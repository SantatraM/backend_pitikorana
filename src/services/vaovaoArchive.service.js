import database from "../config/db.js";

// Internal job only: no unauthenticated HTTP endpoint. Existing PostgreSQL
// publication logic calculates the deadline in Indian/Antananarivo using six
// calendar months (including end-of-month clamping), not a fixed day count.
export async function archiveDueVaovaoArticles({ limit = 100 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new RangeError("Invalid archive batch size");
  return database.transaction(async () => {
    const due = await database.query(
      `SELECT id FROM public.vaovao_article
        WHERE statut = 'PUBLIE' AND date_suppression IS NULL
          AND date_archivage_prevue <= statement_timestamp()
        ORDER BY date_archivage_prevue, id LIMIT $1 FOR UPDATE SKIP LOCKED`, [limit],
    );
    for (const { id } of due.rows) {
      const updated = await database.query(
        `UPDATE public.vaovao_article SET statut = 'ARCHIVE', revision = revision + 1,
          date_archivage = greatest(statement_timestamp(), date_modification + interval '1 microsecond'),
          date_modification = greatest(statement_timestamp(), date_modification + interval '1 microsecond')
          WHERE id = $1 AND statut = 'PUBLIE' AND date_suppression IS NULL
            AND date_archivage_prevue <= statement_timestamp() RETURNING id`, [id],
      );
      if (updated.rows.length !== 1) throw new Error("VAOVAO_ARCHIVE_CONFLICT");
      // Preserve PostgreSQL microseconds required by SQL 28's event triggers.
      // A failing insert rolls back the entire batch; never suppress conflicts.
      await database.query(
        `INSERT INTO public.vaovao_historique
          (id_article, id_compte_acteur, numero_soumission, revision_article,
            action, statut_avant, statut_apres, date_action)
          SELECT id, NULL, numero_derniere_soumission, revision,
            'ARCHIVAGE', 'PUBLIE', 'ARCHIVE', date_modification
          FROM public.vaovao_article WHERE id = $1`, [id],
      );
    }
    return { archived: due.rows.length };
  });
}

export async function runVaovaoArchiveJob() {
  let archived = 0;
  // Bound duration for both Node and Worker. More due rows resume next run.
  for (let batch = 0; batch < 10; batch += 1) {
    const result = await archiveDueVaovaoArticles();
    archived += result.archived;
    if (result.archived < 100) return { archived, batch_limit_reached: false };
  }
  return { archived, batch_limit_reached: true };
}
