> Mise à jour du 16 décembre 2026 : GEN-DEC-026 à 030 remplacent les règles de filiation automatique et de retrait décrites historiquement ci-dessous. Voir [GEN-006/007/008](tetiarana-gen006-007-008.md), SQL43 préparée, non exécutée.

# TETIARANA — Socle backend GEN-003

État : code local, tests simulés ; aucune migration ni initialisation exécutée. Frontend GEN-004 disponible localement ; corrections GEN-004A vérifiées en simulation, activation et recette réelle distinctes.

## Modèle et règles

SQL 34 ajoute une association `element_id → personne_id` (une personne représentante par élément, une seule représentation par personne), les opérations idempotentes, les justifications et l’historique privé. Une personne peut rester présente dans plusieurs arbres par ses relations réelles ; cette unicité n’interdit pas les lignées multiples.

Les anciennes données peuvent rester sans association. Les nouvelles créations **via Tetiarana** ont obligatoirement une personne. Les anciennes API éléments restent compatibles et peuvent encore créer des éléments non associés : leur remplacement UI relève de GEN-004, sans affaiblir leurs permissions.

La filiation RAZAMBE → TARANAKA → SAMPANA est directe. Les générations suivantes sont calculées sur les relations enregistrées. Deux parents maximum, aucune boucle, aucune paire de relation contradictoire ; une paire historique non réciproque est bloquée plutôt que réparée silencieusement. Les personnes et éléments sont créés avec les services et modèles actuels ; seul le nom est obligatoire, les champs inconnus restent NULL. Aucun compte créé et aucun changement de `id_element` d’une personne existante.

Les filiations générées sont des paires PARENT/ENFANT AUTO, justifiées séparément par les deux associations. Une opération administrative dédiée ne passe pas par les permissions d’édition d’une fiche personnelle : elle exige ADMIN/PASTEUR et le PIN lorsque requis. Les anciennes permissions de gestion des fiches/relations restent inchangées.

Le service de relations conserve ces preuves lors de ses réconciliations, **après** son calcul de propagation : elles ne servent donc pas à attribuer des enfants à un conjoint. Les relations manuelles et les AUTO préexistantes ne sont pas prises en propriété. Une paire générée ne peut être retirée que sans support restant ni justification familiale externe, avec contrôle de ses UUID, orientations, types et origine. Une promotion manuelle conserve les relations. Une incohérence bloque et annule la transaction.

Le trigger SQL 34 interdit une modification historique du type/rattachement d’un élément associé sans résolution préalable. Les FK protègent les personnes et éléments associés contre une suppression en cascade accidentelle. Ces blocages sont intentionnels ; ne pas contourner les contraintes.

## Contrats API pour GEN-004

Base `/api/tetiarana`. Toutes les routes exigent la session vérifiée par `requireAuth`, pas seulement un cookie présent. Lecture : MEMBRE, BUREAU_ZANAKA_AMPIELEZANA, ADMIN, PASTEUR. Administration : ADMIN/PASTEUR. Réponses `{success:true,data:...}` ; erreurs `{success:false,code,message}` sans détail SQL ni contenu de requête.

| Méthode et chemin | Contrat |
|---|---|
| GET `/razambe?q=&page=1&limit=20` | `items,total,page,limit` ; limite 50 ; recherche littérale nom/libellé/prénom. Item : `element_id,libelle,etat,racine` ; état ASSOCIE ou SANS_ASSOCIATION. |
| GET `/razambe/:id/arbre?parent_id=&apres=&limit=20` | Première frontière depuis la racine ou descendants directs d’une personne **atteignable depuis cette racine**. `racine,personnes,liens,developpables,continuation,etat,element_id`. Limite 50 enfants ; curseur UUID exclusif ; reprise avec les paramètres de `continuation`. |
| POST `/admin/elements` | `operation_id`, `element:{type,nom,parent_id?}`, `personne:{mode:'CREER',nom,prenom?}` **ou** `{mode:'EXISTANTE',id,identite_confirmee:true}`, `pin` pour le second cas. Aucun enregistrement sans association. |
| PUT `/admin/elements/:id/association` | `operation_id,pin,personne_id,identite_confirmee:true,motif?` ; motif requis si l’association change. |
| POST `/admin/elements/:id/retrait` | `operation_id,pin,motif` ; pas de suppression de personne. |
| POST `/admin/initialisation/simulation` | `{absences_confirmees:UUID[]}` facultatif, 50 maximum ; renvoie `empreinte,plan` ; transaction de lecture seule. |
| POST `/admin/initialisation/confirmation` | `operation_id,pin,confirmation:'INITIALISER_TETIARANA',sauvegarde_reference,sauvegarde_verifiee:true,empreinte,absences_confirmees`. Liste identique à celle simulée. |
| GET `/admin/elements/:id/historique?avant=&limit=20` | Historique réservé aux gestionnaires ; curseur entier sous forme de chaîne ; limite 50. |

