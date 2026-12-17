import { vaovaoAuthorJoins, VAOVAO_AUTHOR_PROJECTION, withVaovaoAuthor } from "./vaovaoAuthors.js";
import database from "../config/db.js";
import { actorFor, lockedArticle, detailFor } from "./vaovao.service.js";
import { normalizeVaovaoId, normalizeVaovaoLanguage, normalizeVaovaoHistoryQuery,
  normalizeVaovaoPublicationList, vaovaoError } from "./vaovaoValidation.js";

export async function listVaovaoPublications(query, auth, archived = false) {
  actorFor(auth);
  const { page, limit, search, lang, category, language, from, to } = normalizeVaovaoPublicationList(query);
  return database.transaction(async () => {
    await database.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    // Never search/project the working copy, including for an article's author.
    const selection = `FROM public.vaovao_article a
      JOIN public.vaovao_soumission s ON s.id_article = a.id
        AND s.numero_soumission = a.numero_derniere_soumission
      JOIN public.langue l ON l.id = s.id_langue
      WHERE a.statut = $1 AND a.date_suppression IS NULL
        AND ($2::uuid IS NULL OR s.id_categorie = $2)
        AND ($3::text IS NULL OR lower(l.code) = $3)
        AND ($4::date IS NULL OR a.date_publication >= ($4::date::timestamp AT TIME ZONE 'Indian/Antananarivo'))
        AND ($5::date IS NULL OR a.date_publication < (($5::date + 1)::timestamp AT TIME ZONE 'Indian/Antananarivo'))
        AND position(lower($6) in lower(s.titre || ' ' || s.resume)) > 0`;
    const parameters = [archived ? "ARCHIVE" : "PUBLIE", category, language, from, to, search];
    const count = await database.query(`SELECT count(*)::integer AS total ${selection}`, parameters);
    const result = await database.query(
      `SELECT publication.*, ${VAOVAO_AUTHOR_PROJECTION}, c.code AS categorie_code, coalesce(t.libelle, c.code) AS categorie_libelle
      FROM (SELECT a.id, a.statut, a.revision, s.numero_soumission,
        s.titre, s.resume, s.id_langue, s.id_categorie, lower(l.code) AS langue_code,
        a.date_publication, a.date_archivage
        ${selection} ORDER BY a.date_publication DESC, a.id DESC LIMIT $7 OFFSET $8) publication
      LEFT JOIN public.vaovao_article publication_author_article ON publication_author_article.id = publication.id
      ${vaovaoAuthorJoins("publication_author_article.id_compte_auteur")}
      JOIN public.vaovao_categorie c ON c.id = publication.id_categorie
      LEFT JOIN LATERAL (
        SELECT tr.libelle FROM public.vaovao_categorie_traduction tr
        JOIN public.langue cl ON cl.id = tr.id_langue
        WHERE tr.id_categorie = c.id AND lower(cl.code) IN ($9, 'fr')
        ORDER BY (lower(cl.code) = $9) DESC, cl.code, tr.id LIMIT 1
      ) t ON true ORDER BY publication.date_publication DESC, publication.id DESC`,
      [...parameters, limit, (page - 1) * limit, lang],
    );
    const total = count.rows[0].total;
    return { articles: result.rows.map(withVaovaoAuthor), pagination: { page, limit, total, total_pages: Math.ceil(total / limit) } };
  });
}

export async function getVaovaoPublication(id, lang, auth) {
  const actor = actorFor(auth);
  const articleId = normalizeVaovaoId(id);
  const language = normalizeVaovaoLanguage(lang);
  return database.transaction(async () => {
    const article = await lockedArticle(articleId, "SHARE", true);
    if (!article || article.date_suppression || !["PUBLIE", "ARCHIVE"].includes(article.statut)) {
      throw vaovaoError("VAOVAO_NOT_FOUND", "Publication introuvable.");
    }
    const detail = await detailFor(article, actor, article.numero_derniere_soumission);
    const category = await database.query(
      `SELECT c.code, coalesce(t.libelle, c.code) AS libelle FROM public.vaovao_categorie c
      LEFT JOIN LATERAL (
        SELECT tr.libelle FROM public.vaovao_categorie_traduction tr
        JOIN public.langue l ON l.id = tr.id_langue
        WHERE tr.id_categorie = c.id AND lower(l.code) IN ($2, 'fr')
        ORDER BY (lower(l.code) = $2) DESC, l.code, tr.id LIMIT 1
      ) t ON true WHERE c.id = $1`, [detail.id_categorie, language],
    );
    return { ...detail, categorie_code: category.rows[0]?.code, categorie_libelle: category.rows[0]?.libelle };
  });
}

export async function getVaovaoAuthorReasons(id, query, auth) {
  const actor = actorFor(auth);
  const articleId = normalizeVaovaoId(id);
  const { page, limit } = normalizeVaovaoHistoryQuery(query);
  return database.transaction(async () => {
    await database.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    const article = await lockedArticle(articleId, "SHARE");
    // Manager status is deliberately irrelevant: this is an author-only API.
    if (!article || article.date_suppression || article.id_compte_auteur !== actor.id) {
      throw vaovaoError("VAOVAO_NOT_FOUND", "Motifs introuvables.");
    }
    const selection = `FROM public.vaovao_historique
      WHERE id_article = $1 AND action IN ('CORRECTION', 'REFUS')`;
    const count = await database.query(`SELECT count(*)::integer AS total ${selection}`, [articleId]);
    const decisions = await database.query(
      `SELECT numero_soumission, action, motif, date_action ${selection}
        ORDER BY date_action DESC, id DESC LIMIT $2 OFFSET $3`, [articleId, limit, (page - 1) * limit],
    );
    const total = count.rows[0].total;
    return { decisions: decisions.rows, pagination: { page, limit, total, total_pages: Math.ceil(total / limit) } };
  });
}
