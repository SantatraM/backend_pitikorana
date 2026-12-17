import { normalizeVaovaoId, normalizeVaovaoRevision, normalizeVaovaoHistoryQuery, vaovaoError } from "./vaovaoValidation.js";

export const VAOVAO_COMMENT_MAX_LENGTH = 2000;
const STATES = new Set(["A_MODERER", "VALIDE", "MASQUE"]);
function invalid(field) { throw vaovaoError("VAOVAO_INVALID", "Commentaire invalide.", [field]); }
function fields(value, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      || Object.keys(value).some((key) => !allowed.includes(key))) invalid("body");
}
function plainText(value, field, limit) {
  if (typeof value !== "string" || !value.isWellFormed()
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) invalid(field);
  const normalized = value.replace(/\r\n?/g, "\n").trim();
  if ([...normalized].length > limit) invalid(field);
  return normalized;
}

export function normalizeVaovaoComment(body) {
  fields(body, ["contenu", "cle_requete"]);
  const contenu = plainText(body.contenu, "contenu", VAOVAO_COMMENT_MAX_LENGTH);
  if (!contenu) invalid("contenu");
  return { contenu, cle_requete: normalizeVaovaoId(body.cle_requete, "cle_requete") };
}

export function normalizeVaovaoCommentModeration(body) {
  fields(body, ["action", "revision", "motif"]);
  if (!["VALIDER", "MASQUER"].includes(body.action)) invalid("action");
  return { action: body.action, revision: normalizeVaovaoRevision(body.revision),
    motif: body.motif == null ? null : plainText(body.motif, "motif", 1000) || null };
}

export function normalizeVaovaoCommentsQuery(query = {}, manager = false) {
  fields(query, manager ? ["page", "limit", "etat"] : ["page", "limit"]);
  const { page, limit } = normalizeVaovaoHistoryQuery(Object.fromEntries(
    Object.entries(query).filter(([key]) => key !== "etat"),
  ));
  if (query.etat !== undefined && !STATES.has(query.etat)) invalid("etat");
  return { page, limit, etat: query.etat ?? null };
}

export function assertVaovaoCommentsArticle(article, { write = false } = {}) {
  // Administrative visibility of submissions never grants comment access to a
  // draft, a correction copy, a pending article or a deleted publication.
  if (!article || article.date_suppression || !["PUBLIE", "ARCHIVE"].includes(article.statut)) {
    throw vaovaoError("VAOVAO_NOT_FOUND", "Publication introuvable.");
  }
  if (write && article.statut === "ARCHIVE") {
    throw vaovaoError("VAOVAO_COMMENTS_CLOSED", "Les archives n’acceptent plus de nouveaux commentaires.");
  }
}

export function assertVaovaoCommentManager(actor) {
  if (!actor.manager) throw vaovaoError("VAOVAO_FORBIDDEN", "Modération VAOVAO interdite.");
}

// Pure contracts for the future persistence transaction, not a storage adapter.
export function initialVaovaoComment(input) {
  return { contenu: input.contenu, etat: "A_MODERER", revision: 1 };
}

export function moderatedVaovaoComment(article, comment, input, actor) {
  assertVaovaoCommentManager(actor);
  assertVaovaoCommentsArticle(article);
  if (!["VALIDER", "MASQUER"].includes(input.action)) invalid("action");
  if (!comment || comment.id_article !== article.id) throw vaovaoError("VAOVAO_NOT_FOUND", "Commentaire introuvable.");
  if (comment.revision !== input.revision) throw vaovaoError("VAOVAO_COMMENT_REVISION_CONFLICT", "Ce commentaire a changé. Rechargez la liste.");
  if (!STATES.has(comment.etat) || comment.etat === "MASQUE" || (input.action === "VALIDER" && comment.etat !== "A_MODERER")) {
    throw vaovaoError("VAOVAO_STATE_INVALID", "Cette action n’est plus disponible.");
  }
  return { ...comment, etat: input.action === "MASQUER" ? "MASQUE" : "VALIDE", revision: comment.revision + 1 };
}

export function visibleVaovaoComment(comment, actor) {
  if (!STATES.has(comment.etat) || (comment.etat === "MASQUE" && !actor.manager)) return null;
  // No SQL row spread: private account IDs, request keys and audit data are not
  // part of the reader contract. Plain text must be escaped by the renderer.
  return { id: comment.id, contenu: comment.contenu, etat: comment.etat,
    revision: comment.revision, date_publication: comment.date_publication,
    auteur_est_moi: comment.id_compte_auteur === actor.id,
    actions: { valider: actor.manager && comment.etat === "A_MODERER", masquer: actor.manager && comment.etat !== "MASQUE" } };
}
