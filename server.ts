import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { cosineSimilarity } from './src/utils/filters';
import { convertOsmToIrV2 } from './src/pipeline/irConverter';
import { createApiV1Router } from './server/routes/v1';
import { getDb, migrate, pruneExpired } from './server/db';
import { securityHeaders, requireWebhookSecretInProduction } from './server/security';
import type { BuildingRecord, DoualaDataset, GroundingSource } from './src/types/diorama';
import type { RawOsmResponse } from './src/types/irV2';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Load packaged local dataset (never cached Google Maps data).
const dataPath = path.resolve(process.cwd(), 'src/data/doualaData.json');
const doualaDataset = JSON.parse(fs.readFileSync(dataPath, 'utf-8')) as DoualaDataset;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function handleGeminiError(res: Response, err: unknown, fallbackMessage: string) {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return res.status(403).json({
      error: 'Clé Gemini invalide ou non autorisée. Vérifiez Settings > Secrets.',
    });
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return res.status(429).json({
      error: 'Quota Gemini temporairement atteint. Réessayez dans un instant.',
    });
  }
  console.error('[Gemini API error]', msg);
  return res.status(500).json({ error: fallbackMessage });
}

// In-memory embedding cache for local catalog entries only.
interface CachedVenueEmbedding {
  buildingId: string;
  shopId: string;
  districtId: string;
  text: string;
  vector: number[];
}
let venueEmbeddingCache: CachedVenueEmbedding[] | null = null;
let embeddingPromise: Promise<CachedVenueEmbedding[]> | null = null;

async function ensureVenueEmbeddings(ai: GoogleGenAI): Promise<CachedVenueEmbedding[]> {
  if (venueEmbeddingCache) return venueEmbeddingCache;
  if (embeddingPromise) return embeddingPromise;

  const entries: Array<{ buildingId: string; shopId: string; districtId: string; text: string }> = [];
  for (const b of doualaDataset.buildings as BuildingRecord[]) {
    if (b.kind === 'gray') continue;
    for (const s of b.shops) {
      const text = [
        `${s.name} (${s.category})`,
        `Bâtiment: ${b.name}, ${b.address}, quartier ${b.districtId}.`,
        s.summary,
        `Catalogue: ${s.catalog.map((c) => `${c.name} ${c.note ?? ''}`).join(', ')}.`,
        s.promo ? `Promo: ${s.promo.title} (${s.promo.discountLabel}).` : '',
      ]
        .filter(Boolean)
        .join(' ');
      entries.push({
        buildingId: b.id,
        shopId: s.id,
        districtId: b.districtId,
        text,
      });
    }
  }

  embeddingPromise = (async () => {
    const result = await ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: entries.map((e) => e.text),
    });

    const vectors = result.embeddings ?? [];
    const built: CachedVenueEmbedding[] = [];
    for (let i = 0; i < entries.length; i++) {
      const values = vectors[i]?.values;
      if (Array.isArray(values) && values.length > 0) {
        built.push({ ...entries[i], vector: values });
      }
    }
    venueEmbeddingCache = built;
    return built;
  })();

  try {
    return await embeddingPromise;
  } finally {
    embeddingPromise = null;
  }
}

const ShowcaseSchema = z.object({
  shopName: z.string().min(1).max(120),
  category: z.string().min(1).max(60),
  summary: z.string().max(500).default(''),
  catalogItems: z.array(z.string().max(120)).max(12).default([]),
  buildingName: z.string().min(1).max(120),
  districtName: z.string().min(1).max(80),
});

const VibeSchema = z.object({
  districtName: z.string().min(1).max(80),
  districtDescription: z.string().max(500).default(''),
  venues: z
    .array(
      z.object({
        name: z.string(),
        category: z.string(),
        crowdLevel: z.string(),
        hasPromo: z.boolean(),
        summary: z.string(),
      })
    )
    .max(40),
});

const GroundingSchema = z.object({
  districtName: z.string().min(1).max(80),
  topic: z.string().min(2).max(200),
});

const SemanticSearchSchema = z.object({
  query: z.string().min(2).max(200),
  districtId: z.string().min(1).max(40),
});

const PlacesSearchSchema = z.object({
  query: z.string().min(2).max(160),
  lat: z.number().finite(),
  lng: z.number().finite(),
});

