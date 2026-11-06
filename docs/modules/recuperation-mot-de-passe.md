# Récupération du mot de passe

- **Mise à jour** — 2026-11-06.
- **Objectif** — permettre le suivi d’une demande et le changement de mot de passe après une preuve de récupération.
- **État** — parcours assisté et interfaces FR/MG enregistrés localement. Parcours e-mail préparé et désactivé par défaut. Activation réelle à confirmer.
- **Frontend** — pages `PasswordRecovery*`, routeur, navigation ADMIN, client et types `passwordRecovery.ts`.
- **Backend** — `/api/recuperation`, route et services `passwordRecovery*`, script `scripts/process-password-recovery-emails.mjs`. Dépendances : comptes, rôles, Supabase Auth, PostgreSQL et file e-mail.
- **Référence Git locale sur main** — frontend `c2de0d179b10426b64edefb35a2efc0080b6f5d5`, backend `e3b66c46a28b3ec9c3d84c28ade146fa9feb3d6c`.
- **Migration** — `database/26_recuperation_mot_de_passe.sql` appliquée manuellement sur Supabase selon confirmation du propriétaire du 6 novembre 2026. Autres environnements et droits effectifs à confirmer.

Le parcours assisté couvre la demande avec identifiant facultatif, le suivi confidentiel et la sélection explicite du compte par l’ADMIN après vérification indépendante de l’identité. Une cible ADMIN exige deux approbations indépendantes. Le code expire après 15 minutes et accepte au plus cinq erreurs. L’autorisation qui en résulte est distincte d’une session de connexion. Quotas, contrôles d’origine, CSRF, protection du suivi et finalisation idempotente sont décrits dans le [guide](../recuperation-mot-de-passe.md).

Les vérifications documentées couvrent le métier, HTTP, rôles, codes, concurrence, finalisation et parcours navigateur FR/MG aux cinq largeurs prévues. Elles utilisent des services simulés. Les résultats locaux incluent TypeScript, ESLint ciblé et build Vite. Les suites locales ignorées par Git restent à traiter séparément.

Restent à vérifier sur une cible explicitement autorisée : droits SQL, opérations Auth avec comptes fictifs, comportement des sessions existantes et traitements de maintenance. Pour l’e-mail, SMTP, modèle, redirections, délivrabilité et traitement de file restent à valider avant activation. La [proposition de révocation des sessions](../proposition-revocation-sessions-recuperation.md) relève d’un chantier séparé.

**Prochaine action** — préparer et faire autoriser un scénario réel du parcours assisté avec une cible de test identifiée et des comptes fictifs. Consigner la cible et le résultat dans cette fiche.
