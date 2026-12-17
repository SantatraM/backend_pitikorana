# TET-MOY-001A — Réception monétaire

Backend uniquement. SQL42 préparée, **non exécutée**. Prérequis SQL36–41. Les exigences détaillées du prompt TET-MOY-001A font référence ; aucun texte local distinct numérotant RF-MOY-001 à 012 et leur clarification n'a été retrouvé. Ne pas inventer de correspondance numérotée supplémentaire.

## Modèle et invariants

Une seule nature `LELA_VOLA`, sept identifiants : `ESPECES`, `MVOLA`, `ORANGE_MONEY`, `AIRTEL_MONEY`, `VIREMENT_BANCAIRE`, `CHEQUE`, `AUTRE`. Les deux premiers sont inchangés. Les cinq nouveaux moyens sont désactivés initialement, dans chaque périmètre. L'activation d'un moyen et la publication des coordonnées d'une destination sont deux décisions différentes. Les flags initiaux des moyens historiques conservent leur disponibilité antérieure ; ils ne créent aucun compte ou numéro.

`tetikasa_compte_reception` est réutilisée. Ses identifiants, son identifiant privé unique et son activation historique restent conservés. Ajouts : moyen, devise facultative, titulaire, coordonnées publiques facultatives, instructions, publication, révision et lien vers la décision. Les comptes historiques restent MVOLA, sans devise imposée ni publication automatique. Une devise NULL signifie une destination autorisée sans restriction de devise ; lorsqu'une devise est renseignée elle doit correspondre à l'opération. Le responsable doit vérifier cette autorisation réelle.

L'identifiant privé désigne la destination effectivement autorisée, même lorsqu'aucune coordonnée n'est publiée. Il est obligatoire pour enregistrer une destination. Les coordonnées publiées sont facultatives ; les membres n'accèdent qu'à celles des destinations publiées et actives, pour un moyen actif. Un opérateur habilité peut choisir une destination non publiée dans son périmètre, sans recevoir l'identifiant privé par cette liste. ADMIN et PASTEUR ont les mêmes droits natifs.

Une déclaration peut omettre `id_compte_reception`. Le moyen doit être actif ; une destination fournie doit être autorisée et compatible. La désactivation interdit les nouvelles déclarations correspondantes ; elle n'empêche pas de terminer le circuit d'une déclaration/confirmation antérieure. Un changement vers un autre moyen lors d'une nouvelle confirmation exige que ce dernier soit actif. La confirmation exige toujours une destination enregistrée active, du même moyen/périmètre et de la devise compatible, pour tous les moyens hors espèces. Les espèces identifient la caisse du périmètre explicitement attribué ; aucun périmètre EGLISE n'est inventé. Une simple déclaration n'alimente aucun total officiel.

La création/modification d'une destination, sa publication et son activation, ainsi que l'activation/désactivation d'un moyen passent par une proposition motivée avec PIN puis une décision motivée avec PIN d'un autre ADMIN/PASTEUR. Personne et compte sont distingués ; une même personne via un autre compte ne peut s'auto-valider. Aucune modification active avant validation. Révisions du dossier et de la cible contrôlées. L'identité de destination (moyen/périmètre/devise/identifiant privé) est stable : une autre identité exige une nouvelle destination, puis désactivation contrôlée de l'ancienne. Libellé, titulaire, instructions et coordonnées publiques restent modifiables sous double contrôle.

Le journal dédié avant/après est immuable et réservé aux gestionnaires. Les destinations actives ne peuvent être modifiées directement : SQL exige une décision validée correspondant exactement aux données. La décision, la modification et son journal font partie de la même transaction/commande idempotente. Aucun PIN n'est conservé dans le contenu de commande ou dans l'historique.

## Contrats API

Préfixe inchangé : `/api/tetikasa/participations`. Authentification existante obligatoire et réponses `Cache-Control: no-store`.

