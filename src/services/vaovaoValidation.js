import { Buffer } from "node:buffer";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EDITORIAL_FIELDS = new Set(["titre", "resume", "contenu", "id_langue", "id_categorie"]);
const STATUSES = new Set(["BROUILLON", "EN_ATTENTE", "A_CORRIGER", "REFUSE", "PUBLIE", "ARCHIVE"]);

export function vaovaoError(code, message, fields) {
  const error = new Error(message);
  error.code = code;
  if (fields) error.fields = fields;
  return error;
}

function invalid(field) {
  throw vaovaoError("VAOVAO_INVALID", "Données VAOVAO invalides.", [field]);
}

function objectFields(value, allowed, field) {
  if (!value || typeof value !== "object" || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      || Object.keys(value).some((key) => !allowed.has(key))) invalid(field);
}

function text(value, field, maxLength) {
  if (typeof value !== "string" || value.includes("\0") || !value.isWellFormed()
      || [...value].length > maxLength) invalid(field);
  return value;
}

export function normalizeVaovaoId(value, field = "id") {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) invalid(field);
  return value.toLowerCase();
}

export function normalizeVaovaoRevision(value) {
  if (!Number.isInteger(value) || value < 1 || value >= 2147483647) invalid("revision");
  return value;
}

export function normalizeVaovaoLanguage(value = "fr") {
  if (value !== "fr" && value !== "mg") invalid("lang");
  return value;
}

// Count PostgreSQL jsonb's textual spacing as well as the UTF-8 payload.
function jsonStorageBytes(value, depth = 0) {
  if (depth > 8 && value && typeof value === "object") invalid("contenu");
  if (typeof value === "string") {
    text(value, "contenu", 262144);
    return Buffer.byteLength(JSON.stringify(value), "utf8");
  }
  if (Array.isArray(value)) {
    return 2 + Math.max(0, value.length - 1) * 2
      + value.reduce((sum, item) => sum + jsonStorageBytes(item, depth + 1), 0);
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    return 2 + Math.max(0, entries.length - 1) * 2 + entries.reduce((sum, [key, item]) =>
      sum + jsonStorageBytes(key, depth + 1) + 2 + jsonStorageBytes(item, depth + 1), 0);
  }
  if (typeof value !== "boolean" && (typeof value !== "number" || !Number.isFinite(value))) {
    invalid("contenu");
  }
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

function validateFragments(fragments) {
  if (!Array.isArray(fragments)) invalid("contenu");
  for (const fragment of fragments) {
    objectFields(fragment, new Set(["texte", "marques", "lien"]), "contenu");
    text(fragment.texte, "contenu", 262144);
    if (fragment.marques !== undefined && (!Array.isArray(fragment.marques)
        || new Set(fragment.marques).size !== fragment.marques.length
        || fragment.marques.some((mark) => mark !== "gras" && mark !== "italique"))) {
      invalid("contenu");
    }
    if (fragment.lien !== undefined) {
      text(fragment.lien, "contenu", 2048);
      let url;
      try { url = new URL(fragment.lien); } catch { invalid("contenu"); }
      if (!/^https?:\/\//i.test(fragment.lien) || !["http:", "https:"].includes(url.protocol)
          || url.username || url.password) invalid("contenu");
    }
  }
}

function validateBlocks(blocks, references, counter) {
  if (!Array.isArray(blocks)) invalid("contenu");
  for (const block of blocks) {
    counter.count += 1;
    if (counter.count > 200) invalid("contenu");
    if (block?.type === "liste") {
      objectFields(block, new Set(["type", "ordonnee", "elements"]), "contenu");
      if (typeof block.ordonnee !== "boolean" || !Array.isArray(block.elements)) invalid("contenu");
      for (const element of block.elements) {
        objectFields(element, new Set(["blocs"]), "contenu");
        validateBlocks(element.blocs, references, counter);
      }
    } else if (["paragraphe", "titre", "citation"].includes(block?.type)) {
      const fields = new Set(["type", "fragments"]);
      if (block.type === "titre") fields.add("niveau");
      objectFields(block, fields, "contenu");
      if (block.type === "titre" && ![2, 3, 4].includes(block.niveau)) invalid("contenu");
      validateFragments(block.fragments);
    } else if (["image", "piece_jointe"].includes(block?.type)) {
      objectFields(block, new Set(["type", "idMedia", "legende"]), "contenu");
      const id = normalizeVaovaoId(block.idMedia, "contenu");
      if (block.legende !== undefined) text(block.legende, "contenu", 1000);
      references.push({ id, type: block.type === "image" ? "IMAGE" : "PDF" });
    } else {
      invalid("contenu");
    }
  }
}

export function validateVaovaoContent(value) {
  if (value === null) return [];
  objectFields(value, new Set(["version", "blocs"]), "contenu");
  if (value.version !== 1 || jsonStorageBytes(value) > 262144) invalid("contenu");
  const references = [];
  validateBlocks(value.blocs, references, { count: 0 });
  return references;
}

export function normalizeVaovaoInput(body, { update = false } = {}) {
  const allowed = new Set(EDITORIAL_FIELDS);
  if (update) allowed.add("revision");
  objectFields(body, allowed, "body");
  const values = {};
  for (const field of EDITORIAL_FIELDS) {
    if (!Object.hasOwn(body, field)) continue;
    const value = body[field];
    if (field === "titre" || field === "resume") {
      values[field] = value === null ? null : text(value, field, field === "titre" ? 200 : 1000).trim();
    } else if (field === "contenu") {
      validateVaovaoContent(value);
      values.contenu = value;
    } else {
      values[field] = value === null ? null : normalizeVaovaoId(value, field);
    }
  }
  if (update && Object.keys(values).length === 0) invalid("body");
  return { values, revision: update ? normalizeVaovaoRevision(body.revision) : null };
}

export function normalizeVaovaoDeletion(body = {}) {
  objectFields(body, new Set(["revision", "pin"]), "body");
  return { revision: Object.hasOwn(body, "revision") ? normalizeVaovaoRevision(body.revision) : null, pin: body.pin };
}

export function normalizeVaovaoAction(body) {
  objectFields(body, new Set(["revision"]), "body");
  return normalizeVaovaoRevision(body.revision);
}

export function normalizeVaovaoMediaInput(body, multipart = false) {
  objectFields(body, new Set(["revision", "texte_alternatif"]), "body");
  let revision = body.revision;
  if (multipart) {
    if (typeof revision !== "string" || !/^[1-9]\d{0,9}$/.test(revision)) invalid("revision");
    revision = Number(revision);
  }
  const result = { revision: normalizeVaovaoRevision(revision) };
  if (Object.hasOwn(body, "texte_alternatif")) {
    result.texte_alternatif = body.texte_alternatif === null ? null
      : text(body.texte_alternatif, "texte_alternatif", 300).trim() || null;
  }
  return result;
}

export function normalizeVaovaoSubmissionNumber(value) {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value)
      || Number(value) > 2147483647) invalid("numero_soumission");
  return Number(value);
}

