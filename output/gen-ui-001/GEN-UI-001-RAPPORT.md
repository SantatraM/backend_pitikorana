# GEN-UI-001 — Finition graphique TETIARANA

Début : **16 décembre 2026, 20:31:38 +03:00**. Fin : **2026-12-16T21:12:10+03:00**.

## Livraison et références

Finition frontend des trois écrans, sans changement du moteur backend, des contrats, des permissions ou des données. Les trois images définitives de Downloads ont été réellement ouvertes : M1 `12_51_31-1.png`, M2 `12_51_40-2.png`, M3 `12_51_58-3.png` du 16 décembre 2026. Les rapports GEN-010 et GEN-010T ont été consultés uniquement pour le contexte nécessaire.

Le navigateur local a finalement été accessible après démarrage du serveur frontend. Une première observation, des corrections supplémentaires et une seconde comparaison ont été effectuées. **Cette livraison ne prononce pas la validation visuelle du responsable ni une identité pixel par pixel garantie.**

## Causes et corrections

Les règles générales `.tet input:not([type=checkbox]):not([type=radio])` dominaient le style du champ de recherche : bordure supplémentaire, hauteur et retrait incorrects. Le sélecteur des liens de `Gen010.css`, avec deux exclusions `:not`, dominait le texte blanc des boutons orange. Les minima hérités des boutons déformaient les commandes circulaires. Les règles `overflow-wrap:anywhere`, les grilles de contacts à trois colonnes, les espacements des fiches partagées et la largeur maximale du contenu administratif produisaient les autres défauts.

Les corrections sont isolées dans un style chargé par les deux pages TETIARANA. Le conteneur administratif n'est élargi que lorsqu'il contient directement cette nouvelle interface. Aucun style commun de Mon profil, header ou sidebar n'est modifié.

Le graphe conserve les coordonnées relatives, nœuds, arêtes, rangs, limites et frontières du modèle validé. Sa fenêtre démarre à 100 %, centrée sur la personne, avec des marges de défilement permettant réellement le recentrage même d'une racine excentrée. Un observateur de taille permet aussi le cadrage lorsque le panneau précédemment masqué redevient mesurable ; les chargements suivants ne réinitialisent pas le déplacement du lecteur. Les noms longs restent consultables dans les cartes. Les libellés de parenté affichés décrivent seulement un lien direct retourné, non ambigu et non signalé à examiner ; aucun degré indirect ou parent n'est déduit du classement familial.

## Résultats individuels des 24 observations

« Corrigé » indique l'implémentation locale ; la colonne de contrôle précise les limites de l'observation réelle.

