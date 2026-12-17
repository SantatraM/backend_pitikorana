# GEN-010 — interface unifiée et lecture du graphe complet

GEN-DEC-033/034 remplacent les interfaces quotidiennes de modes et de familles. Aucun changement du modèle, aucune migration, aucun nouveau rôle, aucune écriture de données dans ce lot.

## Contrat de lecture additionnel

GET authentifié `/api/tetiarana/personnes/:id/complet` : racine visible, personnes autorisées, liens canoniques et frontières. ENFANT est orienté parent → enfant ; CONJOINT et FRATRIE ne créent aucune parenté supplémentaire. Les demi-fratries proviennent d’un parent réellement partagé ou d’un lien explicite ; chaque parent réel reste distinct. Les associations communautaires ne déterminent pas les générations.

Paramètres techniques facultatifs de chargement : `noeud`, `direction=ASCENDANTS|DESCENDANTS|LATERAUX`, `apres` (UUID), `limit` (20 par défaut, 40 maximum). Ces directions ne sont pas des modes d’interface. Un nœud demandé doit être relié à la racine par des relations consultables ; son identité et ses relations doivent être autorisées. Le repository réutilise les frontières existantes et ajoute une lecture latérale paginée avec parents partagés exacts. Récursions à UNION, timeout SQL hérité de 8 s, limite de réponse et de graphe à 240 personnes. Les conjoints d’une frontière restent limités par le garde-fou existant (200). Le client amorce deux niveaux avec au plus 12 lectures complémentaires, puis le développement est explicite, un bouton par nœud.

Les photographies sont récupérées en lot, filtrées par les règles PERSONNES existantes avant signature privée ; aucune lecture individuelle systématique par nœud. Le sexe affiché est celui du référentiel réel, sinon présentation neutre. Les nœuds sans photo autorisée affichent des initiales, aucun avatar fictif. Aucune coordonnée personnelle ni date de naissance additionnelle transmise dans ce contrat.

R1 : racine d’identité visible mais relations protégées → nœud seul, `relations_accessibles:false`, aucune frontière, relation, association, compteur, chemin ou identifiant de tiers. La projection finale supprime également les anciennes métadonnées pour les routes historiques. Identité protégée → refus existant maintenu. ADMIN/PASTEUR et propriétaire conservent leurs exceptions existantes ; aucune extension de droits.

## Routes frontend

- `/tetiarana` : annuaire, cinq colonnes ; APIs PERSONNES et référentiels existantes, filtres et pagination locale sur la réponse complète autorisée, aucune statistique.
- `/tetiarana/personnes/:id?onglet=arbre|informations&retour=...` : espace commun, deux onglets, même personne. Le retour n’accepte que le chemin local `/tetiarana` et sa recherche. Panneaux montés conservés pour les changements d’onglet ; le graphe est initialisé à sa première visite.
- `/personnes` : alias de l’annuaire, recherche conservée. `/personnes/:id` et `/personnes/:id/arbre` : redirections compatibles vers les deux onglets canoniques. Les formulaires `/personnes/nouvelle` et `/:id/modifier`, Mon profil et foyer restent leurs parcours existants.
- `/tetiarana/:element` : entrée compatible vers la personne représentante ; sans représentante, message et classement existant, aucune filiation inventée.
- `/tetiarana/administration`, `/tetiarana/corrections`, `/tetiarana/gestion`, `/tetiarana/initialisation` et `/branches` restent compatibles et protégés. Les familles et l’ancienne interface par modes ne sont plus des entrées quotidiennes.

Sidebar : seule fusion personnes/arbre, libellé Tetiarana, icône généalogique existante ; autres menus/ordre/icônes/conditions conservés. Header inchangé. Les deux dépôts doivent rester coordonnés : le nouveau frontend nécessite le nouveau GET complet ; aucune paire de commits ou déploiement créée.

## Scénarios réels complémentaires préparés, non exécutés

Ne pas rejouer GEN-009B. Sur autorisation distincte du responsable et TEST confirmé, créer un nouveau lot `GEN010-<uuid>`, sans réactiver les sept comptes GEN-009B. Conserver les agrégats/empreintes historiques avant/après, les identifiants fictifs et les preuves. Pas de régularisation AUTO.

| Cas | Préparation isolée et résultat attendu |
|---|---|
| Graphe simultané | Personne, deux parents, grands-parents, enfants et petits-enfants ; mêmes identités dans un seul graphe, relations ascendantes/descendantes exactes |
| Unions multiples | Deux conjoints et enfants rattachés à leurs parents explicitement enregistrés ; aucun enfant attribué implicitement au second conjoint |
| Demi-fratrie | Un parent partagé, seconds parents différents/inconnus ; seulement les liens de parenté réellement renseignés, aucune union inventée |
| Chemins multiples | Ancêtre commun atteint par deux chemins ; un nœud canonique, tous les liens conservés, chemins contradictoires/historiques signalés, aucune mutation de données |
| Pagination | Plus de 20 voisins autorisés sur une frontière ; UUID/curseur, conservation des branches, refus d’une frontière extérieure, limites 40/240 et timeout explicites |
| R1 selon profil | MEMBRE, BUREAU, ADMIN/PASTEUR et propriétaire ; identité visible/relations cachées = nœud seul pour le lecteur soumis au masquage ; identité cachée = refus ; aucune fuite dans recherche, photo, liens, curseurs ou métadonnées |
| Photos privées | Deux propriétaires, photo MEMBRES et PRIVE ; URL signée seulement si autorisée, aucune URL publique, changement de préférence contrôlé |
| Compatibilité | Anciennes routes PERSONNES et familles, formulaires existants, corrections/historique et INSCRIPTION ; aucun pouvoir nouveau ni contournement PIN |

La recette visuelle finale doit examiner les trois maquettes, les longs noms, les cartes et lignes, le recentrage/plein écran, le mobile et FR/MG. Les tests géométriques locaux ne constituent pas une observation en navigateur. Voir le rapport GEN-010 pour les contrôles locaux réellement exécutés et leurs limites.
