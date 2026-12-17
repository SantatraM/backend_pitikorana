# GEN-009R — régularisation et généalogie commune

## Livraison locale, 16 décembre 2026

SQL44 est préparée, jamais exécutée par ce lot. SQL43 reste identique au relevé GEN-009A. Une version intermédiaire appliquée est une hypothèse plausible, non démontrée. Aucun accès Supabase dans GEN-009R. GEN-009B reste bloqué jusqu’à l’application manuelle et aux contrôles conformes.

## Application manuelle TEST

1. Confirmer dans le projet Supabase et la connexion la cible TEST déjà identifiée par GEN-009A. `current_database()='postgres'` ne prouve pas l’environnement. Sauvegarder/relever l’état courant et examiner SQL44.
2. Confirmer la réservation externe du numéro 44. Ne pas rejouer SQL43 ni modifier ses empreintes pour faire disparaître la divergence.
3. Vérifier les empreintes POST-SQL43 GEN-009A : relations `a502df7903dd471aa0ffe181ee3168cd`, associations `98df4583abbf78b8ca4a062cfa360208`. Aucune empreinte avant l’application initiale de SQL43 n’est disponible.
4. En fenêtre sans écriture concurrente, le propriétaire applique manuellement `database/44_tetiarana_regularisation_sql43.sql` en entier. Transaction, verrous SHARE et verrous DDL, timeout de verrou 5 s / instruction 60 s. Les préconditions comparent colonnes, 22 contraintes, 7 index, 3 fonctions et 3 déclencheurs constatés. Une précondition divergente doit interrompre la procédure : ROLLBACK et examen ciblé, sans neutraliser la garde. Le script refuse aussi sa réexécution.
5. Exécuter manuellement `docs/modules/tetiarana-gen009r-verifications.sql` en lecture seule, avec le rôle runtime réel pour ses droits effectifs. Attendus : 6 tables, 25 contraintes (6 PK, 10 FK, 9 CHECK), 11 index valides, 4 déclencheurs, corps attendus après normalisation CRLF→LF seulement, RLS activée, absence de droits browser/politiques publiques, immutabilité UPDATE/DELETE, `lu_at` conservée et les deux empreintes historiques identiques. Les colonnes de droits interdits doivent être **false**. Conserver le relevé complet des définitions et ACL, pas seulement les nombres.
6. Ne pas changer les rôles/grants/configurations pour obtenir un succès. SEC-DB-001 demeure : le runtime constaté en GEN-009A est postgres/BYPASSRLS. Cette migration ne corrige pas cette réserve.
7. Seulement après validation du responsable : GEN-009B sur TEST isolé, puis GEN-009C visuelle. Aucun déploiement ni commit réalisé. Backend/frontend locaux forment une livraison coordonnée sans paire de commits.

Objets nouveaux : table et séquence d’audit de confidentialité, PK/FK, index personne/id, trigger immuable ; index dossier des événements et pièces. Objets remplacés : trigger d’événement UPDATE/DELETE et corps final SQL43 de `tetiarana_proteger_hierarchie()`. Aucune ligne historique, association, relation AUTO ou colonne supplémentaire supprimée/requalifiée. Les ACL et l’OID de la fonction remplacée sont conservés par OR REPLACE ; seules les permissions des nouveaux objets privés sont définies.

## Inscription sans divulgation publique

- Public GET `/api/demandes-inscription/referentiels-familiaux` : labels/identifiants du classement communautaire uniquement ; aucune personne représentante ni généalogie. Exclut les éléments attachés à des personnes masquées et leurs sous-classements. Maximum 1000 : au-delà, indisponibilité explicite, sans liste silencieusement incomplète.
- Le formulaire public utilise l’autodéclaration existante. Ancienne recherche nominative toujours authentifiée ; API PERSONNES/TETIARANA inchangées quant à leur exigence de session. POST public refuse uniformément un `id_personne` fourni. Chargement indépendant des référentiels, erreurs partielles explicites. Aucun élément obligatoire indisponible n’est inventé.
- Privé GET `/api/demandes-inscription/:id/rapprochements` : permissions de traitement déjà existantes ADMIN/PASTEUR/BUREAU ; comparaison stricte nom/prénom, compatibilité des dates connues, visibilité serveur, 21 candidats maximum. Aucune fusion approximative. Une divergence orthographique/date nécessite l’examen administratif existant ; les correspondances ne sont pas une certification.
- Validation existante enrichie de `personne_existante_id`, `identite_confirmee`, `creation_distincte_confirmee`. Sélection explicite, vérification du compte, verrou personne et relecture sous transaction. Création distincte malgré homonymes : confirmation et commentaire obligatoires. Les anciennes demandes déjà liées restent compatibles. Les données déclarées n’écrasent pas automatiquement la fiche existante, hors circuit photo préexistant conservé.
- Association représentante sur personne existante : utiliser séparément le parcours protégé existant/PIN ; elle n’est pas déduite de ce rapprochement. Aucun nouveau rôle. Le circuit de validation, création de compte et création intégrée communautaire reste en place, sans filiation automatique.

## Généalogie et navigation

GEN-DEC-031/032 : M1 propose Familles et Rechercher une personne (minimum 2 caractères, 20 résultats privés, indication de limite). `type=FAMILLE` complète le catalogue pour les trois types. Le classement reste `/branches/:id`, distinct de l’arbre de la représentante `/tetiarana/:id`. Sans représentante : message explicite, aucune filiation inventée.

GET authentifiés `/api/tetiarana/personnes/:id/arbre?mode=ASCENDANTS|FAMILLE|DESCENDANTS` et `.../:id/recherche` réutilisent le repository progressif et les services familiaux existants. Nouvelle recherche minimale `/api/tetiarana/personnes/recherche`. Les chemins de filiation sont contrôlés par les préférences serveur ; conjoints/fratries ne produisent aucun parent. Les types familiaux n’identifient pas une génération.

La route PERSONNES existante `/personnes/:id/arbre` ouvre le canevas commun, Famille proche par défaut. Une entrée familiale ouvre Descendants. Aucun composant de fiche individuelle modifié. Les modes progressifs conservent curseurs, frontières et budgets ; Famille proche est limitée à un voisinage direct et échoue explicitement au-delà de 200 liens, sans tronquer silencieusement. Ses commandes d’expansion/générations sont inactives car ce voisinage est direct ; changer de mode permet l’exploration progressive.

Administration unique `/tetiarana/administration` : éléments, associations et historique ; corrections. Les panneaux restent montés. Accès quotidien retiré à l’initialisation C+ ; `/tetiarana/initialisation` reste compatible et protégé. L’ancienne gestion `/tetiarana/gestion` reste compatible mais son lien principal est remplacé. L’ancienne page individuelle d’arbre n’est plus une interface concurrente ; fichier et API historiques conservés. Les diagnostics AUTO restent des scripts, sans nouveau bouton quotidien. Aucun outil utile supprimé, aucun accès serveur élargi. Les signalements libres peuvent être refusés ou faire l’objet d’une demande de complément ; ils ne sont jamais déclarés appliqués sans modification structurée effective.

## Validation

Tests locaux réseau bloqué, SQL simulé/statique, modèles graphiques et rendus serveur. Aucun test PostgreSQL réel, aucune validation visuelle automatique ou manuelle prétendue. Voir le rapport GEN-009R et les preuves `output/gen009r/` pour les commandes, résultats, empreintes protégées et réserves.