`operation_id` est un UUID généré côté client et conservé pour toutes les reprises de la même opération. Ne jamais créer une nouvelle clé après une simple perte de réponse. Les résultats terminés peuvent être retrouvés par les GET administratifs ajoutés dans GEN-004A ; une absence reste NON_CONFIRME, sans preuve d’échec. Le résultat est lié à l’acteur, à l’action et à l’empreinte du contenu normalisé ; la réutilisation différente renvoie 409. Un nouvel essai sensible vérifie toujours le PIN ; le journal et les empreintes applicatives ne contiennent pas le PIN.

Chaque entrée de `personnes` contient `id,nom,prenom,type_familial`. Le type est RAZAMBE/TARANAKA/SAMPANA uniquement si une association explicite unique correspond au contexte hiérarchique du RAZAMBE consulté ; sinon NULL. Il ne provient jamais de la profondeur généalogique. Une requête groupée supplémentaire par frontière, sans N+1. Les liens contiennent `source,cible,type` (ENFANT ou CONJOINT). Les identifiants sont nécessaires à la navigation, pas des identifiants de compte. Aucune photo, sexe, date, adresse, contact ou compte dans la consultation. Les conjoints ne sont pas une frontière développable au titre de ce seul lien. Le frontend maintiendra un graphe canonique et des occurrences par chemin, sans boucler sur une personne déjà rencontrée dans le chemin. Pas de limite globale de générations ; chaque requête est bornée. Un RAZAMBE sans personne renvoie SANS_ASSOCIATION et aucun arbre fictif.

Les mutations exigent JSON et une origine autorisée, avec refus de Sec-Fetch-Site cross-site. `FRONTEND_URL` est réutilisé ; en développement uniquement, HTTP localhost/127.0.0.1 est accepté. Limite JSON dédiée 24 Kio, après authentification. Aucun nouveau secret de configuration ; SEC-PIN conserve sa propre configuration.

## Initialisation C+ : procédure conservatrice

1. Le propriétaire sauvegarde réellement la base cible et vérifie la possibilité de restauration, séparément de la sauvegarde du code. Ne jamais envoyer le contenu d’une sauvegarde ou une chaîne de connexion dans l’API.
2. Le gestionnaire simule. Une homonymie (nom, nom complet ou nom d’usage), même exacte, produit une exclusion ; aucun candidat n’est automatiquement sélectionné. Les ambiguïtés et leurs enfants non résolus restent exclus.
3. Un nom sans candidat ne prouve pas que la personne manque : par défaut, l’élément est ABSENCE_PERSONNE_A_CONFIRMER. Le gestionnaire vérifie aussi les variantes, anciennes appellations et la pertinence du libellé comme nom. Après contrôle indépendant, il fournit `absences_confirmees`. Cette attestation est nécessaire ; le backend ne peut pas prouver une absence d’identité réelle par une recherche textuelle.
4. Pour une personne existante, utiliser l’association explicite avec confirmation d’identité et PIN. Aucun rapprochement ou fusion automatique de fiches. Relancer ensuite la simulation.
5. Examiner le nouveau plan puis confirmer avec le PIN, le marqueur explicite et une référence de sauvegarde **déjà vérifiée**. Le serveur vérifie l’attestation, pas le fichier externe lui-même.
6. Le serveur relit les données sous verrou, compare l’empreinte, traite RAZAMBE puis TARANAKA puis SAMPANA, journalise et conserve un résultat idempotent. Tout conflit tardif annule le lot complet ; aucun traitement partiel silencieux. Reprise par le même operation_id après incertitude réseau. Après changement des données ou décision corrigée, nouvelle simulation et nouvelle opération.

