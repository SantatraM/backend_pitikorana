import { randomUUID } from "node:crypto";
import database from "../config/db.js";
import { actorFor, lockedArticle, assertEditable, assertVisible, assertSubmissionVisible } from "./vaovao.service.js";
import { normalizeVaovaoId, normalizeVaovaoAction, normalizeVaovaoMediaInput,
  normalizeVaovaoSubmissionNumber, validateVaovaoContent, vaovaoError } from "./vaovaoValidation.js";
import { prepareVaovaoFile } from "./vaovaoFile.service.js";
import { getVaovaoUploadBucket, storeVaovaoFile, readVaovaoFile } from "./vaovaoStorage.service.js";

const PUBLIC_MEDIA_FIELDS = "id, type_media, type_mime, taille_octets, nom_fichier, ordre, texte_alternatif";

async function activeMedia(articleId) {
  const result = await database.query(
    `SELECT ${PUBLIC_MEDIA_FIELDS} FROM public.vaovao_media
      WHERE id_article = $1 AND date_retrait IS NULL ORDER BY ordre, id`, [articleId],
  );
  return result.rows;
}

function findMedia(rows, id) {
  const media = rows.find((row) => row.id === id);
  if (!media) throw vaovaoError("VAOVAO_NOT_FOUND", "Média introuvable.");
  return media;
}

async function advanceRevision(article, content = article.contenu) {
  const result = await database.query(
    `UPDATE public.vaovao_article SET contenu = $3::jsonb, revision = revision + 1,
      date_modification = greatest(clock_timestamp(), date_modification + interval '1 microsecond')
      WHERE id = $1 AND revision = $2 RETURNING revision`,
    [article.id, article.revision, content === null ? null : JSON.stringify(content)],
  );
  if (!result.rows[0]) throw vaovaoError("VAOVAO_REVISION_CONFLICT", "L’article a changé.");
  return result.rows[0].revision;
}

function replacementContent(article, oldMedia, id, type) {
  if (!oldMedia || article.contenu === null) return article.contenu;
  const references = validateVaovaoContent(article.contenu);
  if (!references.some((reference) => reference.id === oldMedia.id)) return article.contenu;
  if (oldMedia.type_media !== type) {
    throw vaovaoError("VAOVAO_STATE_INVALID", "Retirez la référence du contenu avant de changer le type du média.");
  }
  const content = structuredClone(article.contenu);
  function replace(blocks) {
    for (const block of blocks) {
      if (["image", "piece_jointe"].includes(block.type) && block.idMedia.toLowerCase() === oldMedia.id) block.idMedia = id;
      for (const element of block.elements ?? []) replace(element.blocs);
    }
  }
  replace(content.blocs);
  validateVaovaoContent(content);
  return content;
}

export async function uploadVaovaoMedia(id, body, file, auth, replaceId = null) {
  const actor = actorFor(auth);
  const articleId = normalizeVaovaoId(id);
  const oldId = replaceId === null ? null : normalizeVaovaoId(replaceId, "id_media");
  const input = normalizeVaovaoMediaInput(body, true);
  let storageAttempted = false;
  try {
    return await database.transaction(async () => {
      const article = await lockedArticle(articleId, "UPDATE");
      assertEditable(article, actor, input.revision);
      const rows = await activeMedia(articleId);
      const oldMedia = oldId === null ? null : findMedia(rows, oldId);
      if (!oldMedia && rows.length >= 10) throw vaovaoError("VAOVAO_MEDIA_LIMIT", "Dix fichiers actifs au maximum.");
      const prepared = await prepareVaovaoFile(file);
      const mediaId = randomUUID();
      const content = replacementContent(article, oldMedia, mediaId, prepared.type);
      const alternative = Object.hasOwn(input, "texte_alternatif") ? input.texte_alternatif : oldMedia?.texte_alternatif ?? null;
      if (prepared.type !== "IMAGE" && alternative !== null) {
        throw vaovaoError("VAOVAO_INVALID", "Le texte alternatif est réservé aux images.", ["texte_alternatif"]);
      }
      const bucket = await getVaovaoUploadBucket();
      const path = `vaovao/${articleId}/${mediaId}.${prepared.extension}`;
      storageAttempted = true;
      const locator = await storeVaovaoFile(bucket, path, prepared.bytes, prepared.mime);
      if (oldMedia) {
        await database.query(
          `UPDATE public.vaovao_media SET date_retrait = greatest(clock_timestamp(), date_creation)
            WHERE id_article = $1 AND id = $2 AND date_retrait IS NULL`, [articleId, oldId],
        );
      }
      const occupied = new Set(rows.map((row) => row.ordre));
      const order = oldMedia?.ordre ?? Array.from({ length: 10 }, (_, index) => index + 1)
        .find((position) => !occupied.has(position));
      const result = await database.query(
        `INSERT INTO public.vaovao_media (id, id_article, type_media, type_mime, taille_octets,
          cle_stockage, nom_fichier, ordre, texte_alternatif, date_creation)
          SELECT $1, id, $3, $4, $5, $6, $7, $8, $9, greatest(clock_timestamp(), date_creation)
          FROM public.vaovao_article WHERE id = $2 RETURNING ${PUBLIC_MEDIA_FIELDS}`,
        [mediaId, articleId, prepared.type, prepared.mime, prepared.bytes.length,
          locator, prepared.name, order, alternative],
      );
      if (!result.rows[0]) throw vaovaoError("VAOVAO_REVISION_CONFLICT", "L’article a changé.");
      const revision = await advanceRevision(article, content);
      return { revision, media: result.rows[0] };
    });
  } catch (error) {
    // Storage and SQL cannot commit atomically. In particular a lost COMMIT
    // acknowledgement must never cause deletion of a possibly committed file.
    // Any unreferenced private object needs manual reconciliation, not a purge.
    if (storageAttempted) console.error("VAOVAO_UPLOAD_RECONCILIATION_REQUIRED");
    throw error;
  }
}

