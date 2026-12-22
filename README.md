# Douala Diorama Maps

Annuaire local interactif sous forme de **maquette 3D pastel** dédié aux quartiers de **Douala** (**Akwa** par défaut, avec sélecteur **Bonanjo** et **Bonapriso**).

Les commerces référencés ressortent en couleurs par catégorie avec des enseignes 3D flottantes (au survol, au zoom ou à la sélection), tandis que les bâtiments non référencés restent des blocs gris mats sans décoration.

## Mode Démo (par défaut) & Architecture

L'application fonctionne immédiatement en **mode démo local** à partir du fichier `src/data/doualaData.json` (incluant plusieurs immeubles multi-boutiques et des blocs gris neutres) afin de rester fluide sur des connexions moyennes.

- `src/services/mapsProvider.ts` : adaptateur entre la scène pré-packagée locale et Google Maps Platform (`@vis.gl/react-google-maps` + proxy serveur `/api/maps/places-search`).
- `src/services/geminiService.ts` : appels vers les routes serveur Express (`/api/gemini/*` et `/api/search/semantic`) utilisant `@google/genai` côté serveur uniquement.
- `src/scene/buildDiorama.ts` & `src/scene/textures.ts` : génération procédurale Three.js des bâtiments composites, enseignes 3D, routes, palmiers et ombres de contact.

## Variables d'environnement (`.env`)

Copiez `.env.example` vers `.env` et renseignez vos clés :

```env
# Gemini API (côté serveur uniquement)
GEMINI_API_KEY="votre_cle_gemini"

# Google Maps Platform (client)
VITE_GOOGLE_MAPS_API_KEY="votre_cle_maps_js"
VITE_GOOGLE_MAPS_MAP_ID="DEMO_MAP_ID"
VITE_GOOGLE_MAPS_MODE="diorama"
VITE_ENABLE_PHOTOREALISTIC_3D="false"

# Optionnel : clé serveur dédiée pour Places API (New)
GOOGLE_MAPS_SERVER_API_KEY=""
```

## Activer les API Google Cloud & Maîtriser les Quotas

1. **APIs à activer** dans votre projet Google Cloud :
   - *Maps JavaScript API* (et *Map Tiles API* si vous activez la 3D photoréaliste)
   - *Places API (New)*
   - *Routes API*
   - *Generative Language API* (Gemini)
2. **Restreindre vos clés API** :
   - Clé navigateur (`VITE_GOOGLE_MAPS_API_KEY`) : restriction par **référents HTTP** (vos domaines de dev/prod) et limitation stricte aux APIs nécessaires.
   - Clé serveur (`GEMINI_API_KEY`, `GOOGLE_MAPS_SERVER_API_KEY`) : jamais exposée dans le navigateur.
   - Guide officiel : https://docs.cloud.google.com/api-keys/docs/add-restrictions-api-keys
3. **Quotas & Alertes budgétaires** :
   - Dans *Google Cloud Console > Billing > Budgets & alerts*, créez des alertes à 50 %, 80 % et 100 % de votre budget mensuel.
   - Dans *APIs & Services > Enabled APIs > Quotas*, définissez un plafond quotidien par API (ex. requêtes Places Autocomplete & Routes).
4. **Conformité Google Maps Platform** :
   - Aucun scraping ni mise en cache persistante des tuiles ou contenus Google Maps n'est implémenté.
   - Seul l'identifiant `place_id` (autorisé) est conservé en cache local léger.

## Scripts

```bash
npm install
npm run dev      # Lance Express + Vite sur http://localhost:3000
npm run build    # Compile le front et le serveur
npm run start    # Démarre le serveur de production
```

## Nouveautés v2.0 — Extraction intégrale Voie A, mer & zones vertes, navigation libre

La carte passe à une **extraction intégrale OpenStreetMap** (Voie A, sans plafond par tuile) :

- **13 917 empreintes de bâtiments** (contre 2 559 avant), formes fidèles (Douglas-Peucker ε 0.45) ;
- **1 370 routes** toutes classes (dont voies piétonnes fines) avec courbes réelles, **1 767 nœuds** topologiques snappés ;
- **Le fleuve Wouri** (multipolygone clippé exactement à la bbox, îles exclues) et **37 zones vertes** (parcs, pelouses, terrains, cimetières, mangrove) couvrant précisément toute la surface de la carte ;
- **5 % des bâtiments sont « spécifiques »** (696 emplacements réclamables) : colorés par catégorie, survolables, cliquables → **flux de réclamation** (Gratuit / Boost 3D) avec coordonnées réelles WGS84. Le reste reste en blocs gris sobres ;
- Géométrie **verrouillée** par hash FNV-1a (`fnv1a_f8fdc0ca`).

### Navigation 3D libre

- **Curseur** : mode **Orbite** par défaut — glisser fait pivoter la vue à **360°**, molette = zoom, clic droit = déplacer ;
- **Clavier** : **ZQSD / WASD / flèches** avancent de point en point avec une vitesse **adaptée au niveau de zoom** (rapide en vue haute, précis au ras des rues), **+/-** zoom clavier ;
- Clic sur un bâtiment coloré : enseigne flottante, anneau doré de sélection et **ouverture directe de l'offre de réclamation**.

### Régénérer la carte (Voie A)

`scripts/fetchDoualaOsm.ts` (complément par tuiles) puis `bunx tsx scripts/finalizeIr.ts` qui recalcule le hash de géométrie canonique et verrouille l'IR.

## Nouveautés v1.0 — Carte unifiée & Pipeline IR v2

La vue par défaut (**Tout Douala**) regroupe **Akwa**, **Bonanjo** et **Bonapriso** dans un même repère **EPSG:3857** pré-packagé (`src/data/doualaIrV2.json`, © OpenStreetMap contributors, ODbL) avec **286 routes courbes**, **269 nœuds topologiques**, **4 parcs** et **339 empreintes de bâtiments**.

Le studio interactif **Pipeline IR v2** (barre inférieure) implémente une séparation stricte en 3 couches :

1. **Géométrie déterministe** (`src/pipeline/irConverter.ts` & `src/pipeline/cvVectorizer.ts`) :
   - **Voie A (recommandée)** : extraction vectorielle OpenStreetMap / Overpass via `/api/pipeline/overpass`, projection Mercator, simplification Douglas-Peucker et snap des nœuds.
   - **Voie B (fallback local)** : vectorisation déterministe d'une capture PNG importée par l'utilisateur (segmentation couleur, fermeture morphologique, squelettisation Zhang-Suen, extraction de contours et calcul **IoU** par calque).
2. **Passe sémantique IA Gemini verrouillée** (`/api/pipeline/semantic-enrich`) : enrichit uniquement classes routières, niveaux (`layer`), labels et scores de confiance sans jamais modifier `points`, `nodes` ni `geo_bounds`.
3. **Verrou de géométrie & rendu interchangeable** (`src/scene/buildIrDiorama.ts`) : un hash `FNV-1a` garantit que les styles (**Pastel**, **Éditorial**, **Plan**) changent sans altérer la géométrie validée.

