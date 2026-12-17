import { vaovaoAuthorJoins, VAOVAO_AUTHOR_PROJECTION, vaovaoAuthor, withVaovaoAuthor } from "./vaovaoAuthors.js";
import database from "../config/db.js";
import { vaovaoDeletionPermission } from "./vaovaoDeletion.policy.js";
import { verifyVaovaoDecisionPin } from "./vaovaoPin.adapter.js";
import { notifyVaovaoEditorialEvent } from "./vaovaoNotifications.service.js";
import {
  vaovaoError,
  normalizeVaovaoId,
  normalizeVaovaoInput,
  normalizeVaovaoDeletion,
  normalizeVaovaoLanguage,
  normalizeVaovaoList,
  normalizeVaovaoAction,
  normalizeVaovaoSubmissionNumber,
  validateVaovaoContent,
} from "./vaovaoValidation.js";

const EDITABLE = new Set(["BROUILLON", "A_CORRIGER", "REFUSE"]);
const PUBLISHED = new Set(["PUBLIE", "ARCHIVE"]);

export function actorFor(auth) {
  if (!auth?.compte?.id) throw vaovaoError("AUTH_REQUIRED", "Authentification requise.");
  return {
    id: normalizeVaovaoId(auth.compte.id),
    manager: auth.compte.role === "ADMIN" || auth.compte.role === "PASTEUR",
  };
}

function notFound() {
  throw vaovaoError("VAOVAO_NOT_FOUND", "Article introuvable.");
}

export function assertRevision(article, revision) {
  if (revision !== null && revision !== article.revision) {
    throw vaovaoError("VAOVAO_REVISION_CONFLICT", "L’article a changé. Rechargez-le avant de réessayer.");
  }
}

export function assertVisible(article, actor) {
  if (!article || article.date_suppression) notFound();
  const owner = article.id_compte_auteur === actor.id;
  if (!owner && !PUBLISHED.has(article.statut)
      && !(actor.manager && article.numero_derniere_soumission !== null)) notFound();
}

export async function lockedArticle(id, lock, includeAuthor = false) {
  const selection = `SELECT * FROM public.vaovao_article WHERE id = $1${lock ? ` FOR ${lock}` : ""}`;
  // The lock stays inside the article subquery: profile joins do not acquire
  // extra row locks. Mutation callers retain their original query unchanged.
  const sql = includeAuthor ? `SELECT article.*, ${VAOVAO_AUTHOR_PROJECTION}
    FROM (${selection}) article
    ${vaovaoAuthorJoins("article.id_compte_auteur")}` : selection;
  const result = await database.query(sql, [id]);
  return result.rows[0];
}

export function assertEditable(article, actor, revision) {
  assertVisible(article, actor);
  if (article.id_compte_auteur !== actor.id) {
    throw vaovaoError("VAOVAO_FORBIDDEN", "Seul l’auteur peut modifier cette copie de travail.");
  }
  if (!EDITABLE.has(article.statut)) {
    throw vaovaoError("VAOVAO_STATE_INVALID", "L’article est verrouillé dans son état actuel.");
  }
  assertRevision(article, revision);
}

export function assertSubmissionVisible(article, actor, number) {
  assertVisible(article, actor);
  if (number > (article.numero_derniere_soumission ?? 0)
      || (article.id_compte_auteur !== actor.id && !actor.manager
        && !(PUBLISHED.has(article.statut) && number === article.numero_derniere_soumission))) notFound();
}