export async function retireVaovaoMedia(id, mediaId, body, auth) {
  const actor = actorFor(auth);
  const articleId = normalizeVaovaoId(id);
  const targetId = normalizeVaovaoId(mediaId, "id_media");
  const revision = normalizeVaovaoAction(body);
  return database.transaction(async () => {
    const article = await lockedArticle(articleId, "UPDATE");
    assertEditable(article, actor, revision);
    findMedia(await activeMedia(articleId), targetId);
    if (validateVaovaoContent(article.contenu).some((reference) => reference.id === targetId)) {
      throw vaovaoError("VAOVAO_STATE_INVALID", "Retirez d’abord la référence du contenu de travail.");
    }
    await database.query(
      `UPDATE public.vaovao_media SET date_retrait = greatest(clock_timestamp(), date_creation)
        WHERE id_article = $1 AND id = $2 AND date_retrait IS NULL`, [articleId, targetId],
    );
    return { revision: await advanceRevision(article), id_media: targetId };
  });
}

export async function updateVaovaoMedia(id, mediaId, body, auth) {
  const actor = actorFor(auth);
  const articleId = normalizeVaovaoId(id);
  const targetId = normalizeVaovaoId(mediaId, "id_media");
  const input = normalizeVaovaoMediaInput(body);
  if (!Object.hasOwn(input, "texte_alternatif")) throw vaovaoError("VAOVAO_INVALID", "Texte alternatif requis.");
  return database.transaction(async () => {
    const article = await lockedArticle(articleId, "UPDATE");
    assertEditable(article, actor, input.revision);
    const media = findMedia(await activeMedia(articleId), targetId);
    if (media.type_media !== "IMAGE" && input.texte_alternatif !== null) {
      throw vaovaoError("VAOVAO_INVALID", "Le texte alternatif est réservé aux images.");
    }
    const result = await database.query(
      `UPDATE public.vaovao_media SET texte_alternatif = $3
        WHERE id_article = $1 AND id = $2 AND date_retrait IS NULL RETURNING ${PUBLIC_MEDIA_FIELDS}`,
      [articleId, targetId, input.texte_alternatif],
    );
    if (!result.rows[0]) throw vaovaoError("VAOVAO_REVISION_CONFLICT", "Le média a changé.");
    return { revision: await advanceRevision(article), media: result.rows[0] };
  });
}

export async function downloadVaovaoMedia(id, mediaId, query, auth) {
  const actor = actorFor(auth);
  const articleId = normalizeVaovaoId(id);
  const targetId = normalizeVaovaoId(mediaId, "id_media");
  if (!query || Object.keys(query).some((key) => key !== "numero_soumission")) {
    throw vaovaoError("VAOVAO_INVALID", "Paramètres de téléchargement invalides.");
  }
  const explicit = query.numero_soumission === undefined ? null : normalizeVaovaoSubmissionNumber(query.numero_soumission);
  return database.transaction(async () => {
    const article = await lockedArticle(articleId, "SHARE");
    assertVisible(article, actor);
    const working = explicit === null && actor.id === article.id_compte_auteur
      && !["PUBLIE", "ARCHIVE"].includes(article.statut);
    const number = explicit ?? article.numero_derniere_soumission;
    if (!working) assertSubmissionVisible(article, actor, number);
    const result = working
      ? await database.query(
        `SELECT id, cle_stockage, nom_fichier, type_mime, taille_octets FROM public.vaovao_media
          WHERE id_article = $1 AND id = $2 AND date_retrait IS NULL`, [articleId, targetId],
      )
      : await database.query(
        `SELECT m.id, m.cle_stockage, m.nom_fichier, m.type_mime, m.taille_octets
          FROM public.vaovao_soumission_media sm JOIN public.vaovao_media m
            ON m.id_article = sm.id_article AND m.id = sm.id_media
          WHERE sm.id_article = $1 AND sm.id_media = $2 AND sm.numero_soumission = $3`,
        [articleId, targetId, number],
      );
    const media = result.rows[0];
    if (!media) throw vaovaoError("VAOVAO_NOT_FOUND", "Média introuvable.");
    // Keep the shared article lock through retrieval; deletion/retirement must
    // wait, and no public or signed URL survives a subsequent deletion.
    const bytes = await readVaovaoFile(media.cle_stockage, articleId);
    if (bytes.length !== Number(media.taille_octets)) {
      throw vaovaoError("VAOVAO_UNAVAILABLE", "Objet stocké incohérent.");
    }
    return { bytes, name: media.nom_fichier, mime: media.type_mime };
  });
}
