# PITIK'ORANA — Backend

Ce dépôt Node.js et Express porte l’API, les règles métier, les autorisations serveur et les migrations PostgreSQL. Le frontend associé est `E:/FJKM FALIMANJAKA/frontend_pitikorana`. Dans un worktree, utiliser le dépôt compagnon indiqué par la fiche du module.

Point d’entrée documentaire : [registre des modules](docs/MODULES.md), [architecture](docs/ARCHITECTURE.md) et [intégration](docs/INTEGRATION.md).

## Règles de travail

- Une tâche, un module et un périmètre explicite. Lire sa fiche, puis seulement les sections communes et les différences utiles. Réutiliser les décisions et résultats existants. Éviter les audits globaux et les rapports répétitifs.
- Vérifier l’état Git au départ. Préserver les changements suivis, non suivis et ignorés. Si des travaux se chevauchent, signaler le conflit avant de toucher aux fichiers concernés.
- Coordonner toute modification des fichiers communs avec le responsable de l’intégration. Consigner les dépendances entre dépôts et la paire de commits attendue.
- Privilégier les tests ciblés existants avec services simulés. Réserver les suites globales à l’intégration. Vérifier les différences avant de rendre le lot. Signaler ce qui reste à tester en environnement réel.
- Garder les secrets hors des sorties, des rapports et de Git. Lire les exemples de configuration pour connaître les noms de variables. Utiliser des données fictives dans les vérifications.
- Autorisation explicite requise avant tout accès à Supabase ou DirectAdmin, et avant tout commit, push, pull, merge, reset, rebase, stash, déploiement ou création de branche ou de worktree.
- Les migrations SQL sont appliquées manuellement par le propriétaire, après confirmation de la cible et de leur état. La préparation ou la présence d’un script dans Git ne vaut pas application.

## Fichiers à coordonner

`src/app.js`, les middlewares d’authentification et de rôle, `src/config/`, `src/lib/supabase*`, `src/server.js`, `src/worker.js`, `.env.example` et `database/`. Réserver les numéros SQL dans le registre commun. Vérifier les autorisations dans l’API et conserver les tests qui couvrent le contrat existant.