const OverpassPipelineSchema = z.object({
  mapId: z.string().min(1).max(60).default('custom_extract'),
  name: z.string().min(1).max(100).default('Extrait Douala'),
  bounds: z.object({
    min_lon: z.number().finite().min(9.5).max(9.95),
    min_lat: z.number().finite().min(3.85).max(4.2),
    max_lon: z.number().finite().min(9.5).max(9.95),
    max_lat: z.number().finite().min(3.85).max(4.2),
  }),
  simplifyEpsilon: z.number().min(0.2).max(12).default(1.4),
  snapRadius: z.number().min(1).max(20).default(5.0),
  includeBuildings: z.boolean().default(true),
});

const SemanticEnrichSchema = z.object({
  mapName: z.string().min(1).max(120),
  method: z.enum(['vector_registration', 'cv_skeletonization']),
  imageBase64: z.string().max(4_000_000).optional(),
  imageMimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']).optional(),
  features: z
    .array(
      z.object({
        id: z.string().min(1).max(60),
        target: z.enum(['road', 'park', 'water', 'landmark']),
        currentClass: z.string().max(40).optional(),
        currentLabel: z.string().max(120).nullable().optional(),
        layer: z.number().int().min(-1).max(1).optional(),
        confidence: z.number().min(0).max(1),
        approxCenter: z.tuple([z.number(), z.number()]),
        vertexCount: z.number().int().min(1).max(10000),
      })
    )
    .min(1)
    .max(60),
});