export function normalizeVaovaoList(query = {}) {
  objectFields(query, new Set(["page", "limit", "statut", "q", "lang"]), "query");
  const page = query.page ?? "1";
  const limit = query.limit ?? "20";
  if (typeof page !== "string" || !/^[1-9]\d{0,6}$/.test(page)) invalid("page");
  if (typeof limit !== "string" || !/^[1-9]\d?$/.test(limit) || Number(limit) > 50) invalid("limit");
  if (query.statut !== undefined && !STATUSES.has(query.statut)) invalid("statut");
  const search = query.q === undefined ? "" : text(query.q, "q", 200).trim();
  normalizeVaovaoLanguage(query.lang);
  return { page: Number(page), limit: Number(limit), statut: query.statut ?? null, search };
}

export function normalizeVaovaoAdminList(query = {}) {
  objectFields(query, new Set(["page", "limit", "q", "lang"]), "query");
  return { ...normalizeVaovaoList(query), lang: normalizeVaovaoLanguage(query.lang) };
}

export function normalizeVaovaoHistoryQuery(query = {}) {
  objectFields(query, new Set(["page", "limit"]), "query");
  return normalizeVaovaoList(query);
}

export function normalizeVaovaoPublicationList(query = {}) {
  objectFields(query, new Set(["page", "limit", "q", "lang", "categorie", "langue", "du", "au"]), "query");
  const base = normalizeVaovaoAdminList(Object.fromEntries(
    Object.entries(query).filter(([key]) => ["page", "limit", "q", "lang"].includes(key)),
  ));
  const category = query.categorie === undefined ? null : normalizeVaovaoId(query.categorie, "categorie");
  if (query.langue !== undefined && !["fr", "mg"].includes(query.langue)) invalid("langue");
  function date(value, field) {
    if (value === undefined) return null;
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)
        || value < "0001-01-01" || value > "9998-12-31") invalid(field);
    const parsed = new Date(`${value}T00:00:00Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) invalid(field);
    return value;
  }
  const from = date(query.du, "du"), to = date(query.au, "au");
  if (from && to && from > to) invalid("au");
  return { ...base, category, language: query.langue ?? null, from, to };
}

export function normalizeVaovaoDecision(body, action) {
  objectFields(body, new Set(["revision", "pin", "motif"]), "body");
  const revision = normalizeVaovaoRevision(body.revision);
  const motif = body.motif == null ? null : text(body.motif, "motif", 5000).trim() || null;
  if (["REFUS", "CORRECTION"].includes(action) && !motif) invalid("motif");
  if (body.pin === undefined || body.pin === null || body.pin === "") {
    throw vaovaoError("VAOVAO_PIN_REQUIRED", "Le PIN personnel est obligatoire.");
  }
  if (typeof body.pin !== "string" || !/^\d{6}$/.test(body.pin)) {
    throw vaovaoError("VAOVAO_PIN_FORMAT_INVALID", "Le PIN doit comporter six chiffres.");
  }
  return { revision, motif, pin: body.pin };
}