Bornes conservatrices : 1 000 éléments historiques, 5 000 candidats, 20 000 arêtes/relations pertinentes, 50 absences attestées par lot. Dépassement : blocage explicite, découpage à préparer ultérieurement, jamais troncature silencieuse. Les associations déjà cohérentes sont conservées. La consultation des générations n’utilise pas ces limites de simulation.

## Transactions, concurrence et limites de performance

Le socle réutilise `database.transaction` et son AsyncLocalStorage ; aucun BEGIN imbriqué. Le PIN est vérifié avant cette transaction, pour conserver les échecs et verrouillages du service central. Les écritures administratives verrouillent les tables concernées en SHARE ROW EXCLUSIVE, y compris celles utilisées par les anciens writers : elles sont sérialisées entre instances Node. Ce choix conservateur peut bloquer temporairement des écritures PERSONNES ; attente bornée à 2 s, requête à 8 s, lot contrôlé à 20 s entre étapes. Un interblocage ou timeout annule le lot ; le client doit reprendre proprement, sans contourner les verrouillages. Ce coût reste à mesurer après autorisation en environnement de test.

Les lectures sont REPEATABLE READ READ ONLY, sans cache applicatif partagé. Chaque frontière effectue quatre requêtes groupées (atteignabilité avec UNION dédupliquant les UUID, enfants, conjoints, enfants développables), plus les lectures fixes d’identité/contexte. Aucun appel par enfant ou par conjoint. Au plus 200 liens conjugaux par frontière ; au-delà, erreur explicite. L’atteignabilité peut être coûteuse sur un grand graphe ; timeout plutôt qu’absence de borne. Les plans et index réels restent à évaluer sans prétendre les avoir testés en base.

## Migration et activation manuelles

Le numéro 34 était libre dans `database/` et le registre du principal lors de GEN-003 ; réservation enregistrée dans docs/INTEGRATION.md. Vérifier aussi toute réservation externe avant application. Ne jamais exécuter SQL 34 au démarrage du backend.

1. Confirmer la cible et son état ; conserver une sauvegarde base restaurable et la paire de versions du code. Lire `tetiarana-verifications.sql` **par sections**, en respectant ses trois points d’arrêt. Le script ne fait que lire des métadonnées et référentiels, sans PIN ni données personnelles.
2. Confirmer les structures PERSONNES 01–09, compte_membre, relation_personne.id_compte_createur/origine et le PIN central SQL 31. Leur présence dans le dépôt ne prouve pas leur application. Ne rejouer aucune migration historique.
3. Si aucun objet Tetiarana n’existe et après validation du propriétaire, celui-ci applique manuellement `database/34_tetiarana_socle.sql` une seule fois. La transaction crée cinq tables, leurs FK/index, une fonction et un trigger de protection. Elle ne crée ni personne ni filiation ni association historique.
4. Vérifier la structure et les droits sous le **véritable rôle SQL du backend**. Les nouvelles tables ont RLS sans politique browser et les droits PUBLIC/anon/authenticated sont retirés. Un rôle SQL backend sans BYPASSRLS ou propriété adaptée ne fonctionnera pas sans politique/droits spécifiques validés séparément ; ne pas donner ces droits aux rôles browser. Les droits table/séquence, les verrous sur les tables existantes et les fonctions doivent être revus par le propriétaire. Aucun rôle/GRANT partagé n’est modifié automatiquement ici.
5. Tester uniquement sur une cible autorisée, puis envisager l’initialisation séparément après sauvegarde et simulation. Ne pas traiter une réussite des mocks comme une recette de la base.

## Retour arrière

Avant toute application SQL : restaurer uniquement les trois fichiers existants sauvegardés (`src/app.js`, `src/services/relationPersonne.service.js`, `docs/INTEGRATION.md`) **après comparaison avec les travaux intervenus depuis** ; isoler manuellement les fichiers nouveaux GEN-003 sans toucher aux autres lots. Aucun reset global.