async function validateReferences(values, article) {
  if (values.id_langue) {
    const result = await database.query(
      `SELECT id FROM public.langue WHERE id = $1 AND lower(code) IN ('fr', 'mg') FOR SHARE`,
      [values.id_langue],
    );
    if (!result.rows[0]) throw vaovaoError("VAOVAO_INVALID", "Langue de rédaction invalide.", ["id_langue"]);
  }
  if (values.id_categorie) {
    const result = await database.query(
      `SELECT id FROM public.vaovao_categorie WHERE id = $1 AND (actif OR id = $2) FOR SHARE`,
      [values.id_categorie, article?.id_categorie ?? null],
    );
    if (!result.rows[0]) throw vaovaoError("VAOVAO_INVALID", "Catégorie indisponible.", ["id_categorie"]);
  }
  if (!Object.hasOwn(values, "contenu")) return;
  const references = validateVaovaoContent(values.contenu);
  if (!references.length) return;
  if (!article) throw vaovaoError("VAOVAO_INVALID", "Aucun média n’est encore rattaché à ce brouillon.", ["contenu"]);
  const result = await database.query(
    `SELECT id, type_media FROM public.vaovao_media
      WHERE id_article = $1 AND date_retrait IS NULL AND id = ANY($2::uuid[]) FOR SHARE`,
    [article.id, [...new Set(references.map((reference) => reference.id))]],
  );
  const types = new Map(result.rows.map((row) => [row.id, row.type_media]));
  if (references.some((reference) => types.get(reference.id) !== reference.type)) {
    throw vaovaoError("VAOVAO_INVALID", "Média absent, retiré ou incompatible avec le contenu.", ["contenu"]);
  }
}

// Called within a transaction holding the article lock. No storage key or URL
// is returned. Download/upload belongs to the later protected media endpoints.
export async function detailFor(article, actor, number = null) {
  assertVisible(article, actor);
  const owner = article.id_compte_auteur === actor.id;
  const workingCopy = number === null && owner && !PUBLISHED.has(article.statut);
  const submissionNumber = number ?? article.numero_derniere_soumission;
  let editorial = article;
  if (!workingCopy) {
    const result = await database.query(
      `SELECT titre, resume, contenu, id_langue, id_categorie, date_soumission, revision_article
        FROM public.vaovao_soumission WHERE id_article = $1 AND numero_soumission = $2`,
      [article.id, submissionNumber],
    );
    editorial = result.rows[0];
    if (!editorial) throw vaovaoError("VAOVAO_UNAVAILABLE", "Version soumise indisponible.");
  }
  const media = workingCopy
    ? await database.query(
      `SELECT id, type_media, type_mime, taille_octets, nom_fichier, ordre, texte_alternatif
        FROM public.vaovao_media WHERE id_article = $1 AND date_retrait IS NULL ORDER BY ordre, id`,
      [article.id],
    )
    : await database.query(
      `SELECT m.id, m.type_media, m.type_mime, m.taille_octets, m.nom_fichier,
          sm.ordre, sm.texte_alternatif
        FROM public.vaovao_soumission_media sm
        JOIN public.vaovao_media m ON m.id_article = sm.id_article AND m.id = sm.id_media
        WHERE sm.id_article = $1 AND sm.numero_soumission = $2 ORDER BY sm.ordre, m.id`,
      [article.id, submissionNumber],
    );
  return {
    id: article.id,
    id_compte_auteur: article.id_compte_auteur,
    ...(Object.hasOwn(article, "auteur") ? { auteur: vaovaoAuthor(article.auteur) } : {}),
    statut: article.statut,
    revision: article.revision,
    numero_derniere_soumission: article.numero_derniere_soumission,
    numero_soumission: workingCopy ? null : submissionNumber,
    titre: editorial.titre,
    resume: editorial.resume,
    contenu: editorial.contenu,
    id_langue: editorial.id_langue,
    id_categorie: editorial.id_categorie,
    date_creation: article.date_creation,
    date_modification: workingCopy ? article.date_modification : editorial.date_soumission,
    date_publication: article.date_publication,
    date_archivage_prevue: article.date_archivage_prevue,
    date_archivage: article.date_archivage,
    source: workingCopy ? "COPIE_TRAVAIL" : "SOUMISSION",
    medias: media.rows,
    actions: {
      modifier: workingCopy && EDITABLE.has(article.statut),
      ...vaovaoDeletionPermission(article, actor),
    },
  };
}

export async function getVaovaoCategories(auth, lang, includeInactive) {
  actorFor(auth);
  const language = normalizeVaovaoLanguage(lang);
  if (includeInactive !== undefined && includeInactive !== "1") {
    throw vaovaoError("VAOVAO_INVALID", "Filtre de catégories invalide.", ["inclure_inactives"]);
  }
  const result = await database.query(
    `SELECT c.id, c.code, c.ordre, coalesce(t.libelle, c.code) AS libelle
      FROM public.vaovao_categorie c
      LEFT JOIN LATERAL (
        SELECT tr.libelle FROM public.vaovao_categorie_traduction tr
        JOIN public.langue l ON l.id = tr.id_langue
        WHERE tr.id_categorie = c.id AND lower(l.code) IN ($1, 'fr')
        ORDER BY (lower(l.code) = $1) DESC, l.code, tr.id LIMIT 1
      ) t ON true
      WHERE ${includeInactive === "1" ? "true" : "c.actif"} ORDER BY c.ordre, c.id`,
    [language],
  );
  return result.rows;
}

