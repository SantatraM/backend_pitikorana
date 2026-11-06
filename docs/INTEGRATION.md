# Intégration multi-modules

## Reprise et travail parallèle

1. Utiliser une discussion ChatGPT par module pour les besoins et décisions fonctionnelles et une conversation Codex par module pour les lots techniques. Transmettre la fiche et une tâche précise avec ses fichiers, exclusions et vérifications attendues.
2. Consigner avant travail le responsable du lot, ses dépôts, sa paire de bases et les chemins ou contrats communs réservés. Regrouper les changements de socle dans un lot transversal ou les intégrer dans un ordre convenu.
3. Après autorisation, créer une branche de travail `codex/<module>-<lot>` dans chaque dépôt effectivement modifié. Créer un worktree seulement si l’isolation est utile. Un espace de travail externe peut contenir un sous-dossier frontend et un backend. Un lot mono-dépôt peut pointer vers un commit compagnon sans créer un second worktree.
4. Avant création, vérifier les fichiers suivis, non suivis et ignorés. Les worktrees reprennent les commits choisis. Prévoir séparément la configuration privée et les suites de tests locales nécessaires. Attribuer des ports distincts si plusieurs instances tournent en parallèle.
5. Mettre à jour l’état, la preuve de vérification et la prochaine action dans la fiche. Réutiliser les résultats existants et limiter les nouvelles lectures aux différences du lot.

## Coordination

Réserver les changements sur le routeur, les menus, les gardes, FR/MG, les styles globaux, le client API, le montage Express, les autorisations serveur, la configuration et le schéma. Décrire le contrat attendu avant de modifier un fichier partagé. En cas de conflit, comparer les changements et préserver les comportements validés de chaque lot. Toute opération Git sur les branches ou l’historique nécessite l’autorisation prévue par les `AGENTS.md`.

Pour chaque migration proposée, consigner dans le registre commun le numéro, le module, le propriétaire de la réservation, les dépendances et l’état par environnement. Vérifier les réservations actives et `database/` avant attribution. Utiliser les états **réservée**, **préparée**, **appliquée selon confirmation datée**, **à confirmer**. Seul le propriétaire applique les scripts manuellement. Vérifier l’état de la cible avant toute application.

| Migration | État actuellement consigné |
|---|---|
| SQL 26 · Récupération | Supabase, appliquée manuellement selon confirmation du propriétaire du 6 novembre 2026. Autres environnements à confirmer. |

## Paires de commits et validation

| Référence locale initiale | Commit |
|---|---|
| Frontend | `c2de0d179b10426b64edefb35a2efc0080b6f5d5` |
| Backend | `e3b66c46a28b3ec9c3d84c28ade146fa9feb3d6c` |

Pour chaque intégration, relever les deux SHA, le contrat API attendu, l’ordre d’intégration et l’état des migrations. Prévoir une période de compatibilité si un dépôt peut être livré avant l’autre. La paire initiale identifie le travail local enregistré.

- En développement, lancer les tests ciblés et simulés du module lorsque le lot le requiert. Relire les différences et signaler les limites des résultats.
- À l’intégration, couvrir les interfaces entre modules et les régressions communes. Réserver les essais réels à une cible de test explicitement autorisée. Les suites sous `tests/` sont actuellement ignorées. Leur remise en suivi relève d’un lot séparé, avec inventaire des fixtures et des dépendances.
- Avant une synchronisation avec la production, relever avec autorisation les versions hébergées et les éventuelles corrections réalisées directement sur DirectAdmin. Comparer hors ligne avec la paire locale et vérifier la sauvegarde, la configuration et l’état des migrations.
- Avant déploiement, faire valider la paire, l’ordre de livraison, les contrôles ciblés et d’intégration, les limites et la procédure de retour. Consigner ensuite la paire réellement livrée et les vérifications de la cible. L’accès à Supabase, à DirectAdmin et le déploiement demandent une autorisation explicite.