Après SQL 34 mais avant initialisation : ne pas supprimer des objets à l’aveugle ; arrêter l’usage des nouvelles API et faire valider par le propriétaire un retour de la base vers sa sauvegarde vérifiée. Les nouvelles FK/trigger peuvent déjà protéger des associations créées manuellement via le nouveau parcours.

Après création/initialisation : conserver impérativement le raccordement de provenance du service familial tant que des justifications Tetiarana existent. Revenir au service ancien sans ce raccordement pourrait faire supprimer ses relations AUTO lors d’une réconciliation. Le propriétaire doit décider d’une restauration coordonnée code/base ou d’opérations compensatrices relues dans l’historique. Ne jamais supprimer des personnes, des liens manuels ou des tableaux entiers pour « annuler » automatiquement ce lot. Aucune procédure de rollback n’est exécutée par Codex.

## Risques résiduels

- GEN-004A impose requireAuth aux GET ascendants, descendants généalogiques, fratrie, conjoints, famille, foyer et aux trois GET relations-personnes ; cache no-store. Le profil agrégé contenant aussi les relations exige requireAuth. Les listes PERSONNES et classements par élément conservent leurs projections de confidentialité ForReader, les recherches publiques d’inscription et la récupération restent inchangées. Les contrats généalogiques historiques ne contiennent pas de coordonnées/photo et conservent leur sexe historique ; le contrat TETIARANA reste plus strict.
- Aucune preuve en base de la structure, des droits SQL, de la performance ni de la validité des identités historiques ; aucune initialisation réelle réalisée.
- Les recherches textuelles ne résolvent pas les identités. Les contrôles humains et l’attestation de sauvegarde ne peuvent pas être remplacés par une preuve technique locale inventée.
- Les opérations/historiques sont privés mais persistants et contiennent des UUID et motifs administratifs : politique de conservation/purge à décider, sans modification automatique dans ce lot.
- Avant migration, les nouvelles routes renvoient une indisponibilité contrôlée. Les anciennes fonctionnalités restent utilisables ; le raccordement familial ignore Tetiarana si sa table de preuves n’existe pas.
- Frontend, recette réelle et variante Worker hors de ce lot. Aucun commit ni déploiement.


## Compléments GEN-004A — sans modification de SQL 34

- ELEMENT_DUPLICATE est traduit uniquement dans la route Tetiarana en HTTP409 / TETIARANA_ELEMENT_DUPLICATE, sans message SQL interne. Les autres erreurs techniques restent des indisponibilités.
- Historique : ajout acteur/ancienne_personne/nouvelle_personne, objets {nom,prenom} ou NULL, par LEFT JOIN dans la requête paginée existante. identites_reference=ACTUELLE signifie noms actuels, pas une identité historique immuable. Aucun événement ancien modifié.
- Confirmation C+ : resultat.compteurs contient elements_traites, personnes_creees, associations_creees, filiations_creees, filiations_reutilisees, elements_exclus, echecs. Une filiation est une paire logique parent/enfant, non deux enregistrements réciproques. Déduplication par paire ; réciprocité contrôlée ; compteurs conservés avec le résultat dans la même transaction. Une erreur annule tout le lot, sans résultat de réussite ni compteurs validés. Les reprises réussies retournent le résultat enregistré identique. Les anciens résultats n’ont pas de compteurs nouveaux inventés.
- GET /admin/initialisation/operations?limit=20&avant_date=...&avant_id=... : résultats terminés de l’acteur connecté uniquement, pagination descendante (date UTC à précision microseconde et UUID). ADMIN/PASTEUR seulement.
- GET /admin/initialisation/operations/:id : TERMINEE et resultat si l’initialisation a été validée pour cet acteur ; sinon NON_CONFIRME, resultat:null, y compris référence d’un autre acteur. Aucune écriture, aucun PIN requis pour consulter son résultat, aucune réexécution automatique. Une opération incertaine encore mémorisée ne peut être remplacée par le résultat d’une autre opération.

### Constat historique GEN-004A — remplacé par le protocole GEN-004B après SQL35

