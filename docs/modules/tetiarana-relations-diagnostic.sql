-- GEN-006 : diagnostic seulement. A exécuter manuellement en cible TEST autorisée.
-- Aucun nom, justificatif ou contenu de profil n'est exporté. Rien n'est corrigé.
BEGIN READ ONLY;
SET LOCAL statement_timeout='30s';
WITH relations AS (
 SELECT r.id,r.id_personne_source,r.id_personne_cible,r.origine,t.code,
 EXISTS(SELECT 1 FROM tetiarana_relation_generee g WHERE r.id IN(g.relation_parent_id,g.relation_enfant_id)) AS generee_par_classement,
 EXISTS(SELECT 1 FROM relation_personne_justification j JOIN relation_personne preuve ON preuve.id=j.id_relation_source
  WHERE j.id_relation=r.id AND preuve.origine='MANUELLE'
  AND NOT EXISTS(SELECT 1 FROM tetiarana_relation_generee g WHERE preuve.id IN(g.relation_parent_id,g.relation_enfant_id))) AS appui_manuel_externe
 FROM relation_personne r JOIN type_relation t ON t.id=r.id_type_relation
 WHERE t.code IN('PARENT','ENFANT','CONJOINT','FRATRIE')
)
SELECT *,CASE WHEN generee_par_classement THEN 'HISTORIQUE_CLASSEMENT_A_EXAMINER'
 WHEN origine='MANUELLE' THEN 'SAISIE_MANUELLE'
 ELSE 'RELATION_DERIVEE_A_EXAMINER' END AS provenance,
 -- Un appui manuel n'est pas à lui seul une confirmation indépendante documentée.
 'NON_ETABLIE_PAR_ORIGINE_SEULE'::text AS confirmation_independante
FROM relations ORDER BY generee_par_classement DESC,id;
COMMIT;

-- Après SQL43 seulement : décisions acceptées et réellement appliquées dans le nouveau circuit.
-- Cette preuve porte sur la correction désignée, jamais sur une certification globale.
BEGIN READ ONLY;
SELECT c.id AS correction_id,c.personne_id,c.nature,c.proposition,h.acteur_id,h.created_at,
 h.avant,h.apres
FROM tetiarana_correction c JOIN tetiarana_correction_evenement h ON h.correction_id=c.id
WHERE c.statut='ACCEPTEE' AND h.action='ACCEPTER'
ORDER BY h.id;
COMMIT;