| Observation | Résultat | Contrôle / réserve |
|---|---|---|
| GEN-UI-001 | Corrigé : loupe dans le champ, retrait gauche 39 px | Observé ; mesure DOM 39 px |
| GEN-UI-002 | Corrigé : une ligne de recherche et un seul encadrement | Observé sur ordinateur et mobile |
| GEN-UI-003 | Corrigé : coupures normales des noms, colonnes redimensionnées | Noms longs réels et noms fictifs existants observés ; coupures aux espaces/tirets possibles |
| GEN-UI-004 | Corrigé : rattachement compact, badges des trois niveaux | Observé avec rattachement complet existant |
| GEN-UI-005 | Corrigé : bouton orange, texte et icône blancs | Observé ; couleur calculée `rgb(255,255,255)` |
| GEN-UI-006 | Corrigé : titre, ligne recherche/ajout, filtres et tableau rapprochés | Seconde passe après observation réelle |
| GEN-UI-007 | Corrigé : icône généalogique orange près du titre | Observé ; maintien côte à côte aussi sur petit écran |
| GEN-UI-008 | Corrigé : tableau et commandes compacts | Exactement cinq colonnes ; défilement interne sur mobile |
| GEN-UI-009 | Corrigé : loupe à l'intérieur de la recherche du graphe | Observé FR/MG |
| GEN-UI-010 | Corrigé : cadrage lisible à 100 % | Observé sur un arbre existant ; aucun ajustement automatique pour tout faire tenir |
| GEN-UI-011 | Corrigé : cartes horizontales de 224 × 76 px, portraits/initiales de 42 px, noms de 14 px | Observé avec noms longs ; défilement du texte exceptionnellement nécessaire |
| GEN-UI-012 | Corrigé : commandes circulaires contrastées de 29 × 29 px | Dimensions vérifiées dans le DOM après correction du minimum hérité |
| GEN-UI-013 | Corrigé : barre compacte, alignée sur une ligne lorsque la largeur le permet | Observée sur ordinateur/tablette ; repli responsive en MG/mobile |
| GEN-UI-014 | Corrigé : légende latérale de 155 px, compacte | Observée ; repli sous le canevas sur petite largeur |
| GEN-UI-015 | Corrigé : surface élargie, centrage effectif et défilement conservé | Recentrage mesuré à environ 3 px du centre horizontal pendant l'animation ; zoom 100 % |
| GEN-UI-016 | Corrigé : liens filiatifs de 2 px et liens conjugaux orange distincts | Observé sur 8 nœuds et 10 liens autorisés ; chemins réels conservés |
| GEN-UI-017 | Corrigé : noms et lieux sans découpage forcé au milieu des mots | Noms longs observés ; cas de lieux exceptionnellement longs à confirmer manuellement |
| GEN-UI-018 | Corrigé : libellé au-dessus de la valeur des contacts, espace utile élargi | Présentation observée ; cas d'e-mail long renseigné à valider manuellement, sans nouvelle donnée créée |
| GEN-UI-019 | Corrigé : téléphone/WhatsApp continus lorsque la largeur le permet | Règle contrôlée ; valeur longue renseignée à vérifier manuellement |
| GEN-UI-020 | Corrigé : cartes sans étirement artificiel, rattachement à trois lignes compactes | Observé |
| GEN-UI-021 | Corrigé : proportions libellés/valeurs et contacts rééquilibrées | Observé à plusieurs largeurs ; empilement à largeur réduite |
| GEN-UI-022 | Corrigé : espacements internes, titres et tableaux réduits | Huit rubriques toujours présentes ; hauteur naturelle selon les informations |
| GEN-UI-023 | Corrigé : blanc sur orange dans l'espace individuel | Observé sur le bouton Arbre complet |
| GEN-UI-024 | Composition M3 rapprochée de la référence : deux colonnes, titres, alignements, densité | Comparaison réelle effectuée ; appréciation finale de fidélité réservée au responsable |

## Comparaisons et captures réelles

- M1 : titre avec icône, recherche/ajout sur la même rangée de bureau, filtres, cinq colonnes et actions existantes. Aucune statistique, donnée supplémentaire ou exclusion de personnes fictives.
- M2 : en-tête individuel partagé, deux onglets, commandes compactes, cartes horizontales, personne orange, connexions distinctes et légende latérale. Les liens, nombres de personnes et portraits diffèrent nécessairement de l'illustration selon les données et droits.
- M3 : mêmes composants de contenu, huit rubriques, cartes en deux colonnes avec repli responsive, contacts lisibles et rattachement réduit. Aucun champ ou formulaire supprimé.

Dossier des captures : **`E:/FJKM FALIMANJAKA/frontend_pitikorana/output/gen-ui-001/`**. Comparaisons réelles sur viewport 1366 × 768, 1920 × 1080, tablette 1024 × 768 et mobile 390 × 844 ; FR et MG observés. Échantillonnage des écrans et langues, pas une matrice exhaustive de toutes leurs combinaisons.

Captures à utiliser : `m1-fr-1366.jpg`, `m1-mg-mobile.jpg`, `m2-fr-1366.jpg`, `m2-fr-1920.jpg`, `m2-mg-tablette.jpg`, `m2-fr-mobile.jpg`, `m3-fr-1366.jpg`, `m3-fr-1920.jpg`, `m3-mg-mobile.jpg`. Les exports sont des JPEG bruts de l'outil navigateur ; leur dimension raster peut différer du viewport CSS contrôlé. Les fichiers marqués intermédiaire/chargement/redimensionnement ne sont pas des captures finales de conformité.

## Fichiers du lot

Frontend modifié :

- `src/pages/tetiarana/TetiaranaPeoplePage.tsx` : structure de la ligne recherche/ajout et icône du titre.
- `src/pages/tetiarana/TetiaranaPersonPage.tsx` : import du style local uniquement.
- `src/components/tetiarana/CompleteTreeCanvas.tsx` : cadrage, marges de défilement et présentation des cartes/titre.
- `src/components/tetiarana/gen010.ts` : trois libellés visuels directs FR/MG.

