# Récupération du mot de passe — phase 1 locale

## État réel

Le code frontend/backend a fait l’objet de vérifications locales avec des services simulés. Ces résultats ne constituent pas une validation en production.

Le parcours e-mail est désactivé par défaut : ni SMTP, ni modèle, ni redirections, ni consommateur de file ne sont validés sur le projet réel. La révocation immédiate et l’exclusion des JWT Supabase de récupération du flux normal demandent une évolution des middlewares partagés non autorisée dans cette phase : voir proposition-revocation-sessions-recuperation.md. Ne pas annoncer le module prêt pour la production.

## Parcours

Depuis /connexion, « Mot de passe oublié ? » mène à /mot-de-passe-oublie. FR/MG et écrans responsive :
- /recuperation/demande : nom, prénom et moyen de recontact obligatoires. L’identifiant habituel du compte et le message sont facultatifs. Aucune recherche de compte à ce stade ; même réponse pour une identité existante ou non.
- /recuperation/statut : référence UUID ET secret de consultation de 256 bits, remis une fois. La réponse ne contient que référence, état et dates, jamais identité, note, administrateur ou code.
- /recuperation/code : référence et code sécurisé remis par le responsable. Aucun mot de passe existant demandé.
- /nouveau-mot-de-passe : mot de passe choisi et confirmé par le membre, 8–128 caractères et politique Supabase appliquée. Une réussite impose une reconnexion normale ; les cookies applicatifs du navigateur courant sont effacés. Aucun compte ni rôle n’est créé/modifié.
- /recuperation/email : page de confirmation explicite, sans consommation de preuve au GET. Le token est retiré de la barre d’adresse et envoyé au backend seulement après action de l’utilisateur.

Toutes les routes de récupération publique restent accessibles même avec une session normale déjà présente. Cette session ne prouve rien pour le compte récupéré : seul le code ou la preuve Supabase détermine la cible. Les appels publics et mutations sensibles désactivent la tentative automatique de renouvellement/rejeu sur 401.

## Administration et preuve d’identité

Pages /admin/reinitialisations et /admin/reinitialisations/:id. Toutes les API de gestion utilisent requireAuth et requireRole("ADMIN"). PASTEUR/BUREAU/MEMBRE n’ont aucun droit de gestion. Les services relisent aussi l’identité Auth, le rôle et le statut actuels de l’acteur.

La liste a recherche, filtres et pagination serveur de 20 lignes. Le détail permet de rechercher au plus 20 comptes par nom/prénom, puis de consulter le téléphone de l’identité Auth sélectionnée. Les coordonnées Personne ne sont pas utilisées comme preuve. Le statut phone_confirmed_at ne constitue pas à lui seul une preuve de possession, car les créations existantes peuvent confirmer automatiquement les numéros.

Après vérification de l’identité, l’ADMIN doit associer explicitement la demande au bon compte. Avant d’approuver, il choisit EN_PERSONNE ou TELEPHONE_VERIFIE, atteste la vérification indépendante et laisse une note minimale de 20–1 000 caractères (aucun mot de passe/code/pièce d’identité numérisée). Pour le téléphone, le compte Auth doit posséder un numéro confirmé ET l’opérateur doit l’avoir effectivement vérifié par une procédure indépendante préétablie ; jamais un simple appel vers le numéro déclaré dans la demande.

Interdiction d’auto-approbation et d’auto-émission. Pour une cible ADMIN, deux approbations distinctes, actuelles et actives, autres que la cible, sont obligatoires. Cela exige **deux autres ADMIN actifs**, donc au moins trois ADMIN au total si le bénéficiaire est lui-même ADMIN. Aucune exception ni création automatique d’un ADMIN de secours n’est intégrée. Toute procédure exceptionnelle demanderait une autorisation distincte.

