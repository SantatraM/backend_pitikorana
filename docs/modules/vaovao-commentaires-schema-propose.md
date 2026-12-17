# VAO-DEV-007 — Proposition complémentaire commentaires

## État vérifié et limites du lot

**CONFIRMÉ** : SQL 28 définit sept tables, sans stockage des commentaires. Son journal administratif ne permet pas les actions de modération de commentaires. Aucun objet de cette proposition n'existe dans SQL 28. Aucune migration SQL, aucun numéro et aucune réservation ne sont créés ici.

**RÉALISÉ** : validation, règles pures de visibilité et transitions, routes authentifiées, contrôle des rôles, verrouillage de l'article, interface FR/MG. Les services retournent explicitement `503 VAOVAO_COMMENTS_UNAVAILABLE` après contrôle de l'article. Ils ne lisent ni n'écrivent de table supposée. Les réponses de succès ne sont exercées que dans les simulations de tests et d'interface.

**BLOQUÉ** : persistance, liste paginée réelle, publication et modération réelles, journalisation transactionnelle. Appliquer ultérieurement un schéma ne suffira pas : il faudra également raccorder la persistance dans `vaovaoComments.service.js`, enlever le verrou d'indisponibilité par une modification revue, puis effectuer la recette autorisée. Aucun drapeau de configuration n'active une fausse persistance.

## Modèle minimal proposé — pas un script SQL

Deux tables sont proposées. La seconde conserve chaque événement plutôt que d'écraser les précédentes décisions. La table de journal de SQL 28 reste inchangée.

### `vaovao_commentaire` — PROPOSÉ TECHNIQUE

| Colonne | Type / nullabilité / rôle |
|---|---|
| `id` | UUID, PK, non nul, généré côté serveur |
| `id_article` | UUID non nul, FK restrictive vers `vaovao_article.id` |
| `id_compte_auteur` | UUID non nul, FK restrictive vers `compte_membre.id`, issu de la session |
| `cle_requete` | UUID non nul, clé de répétition fournie par le client |
| `contenu` | TEXT non nul, texte brut immuable, 1 à 2 000 caractères après normalisation, non blanc |
| `etat` | VARCHAR(16) non nul : `A_MODERER`, `VALIDE`, `MASQUE` |
| `revision` | INTEGER non nul, initialement 1, strictement positif |
| `date_publication` | TIMESTAMPTZ non nul, horloge serveur, immuable |
| `date_modification` | TIMESTAMPTZ non nul, initialement égale à la publication |

Unicités proposées : `(id_article, id)` pour la FK composée du journal ; `(id_compte_auteur, cle_requete)` pour empêcher un double envoi après une réponse réseau incertaine. La même clé ne peut servir à un autre article ou un autre texte ; ce cas renvoie 409, jamais un autre commentaire ni un journal.

CHECK proposés : états ci-dessus, révision positive, contenu non blanc et longueur bornée, absence de caractères de contrôle interdits, date de modification au moins égale à celle de publication. La normalisation serveur convertit CRLF/CR en LF et rejette NUL, Unicode mal formé et contrôles hors tabulation/saut de ligne.

Index proposés : `(id_article, date_publication, id)` partiel sur les états visibles pour la liste lecteur ; `(id_article, etat, date_publication, id)` pour la file de modération ; index FK auteur. Ordre stable ascendant des commentaires, pagination bornée 1–50, valeur par défaut 20.

`A_MODERER` est visible immédiatement, tout comme `VALIDE`. `MASQUE` est réservé aux gestionnaires ; l'auteur n'a pas d'exception de lecture pour son propre commentaire masqué. La confirmation de lecture/modération et le masquage sont proposés pour rendre la modération systématique a posteriori traçable. Aucun parcours de restauration, édition de texte ou suppression physique n'est prévu dans ce lot.

### `vaovao_commentaire_historique` — PROPOSÉ TECHNIQUE

Colonnes : `id` UUID PK ; `id_article` UUID non nul ; `id_commentaire` UUID non nul ; `id_compte_acteur` UUID non nul FK compte restrictive ; `revision_commentaire` INTEGER non nul positif ; `action` VARCHAR(16) non nul (`PUBLICATION`, `VALIDATION`, `MASQUAGE`) ; `etat_avant` VARCHAR(16) nullable uniquement à la publication ; `etat_apres` VARCHAR(16) non nul ; `motif` TEXT nullable, au plus 1 000 caractères non blancs s'il est présent ; `date_action` TIMESTAMPTZ non nul.