| Méthode / chemin | Accès et contrat |
|---|---|
| GET `/moyens?perimetre=EGLISE` | Compte actif. Liste des moyens, périmètre, actif, révision. ZA également accepté. |
| GET `/destinations?perimetre=...` | Membres : données publiées actives. Gestionnaires/habilités : choix supplémentaires dans leurs périmètres. Aucun identifiant privé dans cette projection. |
| GET `/destinations?gestion=1` | ADMIN/PASTEUR : données complètes, y compris destinations inactives. |
| GET `/configuration/propositions?page=1` | ADMIN/PASTEUR, 20 lignes, tri date/id déterministe. |
| GET `/configuration/historique?page=1` | ADMIN/PASTEUR, journal avant/après paginé. |
| POST `/configuration/propositions` | `type`, `donnees`, `motif`, `pin` ; `revision` obligatoire pour cible existante ; `id_destination` pour modification de destination. Retour : proposition A_VALIDER. |
| POST `/configuration/propositions/:id/decision` | `revision`, `action` VALIDER/REFUSER, `motif`, `pin`. Validateur distinct, cible relue sous verrou. |

Toutes les écritures utilisent `Idempotency-Key` UUID ; même clé/contenu différent refusé. Aucun DELETE.

Pour `type: MOYEN`, `donnees` contient exclusivement `{mode, perimetre, actif}`. Pour `DESTINATION` : `{mode, perimetre, devise, libelle, identifiant_prive, coordonnees_publiques, titulaire, instructions, actif, publie}`. Devise/coordonnées/instructions peuvent être nulles. `publie: true` exige une destination active, un titulaire et des coordonnées non vides. Le moyen désactivé masque aussi les destinations publiées aux membres.

Les POST de déclaration existants acceptent les sept valeurs de `mode`, une destination facultative, et `precision_moyen` obligatoire pour AUTRE. Les anciennes clés restent acceptées. Le corps des confirmations/régularisations/corrections est étendu par `encaissement_effectif_verifie`, `reception_effective_verifiee`, `precision_moyen`.

| Moyen | Constat exigé en plus du justificatif privé existant |
|---|---|
| ESPECES | `recu_signe_verifie: true` : reçu papier signé. |
| MVOLA / ORANGE_MONEY / AIRTEL_MONEY / VIREMENT_BANCAIRE | `credit_reel_verifie: true`, référence et crédit effectif vérifié. |
| CHEQUE | `encaissement_effectif_verifie: true`, référence et preuve de l'encaissement ; remise du chèque insuffisante. |
| AUTRE | `precision_moyen` non vide et `reception_effective_verifiee: true`. |

Ces booléens sont des attestations humaines autorisées, pas une intégration de paiement. Le document disponible de l'auteur reste obligatoire et le second validateur doit contrôler la preuve. La validation indépendante revérifie la destination, les preuves, documents, révision, identité et capacités financières. Une ancienne déclaration ne dispense jamais du contrôle de destination ni du crédit effectif.

Les corrections conservent destination et référence d'origine. Une correction d'une ancienne réception reste possible après désactivation de son moyen/destination : elle n'est pas une nouvelle réception. Preuve rectificative et double contrôle restent exigés. Correction à zéro : constat explicite d'absence de réception et document ; aucun remboursement ajouté. ROS initial et chaînes RECT restent intacts. Les nouveaux ROS/RECT contiennent aussi la destination historique sans identifiant privé.

La référence officielle est unique par moyen et destination effective pour les réceptions racines ; les espèces conservent l'unicité globale des références papier. L'index supplémentaire normalise Unicode NFKC, blancs et casse. Il ne dépend pas de la publication des coordonnées. Les corrections gardent la référence et restent exclues de cette unicité racine.

Codes supplémentaires : `PART_MODE_DISABLED`, `PART_DESTINATION_UNAVAILABLE`, `PART_CHEQUE_NOT_CASHED`, `PART_PUBLICATION_INVALID`, `PART_DESTINATION_IDENTITY_FROZEN`. Le refus d'une destination MVOLA inexistante retourne désormais `PART_DESTINATION_UNAVAILABLE`, distinct du manque de preuve de crédit. Les erreurs de contraintes SQL restent traitées par l'enveloppe d'intégrité existante.

