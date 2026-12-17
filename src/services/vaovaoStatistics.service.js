import database from "../config/db.js";
import { actorFor, lockedArticle } from "./vaovao.service.js";
import { normalizeVaovaoId, normalizeVaovaoPublicationList, vaovaoError } from "./vaovaoValidation.js";
import { complementTransaction } from "./vaovaoComplements.js";

export async function recordVaovaoConsultation(id, auth) {
  const actor = actorFor(auth);
  const articleId = normalizeVaovaoId(id);
  return complementTransaction("CONSULTATIONS", async () => {
    const article = await lockedArticle(articleId, "SHARE");
    if (!article || article.date_suppression || !["PUBLIE", "ARCHIVE"].includes(article.statut)) {
      throw vaovaoError("VAOVAO_NOT_FOUND", "Publication introuvable.");
    }
    await database.query(
      `INSERT INTO public.vaovao_consultation (id_article, id_compte, jour_local, date_consultation)
       SELECT $1, $2, (instant AT TIME ZONE 'Indian/Antananarivo')::date, instant
       FROM (SELECT statement_timestamp() AS instant) clock
       ON CONFLICT (id_article, id_compte, jour_local) DO NOTHING`, [articleId, actor.id],
    );
  });
}

function counts(available) {
  return {
    articles: 0,
    consultations: available.consultations ? 0 : null,
    commentaires: available.commentaires ? 0 : null,
  };
}

function addArticle(count, article) {
  count.articles += 1;
  if (count.consultations !== null) count.consultations += article.consultations;
  if (count.commentaires !== null) count.commentaires += article.commentaires;
}

function summarize(articles, disponibilite) {
  const totaux = counts(disponibilite);
  const categories = new Map();
  const periods = new Map();
  for (const article of articles) {
    const mois = article.date_publication.slice(0, 7);
    if (!categories.has(article.id_categorie)) {
      categories.set(article.id_categorie, {
        id_categorie: article.id_categorie, libelle: article.categorie_libelle, ...counts(disponibilite),
      });
    }
    if (!periods.has(mois)) periods.set(mois, { mois, ...counts(disponibilite) });
    addArticle(totaux, article);
    addArticle(categories.get(article.id_categorie), article);
    addArticle(periods.get(mois), article);
  }
  return {
    totaux,
    categories: [...categories.values()].sort((a, b) => b.articles - a.articles || a.libelle.localeCompare(b.libelle)),
    periodes: [...periods.values()],
    articles,
    disponibilite,
  };
}

export async function getVaovaoStatistics(query, auth) {
  actorFor(auth);
  if (!query || typeof query !== "object" || Array.isArray(query)
    || Object.keys(query).some((key) => !["lang", "categorie", "du", "au"].includes(key))) {
    throw vaovaoError("VAOVAO_INVALID", "Filtres de statistiques invalides.");
  }
  const { category, from, to, lang } = normalizeVaovaoPublicationList(query);
  return complementTransaction("STATISTICS", async () => {
    await database.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows: [available] } = await database.query(
      `SELECT to_regclass('public.vaovao_consultation') IS NOT NULL AS consultations,
              to_regclass('public.vaovao_commentaire') IS NOT NULL AS commentaires`,
    );
    // Both exports and screen consume this same snapshot. A missing table
    // represents an unknown metric, including when the cohort is empty.
    const views = available.consultations
      ? "(SELECT count(*)::integer FROM public.vaovao_consultation v WHERE v.id_article = a.id)"
      : "NULL::integer";
    const comments = available.commentaires
      ? `(SELECT count(*)::integer FROM public.vaovao_commentaire m
           WHERE m.id_article = a.id AND m.etat IN ('A_MODERER', 'VALIDE'))`
      : "NULL::integer";
    const { rows } = await database.query(
      `SELECT a.id, s.titre, a.statut, s.id_categorie, coalesce(t.libelle, c.code) AS categorie_libelle,
          to_char(a.date_publication AT TIME ZONE 'Indian/Antananarivo', 'YYYY-MM-DD') AS date_publication,
          ${views} AS consultations, ${comments} AS commentaires
       FROM public.vaovao_article a
       JOIN public.vaovao_soumission s ON s.id_article = a.id AND s.numero_soumission = a.numero_derniere_soumission
       JOIN public.vaovao_categorie c ON c.id = s.id_categorie
       LEFT JOIN LATERAL (
         SELECT tr.libelle FROM public.vaovao_categorie_traduction tr
         JOIN public.langue l ON l.id = tr.id_langue
         WHERE tr.id_categorie = c.id AND lower(l.code) IN ($4, 'fr')
         ORDER BY (lower(l.code) = $4) DESC, l.code, tr.id LIMIT 1
       ) t ON true
       WHERE a.statut IN ('PUBLIE', 'ARCHIVE') AND a.date_suppression IS NULL
         AND ($1::uuid IS NULL OR s.id_categorie = $1)
         AND ($2::date IS NULL OR a.date_publication >= ($2::date::timestamp AT TIME ZONE 'Indian/Antananarivo'))
         AND ($3::date IS NULL OR a.date_publication < (($3::date + 1)::timestamp AT TIME ZONE 'Indian/Antananarivo'))
       ORDER BY a.date_publication DESC, a.id DESC`, [category, from, to, lang],
    );
    return summarize(rows, available);
  });
}
