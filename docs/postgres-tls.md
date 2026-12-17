# TLS strict du pool PostgreSQL Node

Le pool local partagé utilise `src/runtime/node/postgresPoolConfig.js`. La configuration est évaluée seulement lors du premier accès au pool ; importer les modules ou utiliser un client déjà injecté ne lit aucun certificat et n’ouvre pas de connexion.

## Configuration

- `DATABASE_URL` : URL PostgreSQL existante avec hôte, utilisateur, mot de passe et base. Aucun secret dans les journaux.
- `DATABASE_CA_FILE` : chemin d’un fichier PEM d’autorités de confiance, facultatif si la chaîne est déjà reconnue par Node. Si explicitement configuré, le fichier doit être lisible, non vide et contenir uniquement des certificats CA valides aux dates courantes. Un bundle de CA est accepté.
- `NODE_TLS_REJECT_UNAUTHORIZED=0` est refusé.

Le certificat **et le nom de la cible** sont vérifiés. Aucun repli permissif. L’URL n’est pas transmise telle quelle à pg : ses champs sont construits séparément pour éviter le remplacement de SSL. Seul `sslmode=require`, `verify-ca` ou `verify-full` est accepté en paramètre, avec vérification complète dans les trois cas ; les modes permissifs, paramètres inconnus ou doublons sont refusés. Faire examiner les URL comportant d’autres options avant intégration, ne pas supprimer silencieusement des paramètres nécessaires.

Le helper ne restreint pas le pool partagé aux ports/hôtes autorisés par le CLI VAOVAO et ne modifie pas les délais ou la taille du pool. Les valeurs par défaut pg restent applicables. Les erreurs de configuration utilisent `DATABASE_TLS_CONFIG_INVALID`, sans détails sensibles ni cause brute.

## TEST et production, après autorisation distincte

En TEST, le fichier officiel déjà disponible `VAO-TEST-005/preuves/supabase-ca.crt` peut être désigné par la nouvelle variable, après vérification de la cible. Aucun fichier privé n’est modifié par VAO-TLS-002.

Sur DirectAdmin, injecter les paramètres privés dans l’environnement de l’application Node ; placer la CA hors du répertoire public, lisible par le compte du processus, et vérifier la chaîne de la cible de production. Ne pas supposer que la CA TEST convient. Redémarrer gracieusement pour recréer le pool après une mise à jour de configuration. Pas de dépendance à la variable `VAOVAO_ARCHIVE_CA_FILE` ; le CLI reste inchangé.

Le chemin Worker avec `runWithDatabaseClient()` garde son client existant et ne construit pas le pool Node. `nodejs_compat` reste nécessaire au projet ; aucun changement Cloudflare prévu.

## Validation et retour arrière

Tests locaux : configuration résolue par pg, fixtures TLS localhost, pool simulé, transactions et clients injectés. Les fichiers `fixtures/postgres-tls/` sont exclusivement synthétiques : la clé serveur de test est publique de fait et ne doit jamais être utilisée ni approuvée en exploitation. Les certificats devront être renouvelés avant leur expiration en 2036.

L’accès réel TEST et la mise en production nécessitent une autorisation séparée. Confirmer ensuite certificat/nom, identité, schéma, lecture READ ONLY via le vrai pool, fermeture et empreintes inchangées. Ne pas démarrer l’archivage ou reprendre automatiquement une écriture.

En cas d’erreur de confiance, conserver l’API hors service ou en maintenance pendant la correction autorisée. Ne jamais revenir en ligne avec `rejectUnauthorized:false`. À défaut de version antérieure strictement sécurisée, le retour arrière sûr reste l’arrêt du service, non un affaiblissement TLS.

## Profil de vérification Node — VAO-INT-006A

L'intégration principale est limitée à Node. Les tests originaux sont conservés :
deux cas de src/services/vaovao.test.mjs attendent l'adaptateur multipart Worker,
et un cas de src/services/vaovaoPublications.test.mjs attend son raccordement scheduled.
Ces trois attentes restent documentées comme échecs historiques dans VAO-INT-006 ;
elles doivent être comptées comme exclusions de profil, jamais comme réussites Node.

Exécuter uniquement dans un processus de tests isolé, sans secrets privés,
avec la protection réseau locale décrite dans VAO-INT-006/006A et
VAOVAO_SQL_READONLY_TEST=0. Ne pas charger le .env réel.

~~~text
node --experimental-test-module-mocks --test --test-skip-pattern="^(Worker multipart is bounded and uses the same normalized file contract|Worker limits unknown-length streams and rejects duplicate multipart fields|automatic execution adapters are present without configuring or claiming a live trigger)$" src/runtime/node/vaovaoArchive.job.test.mjs src/runtime/node/vaovaoArchive.scheduler.test.mjs src/runtime/node/vaovaoArchive.server.test.mjs src/services/vaovao.test.mjs src/services/vaovaoAdmin.test.mjs src/services/vaovaoComments.test.mjs src/services/vaovaoDeletion.test.mjs src/services/vaovaoEngagement.test.mjs src/services/vaovaoPublications.test.mjs src/services/vaovaoStatistics.test.mjs src/services/securityPin.test.mjs
~~~

Le test SQL optionnel demeure ignoré indépendamment des trois exclusions Worker.
Les fixtures TLS restent synthétiques. Aucun accès distant, serveur applicatif,
archivage automatique ou modification de base ne fait partie de cette vérification.

Pour le backend principal local, DATABASE_CA_FILE doit désigner la CA TEST privée
déjà validée, hors du dépôt ; .env.example ne contient aucun certificat ni secret.
VAOVAO_STORAGE_BUCKET désigne le bucket privé existant ; aucune création de bucket
ni vérification distante n'est effectuée par l'intégration du pool strict.
