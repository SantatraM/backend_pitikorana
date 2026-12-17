import database from "../config/db.js";
import { actorFor, lockedArticle } from "./vaovao.service.js";
import { normalizeVaovaoId, vaovaoError } from "./vaovaoValidation.js";
import { normalizeVaovaoNotificationsQuery, normalizeVaovaoNotificationRead } from "./vaovaoEngagement.policy.js";
import { complementTransaction, pagination } from "./vaovaoComplements.js";

// Called with the article locked, after writing its editorial event.
export async function notifyVaovaoEditorialEvent(eventId) {
  const { rows: [schema] } = await database.query(
    "SELECT to_regclass('public.vaovao_notification') IS NOT NULL AS available",
  );
  if (!schema.available) return;
  await database.query(
    `INSERT INTO public.vaovao_notification (id_evenement, id_compte_destinataire, date_creation)
     SELECT h.id, c.id, greatest(statement_timestamp(), h.date_action)
     FROM public.vaovao_historique h
     JOIN public.vaovao_article a ON a.id = h.id_article
     JOIN public.compte_membre c ON h.action = 'SOUMISSION' OR c.id = a.id_compte_auteur
     JOIN public.role r ON r.id = c.id_role
     JOIN public.statut_compte_membre s ON s.id = c.id_statut_compte
     WHERE h.id = $1 AND a.date_suppression IS NULL
       AND ((h.action = 'SOUMISSION' AND r.code IN ('ADMIN', 'PASTEUR') AND s.code = 'ACTIF')
         OR (h.action IN ('PUBLICATION', 'REFUS', 'CORRECTION') AND c.id = a.id_compte_auteur))
     ON CONFLICT (id_evenement, id_compte_destinataire) DO NOTHING`, [eventId],
  );
}

const selection = `FROM public.vaovao_notification n
  JOIN public.vaovao_historique h ON h.id = n.id_evenement
  JOIN public.vaovao_article a ON a.id = h.id_article
  JOIN public.compte_membre c ON c.id = n.id_compte_destinataire
  JOIN public.role r ON r.id = c.id_role
  JOIN public.statut_compte_membre s ON s.id = c.id_statut_compte
  WHERE n.id_compte_destinataire = $1 AND s.code = 'ACTIF'
    AND a.date_suppression IS NULL AND a.statut <> 'BROUILLON'
    AND h.numero_soumission BETWEEN 1 AND a.numero_derniere_soumission
    AND ((h.action = 'SOUMISSION' AND r.code IN ('ADMIN', 'PASTEUR'))
      OR (h.action IN ('PUBLICATION', 'REFUS', 'CORRECTION') AND a.id_compte_auteur = $1))`;

const projection = `n.id, n.revision, n.date_creation, n.date_lecture,
  a.id AS id_article, h.action AS type, h.numero_soumission`;

export async function getVaovaoNotifications(query, auth) {
  const actor = actorFor(auth);
  const { page, limit, unreadOnly } = normalizeVaovaoNotificationsQuery(query);
  return complementTransaction("NOTIFICATIONS", async () => {
    await database.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const filtered = `${selection} AND (NOT $2::boolean OR n.date_lecture IS NULL)`;
    const params = [actor.id, unreadOnly];
    const count = await database.query(`SELECT count(*)::integer AS total ${filtered}`, params);
    const { rows } = await database.query(
      `SELECT ${projection} ${filtered} ORDER BY n.date_creation DESC, n.id DESC LIMIT $3 OFFSET $4`,
      [...params, limit, (page - 1) * limit],
    );
    return { notifications: rows, pagination: pagination(page, limit, count.rows[0].total) };
  });
}

function missing() {
  throw vaovaoError("VAOVAO_NOT_FOUND", "Notification introuvable.");
}

export async function markVaovaoNotificationRead(id, body, auth) {
  const actor = actorFor(auth);
  const notificationId = normalizeVaovaoId(id);
  const revision = normalizeVaovaoNotificationRead(body);
  return complementTransaction("NOTIFICATIONS", async () => {
    const params = [actor.id, notificationId];
    const { rows: [target] } = await database.query(
      `SELECT a.id AS id_article ${selection} AND n.id = $2`, params,
    );
    if (!target) missing();
    const article = await lockedArticle(target.id_article, "SHARE");
    if (!article || article.date_suppression) missing();
    const { rows: [current] } = await database.query(
      `SELECT ${projection} ${selection} AND n.id = $2 FOR UPDATE OF n`, params,
    );
    if (!current) missing();
    if (current.revision !== revision) {
      throw vaovaoError("VAOVAO_NOTIFICATION_CONFLICT", "La notification a changé.");
    }
    if (current.date_lecture) return current;
    const { rows: [updated] } = await database.query(
      `UPDATE public.vaovao_notification SET revision = revision + 1,
         date_lecture = greatest(statement_timestamp(), date_creation)
       WHERE id = $1 RETURNING revision, date_lecture`, [notificationId],
    );
    return { ...current, ...updated };
  });
}
