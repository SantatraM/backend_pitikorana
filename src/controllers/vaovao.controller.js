import {
  getVaovaoCategories,
  createVaovaoDraft,
  updateVaovaoDraft,
  getVaovaoArticle,
  getMyVaovaoArticles,
  deleteVaovaoArticle,
  submitVaovaoArticle,
  getVaovaoSubmission,
} from "../services/vaovao.service.js";
import { Buffer } from "node:buffer";
import { listVaovaoPublications, getVaovaoPublication, getVaovaoAuthorReasons } from "../services/vaovaoPublications.service.js";

export async function publications(req, res) {
  return res.json({ success: true, data: await listVaovaoPublications(req.query, req.auth) });
}
export async function archives(req, res) {
  return res.json({ success: true, data: await listVaovaoPublications(req.query, req.auth, true) });
}
export async function publicationDetail(req, res) {
  return res.json({ success: true, data: await getVaovaoPublication(req.params.id, req.query.lang, req.auth) });
}
export async function authorReasons(req, res) {
  return res.json({ success: true, data: await getVaovaoAuthorReasons(req.params.id, req.query, req.auth) });
}
import { uploadVaovaoMedia, retireVaovaoMedia, updateVaovaoMedia, downloadVaovaoMedia } from "../services/vaovaoMedia.service.js";
import { getPendingVaovaoArticles, getAdministrativeVaovaoSubmission,
  decideVaovaoArticle, getVaovaoAdministrativeHistory } from "../services/vaovaoAdmin.service.js";

export async function listCategories(req, res) {
  const data = await getVaovaoCategories(req.auth, req.query.lang, req.query.inclure_inactives);
  return res.json({ success: true, data });
}

export async function createDraft(req, res) {
  const data = await createVaovaoDraft(req.body, req.auth);
  return res.status(201).json({ success: true, data });
}

export async function updateDraft(req, res) {
  const data = await updateVaovaoDraft(req.params.id, req.body, req.auth);
  return res.json({ success: true, data });
}

export async function articleDetail(req, res) {
  const data = await getVaovaoArticle(req.params.id, req.auth);
  return res.json({ success: true, data });
}

export async function myArticles(req, res) {
  const data = await getMyVaovaoArticles(req.query, req.auth);
  return res.json({ success: true, data });
}

export async function deleteArticle(req, res) {
  await deleteVaovaoArticle(req.params.id, req.body, req.auth);
  return res.status(204).end();
}

export async function submitArticle(req, res) {
  const data = await submitVaovaoArticle(req.params.id, req.body, req.auth);
  return res.json({ success: true, data });
}

export async function submissionDetail(req, res) {
  const data = await getVaovaoSubmission(req.params.id, req.params.numero, req.auth);
  return res.json({ success: true, data });
}

export async function uploadMedia(req, res) {
  const data = await uploadVaovaoMedia(req.params.id, req.body, req.vaovaoFile, req.auth, req.params.mediaId ?? null);
  return res.status(201).json({ success: true, data });
}

export async function retireMedia(req, res) {
  const data = await retireVaovaoMedia(req.params.id, req.params.mediaId, req.body, req.auth);
  return res.json({ success: true, data });
}

export async function updateMedia(req, res) {
  const data = await updateVaovaoMedia(req.params.id, req.params.mediaId, req.body, req.auth);
  return res.json({ success: true, data });
}

export async function downloadMedia(req, res) {
  const file = await downloadVaovaoMedia(req.params.id, req.params.mediaId, req.query, req.auth);
  return res.attachment(file.name).set("Content-Type", file.mime)
    .set("X-Content-Type-Options", "nosniff").send(Buffer.from(file.bytes));
}

export async function pendingArticles(req, res) {
  const data = await getPendingVaovaoArticles(req.query, req.auth);
  return res.json({ success: true, data });
}

export async function administrativeSubmission(req, res) {
  const data = await getAdministrativeVaovaoSubmission(req.params.id, req.params.numero, req.auth);
  return res.json({ success: true, data });
}

export async function approveSubmission(req, res) {
  const data = await decideVaovaoArticle(req.params.id, req.params.numero, "PUBLICATION", req.body, req.auth);
  return res.json({ success: true, data });
}

export async function refuseSubmission(req, res) {
  const data = await decideVaovaoArticle(req.params.id, req.params.numero, "REFUS", req.body, req.auth);
  return res.json({ success: true, data });
}

export async function requestCorrection(req, res) {
  const data = await decideVaovaoArticle(req.params.id, req.params.numero, "CORRECTION", req.body, req.auth);
  return res.json({ success: true, data });
}

