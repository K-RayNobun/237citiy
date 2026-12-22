# Conception P1 — Fondations de Douala Diorama Maps

> Phase P1 de la feuille de route stratégique (v1.0, décembre 2026).
> Périmètre : évolutions 14 (backend persistant), 4 (comptes citoyens),
> 15 (PWA & performance). Document de conception — précède le plan et
> l'implémentation.

---

## 1. Objectifs et non-objectifs

### Objectifs

1. **Persistance** (év. 14) : sortir tout état modifiable du client. Une base
   SQLite devient la source de vérité unique (comptes, sessions, revendications,
   avis, événements), servie par une API REST versionnée `/api/v1`.
2. **Identité** (év. 4) : inscription par numéro de téléphone + code à usage
   unique (OTP), session persistante par cookie HttpOnly signé, profil public
   citoyen (niveau, XP, badges), comptes marchands distincts.
3. **Accessibilité réelle** (év. 15) : PWA installable, fonctionnement
   hors-ligne du quartier chargé, découpage du code pour réduire le premier
   chargement.

### Non-objectifs (explicitement reportés)

- Paiement Mobile Money réel (P2 — l'agrégateur Campay/MTN exige un compte
  marchand ; P1 prépare le schéma `claims` et le state-machine de paiement).
- WebSocket temps réel (P3 — le schéma et le routeur sont prêts à l'accueillir).
- PostgreSQL : la feuille de route prévoit la migration « lorsque le volume le
  justifiera ». Le schéma est conçu pour rester portable (types SQL simples,
  pas de dialecte SQLite spécifique, IDs entiers auto-incrémentés).

### Critères de validation (Definition of Done)

| # | Critère | Mesure |
|---|---------|--------|
| 1 | Un utilisateur peut s'inscrire, se connecter, être reconnu au rechargement | test API automatisé |
| 2 | Aucune donnée de compte ne vit dans `localStorage` | revue de code |
| 3 | L'app est installable (manifest valide, icônes, SW) | Lighthouse PWA |
| 4 | La scène fonctionne hors-ligne après premier chargement | test manuel SW |
| 5 | Le bundle initial ne contient plus le JSON 3 Mo de l'IR | `vite build` (chunk split) |
| 6 | `npm run lint` (tsc --noEmit) passe | CI |
| 7 | Tests API vert au vert | `npm run test:api` |

---

## 2. Architecture cible

```
┌────────────────────────────────────────────────────────────────┐
│ Navigateur (React 19 + Three.js)                               │
│                                                                │
│  App.tsx ──► useSession() ──► /api/v1/me (cookie HttpOnly)     │
│     │                                                          │
│     ├── DioramaCanvas (bundle initial, eager)                  │
│     ├── GoogleMapsView (React.lazy — chunk séparé)             │
│     ├── MerchantModal / PipelineModal / VibeModal (lazy)       │
│     └── IR v2 JSON 3 Mo ──► import dynamique (chunk séparé)    │
│                                                                │
│  Service Worker (prod) : app-shell + assets + IR hors-ligne    │
└──────────────────────────┬─────────────────────────────────────┘
                           │ HTTPS, cookies SameSite=Lax
┌──────────────────────────▼─────────────────────────────────────┐
│ Express (server.ts)                                            │
│                                                                │
│  /api/*        (existants : gemini, search, maps, pipeline)    │
│  /api/v1/*     (NOUVEAU routeur versionné)                     │
│    ├─ /health          GET    état + version DB                │
│    ├─ /auth/otp/request POST   demande de code SMS (mock/dev)  │
│    ├─ /auth/otp/verify  POST   vérification + session          │
│    ├─ /auth/logout      POST   révocation                      │
│    ├─ /me               GET    profil citoyen complet          │
│    ├─ /me/export        GET    export RGPD (JSON)              │
│    ├─ /me               DELETE suppression de compte           │
│    ├─ /me/favorites/*   GET/POST/DELETE favoris                │
│    └─ /places/:id/reviews… (réservé P2)                        │
│                                                                │
│  Middleware : cookieSession → requireAuth → rateLimit          │
└──────────────────────────┬─────────────────────────────────────┘
                           │ better-sqlite3 (synchrone, WAL)
┌──────────────────────────▼─────────────────────────────────────┐
│ SQLite (var/ddm.sqlite)                                        │
│  users · sessions · otp_codes · favorites · claims · reviews · │
│  events · quests · quest_progress · audit_log                  │
│  (tables P2/P3 créées dès P1 — migrations progressives)        │
└────────────────────────────────────────────────────────────────┘
```

### 2.1 Choix techniques et justifications

| Décision | Choix | Alternative écartée | Pourquoi |
|----------|-------|---------------------|----------|
| Base de données | **SQLite + better-sqlite3** | Prisma + PostgreSQL | Zéro configuration, un seul fichier à sauvegarder, synchrone (pas de pool async sous Express), 13 917 bâtiments et des dizaines de milliers de lignes restent très en dessous des limites SQLite. `DATABASE_URL` accepte le schéma `file:` déjà présent dans l'environnement. |
| Migrations | **Table `_migrations` + scripts SQL versionnés** | ORM lourd | Le schéma est encore petit ; chaque migration est un fichier SQL idempotent appliqué au démarrage. |
| Authentification | **OTP SMS 6 chiffres + session opaque** | JWT stateless | Une session révocable côté serveur est exigée par la feuille de route (« jetons signés ») ; l'opaque token SHA-256 en base + cookie HttpOnly est plus simple à révoquer qu'un JWT et ne fuit aucune donnée. |
| Envoi SMS | **Interface `SmsSender`** (mock par défaut, Twilio prêt) | Branchement direct | P1 n'a pas de compte SMS ; le mock journalise le code et, en mode dev uniquement, le renvoie dans la réponse pour permettre la démo. Le provider réel se branche en implémentant une interface. |
| Versionnement API | **Routeur monté sur `/api/v1`** | Routes plates | Les endpoints existants (`/api/gemini/...`) restent intouchés ; toute nouvelle surface est versionnée dès le premier jour. |
| PWA | **SW écrit à la main (`public/sw.js`)** | vite-plugin-pwa | Contrôle exact des stratégies (app-shell précache, stale-while-revalidate des assets hashés, network-first des navigations) sans dépendance supplémentaire. |
| Tests | **`node:test` + tsx** (déjà présents) | vitest | Aucune nouvelle dépendance ; les tests API bootent le serveur sur un port éphémère avec une base SQLite temporaire. |

### 2.2 Chemin de la base

`DATABASE_URL` est lue si elle commence par `file:` (convention déjà utilisée
par l'environnement). Sinon, défaut `var/ddm.sqlite` relatif au répertoire du
serveur. Le répertoire est créé automatiquement et le fichier est gitignoré.

---

## 3. Évolution 14 — Backend persistant

### 3.1 Schéma de données (v1)

```sql
-- Application
CREATE TABLE _migrations (id INTEGER PRIMARY KEY, name TEXT UNIQUE, applied_at TEXT);

-- Évolution 4
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  phone TEXT UNIQUE NOT NULL,            -- E.164, ex. +2376XXXXXXXX
  role TEXT NOT NULL DEFAULT 'citizen',  -- citizen | merchant | admin
  display_name TEXT,
  level INTEGER NOT NULL DEFAULT 1,
  xp INTEGER NOT NULL DEFAULT 0,
  reputation INTEGER NOT NULL DEFAULT 0,
  adopted_districts TEXT NOT NULL DEFAULT '[]',  -- JSON ["akwa",...]
  badges TEXT NOT NULL DEFAULT '[]',             -- JSON ["early_adopter",...]
  created_at TEXT NOT NULL,
  last_login_at TEXT,
  deleted_at TEXT                           -- soft delete (RGPD)
);

CREATE TABLE sessions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT UNIQUE NOT NULL,         -- sha256(token + secret)
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE otp_codes (
  id INTEGER PRIMARY KEY,
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,                 -- sha256(code + secret)
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,                -- +5 min
  consumed_at TEXT
);

CREATE TABLE favorites (
  user_id INTEGER NOT NULL REFERENCES users(id),
  osm_id TEXT NOT NULL,                    -- ancre overlay (way id OSM)
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, osm_id)
);

-- Réservé P2 (créé dès P1 pour figer la volumétrie)
CREATE TABLE claims (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  osm_id TEXT NOT NULL UNIQUE,             -- un bâtiment = une revendication
  pack TEXT NOT NULL,                      -- trial | standard | premium
  status TEXT NOT NULL,                    -- pending_payment | active | suspended | cancelled
  monthly_xaf INTEGER,
  payment_ref TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE reviews (
  id INTEGER PRIMARY KEY,
  osm_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  rating_overall INTEGER NOT NULL,         -- 1..5
  rating_detail TEXT NOT NULL DEFAULT '{}',-- JSON {accueil,qualite,prix,rapidite}
  comment TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (osm_id, user_id)
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  user_id INTEGER,
  action TEXT NOT NULL,                    -- auth.otp_request, auth.login, ...
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
```

Les tables P3 (`events`, `quests`, `quest_progress`) suivront le même pattern
lors de leur mise en œuvre ; elles ne sont pas créées en P1 pour ne pas figer
un schéma encore susceptible d'évoluer pendant la conception du jeu.

Justifications :
- **`osm_id` comme clé métier** des lieux : c'est déjà l'ancre stable de la
  couche overlay (types/overlay.ts), garantie unique par OSM.
- **Soft delete** des users : l'historique des avis/revendications reste
  cohérent ; l'export + purge des données personnelles se fait à la
  suppression (le numéro de téléphone est écrasé).
- **OTP hashés** : une fuite de la base ne permet pas de rejouer les codes.

### 3.2 Sessions

- À la vérification réussie de l'OTP : `token = base64url(32 octets aléatoires)`,
  stocké **hashé** (SHA-256 + `SESSION_SECRET`) ; le cookie `ddm_session`
  est `HttpOnly; SameSite=Lax; Path=/; Max-Age=30j` (+ `Secure` si l'app
  est servie en HTTPS).
- Middleware `attachUser` : sur chaque requête, résout le cookie → session
  valide (non expirée, non révoquée) → `req.user`. Glissement d'expiration
  (30 j) à chaque requête authentifiée réussie.
- `POST /api/v1/auth/logout` révoque la session courante.
- Nettoyage opportuniste : sessions expirées > 90 j et OTP > 24 h purgés au
  démarrage puis toutes les heures.

### 3.3 Taux de requêtes (rate limiting)

Compteur en mémoire par IP+route (suffisant mono-instance) :
- `auth/otp/request` : 5/heure/IP et 3/10 min/téléphone, renvoi interdit < 60 s.
- `auth/otp/verify` : 10 essais/15 min/téléphone (code à 3 essais, puis invalidé).
- Autres routes v1 : 120/min/IP.

---

## 4. Évolution 4 — Comptes citoyens

### 4.1 Flux d'inscription/connexion (inscription = connexion, sans mot de passe)

```
POST /api/v1/auth/otp/request  { phone: "6XX XX XX XX" }
  └─ normalisation E.164 (+237…), création OTP (6 chiffres, expiry 5 min,
     hash SHA-256 + secret), envoi via SmsSender (mock: console + devEcho)
  ← 200 { expires_in: 300, resend_after: 60, dev_code? }   (dev_code en dev seulement)

POST /api/v1/auth/otp/verify   { phone, code }
  ├─ code invalide → 401 { attempts_left }
  ├─ code expiré     → 410
  └─ code valide → upsert user (première fois: badge "early_adopter",
     level 1), création session, cookie HttpOnly
  ← 200 { user: { id, phone_masked, display_name, role, level, xp, badges } }
```

Règles métier :
- Masquage du numéro dans le profil public : `+237 6•• ••• X34`.
- **XP & niveaux** : level = ⌊√(xp/50)⌋+1 ; XP gagnée par action future
  (favori +2, avis +10, contribution acceptée +25) — P1 pose le moteur
  (`awardXp()` + audit_log), les gains arrivent avec P2/P3.
- **Marchands** : un citoyen devient marchand en effectuant sa première
  revendication validée (P2) ; le rôle bascule côté serveur, le profil
  marchand est le même objet `users` avec `role='merchant'`.
- **Export RGPD** : `GET /api/v1/me/export` renvoie l'utilisateur + favoris
  + (plus tard) avis/quêtes en un seul JSON.
- **Suppression** : `DELETE /api/v1/me` → soft delete immédiat, purge des
  champs personnels, révocation de toutes les sessions.

### 4.2 Interface client

- `useSession()` : hook React minimaliste — `GET /api/v1/me`
  au montage, expose `{ user, loading, login(phone), verify(code), logout() }`.
- `AuthModal` : écran 1 numéro de téléphone (indicatif +237 fixé), écran 2
  code à 6 chiffres avec compte à rebours et renvoi ; affiche `dev_code`
  en mode démo pour faciliter les tests.
- `TopBar` : bouton « Se connecter » → remplacé par la pastille profil
  (initiales, niveau, menu : export, déconnexion).
- Aucune donnée personnelle en `localStorage` : seul le cookie HttpOnly.

---

## 5. Évolution 15 — PWA, performance, hors-ligne

### 5.1 Manifest & installation

- `public/manifest.webmanifest` : nom, couleurs pastel de la marque
  (`#E6F0F6` / `#3E6B8C`), icônes 192/512 (masquables), `start_url "/"`,
  `display standalone`, `lang fr`, catégorie `travel`.
- Icônes générées (bloc-villes pastel sur fond arrondi), livrées en 192, 512
  et `apple-touch-icon`.

### 5.2 Service worker — stratégies par type de requête

| Requête | Stratégie | Justification |
|---------|-----------|---------------|
| Navigation (`navigate`) | **Network-first**, fallback cache `'/'` | Toujours frais si en ligne ; hors-ligne → app-shell |
| Assets hashés (`/assets/*.js|css`) | **Cache-first** | Immuables par construction |
| `src/data/*.json` (IR 3 Mo, overlay) | **Stale-while-revalidate** | Le quartier reste consultable hors-ligne, se rafraîchit en tâche de fond |
| `/api/*` | **Network uniquement** | Jamais de données personnelles en cache SW |
| Google Fonts | **Cache-first** (1 jour) | Police stable |

Enregistrement dans `main.tsx` uniquement en production
(`import.meta.env.PROD`), `skipWaiting` limité pour ne pas couper une session
3D en cours ; caches versionnés `ddm-v1-…` pour pouvoir invalider proprement.

### 5.3 Performance — découpage du bundle

Mesures actuelles : `doualaIrV2.json` ≈ **2,99 Mo** importé statiquement par
`mapsProvider.ts` (parse JS bloquant), `@vis.gl/react-google-maps` dans le
chunk principal alors que la vue Google est un mode secondaire.

Plan :
1. `mapsProvider` : l'IR v2 et l'overlay passent en **import dynamique**
   (`await import('../data/...json')`) derrière un cache de promesse —
   chargement en parallèle du boot, chunk séparé, plus de JSON dans le JS
   initial.
2. `GoogleMapsView`, `MerchantModal`, `VibeModal`, `PipelineModal` →
   `React.lazy` + `Suspense` (fallback squelette pastel).
3. Budget cible : JS initial (gzip) −40 % ; premier rendu interactif de la
   scène < 3 s sur Android modeste en 3G (objectif feuille de route, mesuré
   au rapport).

Le LOD bâtiment et le chargement par quartier (découpage géographique de
l'IR) sont documentés comme chantier suivant — ils touchent `buildIrDiorama`
(1 336 lignes) et méritent une passe dédiée avec QA IoU.

---

## 6. Plan d'implémentation (≈ 20 commits)

| # | Commit (préfixe) | Contenu | Év. |
|---|------------------|---------|-----|
| 1 | `docs(conception)` | Ce document | — |
| 2 | `feat(db)` | better-sqlite3, module `db/` (connexion, migrations v1, schéma complet) | 14 |
| 3 | `feat(api)` | Socle routeur `/api/v1` : health, gestion erreurs, rate limiter, audit | 14 |
| 4 | `feat(auth)` | OTP request/verify : service SMS mock, hash, tentatives, expiry | 4 |
| 5 | `feat(auth)` | Sessions : création/révocation, cookie HttpOnly, middleware `attachUser` | 4 |
| 6 | `feat(api)` | `GET /me`, `GET /me/export`, `DELETE /me`, moteur XP/badges `awardXp()` | 4 |
| 7 | `feat(api)` | Favoris `GET/POST/DELETE /me/favorites` | 4 |
| 8 | `test(api)` | Suite `node:test` : OTP, session, profil, favoris, RGPD, rate-limit | 14/4 |
| 9 | `feat(ui)` | `useSession` + `AuthModal` (2 écrans, dev_code, renvoi) | 4 |
| 10 | `feat(ui)` | Intégration TopBar (pastille profil, menu export/déconnexion) | 4 |
| 11 | `perf(bundle)` | IR v2 + overlay en import dynamique (chunk séparé) | 15 |
| 12 | `perf(bundle)` | `React.lazy` sur GoogleMapsView + modales secondaires | 15 |
| 13 | `feat(pwa)` | Manifest + icônes 192/512/masquables + meta HTML | 15 |
| 14 | `feat(pwa)` | Service worker `sw.js` (stratégies §5.2) + enregistrement prod | 15 |
| 15 | `chore` | README P1 : variables d'env, lancement, tests, DoD cochée | — |
| 16 | `feat(claims)` (P2) | Table/API revendications + state-machine paiement mock | 8 |
| 17 | `feat(ui-claims)` (P2) | Tunnel 4 étapes dans MerchantModal (identité→bâtiment→pack→paiement) | 8 |
| 18 | `feat(reviews)` (P2) | API avis + synthèse par lieu + UI dans PlaceDrawer | 6/9 |
| 19 | `feat(dashboard)` (P2) | Stats marchand + vue tableau de bord | 9 |
| 20 | `docs(rapport)` | 7 améliorations issues de l'état final + bilan | — |

Les commits 16-19 (P2) ne sont entamés qu'après validation complète de P1
(build + tests + revue), conformément à la feuille de route.

---

## 7. Risques et mitigations

| Risque | Impact | Mitigation |
|--------|--------|------------|
| `better-sqlite3` natif ne passe pas le bundling esbuild | Blocage serveur | `--packages=external` déjà en place ; testé au commit 2 avant d'aller plus loin |
| Cookie `Secure` casse la démo en HTTP local | Impossible de se connecter en dev | `Secure` ajouté seulement si `APP_URL` est https |
| SW met en cache une version cassée | Utilisateurs bloqués | Cache versionné `ddm-v1-…`, network-first sur les navigations, purge des anciens caches à l'activation |
| JSON 3 Mo en double en mémoire (chunk + import) | Mémoire client | Un seul point d'entrée `loadIr()` avec cache de promesse ; l'ancien import statique supprimé |
| OTP mock exposé en prod | Sécurité | `dev_code` renvoyé uniquement si `NODE_ENV !== 'production'` ET `SMS_PROVIDER=mock` explicite |
| Soft delete insuffisant au regard de la vie privée | Conformité | Purge du téléphone/`display_name` à la suppression + journal d'audit ; export fourni avant |

---

## 8. Portée exacte livrée par ce document

Ce document fige les décisions d'architecture avant toute ligne de code. Toute
déviation découverte pendant l'implémentation sera notée dans le bilan final
(commit 20) avec sa justification.