La table tetiarana_operation ne contient qu’un résultat NOT NULL inséré à la fin de la transaction métier. Aucun enregistrement durable ne subsiste après rollback ; une transaction en cours est invisible aux autres lecteurs. On ne peut donc pas distinguer fiablement EN_COURS/ECHOUEE/INTERROMPUE d’une référence inconnue après reconnexion. Le modèle permet de récupérer un succès après perte de réponse ou fermeture, mais pas de reconstruire sans ambiguïté une demande non validée dont le corps et l’identifiant ont été perdus. Les verrous existants sérialisent les écritures et l’empreinte de simulation bloque un plan obsolète ; ils ne constituent pas un journal durable d’exécution en cours.

Proposition à valider séparément, non implémentée et sans modification de SQL34 : registre durable des intentions d’initialisation (acteur/action/operation_id, empreinte, plan normalisé privé sans PIN, état et bail/horodatages). Réservation atomique avant transaction métier, contrôle concurrent sous verrou et transitions transactionnelles liées au résultat ; réconciliation après expiration de bail sans déduire un échec du seul timeout. Reprise même identifiant après nouveau PIN et confirmations, nouvelle simulation obligatoire si empreinte périmée. Aucun état terminal ne doit être enregistré avant confirmation transactionnelle. Prévoir une migration complémentaire distincte compatible avec SQL34, à numéro réserver après validation. Ne pas activer une reprise automatique ni persister ces corps dans le navigateur.


## GEN-004B — Intentions durables (SQL35 requis, jamais exécuté par l’application)

Le protocole ci-dessous remplace la réserve GEN-004A-06. Les résultats restent exclusivement dans tetiarana_operation. La table dédiée tetiarana_intention_initialisation conserve acteur, commande normalisée version1 (empreinte de simulation, UUID des absences attestées, référence de sauvegarde), empreinte de commande, état, génération, dates, code d’échec non sensible et référence de résultat. Aucun PIN, jeton ou mot de passe. La commande n’est jamais retournée aux API.

### Transactions et coordination

1. Valider les droits actuels, confirmations et commande ; vérifier le PIN central hors transaction métier.
2. T1 : prendre pg_try_advisory_xact_lock(741035,1), rechercher un résultat confirmé, contrôler la clé/empreinte/acteur, refuser une autre intention non clôturée, insérer EN_ATTENTE et COMMIT. En l’absence de COMMIT confirmé, aucune mutation généalogique ne commence.
3. T2 : même verrou, comparer la génération et l’éligibilité, passer EN_COURS en incrémentant la génération, COMMIT. Une ancienne réservation est caduque dès qu’une réconciliation/clôture/reprise augmente cette génération.
4. T3 : même verrou d’abord, puis les verrous de tables GEN-003, puis contrôler à nouveau l’intention et sa génération. Relire la commande et son empreinte, vérifier la simulation, appliquer le métier, compter, écrire l’historique et le résultat définitif, rattacher le résultat et TERMINEE dans le même COMMIT.
5. Si T3 ne répond pas : nouvelle transaction de preuve sous le même verrou. Résultat trouvé : retourner exactement celui-ci. Verrou indisponible : NON_CONFIRME, aucune relance. Verrou acquis et résultat absent : l’ancien exécutant ne peut plus valider ; invalider sa génération et établir ECHOUEE si l’erreur est connue ou INTERROMPUE lors d’une réconciliation explicite.

Pas de bail, minuteur de reprise, worker ou ordonnanceur. L’expiration d’un délai n’est jamais une preuve d’annulation. Le verrou reste détenu jusqu’à la fin de la transaction PostgreSQL, même si le client HTTP est parti. Un ancien exécutant retardé avant T3 doit acquérir le verrou puis présenter sa génération ; il ne peut pas reprendre après réattribution. Le slot unique partiel interdit globalement plusieurs intentions non résolues, y compris les échecs en attente de clôture.

Les autres mutations administratives Tetiarana prennent désormais le même verrou avant les verrous métier, afin de coordonner aussi les collisions d’identifiants entre initialisation et autres actions. Les writers historiques PERSONNES restent coordonnés par les verrous de tables existants. Ordre : verrou consultatif global → tables métier dans l’ordre GEN-003 → intention/écritures. Aucun chemin Tetiarana ne prend le verrou consultatif après les tables. Un conflit avec un writer historique peut produire le timeout transactionnel existant ; toute annulation reste atomique.

