# Intégration multi-modules

## Reprise et travail parallèle

1. Utiliser une discussion ChatGPT par module pour les besoins et décisions fonctionnelles et une conversation Codex par module pour les lots techniques. Transmettre la fiche et une tâche précise avec ses fichiers, exclusions et vérifications attendues.
2. Consigner avant travail le responsable du lot, ses dépôts, sa paire de bases et les chemins ou contrats communs réservés. Regrouper les changements de socle dans un lot transversal ou les intégrer dans un ordre convenu.
3. Après autorisation, créer une branche de travail `codex/<module>-<lot>` dans chaque dépôt effectivement modifié. Créer un worktree seulement si l’isolation est utile. Un espace de travail externe peut contenir un sous-dossier frontend et un backend. Un lot mono-dépôt peut pointer vers un commit compagnon sans créer un second worktree.
4. Avant création, vérifier les fichiers suivis, non suivis et ignorés. Les worktrees reprennent les commits choisis. Prévoir séparément la configuration privée et les suites de tests locales nécessaires. Attribuer des ports distincts si plusieurs instances tournent en parallèle.
5. Mettre à jour l’état, la preuve de vérification et la prochaine action dans la fiche. Réutiliser les résultats existants et limiter les nouvelles lectures aux différences du lot.

## Coordination

Réserver les changements sur le routeur, les menus, les gardes, FR/MG, les styles globaux, le client API, le montage Express, les autorisations serveur, la configuration et le schéma. Décrire le contrat attendu avant de modifier un fichier partagé. En cas de conflit, comparer les changements et préserver les comportements validés de chaque lot. Toute opération Git sur les branches ou l’historique nécessite l’autorisation prévue par les `AGENTS.md`.

Pour chaque migration proposée, consigner dans le registre commun le numéro, le module, le propriétaire de la réservation, les dépendances et l’état par environnement. Vérifier les réservations actives et `database/` avant attribution. Utiliser les états **réservée**, **préparée**, **appliquée selon confirmation datée**, **à confirmer**. Seul le propriétaire applique les scripts manuellement. Vérifier l’état de la cible avant toute application.

| Migration | État actuellement consigné |
|---|---|
| SQL 34 · PERSONNES / TETIARANA, GEN-003 | Réservée et préparée le 30 novembre 2026 dans le principal ; dépend des structures 01–09 et du PIN 31. Non exécutée ; tous environnements à confirmer. Aucune initialisation automatique dans le SQL. |
| SQL 27 · SOSO-KEVITRA (lot SK-CAT-002) | Préparée, non exécutée. Dépend du SQL 05. Application manuelle par le propriétaire après validation des codes et confirmation de la cible. |
| SQL 26 · Récupération | Supabase, appliquée manuellement selon confirmation du propriétaire du 6 novembre 2026. Autres environnements à confirmer. |
| SQL 28 · VAOVAO fondations | Migrations nécessaires déclarées appliquées sur la base Supabase TEST commune par le propriétaire le 27 novembre 2026 ; aucun SQL exécuté ni contrôle en base dans VAO-INT-004. Production reportée. |
| SQL 29 · VAOVAO compléments | Migrations nécessaires déclarées appliquées sur la base Supabase TEST commune par le propriétaire le 27 novembre 2026 ; aucun SQL exécuté ni contrôle en base dans VAO-INT-004. Production reportée. |
| SQL 30 · VAOVAO consultations | Migrations nécessaires déclarées appliquées sur la base Supabase TEST commune par le propriétaire le 27 novembre 2026 ; aucun SQL exécuté ni contrôle en base dans VAO-INT-004. Production reportée. |
| SQL 31 · SEC-PIN-001, référence centrale existante | Migrations nécessaires déclarées appliquées sur la base Supabase TEST commune par le propriétaire le 27 novembre 2026 ; aucun SQL exécuté ni contrôle en base dans VAO-INT-004. Production reportée. |
| SQL 32 · VAOVAO catégories FR/MG | Migrations nécessaires déclarées appliquées sur la base Supabase TEST commune par le propriétaire le 27 novembre 2026 ; aucun SQL exécuté ni contrôle en base dans VAO-INT-004. Production reportée. |
| SQL 33 · VAOVAO bucket privé | Migrations nécessaires déclarées appliquées sur la base Supabase TEST commune par le propriétaire le 27 novembre 2026 ; aucun SQL exécuté ni contrôle en base dans VAO-INT-004. Production reportée. |