async function startServer() {
  // Évolution 14 — persistance SQLite : migrations au démarrage puis purge
  // opportuniste toutes les heures.
  migrate(getDb());
  const pruneTimer = setInterval(() => pruneExpired(getDb()), 3600_000);
  pruneTimer.unref?.();

  const app = express();

  // Amélioration 5 — trust proxy borné : TRUST_PROXY (nb de sauts, IP ou
  // CIDR du reverse-proxy). Sans cette config, Express ignore
  // X-Forwarded-For et req.ip est l'adresse socket réelle : le rate
  // limiter ne peut plus être spoofé par un en-tête forgé.
  app.set('trust proxy', process.env.TRUST_PROXY ?? false);

  // En-têtes de sécurité (CSP, nosniff, HSTS…) — amélioration 5.
  app.use(securityHeaders());

  // Corps brut conservé pour la vérification HMAC des webhooks paiement.
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  // Amélioration 5 — refus de démarrer en production sans secret webhook.
  requireWebhookSecretInProduction();

  // API versionnée — Évolution 14 (comptes, sessions, favoris…)
  app.use('/api/v1', createApiV1Router());

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(getGeminiClient()),
      placesServerConfigured: Boolean(
        (process.env.GOOGLE_MAPS_SERVER_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY)?.trim()
      ),
    });
  });

  // 1) Gemini Interactions API: catchy storefront copy & promo idea
  app.post('/api/gemini/showcase', async (req: Request, res: Response) => {
    const parsed = ShowcaseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Paramètres invalides pour la vitrine.' });
    }
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Clé GEMINI_API_KEY manquante côté serveur. Configurez Settings > Secrets.',
      });
    }

    const { shopName, category, summary, catalogItems, buildingName, districtName } = parsed.data;
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          "Tu es un rédacteur commercial chaleureux basé à Douala. Écris en français naturel, concis et sans superlatifs exagérés ni invention de faits non fournis. Réponds uniquement avec le JSON demandé.",
        input: [
          `Commerce : ${shopName} (${category})`,
          `Lieu : ${buildingName}, quartier ${districtName}, Douala`,
          `Description existante : ${summary}`,
          `Produits / services : ${catalogItems.join(', ') || 'non précisé'}`,
          'Propose : une accroche vitrine (max 140 caractères), une idée de promo réaliste (max 130 caractères), et un code promo court en majuscules.',
        ].join('\n'),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              tagline: { type: 'string' },
              promoIdea: { type: 'string' },
              promoCodeSuggestion: { type: 'string' },
            },
            required: ['tagline', 'promoIdea', 'promoCodeSuggestion'],
          },
        },
        generation_config: { thinking_level: 'low' },
      });

      const raw = interaction.output_text?.trim() || '{}';
      const json = JSON.parse(raw) as {
        tagline?: string;
        promoIdea?: string;
        promoCodeSuggestion?: string;
      };
      return res.json({
        tagline: json.tagline ?? '',
        promoIdea: json.promoIdea ?? '',
        promoCodeSuggestion: json.promoCodeSuggestion ?? '',
      });
    } catch (err) {
      return handleGeminiError(res, err, 'Erreur lors de la génération de la vitrine.');
    }
  });

  // 2) Gemini Interactions API: District vibe summary grounded strictly on provided venue records
  app.post('/api/gemini/vibe', async (req: Request, res: Response) => {
    const parsed = VibeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Paramètres invalides pour le résumé de quartier.' });
    }
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Clé GEMINI_API_KEY manquante côté serveur. Configurez Settings > Secrets.',
      });
    }

    const { districtName, districtDescription, venues } = parsed.data;
    try {
      const venueList = venues
        .map(
          (v) =>
            `- ${v.name} [${v.category}, affluence: ${v.crowdLevel}, promo: ${v.hasPromo ? 'oui' : 'non'}] : ${v.summary}`
        )
        .join('\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          "Tu résumes l'ambiance d'un quartier de Douala UNIQUEMENT à partir des fiches commerces fournies. N'invente aucun lieu, horaire, prix ou fait absent des données. Ton posé, chaleureux et utile.",
        input: `Quartier : ${districtName}\nContexte : ${districtDescription}\nFiches locales :\n${venueList}\nRédige un résumé de l'ambiance en 2 à 3 phrases et 3 points forts concrets.`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              highlights: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['summary', 'highlights'],
          },
        },
        generation_config: { thinking_level: 'low' },
      });

      const raw = interaction.output_text?.trim() || '{}';
      const json = JSON.parse(raw) as { summary?: string; highlights?: string[] };
      return res.json({
        summary: json.summary ?? '',
        highlights: Array.isArray(json.highlights) ? json.highlights.slice(0, 4) : [],
      });
    } catch (err) {
      return handleGeminiError(res, err, "Erreur lors du résumé d'ambiance.");
    }
  });

  // 3) Gemini Search Grounding (gemini-helium + google_search tool)
  app.post('/api/gemini/search-grounding', async (req: Request, res: Response) => {
    const parsed = GroundingSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Requête de recherche web invalide.' });
    }
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Clé GEMINI_API_KEY manquante côté serveur. Configurez Settings > Secrets.',
      });
    }

    const { districtName, topic } = parsed.data;
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        tools: [{ type: 'google_search' }],
        system_instruction:
          'Réponds en français de manière concise (3 à 5 phrases factuelles) en t’appuyant sur les résultats de recherche Google à jour. Ne fabrique aucun détail.',
        input: `Quartier ${districtName} à Douala, Cameroun : ${topic}`,
      });

      const text = interaction.output_text?.trim() ?? '';
      const sources: GroundingSource[] = [];
      const seen = new Set<string>();
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url && !seen.has(ann.url)) {
                  seen.add(ann.url);
                  sources.push({ url: ann.url, title: ann.title });
                }
              }
            }
          }
        }
      }

      return res.json({ text, sources: sources.slice(0, 6) });
    } catch (err) {
      return handleGeminiError(res, err, 'Erreur lors de la recherche web actualisée.');
    }
  });

  // 4) Semantic Search via gemini-embedding-2 (cosine similarity server-side)
  app.post('/api/search/semantic', async (req: Request, res: Response) => {
    const parsed = SemanticSearchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Saisissez au moins 2 caractères pour la recherche IA.' });
    }
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Clé GEMINI_API_KEY manquante côté serveur pour la recherche sémantique.',
      });
    }

    const { query, districtId } = parsed.data;
    try {
      const [cached, queryResult] = await Promise.all([
        ensureVenueEmbeddings(ai),
        ai.models.embedContent({
          model: 'gemini-embedding-2',
          contents: [query],
        }),
      ]);

      const queryVector = queryResult.embeddings?.[0]?.values;
      if (!Array.isArray(queryVector) || queryVector.length === 0) {
        return res.status(502).json({ error: "Impossible de calculer l'embedding de la requête." });
      }

      const ranked = cached
        .filter((item) => districtId === 'all' || item.districtId === districtId)
        .map((item) => ({
          buildingId: item.buildingId,
          shopId: item.shopId,
          score: Number(cosineSimilarity(queryVector, item.vector).toFixed(4)),
        }))
        .sort((a, b) => b.score - a.score)
        .filter((item) => item.score >= 0.42)
        .slice(0, 6);

      return res.json({ matches: ranked });
    } catch (err) {
      return handleGeminiError(res, err, 'Erreur lors de la recherche sémantique.');
    }
  });

  // 5) Optional Server-Side Proxy for Places API (New) Text Search (avoids CORS CF1)
  app.post('/api/maps/places-search', async (req: Request, res: Response) => {
    const parsed = PlacesSearchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Requête Places invalide.' });
    }
    const apiKey = (
      process.env.GOOGLE_MAPS_SERVER_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY
    )?.trim();

    if (!apiKey || apiKey.includes('MY_')) {
      return res.json({
        source: 'unavailable',
        results: [],
        message: 'Clé serveur Places API (New) non configurée — résultats locaux utilisés.',
      });
    }

    try {
      const upstream = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask':
            'places.id,places.displayName,places.formattedAddress,places.location,places.currentOpeningHours.openNow',
        },
        body: JSON.stringify({
          textQuery: `${parsed.data.query} Douala`,
          languageCode: 'fr',
          regionCode: 'CM',
          maxResultCount: 5,
          locationBias: {
            circle: {
              center: { latitude: parsed.data.lat, longitude: parsed.data.lng },
              radius: 1500,
            },
          },
        }),
      });

      if (upstream.status === 429) {
        return res.status(429).json({
          error: 'RESOURCE_EXHAUSTED',
          message: 'Quota Google Maps Platform atteint.',
        });
      }

      if (!upstream.ok) {
        const text = await upstream.text();
        console.warn('[Places API proxy]', upstream.status, text.slice(0, 240));
        return res.json({
          source: 'unavailable',
          results: [],
          message: 'Places API (New) non activée ou restreinte pour cette clé.',
        });
      }

      const payload = (await upstream.json()) as {
        places?: Array<{
          id?: string;
          displayName?: { text?: string };
          formattedAddress?: string;
          location?: { latitude?: number; longitude?: number };
          currentOpeningHours?: { openNow?: boolean };
        }>;
      };

      const results = (payload.places ?? []).map((p) => ({
        placeId: p.id ?? '',
        displayName: p.displayName?.text ?? '',
        formattedAddress: p.formattedAddress ?? '',
        lat: p.location?.latitude,
        lng: p.location?.longitude,
        openNow: p.currentOpeningHours?.openNow,
      }));

      return res.json({ source: 'google_places_new', results });
    } catch (err) {
      console.error('[Places API proxy error]', err);
      return res.status(502).json({
        error: 'UPSTREAM_ERROR',
        message: 'Erreur réseau lors du contact avec Places API (New).',
      });
    }
  });

  // 6) Pipeline IR v2 — Voie A: Live OpenStreetMap / Overpass vector extractor
  app.post('/api/pipeline/overpass', async (req: Request, res: Response) => {
    const parsed = OverpassPipelineSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Emprise (bounding box) invalide pour Douala.' });
    }
    const { mapId, name, bounds, simplifyEpsilon, snapRadius, includeBuildings } = parsed.data;
    if (bounds.max_lon <= bounds.min_lon || bounds.max_lat <= bounds.min_lat) {
      return res.status(400).json({ error: 'La bounding box doit avoir max > min.' });
    }
    const bbox = `${bounds.min_lat},${bounds.min_lon},${bounds.max_lat},${bounds.max_lon}`;
    const bldClause = includeBuildings ? `way["building"](${bbox});` : '';
    const query = `[out:json][timeout:25];(way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link)$"](${bbox});way["highway"="residential"]["name"](${bbox});way["natural"="water"](${bbox});way["waterway"="riverbank"](${bbox});way["leisure"~"^(park|garden)$"](${bbox});${bldClause});out geom 320;`;

    const mirrors = [
      'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
      'https://overpass-api.de/api/interpreter',
      'https://lz4.overpass-api.de/api/interpreter',
    ];
    let lastError = '';
    for (const url of mirrors) {
      try {
        const upstream = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'User-Agent': 'DoualaDioramaMaps/1.0',
          },
          body: `data=${encodeURIComponent(query)}`,
        });
        if (!upstream.ok) {
          lastError = `HTTP ${upstream.status}`;
          continue;
        }
        const raw = (await upstream.json()) as RawOsmResponse;
        const ir = convertOsmToIrV2(raw, {
          mapId,
          name,
          bounds,
          simplifyEpsilon,
          snapRadius,
          maxRoads: 300,
          maxBuildings: includeBuildings ? 240 : 0,
        });
        return res.json({ ir, rawElementCount: raw.elements?.length ?? 0 });
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
    return res.status(502).json({
      error: `Les serveurs Overpass publics sont momentanément saturés (${lastError || 'timeout'}). Utilisez la carte IR v2 pré-packagée ou réessayez.`,
    });
  });

  // 7) Pipeline IR v2 — Stage 3: Gemini Semantic Enrichment (STRICTLY geometry-locked patch!)
  app.post('/api/pipeline/semantic-enrich', async (req: Request, res: Response) => {
    const parsed = SemanticEnrichSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Manifeste sémantique invalide.' });
    }
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Clé GEMINI_API_KEY manquante côté serveur. Configurez Settings > Secrets.',
      });
    }

    const { mapName, method, imageBase64, imageMimeType, features } = parsed.data;
    const manifestText = features
      .map(
        (f) =>
          `- id="${f.id}" target="${f.target}" class="${f.currentClass ?? '-'}" layer=${f.layer ?? 0} label=${JSON.stringify(f.currentLabel ?? null)} center=[${Math.round(f.approxCenter[0])},${Math.round(f.approxCenter[1])}] pts=${f.vertexCount} conf=${f.confidence.toFixed(2)}`
      )
      .join('\n');

    const promptText = [
      `Zone cartographique : ${mapName} (Douala, Cameroun) — méthode : ${method}.`,
      `Tu reçois un manifeste d'objets géométriques VERROUILLÉS. Tu ne dois JAMAIS proposer ni modifier de coordonnées.`,
      `Pour les éléments ambigus ou sans libellé, renvoie un patch sémantique utile : classification routière (motorway, trunk, primary, secondary, tertiary, residential), niveau (layer: -1 tunnel, 0 sol, 1 pont/viaduc), label français naturel si sûr (sinon laisse null), score de confiance (0..1) et courte note de revue.`,
      `Manifeste :\n${manifestText}`,
    ].join('\n\n');

    const inputPayload =
      imageBase64 && imageMimeType
        ? [
            { type: 'image' as const, mime_type: imageMimeType, data: imageBase64 },
            { type: 'text' as const, text: promptText },
          ]
        : promptText;

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          "Tu es un cartographe IA spécialisé sur Douala. Tu enrichis la sémantique d'un graphe géométrique verrouillé (classes, Z-order pont/tunnel, labels, scores de confiance) SANS jamais altérer les coordonnées. Réponds strictement en JSON conforme au schéma.",
        input: inputPayload,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              patches: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    target: { type: 'string', enum: ['road', 'park', 'water', 'landmark'] },
                    road_class: {
                      type: 'string',
                      enum: ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'footway'],
                    },
                    layer: { type: 'integer' },
                    label: { type: 'string' },
                    confidence: { type: 'number' },
                    note: { type: 'string' },
                  },
                  required: ['id', 'target', 'confidence'],
                },
              },
            },
            required: ['summary', 'patches'],
          },
        },
        generation_config: { thinking_level: 'low' },
      });

      const raw = interaction.output_text?.trim() || '{}';
      const parsedOut = JSON.parse(raw) as {
        summary?: string;
        patches?: Array<{
          id: string;
          target: 'road' | 'park' | 'water' | 'landmark';
          road_class?: 'motorway' | 'trunk' | 'primary' | 'secondary' | 'tertiary' | 'residential' | 'footway';
          layer?: number;
          label?: string;
          confidence: number;
          note?: string;
        }>;
      };

      const safePatches = (parsedOut.patches ?? []).map((p) => ({
        ...p,
        layer: (p.layer === 1 ? 1 : p.layer === -1 ? -1 : 0) as -1 | 0 | 1,
        confidence: Math.max(0, Math.min(1, Number(p.confidence) || 0.5)),
      }));
      const ambiguousIds = safePatches.filter((p) => p.confidence < 0.7).map((p) => p.id);

      return res.json({
        summary: parsedOut.summary ?? 'Passe sémantique terminée.',
        patches: safePatches,
        ambiguousIds,
      });
    } catch (err) {
      return handleGeminiError(res, err, "Erreur lors de l'enrichissement sémantique IA.");
    }
  });

  // SERVE_STATIC=1 : sert le build dist/ sans NODE_ENV=production — utilisé
  // par les tests navigateur (tests/browser) pour valider le bundle de
  // production réel tout en gardant les facilités de test (écho du code OTP
  // en mode mock, paiement sandbox).
  if (isProd || process.env.SERVE_STATIC === '1') {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (!fs.existsSync(path.join(distDir, 'index.html'))) {
      throw new Error(
        'dist/ est absent — lancez `npm run build` avant de servir en statique.'
      );
    }
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Douala Diorama Maps server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