Les approbations sont valides 24 heures. Une approbation perd sa validité si son auteur perd le rôle ADMIN ou devient inactif. Au-delà, ouvrir une nouvelle demande avec vérifications fraîches ; il n’existe pas de renouvellement silencieux de la preuve d’identité. Les cibles suspendues/inactives et les identités Auth dissociées sont refusées ; aucune réactivation.

L’émission est une action POST séparée : code de 20 caractères dans un alphabet de 32 signes non ambigus, soit 100 bits, groupé par 4 ; validité 15 minutes, cinq erreurs maximum. Le code brut n’est présent que dans la réponse non mise en cache et l’affichage temporaire ; seul un HMAC est conservé. L’opérateur peut copier/masquer ce code. Il doit le remettre par le canal vérifié. Si la réponse est perdue, aucun réaffichage du code conservé n’est possible : une réémission explicite invalide le précédent code et ses autorisations.

L’émission et les décisions utilisent la version du code pour refuser une action fondée sur un ancien détail. Les UUID/secrets uniques sont tirés cryptographiquement, avec cinq tentatives bornées en cas de collision SQL ; un registre privé interdit les collisions de codes émis. Les codes d’inscription et leurs secrets ne sont jamais réutilisés.

## Sécurité des autorisations et changements

La validation atomique du code, sous verrou SQL, consomme définitivement le code et crée une autorisation opaque de 256 bits valable 10 minutes. Son cookie pitikorana_recuperation est HttpOnly, SameSite=Strict, limité à /api/recuperation, Secure en production. Il ne crée ni cookie de session membre ni session Supabase pour la méthode assistée.

Le lien e-mail utilise verifyOtp(type=recovery) côté serveur. Le contexte Supabase nécessaire est chiffré AES-256-GCM, lié à l’autorisation par AAD, jamais renvoyé au frontend. La cible ADMIN est refusée sur cette méthode. Le consommateur de mail ne contacte Supabase que pour une identité Auth rattachée à un compte ACTIF non-ADMIN ; il ne se base pas sur contacts_personne.

Lors de la finalisation, le serveur relit le compte actif, son identité Auth et les approbations nécessaires. Il réserve et consomme l’autorisation dans une transaction persistante AVANT l’appel externe. L’index d’opération active par compte interdit deux changements simultanés ; les verrous ont un ordre cohérent demande → compte → autorisation. Les mots de passe restent uniquement en mémoire le temps de la requête. Seul { password } est fourni à updateUserById pour la cible déterminée par le serveur ; l’e-mail utilise updateUser avec la session de récupération vérifiée.

L’identifiant d’opération est lié à l’autorisation. Un rejeu après réussite confirme l’opération sans appliquer un nouveau mot de passe, même si le corps envoyé diffère. Un autre identifiant sur une autorisation consommée est refusé. Après réussite, les autres autorisations et demandes déjà liées au compte sont invalidées.

Si une panne SQL empêche d’enregistrer le résultat après l’appel Auth, une opération peut rester EN_EXECUTION : elle doit alors être considérée indéterminée et jamais relancée automatiquement.

Un refus explicite Supabase weak_password/same_password consomme la preuve, marque l’opération REFUSEE et exige une nouvelle autorisation. Aucun changement automatique de politique de mot de passe. Une erreur réseau, timeout ou réponse indéterminée marque A_RECONCILIER : aucun rejeu ni réactivation automatique du code. La page efface le mot de passe saisi et propose seulement de vérifier le statut. Une opération incertaine reste bloquée pour le compte ; sa résolution nécessitera un contrôle humain du résultat réel et une procédure explicitement autorisée. Aucun bouton ne présume à tort qu’un timeout signifie « mot de passe inchangé ».

Les opérations sont vérifiées à leur engagement. Les rôles et statuts réels, le comportement de révocation du fournisseur, les courses avec une modification administrative externe et les verrous PostgreSQL doivent encore être éprouvés dans une base de test autorisée ; les simulations ne sont pas une garantie d’atomicité distribuée entre PostgreSQL et Supabase Auth.