État TEST ci-dessus : confirmation générale du propriétaire, pas preuve d’exécution d’un fichier SHA-256 exact. Depuis la décision VAO-INT-004, les scripts de vérification SQL restent documentaires et ne conditionnent plus l’intégration locale du code. Aucune migration à rejouer.

## Paires de commits et validation

| Référence locale initiale | Commit |
|---|---|
| Frontend | `c2de0d179b10426b64edefb35a2efc0080b6f5d5` |
| Backend | `e3b66c46a28b3ec9c3d84c28ade146fa9feb3d6c` |

Pour chaque intégration, relever les deux SHA, le contrat API attendu, l’ordre d’intégration et l’état des migrations. Prévoir une période de compatibilité si un dépôt peut être livré avant l’autre. La paire initiale identifie le travail local enregistré.

- En développement, lancer les tests ciblés et simulés du module lorsque le lot le requiert. Relire les différences et signaler les limites des résultats.
- À l’intégration, couvrir les interfaces entre modules et les régressions communes. Réserver les essais réels à une cible de test explicitement autorisée. Les suites sous `tests/` sont actuellement ignorées. Leur remise en suivi relève d’un lot séparé, avec inventaire des fixtures et des dépendances.
- Avant une synchronisation avec la production, relever avec autorisation les versions hébergées et les éventuelles corrections réalisées directement sur DirectAdmin. Comparer hors ligne avec la paire locale et vérifier la sauvegarde, la configuration et l’état des migrations.
- Avant déploiement, faire valider la paire, l’ordre de livraison, les contrôles ciblés et d’intégration, les limites et la procédure de retour. Consigner ensuite la paire réellement livrée et les vérifications de la cible. L’accès à Supabase, à DirectAdmin et le déploiement demandent une autorisation explicite.

## Réservation GEN-004B — 30 novembre 2026

SQL 35 — TETIARANA, registre durable des intentions. Numéro libre dans database/ et les réservations connues du principal au relevé GEN-004B. Fichier 35_tetiarana_initialisation_durable.sql préparé ; dépend de SQL34, contenu SQL34 inchangé. Aucun environnement appliqué dans ce lot. Toute réservation externe non enregistrée reste à confirmer avant application manuelle.

## Réservation TET-003 — 8 décembre 2026

SQL36 — TONONA, promesses personnelles de participation : `36_tonona_v1.sql` réservé et préparé, non exécuté. Dépend de SQL19–21 et des tables personne/compte_membre existantes. Aucun objet Contribution réutilisé. Confirmer le numéro, les privilèges de la connexion serveur et la cible TEST avant application manuelle par le propriétaire ; aucun accès Supabase réalisé dans ce lot.

## Réservation TET-004A — 8 décembre 2026

SQL37 — `37_tetikasa_historique_tonona_date.sql` réservé et préparé, non exécuté. SQL36 reste inchangé ; ordre SQL19–21, SQL36, SQL37. Colonnes JSONB nullable du journal existant et date TONONA obligatoire sur création/modification, sans correction automatique des anciennes dates absentes. Contrainte NOT VALID conservant ces lignes et leur annulation motivée. Livraison coordonnée des contrats frontend/backend TET-004A après SQL37 ; aucune paire de commits créée. Numéro et cible TEST à reconfirmer avant toute application manuelle autorisée.

## Réservation TET-004-IMP — 9 décembre 2026

Propriétaire : responsable PITIK’ORANA ; réalisation dans la session TETIK’ASA existante. SQL38 — `38_tetikasa_participations.sql`, numéro libre vérifié et réservé pour le registre indépendant des participations, habilitations financières, pièces privées et rapprochement TONONA. **Préparée, non exécutée** ; production non concernée. Prérequis SQL19–21, SQL31, SQL36, SQL37. SQL36/37 déjà appliquées sur TEST selon confirmation du responsable et recette TET-004B-REC ; ne pas les rejouer. Seule SQL38 est à appliquer manuellement après vérification de la cible TEST. Contrôle en lecture seule : `docs/modules/tetikasa-participations-verifications.sql`.

