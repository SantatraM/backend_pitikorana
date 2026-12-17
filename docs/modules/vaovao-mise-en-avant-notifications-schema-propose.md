# VAO-DEV-008 — Mise en avant et notifications internes

## État confirmé

Aucune table/colonne de mise en avant ni de notification interne n'a été identifiée dans SQL 28 ou les autres migrations locales inspectées. Aucun service interne de notifications n'est disponible dans les sources inspectées. `vaovaoPin.adapter.js` reste l'interface VAOVAO du futur PIN transversal ; il refuse actuellement chaque demande avec `VAOVAO_PIN_UNAVAILABLE`. Il n'est pas remplacé ni contourné par ce lot.

Ce document est une **proposition technique**, pas une migration. Aucun numéro SQL n'est attribué, aucun SQL n'est créé/exécuté et SQL 28 reste inchangé. Les commentaires proposés dans VAO-DEV-007 demeurent une dépendance séparée.

## Structures complémentaires proposées

### `vaovao_mise_en_avant`

Une ligne courante par article : `id_article` UUID PK/FK restrictive vers `vaovao_article.id` ; `revision` INTEGER non nul positif ; `date_debut`, `date_fin` TIMESTAMPTZ non nuls ; `date_arret` TIMESTAMPTZ nullable ; `id_compte_gestionnaire` UUID non nul FK compte restrictive ; `date_modification` TIMESTAMPTZ non nul.

CHECK : fin strictement postérieure au début, révision positive. La PK garantit **une seule période courante**, donc au plus une période active ou programmée par article. Les périodes remplacées sont conservées dans le journal ci-dessous. Index partiel de recherche temporelle sur début/fin pour les périodes non arrêtées et index gestionnaire. Aucun PIN ni preuve PIN réutilisable n'est stocké.

### `vaovao_mise_en_avant_historique`

`id` UUID PK ; `id_article` UUID non nul FK restrictive ; `revision_mise_en_avant` INTEGER non nul positif ; `revision_article` INTEGER non nul positif ; `action` VARCHAR(20) (`PROGRAMMATION`, `ARRET`, `FIN_ARCHIVAGE`, `FIN_SUPPRESSION`) ; `id_compte_acteur` UUID nullable uniquement pour la fin automatique ; `date_debut`, `date_fin` TIMESTAMPTZ non nuls ; `date_action` TIMESTAMPTZ non nul. Anciennes dates d'une reprogrammation à conserver dans des colonnes `ancien_debut`/`ancienne_fin` TIMESTAMPTZ nullables ensemble.

UNIQUE `(id_article, revision_mise_en_avant)` : un événement par nouvelle révision de la période. Index `(id_article, date_action, id)` et acteur. CHECK action/acteur, cohérence des dates et révisions. Journal en ajout seul, sans suppression physique. Les triggers invoker et restrictions d'accès suivront les conventions de SQL 28, sans nouveau rôle PostgreSQL ni SECURITY DEFINER.

### `vaovao_notification`

`id` UUID PK ; `id_evenement` UUID non nul FK restrictive vers `vaovao_historique.id` ; `id_compte_destinataire` UUID non nul FK compte restrictive ; `date_creation` TIMESTAMPTZ non nul ; `date_lecture` TIMESTAMPTZ nullable ; `revision` INTEGER non nul positif, initialement 1.

UNIQUE `(id_evenement, id_compte_destinataire)` pour dédoublonner. Index `(id_compte_destinataire, date_creation DESC, id DESC)` et index partiel non lu. CHECK lecture au moins égale à création, révision positive. Type, article et numéro de soumission sont **dérivés du journal éditorial existant**, sans recopier titre, résumé, texte privé, motif ou identifiant de connexion. Un contrôle transactionnel/trigger doit limiter les événements admissibles à SOUMISSION, PUBLICATION, REFUS et CORRECTION. RLS et révocations selon SQL 28 ; aucune lecture directe client.

## Transactions à raccorder après autorisation SQL

**Mise en avant** : verrouiller l'article en premier, vérifier PUBLIE et non supprimé, révision attendue ; verrouiller la période existante, comparer sa révision (0 signifie aucune ligne). Vérifier le PIN personnel côté serveur pour CHAQUE programmation/reprogrammation/arrêt, lié au compte authentifié, à l'article, aux révisions, à l'action et aux dates. Sauver une seule période et son événement atomiquement. Toute erreur annule l'ensemble. La période ne modifie pas la copie éditoriale publiée ni la révision éditoriale par effet secondaire.

