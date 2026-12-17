# TETIK’ASA — Bloc D

Périmètre : TET-007 réalisation, TET-008 Mangarahara, TET-009 clôture. Livraison coordonnée backend/frontend dans les deux dépôts existants ; aucune paire de commits créée. Bases inchangées : backend `b14b4f4d5127625af945a2b2b1748e108102eb15`, frontend `fd41aba73059ded837181fa389b2a82d65dde057`.

## Contrats et invariants

Sous `/api/tetikasa/suivi`, authentification et compte actif obligatoires :

- GET `/projets/:id/indicateurs` : projection compacte pour liste et fiche, sans rapports, documents ou historique.
- GET `/projets/:id` : suivi, avancement rationnel/affichage, finances officielles, rapports, documents autorisés, matériel, clôture et blocages. Les réponses ordinaires excluent les historiques internes, identités des décideurs financiers, lots et autorisations documentaires confidentielles.
- POST `/projets/:id/realisation` : COMMENCER / TERMINER, date réelle, révision, commentaire et PIN. ADMIN/PASTEUR, aucune exigence de couverture intégrale. La fin anticipée incomplète reste bloquée pour arbitrage.
- PUT `/projets/:id/actions/:action` : état, pourcentage, dates, commentaire, difficultés, révision ; responsable principal ou ADMIN/PASTEUR. Aucun droit financier nouveau accordé au responsable.
- POST `/projets/:id/rapports` ; POST `/projets/:id/pieces` (binaire, métadonnées `X-Suivi-Meta`, nom encodé `X-Nom-Fichier`) ; GET `/pieces/:id` : photos AVANT/PENDANT/APRES et justificatifs, 10 MiB maximum. Bucket distinct privé, aucune URL publique. Les PDF JUSTIFICATIF restent réservés aux ADMIN/PASTEUR et au déposant ; prévisualisations photographiques par téléchargement authentifié.
- POST `/projets/:id/utilisations` ; PUT `/projets/:id/utilisations/:usage` : origine DON/ACHAT et UUID stable, quantité exacte, unité, action/date/commentaire ; correction avec révision et motif. Aucun don ni paiement créé. Origines non agrégées ; une prestation n’est pas un stock. Achat disponible seulement après paiement et justification complète, choix conservateur évitant de compter du matériel annoncé non établi.
- POST `/projets/:id/clotures` ; PUT `/projets/:id/clotures/:closure` ; POST `/projets/:id/clotures/:closure/decision` : préparation, actualisation par l’initiateur, décision indépendante avec PIN. Réévaluation de tous les blocages et empreinte du bilan au moment de valider. Bilan validé immuable ; situation actualisée séparée. Les régularisations postérieures sont identifiées distinctement pour les gestionnaires ; les membres voient les incidences chiffrées autorisées et le bilan public conservé, sans journal interne.
- POST `/projets/:id/reaffectations` ; POST `/projets/:id/reaffectations/:transfer/decision` : proposition explicite motivée et autorisation documentée de destination, puis décision indépendante avec PIN. Même périmètre/devise, fonds non engagés, conservation du lot et de la réception d’origine. Destination projet ouvert ou attente identifiée ; jamais recette/dépense nouvelle. Aucun consentement de donateur inventé. Une attente peut ensuite être affectée partiellement ou totalement à un projet compatible par le même circuit indépendant, avec lien vers la décision d’attente et contrôle de son disponible ; le lot original n’est pas débité une seconde fois. Les fonds d’attente sont distingués des dons initialement reçus sans projet et exclus d’une seconde affectation de la réception d’origine.
- GET `/mangarahara/projets|entrees|sorties` : page de 20, recherche, projet, périmètre, devise, dates, nature, flux, mode et statut selon le registre ; tri ASC/DESC déterministe. Projections sans identité privée ni référence bancaire, pièces financières accessibles seulement par les circuits autorisés existants. Les réceptions non validées sont identifiées comme indisponibles, sans alimenter les montants officiels. Les anciennes versions sont signalées et non additionnées aux valeurs officielles.