export async function createVaovaoDraft(body, auth) {
  const actor = actorFor(auth);
  const { values } = normalizeVaovaoInput(body);
  return database.transaction(async () => {
    await validateReferences(values);
    const result = await database.query(
      `INSERT INTO public.vaovao_article (id_compte_auteur, titre, resume, contenu, id_langue, id_categorie)
        VALUES ($1, $2, $3, $4::jsonb, $5, $6) RETURNING *`,
      [actor.id, values.titre ?? null, values.resume ?? null,
        values.contenu == null ? null : JSON.stringify(values.contenu),
        values.id_langue ?? null, values.id_categorie ?? null],
    );
    return detailFor(result.rows[0], actor);
  });
}

export async function updateVaovaoDraft(id, body, auth) {
  const actor = actorFor(auth);
  const articleId = normalizeVaovaoId(id);
  const { values, revision } = normalizeVaovaoInput(body, { update: true });
  return database.transaction(async () => {
    const article = await lockedArticle(articleId, "UPDATE");
    assertEditable(article, actor, revision);
    await validateReferences(values, article);
    const updated = { ...article, ...values };
    const result = await database.query(
      `UPDATE public.vaovao_article SET titre = $1, resume = $2, contenu = $3::jsonb,
          id_langue = $4, id_categorie = $5, revision = revision + 1,
          date_modification = greatest(clock_timestamp(), date_modification + interval '1 microsecond')
        WHERE id = $6 AND revision = $7 RETURNING *`,
      [updated.titre, updated.resume, updated.contenu == null ? null : JSON.stringify(updated.contenu),
        updated.id_langue, updated.id_categorie, articleId, revision],
    );
    if (!result.rows[0]) throw vaovaoError("VAOVAO_REVISION_CONFLICT", "L’article a changé.");
    return detailFor(result.rows[0], actor);
  });
}

export async function submitVaovaoArticle(id, body, auth) {
  const actor = actorFor(auth);
  const articleId = normalizeVaovaoId(id);
  const revision = normalizeVaovaoAction(body);
  return database.transaction(async () => {
    const article = await lockedArticle(articleId, "UPDATE");
    assertEditable(article, actor, revision);
    const missing = ["titre", "resume", "contenu", "id_langue", "id_categorie"]
      .filter((field) => !article[field] || (typeof article[field] === "string" && !article[field].trim()));
    if (article.contenu && !hasContent(article.contenu.blocs)) missing.push("contenu");
    if (missing.length) {
      throw vaovaoError("VAOVAO_INCOMPLETE", "L’article est incomplet pour la soumission.", [...new Set(missing)]);
    }
    // Validate the entire working copy, not just fields last edited by the API.
    normalizeVaovaoInput({ titre: article.titre, resume: article.resume, contenu: article.contenu,
      id_langue: article.id_langue, id_categorie: article.id_categorie });
    await validateReferences({ ...article }, { ...article, id_categorie: null });
    const count = await database.query(
      `SELECT count(*)::integer AS total FROM public.vaovao_media
        WHERE id_article = $1 AND date_retrait IS NULL`, [articleId],
    );
    if (count.rows[0].total > 10) throw vaovaoError("VAOVAO_MEDIA_LIMIT", "Dix fichiers actifs au maximum.");
    // Keep all timestamps in PostgreSQL: Date serialization loses microseconds.
    // The snapshot is inserted BEFORE its references and the article pointer.
    await database.query(
      `INSERT INTO public.vaovao_soumission
        (id_article, numero_soumission, revision_article, date_soumission,
          titre, resume, contenu, id_langue, id_categorie)
        SELECT id, coalesce(numero_derniere_soumission, 0) + 1, revision + 1,
          greatest(clock_timestamp(), date_modification + interval '1 microsecond'),
          titre, resume, contenu, id_langue, id_categorie
        FROM public.vaovao_article WHERE id = $1`, [articleId],
    );
    const number = (article.numero_derniere_soumission ?? 0) + 1;
    await database.query(
      `INSERT INTO public.vaovao_soumission_media
        (id_article, numero_soumission, id_media, ordre, texte_alternatif)
        SELECT id_article, $2, id, ordre, texte_alternatif FROM public.vaovao_media
        WHERE id_article = $1 AND date_retrait IS NULL ORDER BY ordre, id`, [articleId, number],
    );
    const result = await database.query(
      `UPDATE public.vaovao_article a SET statut = 'EN_ATTENTE', revision = a.revision + 1,
          numero_derniere_soumission = s.numero_soumission, date_modification = s.date_soumission
        FROM public.vaovao_soumission s WHERE a.id = $1 AND a.revision = $3
          AND s.id_article = a.id AND s.numero_soumission = $2 RETURNING a.*`,
      [articleId, number, revision],
    );
    if (!result.rows[0]) throw vaovaoError("VAOVAO_REVISION_CONFLICT", "L’article a changé.");
    const event = await database.query(
      `INSERT INTO public.vaovao_historique
        (id_article, id_compte_acteur, numero_soumission, revision_article,
          action, statut_avant, statut_apres, date_action)
        SELECT id, $2, numero_derniere_soumission, revision, 'SOUMISSION', $3, statut,
          date_modification FROM public.vaovao_article WHERE id = $1 RETURNING id`,
      [articleId, actor.id, article.statut],
    );
    await notifyVaovaoEditorialEvent(event.rows[0].id);
    return detailFor(result.rows[0], actor);
  });
}