Livraison coordonnée backend/frontend : nouveaux contrats `/api/tetikasa/participations`, types, routes et traductions FR/MG ; variante d’éligibilité du PIN personnel limitée à TETIK’ASA, comportement par défaut conservé ailleurs. Bases inchangées : backend `b14b4f4d5127625af945a2b2b1748e108102eb15`, frontend `fd41aba73059ded837181fa389b2a82d65dde057`. Paire de commits : aucune créée, conformément à l’interdiction du responsable ; conserver les deux ensembles de fichiers ensemble après SQL38. Aucun changement d’authentification globale, de connexion PostgreSQL ou de rôle global TRESORIER. SEC-DB-001 reste reporté.

## Réservation TET-004-FIX-001 — 9 décembre 2026


SQL39 — `database/39_tetikasa_participation_integrite_fix.sql`, numéro libre vérifié et réservé au correctif de l’ambiguïté PostgreSQL42702 de `tetikasa_participation_integrite()`. **Préparée, non exécutée** ; application manuelle exclusivement par le propriétaire après confirmation de TEST. SQL38 est appliquée sur TEST selon confirmation du responsable et constat TET-004-REC ; ne pas la rejouer. Ordre : SQL36 → SQL37 → SQL38 déjà appliquées, puis SQL39 uniquement. Production non concernée.

Le correctif remplace seulement les identifiants internes conflictuels de cette fonction. Signature, SECURITY INVOKER, search_path, règles, propriétaire et ACL conservés ; aucun GRANT/REVOKE, changement de rôle, RLS ou configuration plpgsql. Aucun changement frontend ni nouvelle paire de commits. Avant/après application manuelle, relever dans pg_proc l’OID, pg_get_userbyid(proowner), proacl, prosecdef, proconfig, provolatile, proparallel et procost pour cette signature ; vérifier qu’ils sont inchangés et comparer le corps à SQL39. Vérifier les trois déclencheurs existants, actifs et toujours liés à la même fonction, sans les recréer.

Après confirmation d’application, la reprise réelle sera autorisée séparément : espèces (ADMIN/PASTEUR/TRESORIER), séparation des personnes, refus/régularisation, corrections positive/zéro et reçu initial, quatre natures non monétaires, TONONA, reçus/confidentialité, totaux exacts sans double comptage, validation concurrente et rollback financier. Ne pas refaire les contrôles déjà conformes sans dépendance directe. MVola reste non configuré ; aucune coordonnée inventée ni transfert réel. Conserver les trois comptes fictifs suspendus et le journal PIN immuable. Rapport : `travail/tetikasa/TET-004-FIX-001-RAPPORT.md`. SEC-DB-001 reste reporté.

## Réservation TET-005006-IMP — 9 décembre 2026

SQL40 — `database/40_tetikasa_tahirim_depenses.sql`, numéro disponible vérifié et réservé au bloc C. **Préparée uniquement, non exécutée**. SQL36–39 restent inchangées et sont déjà appliquées sur TEST selon le responsable et la recette de reprise. Les mentions des sections précédentes décrivent leur livraison initiale ; ne rejouer aucune ancienne migration.

Dépendances coordonnées : backend (registre commun, finances, routes), frontend (contrats, formulaires et FR/MG) à livrer ensemble après SQL40. Bases backend b14b4f4d5127625af945a2b2b1748e108102eb15, frontend fd41aba73059ded837181fa389b2a82d65dde057 ; aucune paire de commits créée. Les tests backend sous tests/ restent ignorés par la configuration préexistante ; leur future inclusion relève de l’intégration, sans opération Git dans ce lot.

Application manuelle réservée au responsable : confirmer TEST, sauvegarder son schéma/données et relever les attributs/OID/ACL de tetikasa_participation_integrite(). Vérifier SQL36–39 présentes, PostgreSQL15+ (vues SECURITY INVOKER), numéro40 libre, absence d’anciens dossiers sans projet et sans périmètre explicitement décidé. Ne pas inventer de périmètre : arrêter si cette précondition échoue. Vérifier les accès nécessaires de la connexion serveur sans changer son rôle, ses privilèges ou les RLS pour contourner un refus. Exécuter seulement SQL40, atomique BEGIN/COMMIT ; ne pas livrer l’application après un échec.