FK composée `(id_article, id_commentaire)` vers le commentaire : impossible de rattacher une action au commentaire d'un autre article. UNIQUE `(id_commentaire, revision_commentaire)` : un événement par révision du commentaire, avec une première publication à révision 1. Index `(id_article, id_commentaire, date_action, id)` et acteur. CHECK des transitions : création vers `A_MODERER`, validation de `A_MODERER` vers `VALIDE`, masquage de l'un des deux états visibles vers `MASQUE`. Journal en ajout seul, sans mutation ni purge automatique.

## Transactions et sécurité proposées

1. **Lecture** : session obligatoire, article `PUBLIE` ou `ARCHIVE`, non supprimé. Le filtre des états visibles s'applique au décompte ET à la sélection avant pagination. La projection publique exclut identifiants de compte, clé de répétition, motif et audit interne. Retour minimal auteur : `auteur_est_moi` ; l'interface affiche « Vous » ou « Membre ».
2. **Publication** : verrouiller l'article en premier ; vérifier `PUBLIE` et non supprimé ; résoudre une répétition déjà enregistrée sans nouvel insert ; créer commentaire à `A_MODERER`, révision 1, et événement `PUBLICATION` dans une seule transaction. Pas de prévalidation. Échec de l'événement = annulation. Le verrou doit sérialiser publication, archivage et suppression de l'article.
3. **Modération** : rôle exact ADMIN/PASTEUR, y compris sur ses propres commentaires ; verrouiller l'article puis le commentaire, vérifier l'appartenance et la révision attendue. Contrôler la transition, incrémenter la révision, modifier l'état et insérer l'événement atomiquement. Motif facultatif, aucune exigence PIN supplémentaire inventée pour les commentaires. Une révision périmée renvoie 409. La modération reste possible en archive ; aucune nouvelle publication ne l'est.
4. **Suppression de l'article** : tous les accès commentaires sont refusés après suppression, y compris la liste de modération. L'accès au journal administratif d'article n'ouvre pas les commentaires. Conservation des lignes et de leur journal, aucune purge.
5. **PostgreSQL** : RLS et révocations selon SQL 28, pas d'accès direct client ; FKs restrictives, unicités et CHECK ; triggers invoker pour empêcher suppression physique, mutation du texte/de l'auteur/de la clé et du journal, vérifier transitions/révisions/événement à la validation de transaction. Aucun nouveau rôle ni SECURITY DEFINER proposé. Les rôles privilégiés restent hors de cette garantie, comme pour SQL 28.
6. **Backend** : authentification, droits ADMIN/PASTEUR, identité de l'auteur/acteur tirée de la session, idempotence liée au texte/article, validation, locks, contrôle d'article et des réponses. Le texte est rendu par React, sans HTML brut ni interprétation de liens. Aucun endpoint global ne révèle de brouillon.

## Contrats préparés

- `GET /api/vaovao/articles/:id/commentaires?page=1&limit=20` : `{commentaires, pagination}` ; états visibles uniquement.
- `POST /api/vaovao/articles/:id/commentaires` : `{contenu, cle_requete}` ; 201 attendu uniquement après future persistance atomique, commentaire immédiatement visible.
- `GET /api/vaovao/admin/articles/:id/commentaires?page=1&limit=20&etat=A_MODERER` : rôle exact ADMIN/PASTEUR, tous les états ou filtre choisi, texte masqué accessible à ces gestionnaires seulement.
- `PATCH /api/vaovao/admin/articles/:id/commentaires/:commentId` : `{revision, action: VALIDER|MASQUER, motif?}` ; réponse commentaire actualisé.

DTO commentaire : `id`, `contenu`, `etat`, `revision`, `date_publication`, `auteur_est_moi`, `actions: {valider, masquer}`. Le statut serveur détermine si l'article accepte encore les envois. Erreurs préparées : 400 validation, 401 session, 403 rôle, 404 article privé/supprimé ou mauvais rattachement, 409 archive/concurrence, 503 stockage absent. En l'état, aucun succès persistant n'est retourné.

## Conditions de la suite

Valider ce complément technique, faire attribuer un numéro par le coordinateur central, autoriser séparément la rédaction puis la revue statique de la migration. L'exécution sur une cible confirmée requiert une autre autorisation. Raccorder ensuite la persistance et vérifier les transactions/concurrences sur une base de test autorisée avant activation. Le frontend doit être intégré avec les quatre routes préparées ; aucune paire de commits n'est créée dans ce lot.