function hasContent(blocks) {
  return Array.isArray(blocks) && blocks.some((block) =>
    ["image", "piece_jointe"].includes(block.type)
    || block.fragments?.some((fragment) => fragment.texte?.trim())
    || block.elements?.some((element) => hasContent(element.blocs)));
}

export async function getVaovaoSubmission(id, number, auth) {
  const actor = actorFor(auth);
  const articleId = normalizeVaovaoId(id);
  const submissionNumber = normalizeVaovaoSubmissionNumber(number);
  return database.transaction(async () => {
    const article = await lockedArticle(articleId, "SHARE", true);
    assertSubmissionVisible(article, actor, submissionNumber);
    return detailFor(article, actor, submissionNumber);
  });
}

export async function getVaovaoArticle(id, auth) {
  const actor = actorFor(auth);
  const articleId = normalizeVaovaoId(id);
  return database.transaction(async () => {
    // Shared readers coexist; a concurrent deletion waits until this read ends.
    const article = await lockedArticle(articleId, "SHARE", true);
    return detailFor(article, actor);
  });
}

export async function getMyVaovaoArticles(query, auth) {
  const actor = actorFor(auth);
  const { page, limit, statut, search } = normalizeVaovaoList(query);
  return database.transaction(async () => {
    await database.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    // Only this account's rows are selected. Published fields come from the
    // approved snapshot even if a historical working copy differs.
    const tables = `FROM public.vaovao_article a
      LEFT JOIN public.vaovao_soumission s ON s.id_article = a.id
        AND s.numero_soumission = a.numero_derniere_soumission AND a.statut IN ('PUBLIE', 'ARCHIVE')`;
    const filters = `WHERE a.id_compte_auteur = $1 AND a.date_suppression IS NULL
        AND ($2::text IS NULL OR a.statut = $2)
        AND position(lower($3) in lower(coalesce(s.titre, a.titre, '') || ' '
          || coalesce(s.resume, a.resume, ''))) > 0`;
    const selection = `${tables} ${filters}`;
    const parameters = [actor.id, statut, search];
    const count = await database.query(`SELECT count(*)::integer AS total ${selection}`, parameters);
    const result = await database.query(
      `SELECT a.id, a.statut, a.revision, a.numero_derniere_soumission,
          coalesce(s.titre, a.titre) AS titre, coalesce(s.resume, a.resume) AS resume,
          coalesce(s.id_langue, a.id_langue) AS id_langue,
          coalesce(s.id_categorie, a.id_categorie) AS id_categorie,
          a.date_creation, coalesce(s.date_soumission, a.date_modification) AS date_modification,
          a.date_publication, a.date_archivage_prevue, a.date_archivage, ${VAOVAO_AUTHOR_PROJECTION}
        ${tables} ${vaovaoAuthorJoins("a.id_compte_auteur")} ${filters} ORDER BY a.date_modification DESC, a.id DESC LIMIT $4 OFFSET $5`,
      [...parameters, limit, (page - 1) * limit],
    );
    const total = count.rows[0].total;
    return {
      articles: result.rows.map((article) => ({
        ...withVaovaoAuthor(article),
        actions: { modifier: EDITABLE.has(article.statut),
          ...vaovaoDeletionPermission({ ...article, id_compte_auteur: actor.id }, actor) },
      })),
      pagination: { page, limit, total, total_pages: Math.ceil(total / limit) },
    };
  });
}

