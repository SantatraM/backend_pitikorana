import { vaovaoAuthorJoins, VAOVAO_AUTHOR_PROJECTION, withVaovaoAuthor } from "./vaovaoAuthors.js";
import database from "../config/db.js";
import { notifyVaovaoEditorialEvent } from "./vaovaoNotifications.service.js";
import { actorFor, lockedArticle, assertVisible, assertRevision, getVaovaoSubmission } from "./vaovao.service.js";
import { normalizeVaovaoId, normalizeVaovaoSubmissionNumber, normalizeVaovaoAdminList,
  normalizeVaovaoHistoryQuery, normalizeVaovaoDecision, vaovaoError } from "./vaovaoValidation.js";
import { verifyVaovaoDecisionPin } from "./vaovaoPin.adapter.js";

const DECISIONS = { PUBLICATION: "PUBLIE", REFUS: "REFUSE", CORRECTION: "A_CORRIGER" };

function administrativeActor(auth) {
  const actor = actorFor(auth);
  if (!actor.manager) throw vaovaoError("VAOVAO_FORBIDDEN", "Accès administratif VAOVAO interdit.");
  return actor;
}

function pagination(page, limit, total) {
  return { page, limit, total, total_pages: Math.ceil(total / limit) };
}

export async function getPendingVaovaoArticles(query, auth) {
  administrativeActor(auth);
  const { page, limit, search, lang } = normalizeVaovaoAdminList(query);
  return database.transaction(async () => {
    await database.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    // All editorial fields come from the submitted version. No private draft
    // or correction copy can enter this list through search or projection.
    const selection = `FROM public.vaovao_article a
      JOIN public.vaovao_soumission s ON s.id_article = a.id
        AND s.numero_soumission = a.numero_derniere_soumission
      WHERE a.statut = 'EN_ATTENTE' AND a.date_suppression IS NULL
        AND position(lower($1) in lower(s.titre || ' ' || s.resume)) > 0`;
    const count = await database.query(`SELECT count(*)::integer AS total ${selection}`, [search]);
    const result = await database.query(
      `SELECT pending.*, ${VAOVAO_AUTHOR_PROJECTION}, c.code AS categorie_code, coalesce(t.libelle, c.code) AS categorie_libelle
        FROM (
          SELECT a.id, a.id_compte_auteur, a.statut, a.revision,
            s.numero_soumission, s.titre, s.resume, s.id_langue, s.id_categorie, s.date_soumission
          ${selection} ORDER BY s.date_soumission, a.id LIMIT $2 OFFSET $3
        ) pending
        ${vaovaoAuthorJoins("pending.id_compte_auteur")}
        JOIN public.vaovao_categorie c ON c.id = pending.id_categorie
        LEFT JOIN LATERAL (
          SELECT tr.libelle FROM public.vaovao_categorie_traduction tr
          JOIN public.langue l ON l.id = tr.id_langue
          WHERE tr.id_categorie = c.id AND lower(l.code) IN ($4, 'fr')
          ORDER BY (lower(l.code) = $4) DESC, l.code, tr.id LIMIT 1
        ) t ON true ORDER BY pending.date_soumission, pending.id`,
      [search, limit, (page - 1) * limit, lang],
    );
    return { articles: result.rows.map(withVaovaoAuthor), pagination: pagination(page, limit, count.rows[0].total) };
  });
}

export async function getAdministrativeVaovaoSubmission(id, number, auth) {
  administrativeActor(auth);
  return getVaovaoSubmission(id, number, auth);
}