Début inclus, fin exclue ; dates avec décalage obligatoire, saisie UI en heure de Madagascar `Indian/Antananarivo` (+03:00). Début passé autorisé pour une mise en avant immédiate, fin future obligatoire. Aucune durée maximale ou obligation de terminer avant l'échéance d'archivage n'est inventée. La visibilité impose à chaque lecture `PUBLIE`, non supprimé, période non arrêtée et instant compris entre début/fin. Archivage/suppression interrompent immédiatement la visibilité même si une tâche de nettoyage est retardée. Leurs transactions devront clôturer la période avec une trace unique. Une reprogrammation ne crée jamais une deuxième période active : elle remplace la ligne sous verrou et conserve l'ancienne période dans le journal.

**Notifications** : insérer les lignes dans la même transaction que l'événement éditorial, après son insertion et avant COMMIT. Une soumission vise les comptes actuellement habilités ADMIN/PASTEUR ; une approbation, un refus ou une correction vise uniquement l'auteur. Un destinataire n'est ajouté qu'une fois par événement, y compris en auto-validation. Pas d'exclusion des propres actions inventée ; aucun destinataire fourni par le corps HTTP. Pas de tâche d'envoi, d'e-mail ou de SMS.

La liste et son décompte joignent l'article non supprimé et filtrent le destinataire de session, ses droits actuels, le numéro de soumission et les événements admissibles AVANT pagination. Une perte du rôle retire les notifications de soumission devenues administrativement inaccessibles. Les décisions restent accessibles à leur auteur uniquement. Les libellés de notification sont génériques et traduits côté interface ; le lien est calculé à partir du type/article/numéro, pas d'une URL arbitraire. L'ouverture du lien repasse par les contrôles d'accès normaux. Après suppression, aucune notification de cet article n'est retournée, même si les lignes sont conservées.

**Marquer lu** : verrouiller la notification de ce destinataire, revalider l'article et les droits, comparer la révision, poser la date serveur et incrémenter une seule fois. Une répétition déjà lue peut rester sans effet avec la révision actuelle ; une révision périmée renvoie 409. Aucune modification de notification d'autrui.

## Contrats préparés et état réel

- `GET /api/vaovao/mise-en-avant?page=1&limit=20&lang=fr` : future liste d'instantanés publics admissibles, même DTO que publications.
- `GET /api/vaovao/admin/articles/:id/mise-en-avant` : futur `{id_article, revision_article, periode: null|{revision,date_debut,date_fin,date_arret}}`.
- `PUT /api/vaovao/admin/articles/:id/mise-en-avant` : `{revision, revision_mise_en_avant, date_debut, date_fin, pin}`.
- `POST /api/vaovao/admin/articles/:id/mise-en-avant/arret` : `{revision, revision_mise_en_avant, pin}`.
- `GET /api/vaovao/notifications?page=1&limit=20&non_lues=1` : futur `{notifications,pagination}` ; filtre facultatif non lu.
- `PATCH /api/vaovao/notifications/:id/lecture` : `{revision}`.

DTO notification : `id`, `id_article`, `type`, `numero_soumission`, `date_creation`, `date_lecture`, `revision` ; aucune copie du contenu éditorial. Réponses sensibles : 400 validation/PIN absent, 401 authentification, 403 rôle/PIN refusé, 404 publication privée/supprimée/non éligible, 409 révision périmée, 429 limitation PIN, 503 dépendances absentes.

**Livré dans ce lot** : validations et politiques pures, routes authentifiées, contrôle des rôles/révisions, appel de l'adaptateur PIN réel, interfaces et tests simulés. Les lectures renvoient un 503 explicite faute de stockage. Les actions vérifient d'abord l'article/la révision puis le PIN ; même avec un PIN simulé valide en test, elles renvoient `VAOVAO_FEATURE_UNAVAILABLE`, jamais un faux succès. Les notifications ne sont ni persistées ni émises ; les services de soumission/décision existants ne sont pas modifiés pour faire croire à une livraison. Les intentions de notifications sont des contrats purs à raccorder, pas un dispositif d'envoi.

## Suite indispensable

Valider le complément, faire réserver un numéro par le coordinateur central, autoriser distinctement rédaction/revue/exécution SQL. Raccorder ensuite stockage, journaux et fan-out transactionnel dans les services existants ; intégrer le PIN transversal avec limitation des tentatives ; tester sur une base de test explicitement autorisée. L'application du schéma seule ne débloquera pas les services livrés en sécurité. Le routage frontend et les ajouts aux contrats API VAOVAO nécessitent une intégration backend/frontend coordonnée ; aucune paire de commits n'est créée ici.
