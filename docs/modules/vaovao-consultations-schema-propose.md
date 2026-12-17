# VAOVAO — Stockage des consultations uniques

SQL 28 et SQL 29 ne définissent pas ce stockage. Le service attend la structure suivante, à valider dans un lot SQL distinct.

| Colonne proposée | Type et règle |
|---|---|
| `id_article` | UUID non nul, référence restrictive vers `public.vaovao_article(id)`. |
| `id_compte` | UUID non nul, référence restrictive vers `public.compte_membre(id)`. L'API utilise le compte authentifié, auteur compris. |
| `jour_local` | DATE non nulle, journée de Madagascar calculée à partir de l'instant serveur. |
| `date_consultation` | TIMESTAMPTZ non nul et fini, instant du premier enregistrement. |

La clé primaire composée `(id_article, id_compte, jour_local)` permet de dédupliquer par insertion avec résolution de conflit, y compris entre connexions concurrentes. Son préfixe couvre les décomptes par article. Prévoir un index sur `id_compte` pour la FK et, si des requêtes par journée sont ajoutées, un index adapté à leur plan. Une contrainte doit lier `jour_local` à la conversion de `date_consultation` en `Indian/Antananarivo`. Les consultations sont en ajout seul. Appliquer la RLS et les révocations de SQL 28, avec validation des droits par le backend.

Le backend verrouille l'article en lecture partagée avant de vérifier son statut et sa suppression. Les lectures ordinaires des publications et archives sont comptées. Les routes de prévisualisation privée ne déclenchent aucun comptage. Le verrou sur l'article sérialise le contrôle avec sa suppression et l'unicité arbitre les doublons. Le résultat statistique exclut toujours les articles supprimés.

Le rapport est réservé aux utilisateurs authentifiés. Les filtres de dates sélectionnent les articles par date de publication locale, bornes incluses. Les consultations et commentaires visibles sont cumulés sur ce périmètre. Aucun identifiant de lecteur, commentaire masqué ou contenu privé n'entre dans le rapport. Un compteur indisponible est renvoyé à `null`.

La recette PostgreSQL devra confirmer l'unicité avec deux connexions, le changement de journée à 21 h UTC, l'interaction avec une suppression concurrente et les droits du rôle utilisé par le backend.