Ensuite lancer en lecture seule docs/modules/tetikasa-cash-verifications.sql : objets/contraintes/index/triggers différés, RLS, absence d’accès navigateur, bucket privé inchangé, cohérence des lots/réservations. Comparer propriétaire/ACL/OID et attributs de la fonction remplacée. Aucune attribution automatique de nouveaux privilèges prévue.

Recette TEST séparément autorisée : nouveaux comptes fictifs dédiés (jamais réactiver les huit suspendus), deux sessions PostgreSQL/API et justificatifs fictifs privés. Réception sans projet1M → validation indépendante → affectations600k/250k (150k non affectés, caisse1M). Puis projet entièrement financé1M : autoriser300k (réserve300k,caisse1M), payer300k par une autre personne (caisse700k,réserve0), justifier300k sans deuxième débit. Autre avance200k → justifier150k → restitution réelle30k validée (reste20k, sortie nette170k), puis régulariser. Vérifier espèces, MVola uniquement configuré sans transfert automatique, corrections distinctes positives/zéro, annulation du restant, remboursements exclus des dons, besoins fléchés et achats jamais convertis en donations.

Contrôles indispensables : ADMIN/PASTEUR égaux, Trésorier habilité au périmètre, PIN personnel, demandeur principal, avance au responsable identifié, autorisateur distinct du décaisseur, validateur distinct du décaisseur. UUID étrangers/refus documentaire, dépôt interrompu et notifications idempotentes. Deux affectations/autorisations/paiements concurrents, révisions obsolètes, doubles validations, références externes uniques, rollback sur échec du journal ; constater réellement les triggers et décimales. Arbitrage persistant si correction incompatible avec fonds engagés. Nettoyer uniquement les fixtures nouvelles selon les protections, documenter celles conservées.

Réserves : pas de PostgreSQL local isolé actif, aucun essai réel ni accès Supabase dans ce lot ; MVola non configuré, visuel manuel et SEC-DB-001 reporté. Contribution hors périmètre, aucun header/sidebar touché. Rapport travail/tetikasa/TET-005006-RAPPORT.md.


## Réservation TET-007008009-IMP — 10 décembre 2026

SQL41 — `database/41_tetikasa_realisation_cloture.sql`, numéro libre vérifié avant création, réservé au bloc D. **Préparée, NON EXÉCUTÉE**. Ordre : SQL36–40 déjà acquises sur TEST, puis SQL41 uniquement après validation du responsable. Aucun ancien script modifié ou rejoué, aucun accès Supabase pendant l’implémentation.

Fiche/contrats : [tetikasa-bloc-d.md](modules/tetikasa-bloc-d.md). Contrôles lecture seule : [tetikasa-bloc-d-verifications.sql](modules/tetikasa-bloc-d-verifications.sql). Préserver OID/propriétaire/ACL/signature/attributs des deux fonctions remplacées (`tetikasa_participation_integrite`, `tetikasa_finance_coherence`) et de la vue `tetikasa_fonds_affectations`. Nouveaux objets protégés, aucun changement de rôle serveur ni des anciennes RLS. Application manuelle, puis autorisation séparée pour recette réelle.

Backend/frontend doivent être livrés ensemble après SQL41 : nouveau contrat `/api/tetikasa/suivi`, trois vues Mangarahara, suivi/clôture de la fiche et indicateurs de liste. Bases backend b14b4f4d5127625af945a2b2b1748e108102eb15 / frontend fd41aba73059ded837181fa389b2a82d65dde057 ; aucune paire de commits créée. Routage commun limité au montage du module existant, aucun header/sidebar modifié. Tests backend ignorés préexistants à inclure lors d’une intégration ultérieure autorisée. SEC-DB-001, MVola positif, TET-UI-001 et TET-010 restent hors intervention.

## Réservation TET-MOY-001A — 14 décembre 2026