### États et actions

- EN_ATTENTE : persistance confirmée, aucune exécution réservée ; reprise explicite ou clôture sous verrou.
- EN_COURS : réservation durable, pas une preuve de vitalité. L’API présente NON_CONFIRME tant qu’un résultat ou une preuve sous verrou n’a pas tranché.
- TERMINEE : résultat métier présent et cohérent, validé atomiquement avec le rattachement.
- ECHOUEE : absence de résultat prouvée sous verrou après erreur ; nouveau PIN pour reprendre, ou clôture explicite. Un plan périmé n’est pas proposé à la reprise.
- INTERROMPUE : absence de résultat prouvée sous verrou et génération précédente invalidée ; reprise explicite avec nouveau PIN/attestation, ou clôture.
- NON_CONFIRME : état de consultation prudent si une transaction peut encore finir, si la référence est inconnue/hors périmètre ou si la preuve n’est pas disponible. Aucune action de reprise n’est proposée sur cette seule base.
- cloturee_at : abandon confirmé sans mutation généalogique, après absence de résultat prouvée et invalidation de génération. Ce marqueur libère le slot ; il ne supprime ni personne ni relation.

Transitions métier : EN_ATTENTE → EN_COURS → TERMINEE ; EN_COURS → ECHOUEE/INTERROMPUE uniquement sous preuve ; ECHOUEE/INTERROMPUE → EN_COURS après nouvelle validation/PIN. TERMINEE n’est jamais rejoué ni rétrogradé. Une commande ou un acteur différent sous la même clé est refusé. Une intention clôturée ne se réouvre pas. Un plan obsolète est clôturé sans mutation, puis une nouvelle simulation et une nouvelle intention explicites sont préparées.

### API (ADMIN/PASTEUR, acteur propriétaire strict)

Les GET introduits dans GEN-004A gardent leurs chemins. La liste paginée retourne désormais intentions et résultats historiques sans doublon. Les ajouts incluent etat, cloturee, resume:{absences_attestees}, actions:{reconcilier,reprendre,cloturer}. Le détail ajoute le résultat définitif lorsqu’il existe. Une référence inconnue ou appartenant à un autre acteur garde une réponse NON_CONFIRME neutre sans action. Aucun corps sensible complet retourné.

POST /admin/initialisation/operations/:id/reconciliation : JSON vide, origine contrôlée ; métadonnées uniquement. Établit une interruption seulement après acquisition du verrou et vérification du résultat ; aucun PIN nécessaire car aucune reprise métier n’est exécutée.

POST /admin/initialisation/operations/:id/reprise : {pin,confirmation:'REPRENDRE_TETIARANA',sauvegarde_verifiee:true}. Relit la commande enregistrée, vérifie de nouveau droits/PIN/empreinte/génération/verrous. Réutilise exactement le même operation_id. Retourne le résultat métier confirmé. La référence de sauvegarde initiale reste immuable ; il faut attester qu’elle reste vérifiée et utilisable.

POST /admin/initialisation/operations/:id/cloture : {pin,confirmation:'CLOTURER_TETIARANA',abandon_confirme:true}. Contrôle propriétaire, PIN, absence de transaction/résultat et éligibilité ; clôture sans mutation généalogique. Si un résultat a été validé entre-temps, retourne ce résultat sans l’annuler.

Le POST initial répété avec une intention existante non terminée demande une récupération/reprise explicite. Il ne redémarre pas automatiquement le travail. Après réponse incertaine, le frontend propose récupération/réconciliation et conserve seulement l’identifiant en mémoire. Aucune donnée privée ni PIN dans localStorage/sessionStorage.

### Application manuelle et exploitation

