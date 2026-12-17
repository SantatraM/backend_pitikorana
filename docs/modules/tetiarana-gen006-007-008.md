# GEN-006 / GEN-007 / GEN-008 — intégration ciblée

Ces décisions du responsable du 16 décembre 2026 remplacent les passages contradictoires de la fiche GEN-003 et de GEN-DEC-025. Aucun déploiement ni migration effectué.

## Avant activation

SQL43 : `database/43_tetiarana_confidentialite_corrections.sql`, dépend de SQL34/35 et du schéma PERSONNES, relations, comptes et SEC-PIN existant. SQL36–42 ne sont pas modifiées. Numéro 43 libre dans les deux dépôts au début du lot ; toute réservation externe inconnue doit être vérifiée par l'intégration avant application.

1. Le responsable confirme TEST et sauvegarde réellement la cible.
2. Relever le premier bloc de `tetiarana-gen006-verifications.sql` et conserver les sorties privées. Vérifier les anciennes intentions v1 en attente ; aucune reprise sous l'ancienne signification généalogique.
3. Examiner SQL43, ses contraintes et son empreinte livrée dans le rapport. Appliquer manuellement une seule fois. Aucune initialisation de données.
4. Exécuter les contrôles après migration puis comparer l'empreinte complète des relations et les volumes historiques avant/après : ils doivent rester identiques. Vérifier les droits réels du rôle d'exécution existant sans changer de rôle ni accorder de droits pour contourner SEC-DB-001. Bloquer l'activation si ces droits sont insuffisants.
5. Intégrer les deux dépôts ensemble : backend/SQL43 requis avant les nouvelles lectures frontend. Avant migration, la confidentialité échoue fermée et les interfaces affichent une indisponibilité ; ne pas activer ces sources à moitié.
6. Une ancienne intention v1 inachevée peut être réconciliée et clôturée explicitement par son propriétaire avec PIN. Elle ne peut plus être reprise. Faire ensuite une nouvelle simulation v2 avec une nouvelle opération et une sauvegarde vérifiée. Les résultats terminés v1 restent consultables/idempotents.

Aucun commit de livraison n'a été créé : paire locale frontend/backend à intégrer ensemble après autorisation.

## Classement et relations historiques

Toute création/association/retrait/reprise actuelle conserve les personnes et liens historiques sans produire de filiation. La hiérarchie communautaire reste contrôlée (Razambe → Taranaka → Sampana), indépendamment de la profondeur généalogique.

`tetiarana-relations-diagnostic.sql` sépare origine manuelle, dérivation et liens issus du classement. Un appui manuel extérieur est un indice de provenance, pas une preuve de vérification indépendante. Le second bloc, après SQL43, relève les corrections acceptées/appliquées avec auteur et instantanés. Ne jamais assimiler cela à une certification générale.

Procédure humaine : examiner chaque paire historique, l'événement créateur, les justifications et les sources indépendantes ; consigner la conclusion, l'auteur et le motif. Ne déduire aucune biologie d'une association ou du seul code AUTO. Aucune commande de suppression/réqualification historique en masse n'est fournie. Un retrait proposé concernant une paire historiquement soutenue ou ayant des dépendances reste bloqué avec une erreur explicite ; sa régularisation demande un traitement séparé qui conserve les preuves. Les instantanés anciens ne sont jamais réécrits. Les liens historiques AUTO du nouveau canevas sont en pointillé orange et accompagnés d'un avertissement.

## Confidentialité

Deux préférences par personne, par défaut visibles. Gestion selon l'autorisation PERSONNES existante : propriétaire du compte ; règles antérieures pour une personne non liée. ADMIN/PASTEUR conservent leur consultation administrative antérieure, nécessaire à l'examen des corrections ; aucun nouveau rôle ni droit général d'édition.

Masquage vérifié par le serveur sur annuaires, éléments familiaux associés, fiches, photos/contacts, foyers, recherche et deux moteurs d'arbre. Les parcours de relations cachées sont coupés avant la récursion et les fratries déduites. Les liens et libellés composites protégés sont retirés ; aucune identité fictive n'est ajoutée. Les préférences de contact/photo/adresse restent gérées par les filtres existants.

Les lectures PERSONNES/relations/éléments familiaux exigent désormais une session. La recherche nominative historique de l'inscription, jusqu'alors anonyme, est fermée sans session en application de GEN-DEC-027 : vérifier le parcours public en GEN-009 et décider d'une éventuelle procédure de rapprochement non divulguante. Le dépôt d'une inscription et sa validation administrative avec créations intégrées restent distincts et leurs écritures inchangées. Aucun accès anonyme aux noms protégés n'est maintenu par exception implicite.

## Corrections

Base `/api/tetiarana/corrections` : GET liste (`page,q,statut,gestion=1` pour ADMIN/PASTEUR), POST proposition, GET `/:id`, POST `/:id/decision`, POST `/:id/complement`, POST `/:id/pieces`, GET `/pieces/:id`, GET `/notifications`. La liste personnelle ne retourne que les propres dossiers ; gestion retourne les dossiers autorisés, filtre et total avant pagination. Champs structurés V1 : identité nom/prénom ; ajout/retrait explicite de parenté. Un signalement libre peut être instruit, refusé ou complété mais ne peut être accepté approximativement : nouvelle proposition structurée nécessaire.

Proposition sans PIN et sans écriture officielle ; décision ADMIN/PASTEUR avec PIN personnel et révision. Même clé et même contenu = même résultat ; contenu différent = conflit. Acceptation, application, instantané avant/après et décision dans la même transaction ; obsolescence contrôlée. Les corrections d'identité d'une personne liée passent uniquement par ce circuit autorisé, sans ouvrir l'édition directe à un administrateur.

Pièces facultatives JPEG/PNG/PDF ≤ 10 MiB conservées dans une table privée bytea via le canal backend existant, sans bucket public ni URL signée réutilisable. Accès demandeur ou ADMIN/PASTEUR ; contrôle de signature, téléchargement en pièce jointe, no-store/nosniff. Les pièces et événements sont immuables. Dépôt verrouillé dans la même transaction que le contrôle d'état. Aucun PIN dans l'empreinte, la commande persistée, l'historique ou les réponses.

Aucun service de notification général approprié n'existe dans le périmètre inspecté. Les décisions enregistrées alimentent une rubrique personnelle « Décisions récentes » ; pas d'e-mail ni de nouvelle file générale. Le demandeur peut retrouver ses décisions et demandes de complément sans exposition à d'autres membres.

Autres lectures : GET `/api/tetiarana/catalogue?type=&q=&page=` (20 lignes, compteurs serveur consultables), GET `/api/tetiarana/razambe/:id/recherche?q=` (20 résultats + indicateur de dépassement, descendance autorisée complète, délai SQL borné), GET/PUT `/api/tetiarana/confidentialite/:id` (`identite_visible,relations_visibles,revision`). Arbre racine possible pour chaque élément familial associé ; `liens[].a_examiner` indique les paires AUTO historiques du classement. Les types familiaux proviennent uniquement des associations explicites.

## Recette à autoriser séparément

Aucune preuve PostgreSQL/visuelle réelle produite ici. Vérifier RLS/runtime, ancien utilisateur anonyme, identité/relation cachée et chemin indirect, propriétaire/ADMIN/PASTEUR, correction obsolète, panne du journal, doubles décisions par sessions distinctes, justificatifs privés, arbre long et maquettes aux largeurs 390/900/1440 px en FR/MG. L'ancien moteur individuel reste chargé récursivement avant sa limite visuelle ; sa charge réelle demeure une réserve distincte du nouveau moteur progressif.