SQL42 — `database/42_tetikasa_moyens_reception.sql`, numéro libre vérifié avant création, réservé à l'extension backend des sept moyens. **Préparée, NON EXÉCUTÉE**. SQL36–41 et frontend inchangés. SQL41 appliquée sur TEST selon le responsable ; aucune connexion de vérification ni écriture Supabase dans ce lot.

Propriétaire/intégration : responsable PITIK’ORANA ; une seule session, dépôts actuels conservés. [Modèle, contrats et limites](modules/tetikasa-moyens-reception.md), contrôles lecture seule [avant](modules/tetikasa-moyens-reception-avant.sql) et [après](modules/tetikasa-moyens-reception-verifications.sql). Application manuelle réservée au responsable après confirmation de TEST et comparaison du SHA256 livré au rapport. Ne pas livrer ce backend sur un schéma sans SQL42 ou en échec ; aucune ancienne migration à rejouer.

La fonction d'intégrité commune conserve son corps SQL41 sauf le contrôle exclusivement MVOLA, remplacé par une garde des sept moyens et preuves. OID/propriétaire/ACL/signature/SECURITY INVOKER/search_path à comparer ; aucune modification des calculs, vues financières, RLS préexistantes ou rôles serveur. Les cinq nouveaux moyens restent désactivés ; pas de coordonnées inventées ni publication automatique. Destinations et activations sous double contrôle ADMIN/PASTEUR, PIN, motif, révision et journal. Les dépenses restent sur leurs supports existants : contrôle d'identité MVOLA précisé pour éviter d'y accepter un nouveau support bancaire.

Contrat backend additif préparé pour TET-MOY-001B ; aucun écran/frontend modifié ici. L'ancien formulaire membre peut encore exiger un choix MVOLA publié : l'API permet déjà la déclaration sans ce choix. Les gestionnaires conservent les choix autorisés non publiés via le contexte compatible. Aucun commit compagnon créé ; aucune branche/commit/push/déploiement. Préserver les nouveaux tests sous `tests/`, ignorés par la configuration Git préexistante, pour une intégration ultérieure autorisée. Pas de recette PostgreSQL réelle ni d'application de SQL42 ; revue statique et tests simulés seulement. Les soldes agrégés ne garantissent pas la liquidité par support. SEC-DB-001 et TET-010 reportés.


## GEN-006 / GEN-007 / GEN-008 — réservation SQL43, 16 décembre 2026

SQL43 (`43_tetiarana_confidentialite_corrections.sql`) réservée après inventaire local : confidentialité généalogique, propositions/décisions privées et version 2 des intentions C+. Préparée uniquement, sans accès Supabase ni exécution. [Contrats et procédure manuelle](modules/tetiarana-gen006-007-008.md). GEN-DEC-026 supprime toute génération de filiation par classement ; aucune relation historique réécrite. Frontend compagnon : `E:/FJKM FALIMANJAKA/frontend_pitikorana`, mêmes décisions et interfaces ; intégrer les deux états locaux ensemble après SQL43 et vérifications autorisées. Aucune paire de commits créée. Vérifier les réservations externes avant application. SEC-DB-001 inchangé ; ne pas accorder de droits pour contourner un refus runtime. TETIK’ASA et Contribution historique préservés.

## GEN-009R — réservation corrective SQL44, 16 décembre 2026

SQL43 a ensuite été appliquée manuellement sur TEST ; GEN-009A a constaté des divergences. SQL43 reste immuable. SQL44 `44_tetiarana_regularisation_sql43.sql`, numéro libre dans l’inventaire local, est préparée uniquement pour ce constat : table d’audit manquante, index, immutabilité et fonction de protection du classement. Ne pas rejouer SQL43. [Procédure et contrats GEN-009R](modules/tetiarana-gen009r.md). L’application manuelle et le vérificateur consolidé sont préalables à GEN-009B. Les empreintes de préservation sont POST-SQL43, issues de GEN-009A. Aucune comparaison antérieure à SQL43 disponible. Aucun accès Supabase pendant GEN-009R, aucun rôle/grant de contournement, aucune paire de commits créée. Les deux états locaux backend/frontend doivent rester coordonnés ; pas de déploiement dans ce lot.
