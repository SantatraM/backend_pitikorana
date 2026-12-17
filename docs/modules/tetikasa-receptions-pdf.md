# TET-UI-009 — Lectures et reçus PDF

Ce lot ne change ni les commandes financières, ni les permissions, ni les instantanés des reçus. Aucune migration n'est nécessaire.

## Liste autorisée

`GET /api/tetikasa/participations?gestion=1&page=1`

Filtres facultatifs : `categorie` (`receptionner`, `valider`, `regulariser`, `validees`, `tous`), `q`, `contributeur`, `reference`, `projet_texte`, `nature`, `mode`, `statut`, `du`, `au`. Le filtre historique `projet` est conservé. `du`/`au` portent sur la **date de remise déclarée**, sans conversion en date de validation.

Une requête SQL paramétrée applique le prédicat d'accès existant, les filtres puis la pagination (20 dossiers). Réponse additive : `{items,page,page_size,total}`. `total` compte les dossiers autorisés correspondant aux filtres, pas un montant financier. Chaque ligne contient l'identité déjà autorisée, les valeurs annoncées et `receptions_resume`, qui distingue chaque réception/version et marque la dernière version validée de chaque chaîne. Aucune addition de versions ou de devises. Aucun appel individuel par ligne depuis l'interface.

Les catégories sont des projections de lecture, peuvent se recouper et ne créent aucun statut :

- À réceptionner : déclaration `DECLAREE` sans réception initiale.
- À valider : au moins une réception `A_VALIDER`.
- À régulariser : au moins une réception `REFUSEE` ou `A_CORRIGER`, y compris historique.
- Validées : au moins une dernière version validée, y compris une rectification à zéro.
- Tous : tous les dossiers autorisés, notamment annulés et historiques.

Le détail conserve ses propriétés et ajoute les noms de confirmateur/validateur (instantané historique prioritaire ; identité courante uniquement pour une réception non encore documentée), ainsi que l'état administratif du projet déjà consulté. Ces noms de lecture courants ne remplacent jamais ceux d'un reçu historique.

## Document officiel

`GET /api/tetikasa/participations/receptions/:id/recu.pdf`

Authentification et accès au dossier identiques à la lecture du reçu existant, réception obligatoirement validée. Réponse : PDF véritable, `application/pdf`, pièce jointe nommée selon la référence ROS/RECT, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`. La route HTML historique reste compatible, mais aucun lien de téléchargement de reçu TETIK'ASA ne l'utilise désormais.

Le générateur reçoit l'instantané officiel immuable et des compléments de lecture explicitement sélectionnés : référence externe et date de confirmation de la réception, désignation/description de l'événement DECLARATION d'origine, valeurs du reçu précédent pour une rectification du même dossier. Aucun nom historique n'est remplacé par un nom courant ; aucun budget courant ni agrégat n'intervient. Un instantané manquant entraîne un refus explicite, pas une reconstruction financière.

Rendu local par `pdf-lib` 1.17.1 et `@pdf-lib/fontkit` 1.1.1, logo actuel et polices Bitstream Vera incorporés (licence jointe dans `src/assets/tetikasa`). Aucun accès disque, réseau ou service externe pendant le rendu. Texte vectoriel sélectionnable ; montants formatés à partir de chaînes décimales, sans arrondi flottant ; pagination explicite A4. Aucune image de justificatif privé, PIN, identité familiale, signature ou QR fictif. Les démonstrations seules reçoivent le bandeau de données simulées ; l'endpoint n'active pas ce mode.

## Vérifications locales

- `node scripts/tetikasa-receipt-pdf-demos.mjs` : neuf PDF locaux dans `output/pdf/TET-UI-009`.
- `node scripts/tetikasa-receipt-worker-smoke.mjs` : générateur isolé dans Miniflare, sans configuration applicative ni base, réseau sortant refusé. Utilise les outils esbuild/Miniflare déjà installés par Wrangler.
- Tests `src/services/tetikasaParticipationRead.test.mjs`, `tetikasaReceiptRead.test.mjs`, `tetikasaReceiptPdf.test.mjs` ; extraction via `TET_PDF_PYTHON` (pypdf) ou `pdftotext`, inspection A4 via `pdfinfo`.

Les contrôles de lecture SQL sont locaux/simulés. Leur exécution PostgreSQL avec les profils réels, la performance sur un grand historique, les interactions visuelles et l'impression physique restent à vérifier manuellement dans la recette autorisée. Les prototypes PDFKit incompatibles ont été retirés du manifeste et du verrouillage final ; aucun paquet préexistant n'a changé de version.
