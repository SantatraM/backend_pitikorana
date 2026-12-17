import database from "../config/db.js";
import { actorFor, lockedArticle } from "./vaovao.service.js";
import { normalizeVaovaoId, vaovaoError } from "./vaovaoValidation.js";
import { normalizeVaovaoComment, normalizeVaovaoCommentsQuery, normalizeVaovaoCommentModeration,
  assertVaovaoCommentsArticle, assertVaovaoCommentManager, moderatedVaovaoComment,
  visibleVaovaoComment } from "./vaovaoComments.policy.js";
import { complementTransaction, pagination } from "./vaovaoComplements.js";

async function journal(comment, actor, action, previousState = null, motif = null) {
  await database.query(
    `INSERT INTO public.vaovao_commentaire_historique
       (id_article, id_commentaire, id_compte_acteur, revision_commentaire, action,
        etat_avant, etat_apres, motif, date_action)
     SELECT id_article, id, $2, revision, $3, $4, etat, $5, date_modification
     FROM public.vaovao_commentaire WHERE id = $1`,
    [comment.id, actor.id, action, previousState, motif],
  );
}

export async function listVaovaoComments(id, query, auth, moderation = false) {
  const actor = actorFor(auth);
  if (moderation) assertVaovaoCommentManager(actor);
  const articleId = normalizeVaovaoId(id);
  const { page, limit, etat } = normalizeVaovaoCommentsQuery(query, moderation);
  return complementTransaction("COMMENTS", async () => {
    await database.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    const article = await lockedArticle(articleId, "SHARE");
    assertVaovaoCommentsArticle(article);
    const selection = `FROM public.vaovao_commentaire
      WHERE id_article = $1 AND ($2::boolean OR etat IN ('A_MODERER', 'VALIDE'))
        AND ($3::text IS NULL OR etat = $3)`;
    const params = [articleId, moderation, etat];
    const count = await database.query(`SELECT count(*)::integer AS total ${selection}`, params);
    const { rows } = await database.query(
      `SELECT * ${selection} ORDER BY date_publication, id LIMIT $4 OFFSET $5`,
      [...params, limit, (page - 1) * limit],
    );
    return {
      commentaires: rows.map((row) => {
        const dto = visibleVaovaoComment(row, { ...actor, manager: moderation });
        if (article.statut === "ARCHIVE") dto.actions = { valider: false, masquer: false };
        return dto;
      }),
      pagination: pagination(page, limit, count.rows[0].total),
    };
  });
}

export async function createVaovaoComment(id, body, auth) {
  const actor = actorFor(auth);
  const articleId = normalizeVaovaoId(id);
  const { contenu, cle_requete } = normalizeVaovaoComment(body);
  return complementTransaction("COMMENTS", async () => {
    assertVaovaoCommentsArticle(await lockedArticle(articleId, "UPDATE"), { write: true });
    const { rows: [created] } = await database.query(
      `INSERT INTO public.vaovao_commentaire (id_article, id_compte_auteur, cle_requete, contenu)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id_compte_auteur, cle_requete) DO NOTHING RETURNING *`,
      [articleId, actor.id, cle_requete, contenu],
    );
    if (created) {
      await journal(created, actor, "PUBLICATION");
      return visibleVaovaoComment(created, { ...actor, manager: false });
    }
    // A separate statement sees a concurrent insert that won the unique key.
    const { rows: [existing] } = await database.query(
      `SELECT * FROM public.vaovao_commentaire
       WHERE id_compte_auteur = $1 AND cle_requete = $2`, [actor.id, cle_requete],
    );
    if (!existing || existing.id_article !== articleId || existing.contenu !== contenu) {
      throw vaovaoError("VAOVAO_COMMENT_KEY_CONFLICT", "Clé de requête déjà utilisée.");
    }
    const result = visibleVaovaoComment(existing, { ...actor, manager: false });
    if (!result) throw vaovaoError("VAOVAO_NOT_FOUND", "Commentaire introuvable.");
    return result;
  });
}

export async function moderateVaovaoComment(id, commentId, body, auth) {
  const actor = actorFor(auth);
  assertVaovaoCommentManager(actor);
  const articleId = normalizeVaovaoId(id);
  const commentKey = normalizeVaovaoId(commentId, "id_commentaire");
  const input = normalizeVaovaoCommentModeration(body);
  return complementTransaction("COMMENTS", async () => {
    const article = await lockedArticle(articleId, "UPDATE");
    assertVaovaoCommentsArticle(article, { write: true });
    const { rows: [current] } = await database.query(
      "SELECT * FROM public.vaovao_commentaire WHERE id_article = $1 AND id = $2 FOR UPDATE",
      [articleId, commentKey],
    );
    const next = moderatedVaovaoComment(article, current, input, actor);
    const { rows: [updated] } = await database.query(
      `UPDATE public.vaovao_commentaire SET etat = $3, revision = $4,
         date_modification = greatest(statement_timestamp(), date_modification + interval '1 microsecond')
       WHERE id_article = $1 AND id = $2 RETURNING *`,
      [articleId, commentKey, next.etat, next.revision],
    );
    await journal(updated, actor, input.action === "VALIDER" ? "VALIDATION" : "MASQUAGE", current.etat, input.motif);
    return visibleVaovaoComment(updated, actor);
  });
}