export async function administrativeHistory(req, res) {
  const data = await getVaovaoAdministrativeHistory(req.params.id, req.query, req.auth);
  return res.json({ success: true, data });
}

// Module-scoped error handling also covers Express parser errors. Neither
// submitted content nor raw SQL errors are reflected or written to logs.
export function handleVaovaoError(error, req, res, next) {
  if (res.headersSent) return next(error);
  const statuses = {
    AUTH_REQUIRED: 401,
    VAOVAO_INVALID: 400,
    VAOVAO_INCOMPLETE: 400,
    VAOVAO_MEDIA_SIZE: 413,
    VAOVAO_MEDIA_TYPE: 415,
    VAOVAO_MEDIA_LIMIT: 409,
    VAOVAO_FORBIDDEN: 403,
    VAOVAO_NOT_FOUND: 404,
    VAOVAO_REVISION_CONFLICT: 409,
    VAOVAO_SUBMISSION_CONFLICT: 409,
    VAOVAO_PIN_REQUIRED: 400,
    VAOVAO_PIN_FORMAT_INVALID: 400,
    VAOVAO_PIN_INVALID: 403,
    VAOVAO_PIN_UNAVAILABLE: 503,
    VAOVAO_PIN_RATE_LIMITED: 429,
    VAOVAO_STATE_INVALID: 409,
    VAOVAO_UNAVAILABLE: 503,
    VAOVAO_CONSULTATIONS_UNAVAILABLE: 503,
    VAOVAO_STATISTICS_UNAVAILABLE: 503,
    VAOVAO_COMMENTS_UNAVAILABLE: 503,
    VAOVAO_COMMENTS_CLOSED: 409,
    VAOVAO_COMMENT_REVISION_CONFLICT: 409,
    VAOVAO_COMMENT_KEY_CONFLICT: 409,
    VAOVAO_FEATURE_UNAVAILABLE: 503,
    VAOVAO_FEATURE_CONFLICT: 409,
    VAOVAO_NOTIFICATIONS_UNAVAILABLE: 503,
    VAOVAO_NOTIFICATION_CONFLICT: 409,
  };
  let status = Object.hasOwn(statuses, error.code) ? statuses[error.code] : 500;
  let code = status === 500 ? "VAOVAO_INTERNAL_ERROR" : error.code;
  let message = status === 500 ? "Erreur serveur." : error.message;
  const pinMessages = {
    VAOVAO_PIN_REQUIRED: "Le PIN personnel est obligatoire.",
    VAOVAO_PIN_INVALID: "Vérification du PIN refusée.",
    VAOVAO_PIN_FORMAT_INVALID: "Le PIN doit comporter six chiffres.",
    VAOVAO_PIN_UNAVAILABLE: "Le service PIN transversal est indisponible.",
    VAOVAO_PIN_RATE_LIMITED: "Trop de tentatives de PIN. Réessayez plus tard.",
  };
  if (Object.hasOwn(pinMessages, code)) message = pinMessages[code];
  if (error.type === "entity.parse.failed" || error.type === "entity.too.large") {
    status = error.type === "entity.too.large" ? 413 : 400;
    code = "VAOVAO_INVALID";
    message = "Corps JSON invalide ou trop volumineux.";
  } else if (error.type === "charset.unsupported" || error.type === "encoding.unsupported") {
    status = 415;
    code = "VAOVAO_INVALID";
    message = "Encodage de requête non pris en charge.";
  } else if (["42P01", "42703", "42501", "IMAGE_PROCESSOR_UNAVAILABLE", "STORAGE_UNAVAILABLE",
    "STORAGE_UPLOAD_FAILED", "STORAGE_SIGN_URL_FAILED", "TEMPORARY_PHOTO_NOT_FOUND"].includes(error.code)) {
    status = 503;
    code = "VAOVAO_UNAVAILABLE";
    message = "Service VAOVAO indisponible.";
  } else if (["40001", "40P01", "23514", "23505"].includes(error.code)) {
    status = 409;
    code = "VAOVAO_STATE_INVALID";
    message = "Conflit avec l’état actuel. Rechargez l’article avant de réessayer.";
  } else if (["23503", "22P02", "22001"].includes(error.code)) {
    status = 400;
    code = "VAOVAO_INVALID";
    message = "Une valeur ou une référence est invalide.";
  }
  const response = { success: false, code, message };
  if (["VAOVAO_INVALID", "VAOVAO_INCOMPLETE"].includes(code) && statuses[error.code] === 400 && error.fields) {
    response.fields = error.fields;
  }
  return res.status(status).set("Cache-Control", "no-store").json(response);
}