Écritures avec `Idempotency-Key` UUID, PIN exclu de l’empreinte et de l’historique, révisions et HTTP409. Aucun DELETE. Verrou caisse périmètre/devise avant projet puis éléments. Les déclencheurs supplémentaires sérialisent la clôture avec les insertions ordinaires ; retours, corrections d’opérations antérieures et justifications restent distincts des nouvelles opérations. Les journaux/notifications existants sont réutilisés et dédupliqués par commande.

Avancement physique = somme exacte des pourcentages / nombre d’actions ; fraction conservée, affichage tronqué à deux décimales, aucune règle d’arrondi financier ajoutée. La couverture est calculée côté serveur sur les seuls apports DON effectivement affectés, en conservant cinq décimales et les inconnues ; aucun taux pour budget nul/absent. Le budget de référence initial est figé au commencement, le budget utilisé figure aussi dans le bilan.

Les actions historiques ne sont pas supprimables après commencement. Un matériel restant peut être conservé explicitement sur le projet avec motif ; les transferts de stock non définis sont bloqués pour arbitrage. Les TONONA restantes sont annulées par leur propriétaire selon le circuit existant ; les gestionnaires n’annulent pas au nom du membre. Une anomalie financière persistante non arbitrée bloque la clôture : aucun effacement pour la contourner.

## Migration et contrôle manuel

SQL41 réservée : `database/41_tetikasa_realisation_cloture.sql`, additive, transactionnelle, préparée NON EXÉCUTÉE. SQL36–40 inchangées. Préserver les travaux locaux, aucune ancienne migration à rejouer.

1. Confirmer TEST et sauvegarder son état. Vérifier les prérequis PostgreSQL15+ et SQL36–40 ; relever OID/propriétaire/ACL/signature/SECURITY INVOKER/search_path/volatilité/parallélisme/coût des fonctions `tetikasa_participation_integrite()` et `tetikasa_finance_coherence()`, ainsi que l’ACL de la vue `tetikasa_fonds_affectations`.
2. Revue humaine de SQL41 et de son SHA256 livré dans le rapport. Application réservée au responsable. Pas de livraison applicative sur un schéma partiel ou en échec.
3. Exécuter `tetikasa-bloc-d-verifications.sql` en lecture seule. Comparer les attributs avant/après (participation_integrite OID35093 sur TEST connu), anciens triggers, nouveaux objets, RLS, droits navigateur, deux buckets privés et politique RESTRICTIVE `tetikasa_suivi_prive_navigateur`, limitée au nouveau bucket, bloquant les accès directs anon/authenticated même en présence d’une ancienne politique permissive large. Les politiques et buckets préexistants ne sont pas modifiés.
4. Vérifier les accès de la connexion serveur aux nouveaux objets. Ne pas changer son rôle ou élargir des droits pour contourner un refus. SEC-DB-001 reste reporté.
5. Autorisation distincte avant toute recette réelle. Ne réactiver aucun des 19 comptes fictifs suspendus.

## Harnais et recette après autorisation

`scripts/tetikasa-bloc-d-recette.mjs --dry-run` ne connecte aucun service et ne crée aucune fixture. Syntaxe, imports, auxiliaires, contrats et checkpoints sont vérifiés localement ; ce n’est pas une preuve financière.

Le harnais intégré est autonome après fourniture par le responsable de trois **nouveaux** comptes fictifs dédiés (ADMIN, PASTEUR, responsable membre), leurs tokens/PIN uniquement en variables d’environnement, et la confirmation préalable réelle de la cible du backend. Aucun compte créé automatiquement, aucun ancien compte réactivé. Préparer les PIN et la confirmation de cible avant l’exécution ; ne pas confondre une valeur de manifeste avec une preuve PostgreSQL. Le harnais garde clés et checkpoints, ne recrée pas le projet après interruption et ne journalise aucun token/PIN.

