# Registre des modules

F = frontend. B = backend. Les chemins sont relatifs au dépôt indiqué. **Repéré** signifie que les fichiers, routes ou migrations correspondants ont été identifiés. Les tests, l’activation et le déploiement restent à confirmer pour chaque module, sauf indication explicite dans une fiche.

| Module métier ou fonctionnel | Dépôts | Repères | Dépendances majeures | État connu |
|---|---|---|---|---|
| Initialisation et premier ADMIN | F+B | F `InitialisationPage`. B `initialisation.routes.js`, `initialisation.service.js`. | Comptes, rôles | Repéré |
| Inscription, décision et suivi | F+B | F `InscriptionPage`, `SuiviInscriptionPage`, pages `Demande*Inscription*`. B `demandeInscription*`, `inscriptionTracking*`, SQL 25. | Personnes, comptes, référentiels, photos | Repéré. [Guide](inscription-code-suivi.md) |
| Demande d’information | F+B | F `DemandeInformationPage` et pages ADMIN associées. B `demandesInformation.routes.js`, `demandeInformation*`, SQL 24. | Navigation, rôles, base | Vérifications locales documentées. État SQL et production à confirmer. [Guide](demande-information.md) |
| Récupération du mot de passe | F+B | F `PasswordRecovery*`. B `passwordRecovery*`, SQL 26, script e-mail. | Comptes, auth, file e-mail | Commits locaux et vérifications simulées. SQL 26 déclaré appliqué par le propriétaire. [Fiche](modules/recuperation-mot-de-passe.md) |
| Gestion des utilisateurs | F+B | F `UtilisateursPage`. B `utilisateurs.routes.js`, `utilisateur.service.js`. | Personnes, comptes, rôles et statuts | Repéré |
| Espaces membre et administration | F+B | F `src/pages/membre/`, tableaux de bord et profils ADMIN, layouts. B API auth, utilisateurs et personnes. | Auth, comptes, personnes | Repéré |
| Personnes, annuaire et fiches | F+B | F `Personnes*`, `PersonneProfilPage`, création et édition. B `personne*`, contacts, photos, SQL 01–04. | Référentiels, confidentialité, activités, compétences, intérêts | Repéré, dont Personnes sans compte |
| Généalogie, relations et branches familiales | F+B | F `PersonneArbrePage`, `BranchesFamilialesPage`, `BrancheFamilialePage`, API `genealogy`. B `relationsPersonne*`, `elements*`, SQL 06–08. | Personnes, types de relations et d’éléments | Repéré |
| Foyers | F+B | F `PersonneFoyerPage`, `src/components/foyer/`. B `foyer*`, SQL 09. | Personnes, relations, sélection des contributeurs | Repéré |
| Alahadin Taranaka et dons | F+B | F `AlahadinTaranaka*`. B `journeesAlahadinTaranaka*`, `don*`, SQL 10. | Journées, dons et statistiques associées | Repéré |
| Soso-kevitra, suggestions et traitement | F+B | F `SosoKevitra*`. B services dédiés de décision, soutien, prolongation, contributions et photos, SQL 05. | Rôles, photos, interface avec Tetikasa | Repéré |
| Tetikasa, projets | F+B | F `Tetikasa*` et éditeurs d’actions, budget, ressources et responsables. B `tetikasa*`, SQL 19–21. | Workflow, rôles, suggestions | [Bloc D](modules/tetikasa-bloc-d.md) ; [Moyens de réception backend](modules/tetikasa-moyens-reception.md), SQL42 préparée, non exécutée. Frontend de configuration reporté à TET-MOY-001B. |
| Fandraisan’anjara, contributions | F+B | F `FandraisanAnjara*`. B `fandraisanAnjara*`, SQL 22–23. | Personnes, foyers et structure familiale | Repéré |
| Référentiels | F+B | F `ReferentielsPage`, API `adminReferentiels`. B routes et services des référentiels, SQL 06–07 et 11–18. | Géographie, rôles, langues, relations, activités, compétences et autres listes communes | Repéré |

| Composant transversal | Dépôts | Repères et coordination |
|---|---|---|
| Auth, sessions et autorisations | F+B | F `src/contexts/AuthContext.tsx`, gardes de routes. B `src/middlewares/`, `authCookies.js`, `src/lib/supabase*`. Contrats et rôles à coordonner. |
| Routage et navigation | F+B | F `AppRouter.tsx`, menus et layouts. B `src/app.js` et montages API. |
| FR/MG, styles et UI commune | F | `src/i18n/`, `src/index.css`, layouts et composants partagés. |
| Client API, types et utilitaires | F+B | F `apiClient.ts`, `src/types/`, hooks et utilitaires. B contrats de réponse et services communs. |
| Configuration, runtime et stockage | F+B | Configurations locales privées, modèles déclaratifs, `src/server.js`, `src/worker.js`, `src/config/`, adaptateurs image et stockage. Cibles effectives à confirmer. |
| Schéma et migrations | B | `database/`, modèles et accès PostgreSQL. Réservations et état par environnement dans [Intégration](INTEGRATION.md). |
| Tests et intégration | F+B | Suites locales sous `tests/`, ignorées par Git dans les deux dépôts. Sélection à versionner dans un lot séparé. |

Pour ajouter un module, créer une entrée avec son identifiant, ses dépôts, chemins, dépendances et état vérifiable. Copier le [modèle](modules/TEMPLATE.md) dès qu’un lot devient actif. Inscrire « à confirmer » pour les faits encore inconnus. La fiche porte l’avancement et les décisions propres au module. Les décisions communes vont dans la documentation d’intégration.
