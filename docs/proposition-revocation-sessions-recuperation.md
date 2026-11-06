# Proposition ciblée — révocation et isolation des sessions

PROPOSITION SEULEMENT : aucun middleware partagé d’authentification n’est modifié dans la phase 1. Aucune migration supplémentaire n’est préparée/exécutée ici. Une autorisation spécifique est requise avant cette évolution.

## Pourquoi ce complément est nécessaire

La validation du code assisté ne crée aucune session Auth/membre : elle délivre un cookie opaque strictement limité au module. Le lien e-mail passe en revanche par verifyOtp(type=recovery), qui produit un contexte Supabase Auth conservé chiffré au backend. Un détenteur d’une preuve e-mail pourrait obtenir un JWT Supabase en passant directement par le fournisseur. Le requireAuth actuel valide getUser puis le compte ACTIF ; il n’enregistre pas la provenance « connexion normale » de la session. Ne pas considérer la seule absence de cookies applicatifs émis par notre page comme une isolation globale de tous les JWT Auth.

Après changement du mot de passe, le serveur Supabase actuel prévoit la révocation de sessions, mais un JWT déjà émis peut rester utilisable selon les contrôles et sa date d’expiration. Le comportement exact de l’instance n’a pas été interrogé. Les URL Storage déjà signées et les accès directs à d’autres services Supabase ont leur propre durée/contrôle : une modification du backend ne les invalide pas par magie.

## Option recommandée : registre explicite des sessions normales

Proposer une future table privée de sessions applicatives autorisées (compte, id_auth_user, session_id Supabase, dates, état de révocation). Aucun rôle métier nouveau. Son schéma et son numéro de migration seront revérifiés après autorisation ; ne pas intégrer cette table à la migration 26 sans décision.

- src/services/auth.service.js : après une connexion normale réussie, extraire les claims seulement APRÈS vérification cryptographique du JWT (SDK getClaims approprié aux clés du projet, ou validation Supabase du jeton exact). Enregistrer ce session_id comme session applicative normale. Ne jamais enregistrer les sessions de récupération.
- src/middlewares/auth.middleware.js : conserver getUser et la vérification du compte ACTIF ; demander en plus une session applicative non révoquée et l’absence d’opération de récupération EN_EXECUTION/A_RECONCILIER. Refuser un JWT Auth valide mais non enregistré, notamment issu de la récupération.
- renouvellement : vérifier la session d’origine avant de renouveler ; un refresh ne peut pas transformer une session non autorisée/révoquée en nouvelle session applicative normale. Le session_id doit être vérifié, pas seulement décodé sans signature.
- finalisation de récupération : invalider les sessions applicatives du compte après succès. Pendant l’opération engagée ou incertaine, le contrôle partagé bloque l’accès du compte. Ne pas bloquer au dépôt/à la simple approbation d’une demande.
- déconnexion : révoquer aussi la session applicative correspondante, sans révoquer par erreur les autres comptes.

Cette solution distingue les sessions créées par le backend de celles obtenues directement dans Supabase Auth et permet une révocation immédiate pour les API Pitik’orana, sans dépendre de l’expiration seule d’un JWT. Pour les services Supabase directement accessibles au client, il faudrait un audit complémentaire des politiques/session_id et des autorisations, hors phase 1.

## Risques et validation requise

Les sessions déjà ouvertes n’auraient pas d’enregistrement au déploiement de ce contrôle : prévoir explicitement une reconnexion générale ou une transition vérifiée, jamais un enregistrement automatique d’un JWT non reconnu. Valider cette conséquence avant modification. Protéger les lectures du registre contre tout cache susceptible de servir une session déjà révoquée ; aucun réglage d’infrastructure n’est changé ici.

Les tests devront couvrir connexion/refresh/déconnexion existants, JWT de récupération tenté comme cookie normal, JWT expiré/révoqué, rôle suspendu ou modifié, deux appareils, concurrence refresh/réinitialisation, erreur fournisseur et indisponibilité du registre (refus fermé). Ne pas confondre ADMIN applicatif et rôle technique service_role.

Le SDK admin.signOut prend un JWT utilisateur, pas un UUID. Ne pas inventer une déconnexion par id_auth_user avec cette méthode. Aucun changement SQL direct du mot de passe ou des tables Auth n’est proposé.

Autorisation à obtenir : migration du registre, modifications ciblées auth.service/auth.middleware et de la finalisation de récupération, stratégie de reconnexion des sessions déjà ouvertes et tests sur comptes fictifs. Jusqu’à cette décision, aucune garantie de révocation immédiate ni d’isolation globale des JWT Supabase ne doit être annoncée.