## Anti-abus, CSRF et confidentialité

Toutes les mutations exigent Origin attendu (ou localhost explicite en développement/test), JSON, en-tête X-Recovery-Intent, taille du corps bornée et quotas PostgreSQL partagés. L’adresse réseau provient de la socket : aucun en-tête X-Forwarded-For libre n’est accepté. Les quotas ne bloquent pas la connexion normale du compte à la simple réception d’une demande.

Limites par réseau et par fenêtre de 15 min : dépôt 10, suivi 60, code 20, lien e-mail 10, validation du lien 20, finalisation 20, consultation d’opération 60, mutations ADMIN 30. Les références ont un compteur complémentaire de 30 par action/15 min, les adresses e-mail 3/heure et chaque code cinq erreurs au total. Réponses 429 avec Retry-After. Une mauvaise configuration SQL/secret échoue fermée en 503. Derrière un proxy, prévoir une stratégie de confiance/limitation en amont avant hébergement ; aucune configuration de proxy partagée n’est modifiée ici.

Les mutations ADMIN demandent aussi X-Recovery-CSRF : preuve HMAC, durée 15 min, liée à l’acteur et au cookie d’accès courant. La méthode s’ajoute aux cookies Strict de récupération, à l’Origin obligatoire et au JSON/en-tête personnalisé. Les réponses sont Cache-Control:no-store et Referrer-Policy:no-referrer. Le gestionnaire d’erreurs JSON ne reflète pas les corps malformés. Aucun journal du corps, du mot de passe, du code, du secret de suivi ou des jetons n’est ajouté.

## Activation SQL — uniquement manuelle par le propriétaire

Selon la confirmation du propriétaire du 6 novembre 2026, la migration `database/26_recuperation_mot_de_passe.sql` a déjà été exécutée manuellement sur Supabase. Les étapes d’application ci-dessous concernent uniquement les environnements où elle n’a pas encore été appliquée. Ne pas réexécuter la migration sur une base où elle est déjà appliquée.

