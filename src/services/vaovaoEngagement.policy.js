import { normalizeVaovaoId, normalizeVaovaoRevision, normalizeVaovaoHistoryQuery,
  normalizeVaovaoLanguage, vaovaoError } from "./vaovaoValidation.js";

const EVENTS = new Set(["SOUMISSION", "PUBLICATION", "REFUS", "CORRECTION"]);
function invalid(field) { throw vaovaoError("VAOVAO_INVALID", "Données VAOVAO invalides.", [field]); }
function fields(value, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      || Object.keys(value).some((key) => !allowed.includes(key))) invalid("body");
}
export function assertVaovaoFeatureManager(actor) {
  if (!actor.manager) throw vaovaoError("VAOVAO_FORBIDDEN", "Mise en avant interdite.");
}
export function assertVaovaoFeatureArticle(article) {
  if (!article || article.date_suppression || article.statut !== "PUBLIE") throw vaovaoError("VAOVAO_NOT_FOUND", "Publication introuvable.");
}

// Offset is mandatory. Date-only values and the caller's machine timezone are
// never used to interpret a scheduled period.
export function normalizeVaovaoFeatureDate(value, field) {
  if (typeof value !== "string") invalid(field);
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match || match[1] < "0001-01-01" || match[1] > "9998-12-31"
      || Number(match[2]) > 23 || Number(match[3]) > 59 || Number(match[4] ?? 0) > 59) invalid(field);
  const day = new Date(`${match[1]}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== match[1]) invalid(field);
  if (match[6] !== "Z") {
    const hours = Number(match[6].slice(1, 3)), minutes = Number(match[6].slice(4));
    if (hours > 14 || minutes > 59 || (hours === 14 && minutes !== 0)) invalid(field);
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) invalid(field);
  return date.toISOString();
}

export function normalizeVaovaoFeatureAction(body, stop = false) {
  fields(body, stop ? ["revision", "revision_mise_en_avant", "pin"]
    : ["revision", "revision_mise_en_avant", "pin", "date_debut", "date_fin"]);
  const revision = normalizeVaovaoRevision(body.revision);
  const featureRevision = body.revision_mise_en_avant;
  if (!Number.isInteger(featureRevision) || featureRevision < 0 || featureRevision >= 2147483647) invalid("revision_mise_en_avant");
  if (!body.pin) throw vaovaoError("VAOVAO_PIN_REQUIRED", "Le PIN personnel est obligatoire.");
  if (typeof body.pin !== "string" || !/^\d{6}$/.test(body.pin)) throw vaovaoError("VAOVAO_PIN_FORMAT_INVALID", "PIN personnel invalide.");
  const result = { revision, revision_mise_en_avant: featureRevision, pin: body.pin };
  if (!stop) {
    result.date_debut = normalizeVaovaoFeatureDate(body.date_debut, "date_debut");
    result.date_fin = normalizeVaovaoFeatureDate(body.date_fin, "date_fin");
    if (Date.parse(result.date_fin) <= Date.parse(result.date_debut)) invalid("date_fin");
  }
  return result;
}
export function assertVaovaoFeaturePeriod(input, now = Date.now()) {
  if (Date.parse(input.date_fin) <= now) invalid("date_fin");
}
export function assertVaovaoFeatureRevision(period, expected) {
  if ((period?.revision ?? 0) !== expected) throw vaovaoError("VAOVAO_FEATURE_CONFLICT", "La mise en avant a changé.");
}
export function isVaovaoFeatured(article, period, now = Date.now()) {
  return !!article && article.statut === "PUBLIE" && !article.date_suppression
    && !!period && !period.date_arret && Date.parse(period.date_debut) <= now && now < Date.parse(period.date_fin);
}
export function normalizeVaovaoFeaturedQuery(query = {}) {
  fields(query, ["page", "limit", "lang"]);
  const { page, limit } = normalizeVaovaoHistoryQuery(Object.fromEntries(Object.entries(query).filter(([key]) => key !== "lang")));
  return { page, limit, lang: normalizeVaovaoLanguage(query.lang) };
}
export function normalizeVaovaoNotificationsQuery(query = {}) {
  fields(query, ["page", "limit", "non_lues"]);
  if (query.non_lues !== undefined && query.non_lues !== "1") invalid("non_lues");
  const { page, limit } = normalizeVaovaoHistoryQuery(Object.fromEntries(Object.entries(query).filter(([key]) => key !== "non_lues")));
  return { page, limit, unreadOnly: query.non_lues === "1" };
}
export function normalizeVaovaoNotificationRead(body) {
  fields(body, ["revision"]);
  return normalizeVaovaoRevision(body.revision);
}

// Future transaction intents only: no delivery, no SQL, no email/SMS. The
// caller must supply the trusted event and article from its locked transaction.
export function vaovaoNotificationIntent(event, article) {
  if (!EVENTS.has(event.action) || event.id_article !== article.id || !Number.isInteger(event.numero_soumission)
      || event.numero_soumission < 1 || event.numero_soumission !== article.numero_derniere_soumission
      || article.statut === "BROUILLON" || article.date_suppression) throw vaovaoError("VAOVAO_INVALID", "Événement de notification invalide.");
  return { id_article: normalizeVaovaoId(article.id), numero_soumission: event.numero_soumission, type: event.action,
    destinataires: event.action === "SOUMISSION" ? { roles: ["ADMIN", "PASTEUR"] }
      : { id_compte: normalizeVaovaoId(article.id_compte_auteur) } };
}
export function visibleVaovaoNotification(notification, article, actor) {
  if (notification.id_compte_destinataire !== actor.id || !EVENTS.has(notification.type)
      || !article || article.date_suppression || article.statut === "BROUILLON"
      || notification.id_article !== article.id || !Number.isInteger(notification.numero_soumission)
      || notification.numero_soumission < 1 || notification.numero_soumission > (article.numero_derniere_soumission ?? 0)) return null;
  if (notification.type === "SOUMISSION" ? !actor.manager : article.id_compte_auteur !== actor.id) return null;
  return { id: notification.id, id_article: article.id, type: notification.type,
    numero_soumission: notification.numero_soumission, date_creation: notification.date_creation,
    date_lecture: notification.date_lecture, revision: notification.revision };
}
export function readVaovaoNotification(notification, article, actor, revision, now) {
  if (!visibleVaovaoNotification(notification, article, actor)) throw vaovaoError("VAOVAO_NOT_FOUND", "Notification introuvable.");
  if (notification.revision !== revision) throw vaovaoError("VAOVAO_NOTIFICATION_CONFLICT", "La notification a changé.");
  return notification.date_lecture ? notification : { ...notification, date_lecture: now, revision: revision + 1 };
}
