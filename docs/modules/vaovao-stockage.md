# VAOVAO — Stockage privé et application manuelle de SQL 33

Lot VAO-TEST-003B-1, 18 novembre 2026. Migration préparée, **non exécutée par Codex**.

Migration : `database/33_vaovao_storage_bucket.sql`. Dépendance technique : Supabase Storage installé avec les colonnes natives `id`, `name`, `public`, `file_size_limit`, `allowed_mime_types`. Le catalogue de la cible de recette a été vérifié en lecture seule. Le numéro interne des migrations Storage ne correspond pas à la numérotation applicative.

## Paramètres

| Paramètre | Valeur |
|---|---|
| id et name | `vaovao_medias` |
| public | `false` |
| file_size_limit | `10000000` octets, 10 Mo décimaux |
| allowed_mime_types | `application/pdf`, `image/jpeg`, `image/png`, `image/webp` |
| Accès client direct | Aucune policy permissive créée |

JPG/PNG/WebP sont admis à l’entrée du backend et actuellement convertis en WebP avant stockage. Les quatre MIME ont néanmoins été explicitement demandés pour le bucket dans 003B-1. Le serveur conserve le contrôle des signatures, le décodage, la limite images de **5 000 000 octets**, les PDF à **10 000 000 octets** et le quota de dix médias actifs. La limite globale du bucket reste 10 000 000 pour accepter les PDF autorisés.

La configuration globale du projet Storage doit elle aussi autoriser au moins 10 000 000 octets ; sa valeur n’est pas modifiée par la migration.

## Sécurité et idempotence

Le serveur emploie sa clé Storage privilégiée, après vérification de la session, du propriétaire, de la visibilité et de la révision. Les clients téléchargent les octets par les routes VAOVAO authentifiées. Aucune clé privée ni URL publique n’est exposée au frontend.

La migration insère uniquement la ligne du bucket si son identifiant est absent. Sur un bucket déjà conforme, elle ne change aucun champ ni horodatage. Une configuration différente, y compris MIME manquant/supplémentaire, limite différente, nom divergent ou caractère public, provoque une erreur et l’annulation transactionnelle. L’ordre des MIME peut varier. Un cycle de vie de suppression ou un versioning existant provoque également un arrêt pour examen. Aucun objet Storage n’est inséré/modifié/supprimé par SQL.

Le catalogue actuel ne contient aucune policy Storage. Aucun ajout de policy n’est nécessaire pour le seul accès serveur privilégié. Pour éviter une ouverture involontaire sur une autre cible, le script s’arrête si une policy permissive s’applique à PUBLIC, `anon`, `authenticated` ou à un rôle dont ces clients sont membres. **Ce contrôle conservateur peut aussi bloquer une policy limitée à un autre bucket** : il impose une revue ciblée, sans modifier la policy de cet autre module. RLS désactivée ou rôles clients privilégiés provoquent aussi un arrêt.

## Configuration par environnement

```dotenv
VAOVAO_STORAGE_BUCKET=vaovao_medias
```

Node : fichier `.env` privé du backend concerné ou variables privées du processus hébergé, comme les autres paramètres existants. `src/server.js` charge dotenv au démarrage. Ne jamais créer de variable `VITE_` contenant une clé serveur. `.env.example` prévoit désormais le nom du bucket, sans secret.

Worker : prévoir la même variable dans la configuration de l’environnement cible lors d’un lot de déploiement autorisé ; le code la lit dans le contexte de requête. Aucun paramètre du Worker n’est modifié par 003B-1.

Sur le backend VAOVAO local, l’ajout de cette seule variable a été autorisé et effectué après confirmation de la cible et de l’exclusion du fichier. Les autres octets sont inchangés. **Le processus local n’a pas été redémarré. Le bucket reste absent tant que le coordinateur n’a pas appliqué SQL 33.**

## Procédure manuelle du coordinateur

1. Confirmer la disponibilité centrale du numéro 33 et vérifier l’absence de modification concurrente du fichier. Le numéro 33 suit le maximum 32 observé dans les six backends accessibles. L’entrée du registre d’intégration local porte l’état préparée ; elle ne prouve pas l’absence d’une réservation extérieure.
2. Ouvrir le projet Supabase souhaité. Comparer son identifiant de projet, dans les paramètres du projet, à la cible de la configuration serveur de cet environnement. Ne jamais copier de mot de passe, clé ou URL de connexion complète dans un rapport. Pour la production, effectuer cette vérification indépendamment de la recette.
3. Dans SQL Editor, ouvrir une nouvelle requête sous le rôle administratif de migration habilité. Ne pas utiliser le rôle client `anon` ou `authenticated`.
4. Coller **l’intégralité** du fichier SQL 33, de `begin;` à `commit;`, puis l’exécuter manuellement une seule fois. Ne pas créer parallèlement le bucket par une autre méthode.
5. Si une erreur de garde est retournée, conserver l’erreur, terminer au besoin la transaction par ROLLBACK et demander une revue. Ne pas remplacer les gardes par un UPDATE et ne pas supprimer les policies d’autres modules.
6. Après succès, ouvrir Storage et rafraîchir la liste. Vérifier `vaovao_medias`, Public désactivé, MIME exacts et taille 10 000 000 octets. L’interface peut afficher cette taille dans une unité différente.
7. Exécuter les SELECT du contrôle post-migration fourni dans le dossier de recette. Attendre une seule ligne conforme pour le bucket et RLS active. Vérifier séparément la limite globale de taille dans les paramètres Storage.
8. Configurer la variable privée sur cet environnement. En local VAOVAO, elle est déjà ajoutée ; ne pas la dupliquer. En production, ajouter uniquement cette variable au mécanisme existant de configuration serveur.
9. Arrêter proprement et redémarrer **uniquement** le backend concerné, selon sa procédure habituelle, après vérification du processus et du port. Aucune action sur le frontend ou les autres modules n’est requise.
10. Contrôler en lecture seule le GET des métadonnées du bucket avec la clé serveur depuis le backend. Attendre HTTP 200 et `public=false`. Le diagnostic de recette existant réalise ces lectures sans upload ; vérifier sa cible avant invocation.
11. Consigner la cible, la date et l’application manuelle de SQL 33 dans le registre. Une réussite SQL ou un GET de métadonnées ne valide pas encore l’upload réel : attendre l’autorisation VAO-TEST-003B-2.

Aucun upload, article, migration appliquée, redémarrage ou déploiement n’est effectué automatiquement par la présence de ces fichiers.

## Références officielles consultées

- [Création SQL d’un bucket et restrictions de taille/MIME](https://supabase.com/docs/guides/storage/buckets/creating-buckets).
- [Clé serveur et règles d’accès Storage](https://supabase.com/docs/guides/storage/security/access-control).
- [Limite globale et limites des buckets](https://supabase.com/docs/guides/storage/uploads/file-limits).
- [Schéma Storage : métadonnées et précautions](https://supabase.com/docs/guides/storage/schema/design). L’insertion de configuration du bucket suit l’exemple spécifique de création SQL ; aucune manipulation SQL des objets ou modification du schéma géré n’est faite.
