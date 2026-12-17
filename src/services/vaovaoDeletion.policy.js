const ORDINARY = new Set(["BROUILLON", "A_CORRIGER", "REFUSE", "PUBLIE"]);
const ADMINISTRATIVE = new Set(["EN_ATTENTE", "A_CORRIGER", "REFUSE", "PUBLIE"]);

export function vaovaoDeletionPermission(article, actor) {
  const owner = article.id_compte_auteur === actor.id;
  const allowed = article.statut === "BROUILLON" ? owner
    : actor.manager ? ADMINISTRATIVE.has(article.statut) : owner && ORDINARY.has(article.statut);
  return { supprimer: allowed && !article.date_suppression,
    supprimer_pin_requis: allowed && !article.date_suppression && actor.manager && article.statut !== "BROUILLON" };
}