export async function deleteVaovaoArticle(id, body, auth) {
  const actor = actorFor(auth);
  const articleId = normalizeVaovaoId(id);
  const input = normalizeVaovaoDeletion(body);
  function authorize(article) {
    if (!article) {
      if (actor.manager) return;
      notFound();
    }
    const owner = article.id_compte_auteur === actor.id;
    if ((!owner && !actor.manager) || (!owner && article.statut === "BROUILLON")) notFound();
    // Evaluate rights even on retained deleted rows: archived articles never qualify.
    const permission = vaovaoDeletionPermission({ ...article, date_suppression: null }, actor);
    if (!permission.supprimer) throw vaovaoError("VAOVAO_FORBIDDEN", "Suppression interdite dans cet état.");
    return permission;
  }
  const initial = await lockedArticle(articleId);
  const permission = authorize(initial);
  if (!initial || initial.date_suppression) return;
  assertRevision(initial, input.revision);
  if (permission.supprimer_pin_requis) {
    if (input.pin === undefined || input.pin === null || input.pin === "") {
      throw vaovaoError("VAOVAO_PIN_REQUIRED", "Le PIN personnel est obligatoire.");
    }
    if (typeof input.pin !== "string" || !/^\d{6}$/.test(input.pin)) {
      throw vaovaoError("VAOVAO_PIN_FORMAT_INVALID", "Le PIN doit comporter six chiffres.");
    }
    // SEC-PIN-001 commits attempts independently from the business transaction.
    const verified = await verifyVaovaoDecisionPin({ actor: auth.compte, id_article: articleId,
      revision: initial.revision, action: "SUPPRESSION", pin: input.pin });
    if (verified !== true) throw vaovaoError("VAOVAO_PIN_INVALID", "Vérification du PIN refusée.");
  }
  return database.transaction(async () => {
    const article = await lockedArticle(articleId, "UPDATE");
    authorize(article);
    if (!article || article.date_suppression) return;
    assertRevision(article, input.revision);
    if (article.revision !== initial.revision || article.statut !== initial.statut
        || article.id_compte_auteur !== initial.id_compte_auteur) {
      throw vaovaoError("VAOVAO_REVISION_CONFLICT", "L’article a changé. Rechargez-le avant de réessayer.");
    }
    const deleted = await database.query(
      `UPDATE public.vaovao_article SET
          date_suppression = greatest(statement_timestamp(), date_modification + interval '1 microsecond',
            date_publication, date_archivage),
          date_modification = greatest(statement_timestamp(), date_modification + interval '1 microsecond',
            date_publication, date_archivage),
          id_compte_suppression = $2, revision = revision + 1
        WHERE id = $1 AND revision = $3 RETURNING id`,
      [articleId, actor.id, article.revision],
    );
    if (!deleted.rows[0]) throw vaovaoError("VAOVAO_REVISION_CONFLICT", "L’article a changé.");
    // Read the exact PostgreSQL timestamp: a JS Date would lose microseconds
    // and fail the event/date consistency checks in migration 28.
    await database.query(
      `INSERT INTO public.vaovao_historique
        (id_article, id_compte_acteur, numero_soumission, revision_article, action,
          statut_avant, statut_apres, date_action)
        SELECT id, $2, numero_derniere_soumission, revision, 'SUPPRESSION',
          statut, statut, date_modification FROM public.vaovao_article WHERE id = $1`,
      [articleId, actor.id],
    );
  });
}
