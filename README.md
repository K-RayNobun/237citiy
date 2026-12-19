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