## Migration et reprise manuelle

SQL42 : `database/42_tetikasa_moyens_reception.sql`, transaction globale BEGIN/COMMIT. Numéro libre vérifié avant création. Aucun ancien SQL modifié. Seule `tetikasa_participation_integrite()` est remplacée : corps SQL41 conservé sauf le contrôle exclusif MVOLA, remplacé par la garde dédiée aux sept moyens. Signature, SECURITY INVOKER, search_path et attributs de cette fonction restent identiques ; CREATE OR REPLACE conserve OID/propriétaire/ACL. `tetikasa_finance_coherence()` et les vues financières restent inchangées.

Les nouvelles tables sont API-only : RLS et révocation PUBLIC/anon/authenticated, aucune politique navigateur permissive, aucun changement des anciennes RLS ou du stockage. Ne pas élargir les privilèges du rôle serveur pour réussir une recette.

1. Confirmer TEST manuellement, sauvegarder et relever les attributs de la fonction remplacée. Exécuter `tetikasa-moyens-reception-avant.sql`, en lecture seule. Arrêter si SQL41 ne correspond pas, si SQL42 existe déjà, si les contraintes attendues manquent ou si des doublons normalisés existent. Ne rien nettoyer automatiquement.
2. Comparer le SHA256 au rapport et relire le SQL. Le responsable seul applique SQL42 complète sur TEST. Ne rejouer aucun SQL36–41. En cas d'échec ne pas livrer l'API sur un schéma partiel.
3. Exécuter `tetikasa-moyens-reception-verifications.sql` en lecture seule ; comparer OID/propriétaire/ACL/sécurité et les anciens objets. Les lignes anciennes des réceptions ne sont pas mises à jour : une table d'archives additive conserve leurs destinations, sans inventer une preuve de crédit. Les confirmations historiques inchangées continuent leur circuit ; toute nouvelle confirmation/correction doit enregistrer les preuves explicites.
4. Autorisation séparée avant recette réelle. Vérifier par vraies transactions PostgreSQL les branches des gardes, les sept confirmations, double validation, refus/regularisation, corrections zéro/positive et confidentialité. Vérifier les courses configuration/confirmation/validation et deux décisions sur même révision ; un seul effet. Provoquer un échec contrôlé du journal et vérifier le rollback complet, sans désactiver de déclencheur. Comparer les totaux SQL/API et les documents historiques.

## Limites

Aucune migration exécutée, aucun accès Supabase, aucun test PostgreSQL réel dans cette implémentation. PostgreSQL16 est installé mais le service local est arrêté ; aucune instance isolée authentifiée n'était qualifiée. Aucun serveur installé, démarré ou reconfiguré. Tests locaux simulés et contrôles statiques uniquement : ils ne prouvent pas la compilation/exécution réelle des fonctions PostgreSQL, la concurrence ou les RLS.

Les soldes restent agrégés par périmètre/devise dans le registre commun. Ils ne prouvent pas la liquidité physique en espèces ou la disponibilité de chaque support pour un décaissement. Aucun solde individuel par compte, transfert automatique entre supports ou conversion de devise n'est créé. Le circuit de dépenses reste limité à ses moyens existants ; son contrôle MVOLA est précisé pour refuser une destination bancaire ou d'un autre support.

Frontend inchangé : les nouveaux choix et le formulaire de configuration relèvent du futur TET-MOY-001B. L'ancien formulaire membre ne propose toujours que ses moyens historiques et peut encore bloquer visuellement une déclaration MVOLA sans choix publié ; le backend permet désormais cette déclaration. Les gestionnaires conservent les choix MVOLA autorisés non publiés dans le contexte compatible existant. Aucun numéro de paiement utilisable n'est créé ni testé. SEC-DB-001 et TET-010 reportés.
