# Sept améliorations issues de l'étude du projet final

> **Statut : les 7 améliorations sont IMPLÉMENTÉES** (session du 22/12/2026,
> commits 6b99658 → 8ba6d7b, tous poussés). Vérification : 28/28 tests
> d'API + 7/7 parcours navigateur (`npm run test:ui`). Le détail figure dans
> le rapport final livré avec la session.

> Ces propositions découlent exclusivement de l'examen de l'état réellement
> livré (P1 + P2, 20 commits) : chaque constat ci-dessous a été vérifié dans
> le code ou révélé par les tests de bout en bout. Aucune ne figurait dans
> la feuille de route initiale sous cette forme.

---

## 1. Brancher l'UI des favoris (écart P1 constaté)

**Constat.** L'API `/api/v1/me/favorites` est livrée, testée (2 tests verts)
et rapporte même de l'XP (+2), mais aucun composant ne l'appelle :
`grep -rn favorites src/components/` ne retourne rien. Le citoyen ne peut
donc pas matérialiser ses favoris.

**Amélioration.** Bouton cœur dans `PlaceDrawer` (et `BuildingDrawer`),
section « Mes favoris » dans le `BottomDock` avec recentrage caméra sur
l'empreinte, filtre dédié dans la barre de recherche. Effet de levier :
c'est aussi le socle des notifications « votre lieu favori a un nouvel avis »
de la P4.

## 2. Collecter les 4 aspects des avis dans le formulaire

**Constat.** Le serveur agrège `accueil`, `qualité`, `prix`, `rapidité`
(moyennes par aspect, distribution) et la table `reviews` les stocke — mais
le formulaire de `ReviewsSection` ne collecte que la note globale :
`rating_detail` n'apparaît jamais côté client. La moitié de l'évolution 6
(la note par aspect) est thus invisible pour l'utilisateur.

**Amélioration.** Sélecteur d'étoiles par aspect (repliable) dans le
formulaire, badge « points forts » en tête de vitrine, et pondération de la
note par la réputation de l'auteur (le champ `reputation` existe déjà en
base, non exploité).

## 3. Découper l'IR par quartier et servir en LOD

**Constat.** L'import dynamique a sorti l'IR (2,99 Mo, 664 Ko gzip) du
bundle initial, mais il reste un chunk monolithique : même un visiteur qui
ne regarde qu'Akwa télécharge les 13 917 bâtiments des trois quartiers.
`buildIrDiorama` instancie tout le parc d'un coup.

**Amélioration.** Découpe géographique de l'IR en 3 bundles (Akwa, Bonanjo,
Bonapriso) + noyau routes/fleuve commun, et niveaux de détail adaptatifs
(empreintes simplifiées au-delà d'un seuil de zoom). Objectif mesurable :
premier affichage interactif < 3 s en 3G (critère non atteint aujourd'hui
avec 664 Ko gzip de données seules).

## 4. File d'attente hors-ligne pour les actions citoyennes

**Constat.** Le service worker rend la ville consultable hors-ligne
(validé au navigateur), mais toute action (avis, favori) lancée hors
connexion échoue silencieusement : il n'y a ni `Background Sync` ni file
locale. La promesse « actions mises en file et synchronisées » de
l'évolution 15 n'est tenue qu'à moitié.

**Amélioration.** Enregistrer un `sync` event dans le SW, file IndexedDB
des actions en attente dans `authService`/`claimsService` (wrapper
`queueableFetch`), rejeu à la reconnexion avec résolution des 409
(bâtiment réclamé entre-temps) et notification de résultat.

## 5. Durcir le transport : trust proxy, CSP et webhook signé

**Constat.** Le rate limiter lit `X-Forwarded-For` brut — falsifiable tant
que `app.set('trust proxy', …)` n'est pas configuré (absent de `server.ts`,
vérifié). Aucun en-tête de sécurité (CSP, HSTS, X-Content-Type-Options).
Et la confirmation de paiement est un simple `POST` utilisateur : en
production, un marchand pourrait activer sa vitrine sans payer.

**Amélioration.** `trust proxy` borné à l'IP du reverse-proxy, helmet avec
CSP adaptée à Three.js/Google Fonts, et pour le paiement : webhook
agrégateur avec signature HMAC vérifiée + clé d'idempotence — la machine à
états (`pending_payment → active`) est déjà prête à recevoir ce branchement.

## 6. Tests navigateur automatisés sur les parcours critiques

**Constat.** Trois défauts n'ont été détectés que par test manuel au
navigateur : le routeur `/api/v1` jamais monté dans `server.ts`, le catalogue
`/claims/packs` derrière le garde de session, et le format d'identifiant
`b_299546526` rejeté par le regex serveur. Les 20 tests d'API n'auraient
attrapé aucun des trois.

**Amélioration.** Suite Playwright (ou agent-browser en CI) sur 4 parcours :
connexion OTP, publication d'avis, tunnel de revendication jusqu'au
paiement, et vérification du SW (chargement hors-ligne). À brancher sur le
même `npm test` avec un serveur éphémère et une base temporaire.

## 7. Exploiter l'audit et exposer l'observabilité

**Constat.** La table `audit_log` s'est remplie pendant toute la session
(`auth.login`, `claim.payment_confirmed`, `user.xp`, …) mais rien ne la lit :
aucun écran d'administration, aucune métrique agrégée. `/api/v1/health`
vérifie le nombre de tables mais jamais une écriture réelle, et aucun
compteur de latence n'existe.

**Amélioration.** (a) health-check actif (`INSERT`/`DELETE` d'une ligne
sonde) ; (b) endpoint `/api/v1/admin/metrics` protégé par rôle : inscriptions
par jour, tunnels de paiement abandonnés (pending > 24 h), XP distribués,
top quartiers ; (c) purge/archivage de l'audit au-delà de 90 jours — sans
cela, la table grossit indéfiniment.

---

### Priorisation suggérée

| # | Amélioration | Effort | Impact | Quand |
|---|--------------|--------|--------|-------|
| 1 | Favoris UI | S | Attachement immédiat | P2.1 |
| 5 | Durcissement transport/paiement | M | Conditionne la mise en production réelle | avant P2 live |
| 6 | Tests navigateur | M | Sécure les 3 bugs déjà rencontrés | P2.1 |
| 2 | Aspects des avis | S | Achève l'évolution 6 | P2.1 |
| 3 | IR par quartier + LOD | L | Performance 3G, critère feuille de route | P2.2 |
| 4 | File hors-ligne | M | Promesse PWA complète | P2.2 |
| 7 | Observabilité | M | Pilotage & conformité | P2.2 |
