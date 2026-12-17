// Only trusted, internal SQL expressions may be passed here.
export function vaovaoAuthorJoins(authorId) {
  return `LEFT JOIN public.compte_membre vaovao_auteur_compte ON vaovao_auteur_compte.id = ${authorId}
    LEFT JOIN public.personne vaovao_auteur_personne ON vaovao_auteur_personne.id = vaovao_auteur_compte.id_personne`;
}
export const VAOVAO_AUTHOR_PROJECTION = `CASE
  WHEN vaovao_auteur_personne.nom IS NULL AND vaovao_auteur_personne.prenom IS NULL THEN NULL
  ELSE jsonb_build_object('nom', vaovao_auteur_personne.nom, 'prenom', vaovao_auteur_personne.prenom)
  END AS auteur`;

export function vaovaoAuthor(value) {
  const nom = typeof value?.nom === "string" ? value.nom : null;
  const prenom = typeof value?.prenom === "string" ? value.prenom : null;
  return nom?.trim() || prenom?.trim() ? { nom, prenom } : null;
}
export function withVaovaoAuthor(row) {
  return { ...row, auteur: vaovaoAuthor(row.auteur) };
}