1. Vérifier vous-même la base cible, les sauvegardes, l’absence d’application préalable de 26 et l’existence de public.compte_membre(id UUID), role, statut_compte_membre et personne. Ne pas appliquer sur un environnement non identifié.
2. Appliquer MANUELLEMENT le fichier complet BEGIN à COMMIT. Il crée huit tables dédiées, contraintes/FK/index et RLS. Il ne modifie pas les tables existantes, les données métier ou auth.users. En cas d’erreur, vérifier le rollback ; ne pas ajouter de DROP pour forcer le passage.
3. Vérifier vous-même les unicités, l’index d’opération active et les huit tables RLS avec droits révoqués à PUBLIC/anon/authenticated. Aucune politique permissive n’est créée. La connexion SQL backend doit être propriétaire/BYPASSRLS avec les droits nécessaires. Ne jamais donner les droits des tables de récupération à un client navigateur.
4. Configurer dans le .env backend RECOVERY_SECRET (au moins 32 caractères cryptographiquement aléatoires) et RECOVERY_ENCRYPTION_KEY (32 octets, exactement 64 caractères hexadécimaux). Secrets distincts de l’inscription et des demandes d’information, identiques sur les instances, privés et stables. Aucune valeur réelle n’est générée/affichée par cette intervention. Une rotation nécessite de finir/invalider explicitement les autorisations en cours, traiter les contextes chiffrés et les secrets de consultation encore vérifiables avec l’ancienne clé ; aucune rotation transparente/versionnée n’est implémentée dans cette phase. Ne pas remplacer les clés tant que ces dépendances subsistent ; ne pas remplacer les clés sans procédure.
5. Conserver RECOVERY_EMAIL_ENABLED=false à ce stade. FRONTEND_URL doit correspondre exactement au frontend local (par exemple http://localhost:5173), VITE_API_URL au backend local (http://localhost:3000). Utiliser le même hôte localhost pour les cookies. Les sessions Supabase locales existantes ne sont pas modifiées par la configuration du module.
6. Redémarrer backend et Vite avec leurs dépendances existantes. Confirmer l’application manuelle et autoriser séparément les essais réels sur des comptes entièrement fictifs avant de tester contre la base réelle.

Sans migration et secrets, les opérations nécessitant les nouvelles tables échouent : cela n’autorise jamais l’assistant à créer les tables ou appliquer le SQL.

## E-mail : configuration et essais distincts, encore non validés

Configurer manuellement dans Supabase le SMTP, les limites, le modèle Reset Password, Site URL et la liste exacte de redirections autorisées. Exemple de destination du modèle à adapter au domaine choisi :

    http://localhost:5173/recuperation/email#token_hash={{ .TokenHash }}&type=recovery

En production utiliser exclusivement HTTPS. Ne pas prendre une URL de retour arbitraire dans le corps d’une requête. Ne pas exposer la clé privilégiée ou des JWT dans Vite. La page accepte aussi token_hash en query pour compatibilité, mais le fragment est recommandé pour éviter les journaux HTTP ; supprimer les paramètres sensibles des journaux de proxy et toute télémétrie sur ces pages.

Le backend utilise les clés Supabase déjà prévues (SUPABASE_URL/ANON_KEY et clé privilégiée côté serveur uniquement). Pour sélectionner une identité éligible sans utiliser les coordonnées Personne, le consommateur effectue une lecture ciblée de auth.users(id,email), via compte_membre. Vérifier les droits minimaux de cette connexion SQL sur ces colonnes, manuellement, avant activation e-mail ; aucun droit sur auth n’est changé automatiquement.

Après validation des prérequis et autorisation des tests, activer RECOVERY_EMAIL_ENABLED=true et exécuter MANUELLEMENT, depuis le backend :

    node scripts/process-password-recovery-emails.mjs

La commande traite au plus dix envois en attente, chiffrés, par passage. Aucun consommateur/cron/service n’est installé automatiquement. Une planification ultérieure est nécessaire pour un envoi automatique continu. Les requêtes publiques se contentent de mettre en file et retournent toujours une confirmation générique sans attendre une recherche de compte ou l’envoi, afin de réduire l’énumération temporelle. Un envoi incertain n’est pas réessayé automatiquement. Les envois de plus d’une heure ne sont plus revendiqués ; la maintenance efface leur adresse chiffrée. Tester SMTP, délivrabilité, lien, preuve à usage unique et nouveau mot de passe avant toute annonce de disponibilité.

Ne pas activer le parcours e-mail en production avant décision/validation de l’isolation des sessions décrite dans la proposition séparée. Un JWT Supabase de récupération peut être une session Auth valable ; l’absence de cookie membre créé par notre page ne constitue pas, à elle seule, un cloisonnement global du fournisseur.

## Conservation et maintenance

Le bouton ADMIN « Purger les données après 90 jours » appelle une maintenance transactionnelle bornée. Il expire les demandes encore ouvertes créées depuis plus de sept jours puis efface, après 90 jours de clôture, déclaration, secret de suivi, cible, codes et notes de vérification. L’historique minimal des actions et des acteurs administratifs reste pour la traçabilité ; il n’inclut ni la déclaration ni un secret. Les opérations terminées/refusées et leurs liens de compte sont supprimés après 90 jours, les autorisations expirées non retenues par une opération après un jour. Les cas A_RECONCILIER restent ouverts, hors purge aveugle.

La purge est implémentée mais n’a pas été exécutée sur une base réelle et n’est pas planifiée automatiquement. Prévoir une exécution périodique par un ADMIN ou une maintenance ultérieure explicitement autorisée. Aucun script de migration ne sert de purge courante.

## Tests autorisés sans base réelle

- tests/password-recovery.test.js : métier, crypto, identités, approbations indépendantes, expiration, cinq essais, concurrence, idempotence, échec incertain, politique de mot de passe, e-mail et purge simulés.
- tests/password-recovery-http.test.js : vrai serveur HTTP local, vrais requireAuth/requireRole, cookies, Origin, CSRF et réponses ; SQL, fournisseur d’identité et modification Auth simulés, accès réseau inattendu interdit.
- tests/password-recovery-provider.test.js : SDK installé réel avec transport HTTP entièrement simulé, attribut password seul sur l’API Admin, vérification recovery et déconnexion.
- tests/password-recovery.browser.tsx et son lanceur : vraies pages/routeur avec API/presse-papiers simulés ; aucun JWT, mot de passe ou code réel utilisé.

Les tests automatisés ne chargent pas le .env réel et ne lancent ni la migration ni le consommateur réel d’e-mails. Les tests PostgreSQL d’intégration nécessitent votre confirmation de migration et une autorisation de données fictives. Le comportement réel des sessions et des RLS n’est pas validé ici.

## Inventaire des fichiers de la phase 1

Backend créés :
- database/26_recuperation_mot_de_passe.sql
- src/services/passwordRecoveryProtection.js
- src/services/passwordRecoveryProvider.js
- src/services/passwordRecoveryRepository.js
- src/services/passwordRecovery.service.js
- src/routes/passwordRecovery.routes.js
- scripts/process-password-recovery-emails.mjs
- tests/password-recovery.test.js
- tests/password-recovery-http.test.js
- tests/password-recovery-provider.test.js
- tests/helpers/passwordRecoveryMemory.js
- docs/recuperation-mot-de-passe.md
- docs/proposition-revocation-sessions-recuperation.md

Backend modifiés : src/app.js (montage isolé du routeur et erreurs JSON sans reflet de secrets), .env.example (champs de configuration sans valeur réelle).

Frontend créés : src/api/passwordRecovery.ts ; src/types/passwordRecovery.ts ; src/pages/public/PasswordRecoveryPage.tsx ; src/pages/public/PasswordRecovery.css ; src/pages/admin/PasswordRecoveryAdminPage.tsx ; tests/password-recovery.browser.html ; tests/password-recovery.browser.tsx ; tests/run-password-recovery-browser.mjs.

Frontend modifiés : src/pages/public/ConnexionPage.tsx (lien), src/routes/AppRouter.tsx (routes), src/components/admin/AdminSidebar.tsx (entrée ADMIN seulement), src/components/admin/AdminTopbar.tsx (titres de cette rubrique), src/i18n/fr.ts, src/i18n/mg.ts et tests/information.browser.tsx (sélecteur du lien d’aide rendu explicite après ajout du second lien de connexion).

Aucun middleware d’authentification/rôle, service de connexion, cookie de session partagé, module métier Contributions/Personnes/Information/Inscription, binding Cloudflare, réglage TLS partagé ou configuration d’hébergement n’est modifié. Les changements antérieurs déjà présents dans ces dépôts sont conservés.

## Résultats locaux

- Sélection backend : 125 tests réussis, dont 28 dédiés à la récupération. Transport Supabase, identités et SQL simulés ; serveurs HTTP de test réellement locaux.
- Parcours navigateur : cinq largeurs 320, 390, 768, 1024 et 1440 px réussies avec API et presse-papiers simulés ; FR/MG, rôle ADMIN, refus des autres rôles, suivi confidentiel, code, confirmation, refus de politique et réponse perdue sans second changement.
- TypeScript, build Vite et ESLint ciblé réussis. Le build conserve l’avertissement existant sur les chunks supérieurs à 500 kB.
- git diff --check sans erreur d’espacement.

La planification des envois/purges, les droits réels de la migration, le SMTP, la délivrabilité, les redirections et le comportement des anciennes sessions restent non validés. Aucun essai réel ne doit être lancé sans confirmation de la migration manuelle et autorisation d’utiliser des comptes/demandes fictifs.
