import { vaovaoAuthorJoins, VAOVAO_AUTHOR_PROJECTION, withVaovaoAuthor } from "./vaovaoAuthors.js";
import database from "../config/db.js";
import { actorFor, lockedArticle, assertRevision } from "./vaovao.service.js";
import { normalizeVaovaoId, vaovaoError } from "./vaovaoValidation.js";
import { verifyVaovaoDecisionPin } from "./vaovaoPin.adapter.js";
import { assertVaovaoFeatureManager, assertVaovaoFeatureArticle, normalizeVaovaoFeatureAction,
  assertVaovaoFeaturePeriod, assertVaovaoFeatureRevision, normalizeVaovaoFeaturedQuery } from "./vaovaoEngagement.policy.js";
import { complementTransaction, pagination } from "./vaovaoComplements.js";

export { getVaovaoNotifications, markVaovaoNotificationRead } from "./vaovaoNotifications.service.js";

export async function getVaovaoFeatured(query, auth) {
  actorFor(auth);
  const { page, limit, lang } = normalizeVaovaoFeaturedQuery(query);
  return complementTransaction("FEATURE", async () => {
    await database.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const selection = `FROM public.vaovao_mise_en_avant p
      JOIN public.vaovao_article a ON a.id = p.id_article
      JOIN public.vaovao_soumission s ON s.id_article = a.id AND s.numero_soumission = a.numero_derniere_soumission
      JOIN public.langue l ON l.id = s.id_langue
      JOIN public.vaovao_categorie c ON c.id = s.id_categorie
      WHERE a.statut = 'PUBLIE' AND a.date_suppression IS NULL AND p.date_arret IS NULL
        AND p.date_debut <= transaction_timestamp() AND transaction_timestamp() < p.date_fin`;
    const count = await database.query(`SELECT count(*)::integer AS total ${selection}`);
    const { rows } = await database.query(
      `SELECT featured.*, ${VAOVAO_AUTHOR_PROJECTION}, coalesce(t.libelle, featured.categorie_code) AS categorie_libelle
       FROM (SELECT a.id, a.statut, a.revision, s.numero_soumission, s.titre, s.resume,
         s.id_langue, s.id_categorie, lower(l.code) AS langue_code, c.code AS categorie_code,
         a.date_publication, a.date_archivage, p.date_debut
         ${selection} ORDER BY p.date_debut DESC, a.id DESC LIMIT $1 OFFSET $2) featured
       LEFT JOIN public.vaovao_article featured_author_article ON featured_author_article.id = featured.id
       ${vaovaoAuthorJoins("featured_author_article.id_compte_auteur")}
       LEFT JOIN LATERAL (
         SELECT tr.libelle FROM public.vaovao_categorie_traduction tr
         JOIN public.langue cl ON cl.id = tr.id_langue
         WHERE tr.id_categorie = featured.id_categorie AND lower(cl.code) IN ($3, 'fr')
         ORDER BY (lower(cl.code) = $3) DESC, cl.code, tr.id LIMIT 1
       ) t ON true ORDER BY featured.date_debut DESC, featured.id DESC`,
      [limit, (page - 1) * limit, lang],
    );
    return { articles: rows.map(withVaovaoAuthor), pagination: pagination(page, limit, count.rows[0].total) };
  });
}

