# Architecture commune

| Dépôt local | Rôle et points d’entrée |
|---|---|
| `E:/FJKM FALIMANJAKA/frontend_pitikorana` | React, TypeScript et Vite. `src/main.tsx` et `src/routes/AppRouter.tsx` assemblent les pages publiques, les espaces authentifiés et leurs layouts. |
| `E:/FJKM FALIMANJAKA/backend_pitikorana` | Node.js et Express. `src/server.js` démarre l’application assemblée dans `src/app.js`. Routes sous `/api`, contrôleurs et services métier. |

Le client commun `src/api/apiClient.ts` relie les clients de module à l’API. Les types frontend décrivent les contrats consommés. Pour un changement de contrat, repérer les deux côtés, prévoir la compatibilité pendant l’intégration et consigner les commits compagnons.

Supabase Auth fournit les identités. Les comptes membres et les rôles applicatifs déterminent les accès. Côté frontend, `AuthContext`, `ProtectedRoute` et `RoleRoute` pilotent l’accès aux écrans. Côté backend, les middlewares d’authentification et de rôle ainsi que les contrôles des services font autorité. Les cookies, le contexte de requête et les clients Supabase sont des dépendances communes.

Le backend utilise PostgreSQL sur Supabase et conserve le schéma et les migrations dans `database/`. Les services accèdent à la base via `src/config/db.js` ou leur couche dédiée. Le dépôt contient aussi un point d’entrée Worker et des adaptateurs de runtime. Leur présence indique des chemins de code disponibles. Leur usage effectif selon l’environnement reste à confirmer.

| Environnement | Règle |
|---|---|
| Développement local | Frontend et backend peuvent tourner séparément. Fixer la paire de versions, les ports et l’origine attendue. Garder la configuration privée par environnement. |
| Vérifications simulées | API, SQL et services externes simulés selon les suites. Utiliser des données fictives. |
| Intégration réelle | Cible de test explicitement choisie et autorisée, avec état des migrations vérifié par le propriétaire. |
| Production | Versions et configuration effectivement hébergées à confirmer avant synchronisation. Un commit local ou une migration déclarée appliquée ne valide pas le fonctionnement en production. |

Dépendances à coordonner : authentification et rôles, navigation, FR/MG, styles et UI communs, contrat API, stockage et images, configuration et schéma. Voir [le registre](MODULES.md) et [les règles d’intégration](INTEGRATION.md).