Frontend ajouté : `src/components/tetiarana/GenUi001.css`, `src/components/tetiarana/treePresentation.ts`, `src/pages/tetiarana/genUi001.test.mjs`.

**Aucun fichier applicatif backend modifié. Aucune dépendance ajoutée.** Le rapport est le seul livrable documentaire demandé ; empreintes de contrôle dans `backend_pitikorana/output/gen-ui-001/`.

## Tests et preuves de préservation

| Contrôle | Résultat |
|---|---|
| Tests locaux `gen010.test.mjs`, `gen010Directory.test.mjs`, `genUi001.test.mjs` | **14/14 réussis**, dont navigation/tableau/permissions simulées, géométrie sans chevauchement, conservation des liens, frontières/masquage, libellés sans filiation inventée et parité FR/MG |
| TypeScript | **Réussi** via `tsc -b`, inclus dans `npm run build` |
| Build frontend | **Réussi** ; avertissement de taille de bundle supérieur à 500 kB conservé, sans nouvel ajout de dépendance |
| `git diff --check` des deux dépôts | **Réussi** ; avertissements LF/CRLF des travaux antérieurs, sans erreur d'espacement |
| Fichiers nouveaux/non suivis du lot | Contrôle complémentaire des espaces en fin de ligne : **0 anomalie** |
| Empreintes au début/à la fin | **682 fichiers initiaux contrôlés ; 4 fichiers frontend modifiés, 678 inchangés** ; preuve dans `preservation.json` |
| Migrations comparées à la référence GEN-010T | **53 fichiers SQL, 0 divergence**, aucune exécution |
| Navigateur réel | ADMIN connecté existant ; navigation Fiche/Arbre, retour, recherche autorisée, 8 rubriques, rendu FR/MG, zoom 100 → 110 → 100 %, recentrage et responsive observés |

Les empreintes préservent notamment `PersonneProfileContent.tsx`, les styles partagés, Mon profil, INSCRIPTION, header, sidebars, routes, APIs, types et le modèle `completeGraph.ts`. Les filtres, droits d'ajout/modification et panneaux montés sont conservés. Les tests de géométrie utilisent le même moteur ; aucune adaptation des règles généalogiques. Les anciennes assertions n'ont pas été affaiblies.

Les scénarios locaux sont **simulés**, distincts des observations du navigateur sur données existantes. GEN-009B et GEN-010T n'ont pas été relancés. Aucun test PostgreSQL ou de permissions multi-profils réel supplémentaire n'est revendiqué.

## Réserves et remise au responsable

L'accès navigateur a d'abord échoué puis s'est rétabli. Un chargement de l'arbre a ensuite affiché « Informations indisponibles » ; le bouton Réessayer a permis son chargement réel. Les lectures peuvent être lentes. Aucune cause backend n'a été attribuée ni correction fonctionnelle introduite dans ce lot graphique ; cette intermittence reste à surveiller. Une capture a aussi expiré côté outil, sans perte de données.

Les comparaisons visuelles ont porté sur les références ouvertes et les captures réellement affichées, avec prise en compte des viewports ; aucune métrique automatisée de différence de pixels ni pourcentage de fidélité annoncé. Les noms très longs peuvent nécessiter plus de hauteur ou un défilement dans une carte ; les grands arbres se parcourent à échelle lisible, et non avec toutes les générations simultanément ajustées dans la fenêtre. Les coordonnées longues renseignées et tous les profils restent à confirmer visuellement par le responsable.

Reprise manuelle : ouvrir `/tetiarana` en FR puis MG, conserver un filtre/page lors du passage Fiche/Arbre et du retour, vérifier une personne aux coordonnées longues, les portraits autorisés, les branches, le déplacement et le plein écran à 1366 × 768 puis sur mobile. Comparer les trois écrans aux maquettes ; ne pas soumettre de modification pendant cette vérification graphique.

Restrictions respectées : une session, aucun agent délégué, aucune commande d'écriture Supabase ni formulaire métier soumis, aucune création/suppression/réactivation de données ou de comptes, aucune migration, aucun changement de rôles/grants/configuration, aucun accès production, commit/push/déploiement/branche/worktree. SEC-DB-001 reporté. TETIK’ASA et Contribution historique hors périmètre, sources préservées.

**Arrêt après livraison, avant clôture officielle et validation visuelle finale du responsable.**