// Keep microseconds for history and return portable ISO timestamps to clients.
const periodColumns = ["revision", ...["date_debut", "date_fin", "date_arret"].map((column) =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ${column}`)].join(", ");
function featureDto(article, period) {
  if (!period) return { id_article: article.id, revision_article: article.revision, periode: null };
  const { revision, date_debut, date_fin, date_arret } = period;
  return { id_article: article.id, revision_article: article.revision, periode: { revision, date_debut, date_fin, date_arret } };
}

export async function getVaovaoFeature(id, auth) {
  const actor = actorFor(auth);
  assertVaovaoFeatureManager(actor);
  const articleId = normalizeVaovaoId(id);
  return complementTransaction("FEATURE", async () => {
    const article = await lockedArticle(articleId, "SHARE");
    assertVaovaoFeatureArticle(article);
    const { rows: [period] } = await database.query(
      `SELECT ${periodColumns} FROM public.vaovao_mise_en_avant WHERE id_article = $1`, [articleId],
    );
    return featureDto(article, period);
  });
}

async function savePeriod(articleId, actor, input, stop) {
  if (stop) {
    return database.query(
      `UPDATE public.vaovao_mise_en_avant
       SET revision = revision + 1, id_compte_gestionnaire = $2,
           date_arret = greatest(statement_timestamp(), date_modification + interval '1 microsecond'),
           date_modification = greatest(statement_timestamp(), date_modification + interval '1 microsecond')
       WHERE id_article = $1 RETURNING ${periodColumns}`, [articleId, actor.id],
    );
  }
  return database.query(
    `INSERT INTO public.vaovao_mise_en_avant AS p (id_article, id_compte_gestionnaire, date_debut, date_fin)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (id_article) DO UPDATE
     SET revision = p.revision + 1, id_compte_gestionnaire = excluded.id_compte_gestionnaire,
         date_debut = excluded.date_debut, date_fin = excluded.date_fin, date_arret = NULL,
         date_modification = greatest(statement_timestamp(), p.date_modification + interval '1 microsecond')
     RETURNING ${periodColumns}`, [articleId, actor.id, input.date_debut, input.date_fin],
  );
}

export async function changeVaovaoFeature(id, body, auth, stop = false) {
  const actor = actorFor(auth);
  assertVaovaoFeatureManager(actor);
  const articleId = normalizeVaovaoId(id);
  const input = normalizeVaovaoFeatureAction(body, stop);
  const preview = await lockedArticle(articleId);
  assertVaovaoFeatureArticle(preview);
  assertRevision(preview, input.revision);
  if (!stop) assertVaovaoFeaturePeriod(input);
  const verified = await verifyVaovaoDecisionPin({ actor: auth.compte, id_article: articleId,
    numero_soumission: preview.numero_derniere_soumission, revision: input.revision,
    revision_mise_en_avant: input.revision_mise_en_avant,
    action: stop ? "MISE_EN_AVANT_ARRETER" : "MISE_EN_AVANT_PROGRAMMER", pin: input.pin,
    ...(!stop ? { date_debut: input.date_debut, date_fin: input.date_fin } : {}) });
  if (verified !== true) throw vaovaoError("VAOVAO_PIN_INVALID", "Vérification du PIN refusée.");

  return complementTransaction("FEATURE", async () => {
    const article = await lockedArticle(articleId, "UPDATE");
    assertVaovaoFeatureArticle(article);
    assertRevision(article, input.revision);
    if (article.numero_derniere_soumission !== preview.numero_derniere_soumission) {
      throw vaovaoError("VAOVAO_SUBMISSION_CONFLICT", "La soumission a changé. Rechargez l’article.");
    }
    if (!stop) assertVaovaoFeaturePeriod(input);
    const { rows: [current] } = await database.query(
      `SELECT ${periodColumns} FROM public.vaovao_mise_en_avant WHERE id_article = $1 FOR UPDATE`, [articleId],
    );
    assertVaovaoFeatureRevision(current, input.revision_mise_en_avant);
    if (stop && (!current || current.date_arret)) {
      throw vaovaoError("VAOVAO_STATE_INVALID", "Aucune période à arrêter.");
    }
    const { rows: [updated] } = await savePeriod(articleId, actor, input, stop);
    await database.query(
      `INSERT INTO public.vaovao_mise_en_avant_historique
         (id_article, revision_mise_en_avant, revision_article, action, id_compte_acteur,
          date_debut, date_fin, ancien_debut, ancienne_fin, date_action)
       SELECT id_article, revision, $2, $3, $4, date_debut, date_fin, $5, $6, date_modification
       FROM public.vaovao_mise_en_avant WHERE id_article = $1`,
      [articleId, article.revision, stop ? "ARRET" : "PROGRAMMATION", actor.id,
        stop ? null : current?.date_debut ?? null, stop ? null : current?.date_fin ?? null],
    );
    return featureDto(article, updated);
  });
}