SQL35 était libre dans le principal et les réservations connues au relevé GEN-004B ; réservation dans docs/INTEGRATION.md. Confirmer les éventuelles réservations externes avant application. Ordre : vérifier/sauvegarder la cible et les prérequis SQL34 ; appliquer manuellement SQL34 si elle manque, puis SQL35 une seule fois. Ne rejouer aucune migration historique. Vérifier FK/CHECK, slot unique, index acteur, RLS, absence de politiques/droits browser et droits du rôle SQL backend réel. Aucun GRANT partagé automatique. Aucune intention historique créée par SQL35.

Mettre à niveau toutes les instances exposant l’initialisation avant de l’activer : une ancienne version ne doit pas continuer à utiliser l’ancien protocole. Aucun modèle de reprise sûre ne doit dépendre d’une coexistence non contrôlée d’anciennes routes d’exécution.

Une intention jamais enregistrée ne peut pas être reconstruite à partir d’un navigateur fermé ; ce n’est pas un travail métier perdu : le protocole interdit toute mutation avant confirmation de sa persistance. Après une réponse de persistance incertaine, consulter/réconcilier le serveur avant de préparer une nouvelle opération. Aucun résultat fictif ne remplace un échec de connexion ou une migration absente.

Compte propriétaire indisponible : aucune reprise ou clôture par un autre acteur n’est autorisée. Suspendre les initialisations et soumettre une résolution à la coordination : restaurer l’accès légitime du propriétaire, ou faire autoriser séparément une procédure exceptionnelle auditée, avec sauvegarde, contrôle du résultat et du verrou, invalidation de génération et traçabilité. Ne pas usurper le compte, supprimer la ligne ou libérer le slot à l’aveugle.

Avant utilisation de SQL35 : retour code ciblé possible après comparaison des modifications concurrentes. Après utilisation : conserver le registre et les résultats ; ne pas revenir à un exécuteur ancien tant qu’une intention subsiste. Désactiver les initialisations, arrêter les anciens exécutants et faire décider une restauration coordonnée ou une compensation auditée. Ne jamais supprimer le registre pour contourner une opération non résolue.

Tests : simulation uniquement ; les comportements effectifs des verrous, transactions, rôles SQL et déconnexions PostgreSQL restent à recetter sur une cible explicitement autorisée. Aucun SQL exécuté par GEN-004B.

## GEN-005F-01 — Créer une personne sur un élément familial existant

POST `/api/tetiarana/admin/elements/:id/personne` (ADMIN/PASTEUR, origine JSON contrôlée) :
`{operation_id,pin,personne:{nom,prenom?},personne_attendue_id:UUID|null,identite_confirmee:true,motif?}`.
La valeur attendue doit correspondre à l'association lue ; une différence renvoie 409 `TETIARANA_ASSOCIATION_MODIFIEE`. Motif obligatoire pour remplacer une association. PIN personnel vérifié une seule fois par appel avant la transaction métier. Le même operation_id et le même corps rejouent le résultat confirmé ; une autre commande sous cette clé est refusée.

Réponse additive : `{operation_id,element_id,personne_id,personne:{id,nom,prenom}}`. Aucun nouvel élément familial ni compte. Création via PERSONNES, remplacement via les règles TETIARANA, historique et résultat idempotent dans la même transaction existante. Un échec annule la personne et l'association ensemble. Les homonymes ne sont pas fusionnés ni rejetés sur leur seul nom.

Décision complémentaire de coordination : les filiations normalement exigées par l'association sont conservées, y compris TARANAKA/SAMPANA et descendants déjà associés lors d'un remplacement. Aucun autre lien n'est ajouté. Les relations manuelles et les preuves existantes suivent les règles de detach/replace habituelles.

Aucune migration supplémentaire. Tests avec repository en mémoire et réseau bloqué : ne prouvent pas les transactions/verrous PostgreSQL réels. Recette réelle ultérieure sur TEST explicitement autorisé et sauvegardé, avec fixtures isolées et nettoyage prévu.

## GEN-005F-03B — Création intégrée PERSONNES / inscription

Service interne commun : `familyElementCreation.service.js:createFamilyInTransaction`.
Il n’ouvre aucune transaction : son appelant possède authentification, autorisation et transaction.
Il crée uniquement un nouvel élément, sa représentante minimale (nom du libellé, autres informations inconnues NULL), son association confirmée et les filiations normales réalisables. Une sélection d’élément existant ne le régularise pas.