Manifest privé sans secrets : `run` commençant par `TET-D-REC-`, `cibleBackendVerifiee` = référence TEST, `comptesFictifsNouveauxConfirmes: true`, `actors.a/p/t.personne`. Variables : `TET_D_FIXTURES`, `TET_D_CHECKPOINTS`, `TET_D_BASE_URL` (serveur local `/api/tetikasa`, **cible effectivement vérifiée**), `SUPABASE_TEST_PROJECT_REF`, `TET_D_TOKEN_A/P/T`, `TET_D_PIN_A/P/T`. Après autorisation distincte seulement : `TET_D_RECETTE_AUTORISEE=TEST_SQL41_APPLIQUEE`, puis `node scripts/tetikasa-bloc-d-recette.mjs --execute`. Aucun lancement effectué dans ce lot.

Scénario intégré préparé : budget1M, dons monétaires400k + Tahirim200k + matériel150k, TONONA100k exclue, couverture75%, besoin250k, actions100/50/0/0 →37,5%, achat payé/justifié200k → caisse400k, utilisation sans flux, achèvement, annulation TONONA par le membre, autorisation fictive du reliquat, réaffectations400k, contrôle indépendant de clôture. Tous les dons/autorisations du scénario sont fictifs et propres à cette recette.

La recette réelle complémentaire reste à exécuter, sans être déclarée acquise par le harnais intégré :

- Vérifier indépendamment les totaux SQL/API après chaque étape, les permissions ADMIN/PASTEUR/responsable/autre membre, chaque catégorie photo, PDF privé, erreurs de fichier et reprise d’un dépôt déjà envoyé.
- Deux transactions serveur réelles : relever `pg_backend_pid()` dans chacune au point d’entrée de la commande, synchroniser deux usages dépassant ensemble le disponible ; un seul usage réussi. Même méthode pour réaffectations et double clôture. Ne pas substituer un identifiant de pooler.
- Clôture simultanée avec DON/TONONA, affectation, autorisation, paiement et correction : une opération doit être refusée ou le bilan invalidé ; aucune situation partiellement clôturée.
- Rollback historique : sur une connexion isolée uniquement, injection contrôlée dans l’adaptateur de requête au moment de l’INSERT d’historique ; ne pas modifier les triggers. Relire les tables dans une autre transaction après l’échec. Contrôles différés matériels : correction réduisant une origine sous la quantité utilisée, COMMIT refusé et aucune version partielle.
- Tentatives d’auto-validation, absence de PIN, ancienne révision, même clé/contenu différent, destination autre périmètre/devise/fermée, preuve d’autorisation absente, fonds engagés, unité incompatible, ressources inconnues et blocages de clôture un par un.
- Restitution ou correction autorisée après clôture : bilan original inchangé, situation actualisée et reliquat supplémentaire signalés, aucune réouverture implicite ; décision de réaffectation explicite seulement.
- Confidentialité API et documents directs, navigateur anon/authenticated refusé sans modifier rôle/RLS ; consultation membre du bilan public et de son propre reçu, historique interne réservé.

Nettoyage : ne supprimer que les propres fixtures quand l’intégrité l’autorise. Projets clôturés, décisions, rapports et journaux immuables ne sont pas effacés ; conserver leurs références. Suspendre de manière ciblée les seuls nouveaux comptes de recette et révoquer leurs habilitations. Ne pas désactiver les protections pour supprimer les journaux PIN. Le harnais n’effectue aucune suppression forcée ; la neutralisation finale et le relevé des UUID restent un contrôle explicite de recette.

## Limites à conserver

Les tests locaux utilisent des services simulés ; aucune exécution de SQL41, aucun test PostgreSQL des nouveaux triggers, aucun test de concurrence réelle ou RLS n’a eu lieu dans l’implémentation. Un serveur PostgreSQL répond localement mais aucun accès authentifié à une instance isolée qualifiée n’était disponible ; aucune installation/configuration tentée.

MVola positif, SEC-DB-001, avertissement pg et recette visuelle FR/MG restent réservés. TET-UI-001 et TET-010 non commencés. Contribution inchangé et non réutilisé. Les tests sous `tests/` restent ignorés par la configuration Git préexistante : leur inclusion relève d’une intégration ultérieure autorisée.