export async function decideVaovaoArticle(id, number, action, body, auth) {
  const actor = administrativeActor(auth);
  const articleId = normalizeVaovaoId(id);
  const submissionNumber = normalizeVaovaoSubmissionNumber(number);
  if (!Object.hasOwn(DECISIONS, action)) throw vaovaoError("VAOVAO_INVALID", "Décision VAOVAO invalide.");
  const input = normalizeVaovaoDecision(body, action);
  function assertDecisionArticle(article) {
    assertVisible(article, actor);
    assertRevision(article, input.revision);
    if (article.numero_derniere_soumission !== submissionNumber) {
      throw vaovaoError("VAOVAO_SUBMISSION_CONFLICT", "La soumission a changé. Rechargez l’article.");
    }
    if (article.statut !== "EN_ATTENTE") {
      throw vaovaoError("VAOVAO_STATE_INVALID", "Cette soumission n’attend plus de décision.");
    }
  }
  assertDecisionArticle(await lockedArticle(articleId));
  // Commit the security transaction before starting the business transaction.
  const verified = await verifyVaovaoDecisionPin({ actor: auth.compte, id_article: articleId,
    numero_soumission: submissionNumber, revision: input.revision, action, pin: input.pin });
  if (verified !== true) throw vaovaoError("VAOVAO_PIN_INVALID", "Vérification du PIN refusée.");

  return database.transaction(async () => {
    assertDecisionArticle(await lockedArticle(articleId, "UPDATE"));
    const result = await database.query(
      `WITH horloge AS (
        SELECT greatest(statement_timestamp(), date_modification + interval '1 microsecond') AS instant
        FROM public.vaovao_article WHERE id = $1
      )
      UPDATE public.vaovao_article a SET statut = $2::varchar(20), revision = a.revision + 1,
        date_modification = h.instant,
        date_publication = CASE WHEN $2::varchar(20) = 'PUBLIE' THEN h.instant ELSE NULL END,
        date_archivage_prevue = CASE WHEN $2::varchar(20) = 'PUBLIE'
          THEN ((h.instant AT TIME ZONE 'Indian/Antananarivo') + interval '6 months')
            AT TIME ZONE 'Indian/Antananarivo' ELSE NULL END
      FROM horloge h WHERE a.id = $1 AND a.revision = $3 AND a.statut = 'EN_ATTENTE'
        AND a.numero_derniere_soumission = $4 AND a.date_suppression IS NULL
      RETURNING a.id, a.statut, a.revision, a.numero_derniere_soumission,
        a.date_modification, a.date_publication, a.date_archivage_prevue`,
      [articleId, DECISIONS[action], input.revision, submissionNumber],
    );
    if (!result.rows[0]) throw vaovaoError("VAOVAO_REVISION_CONFLICT", "L’article a changé.");
    // Use the timestamp directly from the updated row, preserving microseconds
    // for the immediate and deferred event checks in migration 28.
    const event = await database.query(
      `INSERT INTO public.vaovao_historique
        (id_article, id_compte_acteur, numero_soumission, revision_article, action,
          statut_avant, statut_apres, motif, date_action)
        SELECT id, $2, numero_derniere_soumission, revision, $3,
          'EN_ATTENTE', statut, $4, date_modification
        FROM public.vaovao_article WHERE id = $1 RETURNING id`,
      [articleId, actor.id, action, input.motif],
    );
    await notifyVaovaoEditorialEvent(event.rows[0].id);
    return result.rows[0];
  });
}

export async function getVaovaoAdministrativeHistory(id, query, auth) {
  const actor = administrativeActor(auth);
  const articleId = normalizeVaovaoId(id);
  const { page, limit } = normalizeVaovaoHistoryQuery(query);
  return database.transaction(async () => {
    await database.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    // Deliberately separate from detailFor/assertVisible: deletion closes every
    // editorial/media read, but managers may still inspect this journal.
    const result = await database.query(
      `SELECT id, statut, date_suppression, numero_derniere_soumission
        FROM public.vaovao_article WHERE id = $1
          AND (numero_derniere_soumission IS NOT NULL OR date_suppression IS NOT NULL
            OR id_compte_auteur = $2) FOR SHARE`, [articleId, actor.id],
    );
    const article = result.rows[0];
    if (!article) throw vaovaoError("VAOVAO_NOT_FOUND", "Journal introuvable.");
    const count = await database.query(
      `SELECT count(*)::integer AS total FROM public.vaovao_historique WHERE id_article = $1`, [articleId],
    );
    const events = await database.query(
      `SELECT id, id_article, id_compte_acteur, numero_soumission, revision_article,
          action, statut_avant, statut_apres, motif, date_action
        FROM public.vaovao_historique WHERE id_article = $1
        ORDER BY date_action, id LIMIT $2 OFFSET $3`, [articleId, limit, (page - 1) * limit],
    );
    return { id_article: article.id, statut: article.statut, date_suppression: article.date_suppression,
      evenements: events.rows, pagination: pagination(page, limit, count.rows[0].total) };
  });
}
