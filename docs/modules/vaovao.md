# VAOVAO — VAO-DEV-006

## Contrat publications et motifs

Toutes les routes exigent la session existante :

- `GET /api/vaovao/publications` : instantanés des articles `PUBLIE` non supprimés.
- `GET /api/vaovao/archives` : instantanés des articles `ARCHIVE` non supprimés.
- `GET /api/vaovao/publications/:id?lang=fr|mg` : détail publié ou archivé, jamais une copie de travail.
- `GET /api/vaovao/articles/:id/motifs?page=1&limit=20` : auteur uniquement, décisions `REFUS`/`CORRECTION`, numéro de soumission, motif et date. Aucun contenu, compte gestionnaire ou autre événement du journal.

Filtres des listes : `page`, `limit` (1–50), `q`, `categorie` (UUID), `langue` (`fr`/`mg`, rédaction), `lang` (`fr`/`mg`, libellés), `du`, `au` (`YYYY-MM-DD`, publication en heure malgache, bornes incluses). Les libellés sont ceux du référentiel actuel, y compris pour une catégorie devenue inactive. `GET /api/vaovao/categories?lang=fr&inclure_inactives=1` alimente les filtres historiques ; sans cette option, le formulaire de rédaction conserve les catégories actives uniquement.

## Archivage Node : ordonnanceur intégré, désactivé par défaut

`runVaovaoArchiveJob()` traite au maximum dix lots de cent articles par invocation. Les lignes échues sont verrouillées avec `FOR UPDATE SKIP LOCKED`. Le statut, la révision, les dates et la trace système unique sont écrits dans la même transaction. Un échec annule le lot. Les lots déjà validés restent acquis. Les autres lignes seront reprises au passage suivant. L'heure et l'échéance viennent de PostgreSQL ; le calcul validé lors de la publication ajoute six mois calendaires dans `Indian/Antananarivo` avec rabattement de fin de mois.

- **Node** : `src/runtime/node/vaovaoArchive.scheduler.js` réutilise `runArchiveCli()` après l'ouverture réussie du serveur HTTP, puis toutes les 60 minutes. L'activation exige exactement `VAOVAO_ARCHIVE_SCHEDULER_ENABLED=true` ; variable absente ou autre valeur : aucun minuteur ni job. Un passage est ignoré si le précédent reste en cours. Une seule initialisation par processus ; le verrou PostgreSQL existant du CLI protège aussi contre les exécutions simultanées entre processus. Aucun horaire quotidien, déclencheur Windows ou Cron nécessaire. Le CLI reste utilisable séparément sans changer ses protections, mais aucun lancement réel n'est autorisé par cette documentation.
- **Worker** : le point d'entrée `scheduled` appelle l'adaptateur VAOVAO avec le binding `HYPERDRIVE` existant et ferme son client PostgreSQL. Aucun Cron Trigger n'est ajouté à `wrangler.jsonc`. Le coordinateur doit fixer la fréquence et autoriser sa configuration sur la cible.

Il n'existe pas d'endpoint HTTP pour déclencher l'archivage. Aucun nouveau service d'infrastructure, rôle PostgreSQL ou service PIN n'est créé. À ce stade l'archivage **n'est pas déclaré automatique en exploitation**. Vérifier le binding cible, ses permissions, sa configuration de cache et les exécutions planifiées avant activation.

### Configuration Node locale et production — après autorisation d'activation

Injecter `VAOVAO_ARCHIVE_SCHEDULER_ENABLED=true` dans l'environnement privé du processus Node, avec `DATABASE_URL` et, si nécessaire pour la chaîne de confiance, `VAOVAO_ARCHIVE_CA_FILE` désignant le certificat CA lisible par le serveur. Le serveur charge déjà son environnement via `dotenv/config` ; le job conserve son client PostgreSQL dédié, la validation TLS du certificat, les délais et les codes 0/1/75/78. Ne jamais désactiver TLS ni utiliser le pooler transactionnel : connexion directe ou pooler de session sur 5432, conformément au CLI validé.

En local, démarrer le backend normalement après configuration autorisée ; en production, utiliser les variables privées de l'application Node et redémarrer son processus. Pour désactiver, retirer la variable ou la mettre à `false`, puis redémarrer. **Aucun fichier .env n'est modifié et aucune activation réelle n'est effectuée pendant VAO-ARCH-001.**

Le backend doit rester démarré ; un hébergement qui met Node en veille sans trafic ne garantit pas les vérifications horaires. Un redémarrage entraîne naturellement une nouvelle vérification, sans rejouer les passages manqués. Les échéances restent déterminées par PostgreSQL, sans dépendance à un fuseau du serveur. Un ordinateur éteint ne traite rien ; aucune heure exacte n'est garantie par les minuteurs. Au plafond de dix lots, le reliquat attend le prochain passage : le plafond métier reste inchangé.

Les journaux JSON `archive_scheduler_started`, `archive_scheduler_tick`, `archive_scheduler_result`, `archive_scheduler_error`, `archive_scheduler_skipped` et `archive_scheduler_stopped` complètent ceux du CLI. Aucun objet d'erreur ni variable d'environnement n'est journalisé. Les erreurs du job ne ferment pas l'API. Les signaux SIGINT/SIGTERM et la fermeture HTTP arrêtent le minuteur ; le job déjà engagé termine son nettoyage. Aucun arrêt forcé ni annulation des transactions en cours n'est ajouté.

VAO-ARCH-001 modifie uniquement le raccordement Node partagé `src/server.js`, avec autorisation du coordinateur ; aucun frontend ou contrat API compagnon à modifier, aucune opération Git. Les tests ciblés utilisent horloge/job simulés et cycle HTTP local avec assemblage applicatif simulé. La validation réelle automatique d'AR-O04 reste à autoriser selon ce nouveau mécanisme ; les rapports historiques et preuves des recettes restent conservés.

## Coordination et validation

Fichiers partagés concernés : point d'entrée Worker et routage frontend (ajouts VAOVAO uniquement). Backend/frontend doivent être livrés ensemble pour les quatre nouvelles routes API. Aucune paire de commits n'est créée dans ce lot.

Tests locaux : services PostgreSQL simulés, transport HTTP local et client frontend simulé. Les verrous réels, les triggers de SQL 28, le calcul PostgreSQL des intervalles et le stockage privé ne sont pas validés contre une base. La recette réelle et la configuration du déclencheur restent des opérations distinctes à autoriser.