- POST `/api/elements/avec-representant` : authentification, MEMBRE/ADMIN/PASTEUR. Corps `{operation_id,element:{type,nom,parent_id},representant?:{mode:'NOUVELLE'}}`. Aucun PIN pour la fiche neuve. Réponse `{operation_id,element_id,personne_id,filiation_differee}`. Aucun compte créé. L’élément reste enregistré après abandon du formulaire initial.
- Mode explicite `{mode:'EXISTANTE',id,identite_confirmee:true}` : ADMIN/PASTEUR seulement, droit PERSONNES contrôlé et `pin` requis ; `personne.id_element` de la fiche existante reste inchangé. Un MEMBRE ne bénéficie pas implicitement de cette exception.
- POST `/api/personnes/complete` : champ additif `element_represente:{operation_id,element:{type,nom,parent_id}}` pour une fiche initiale non enregistrée explicitement représentante. Une seule personne est créée dans l’agrégat complet ; la proposition n’est pas préenregistrée. Le résultat idempotent contient les UUID, l’état de filiation et uniquement `id,nom,prenom` de la personne, sans conserver son dossier privé dans le registre des opérations. Le contrat historique sans ce champ reste inchangé.
- Origine d’inscription : booléen additif `representant_demandeur` sur un seul niveau portant `nom_propose`. Aucun UUID existant ni plusieurs niveaux ne peuvent porter cette déclaration. Elle est conservée au dépôt, sans création familiale.
- POST `/api/demandes-inscription/:id/valider` : confirmation additive `representant_confirme:true` requise pour la déclaration explicite ; gestionnaire réel ADMIN/PASTEUR/BUREAU conservé, attribution d’un rôle autre que MEMBRE toujours ADMIN uniquement. La fiche du demandeur est insérée dans la transaction avant la résolution RAZAMBE → TARANAKA → SAMPANA, permettant un UUID unique. Les représentants distincts et leurs associations sont créés seulement pour les éléments réellement nouveaux. Si la proposition représentée existe désormais : HTTP 409 `ORIGINE_REPRESENTANT_EXISTANT`, sans remplacement automatique. Demande refusée : aucune création. Le compte reste créé séparément selon le cycle historique.

GEN-DEC-025 : parent valide non associé = association de l’enfant **confirmée**, `filiation_differee:true`, événement `FILIATION_DIFFEREE`, aucune personne inventée pour le parent. Les colonnes existantes `element.rattachement_sup` et les associations suffisent pour retrouver cette dépendance. Lors de l’association administrative ultérieure du parent, `replace/connect` complète les filiations de ses enfants directement associés, avec les contrôles et preuves existants. Aucune reconstruction globale.

Atomicité et concurrence : création intégrée et agrégat représentante utilisent la transaction TETIARANA. La validation d’inscription réutilise exclusivement sa transaction existante et acquiert le verrou transactionnel consultatif `(741035,1)` avant les verrous de tables TETIARANA. `createElement` protège maintenant sa validation + insertion par `SHARE ROW EXCLUSIVE` sur `element` ; les appelants déjà transactionnels passent explicitement `inTransaction:true`. Aucune transaction BEGIN imbriquée. Ordre : verrou consultatif commun → tables → validation/insertion ; l’inscription verrouille d’abord sa propre demande. La création historique n’acquiert que le verrou element et n’entre pas ensuite dans le service intégré. Les réponses incertaines se reprennent avec la même commande et le même operation_id, jamais une nouvelle clé automatique. Une commande différente sous une clé utilisée est refusée.

Le registre conserve les résultats des opérations `CREATION_FAMILIALE_PERSONNES`, `CREATION_FICHE_REPRESENTANTE` et `CREATION_FAMILIALE_INSCRIPTION`, sans PIN. Les événements contiennent l’acteur réel, le contexte et la demande concernée. Aucun nouveau schéma ni migration. Tests isolés avec réseau bloqué ; comportement réel des verrous entre plusieurs connexions, intégration sur TEST et recette navigateur à valider séparément. Tous les exécutants concernés doivent intégrer la correction de verrouillage avant cette recette.
