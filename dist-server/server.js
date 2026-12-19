// server.ts
import "dotenv/config";
import express from "express";
import path from "path";
import fs from "fs";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

// src/utils/filters.ts
function cosineSimilarity(a, b) {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

// server.ts
var PORT = Number(process.env.PORT) || 3e3;
var isProd = process.env.NODE_ENV === "production";
var dataPath = path.resolve(process.cwd(), "src/data/doualaData.json");
var doualaDataset = JSON.parse(fs.readFileSync(dataPath, "utf-8"));
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
}
function handleGeminiError(res, err, fallbackMessage) {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("API_KEY_INVALID") || msg.includes("PERMISSION_DENIED") || msg.includes("403")) {
    return res.status(403).json({
      error: "Cl\xE9 Gemini invalide ou non autoris\xE9e. V\xE9rifiez Settings > Secrets."
    });
  }
  if (msg.includes("RESOURCE_EXHAUSTED") || msg.includes("429")) {
    return res.status(429).json({
      error: "Quota Gemini temporairement atteint. R\xE9essayez dans un instant."
    });
  }
  console.error("[Gemini API error]", msg);
  return res.status(500).json({ error: fallbackMessage });
}
var venueEmbeddingCache = null;
var embeddingPromise = null;
async function ensureVenueEmbeddings(ai) {
  if (venueEmbeddingCache) return venueEmbeddingCache;
  if (embeddingPromise) return embeddingPromise;
  const entries = [];
  for (const b of doualaDataset.buildings) {
    if (b.kind === "gray") continue;
    for (const s of b.shops) {
      const text = [
        `${s.name} (${s.category})`,
        `B\xE2timent: ${b.name}, ${b.address}, quartier ${b.districtId}.`,
        s.summary,
        `Catalogue: ${s.catalog.map((c) => `${c.name} ${c.note ?? ""}`).join(", ")}.`,
        s.promo ? `Promo: ${s.promo.title} (${s.promo.discountLabel}).` : ""
      ].filter(Boolean).join(" ");
      entries.push({
        buildingId: b.id,
        shopId: s.id,
        districtId: b.districtId,
        text
      });
    }
  }
  embeddingPromise = (async () => {
    const result = await ai.models.embedContent({
      model: "gemini-embedding-2",
      contents: entries.map((e) => e.text)
    });
    const vectors = result.embeddings ?? [];
    const built = [];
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
var ShowcaseSchema = z.object({
  shopName: z.string().min(1).max(120),
  category: z.string().min(1).max(60),
  summary: z.string().max(500).default(""),
  catalogItems: z.array(z.string().max(120)).max(12).default([]),
  buildingName: z.string().min(1).max(120),
  districtName: z.string().min(1).max(80)
});
var VibeSchema = z.object({
  districtName: z.string().min(1).max(80),
  districtDescription: z.string().max(500).default(""),
  venues: z.array(
    z.object({
      name: z.string(),
      category: z.string(),
      crowdLevel: z.string(),
      hasPromo: z.boolean(),
      summary: z.string()
    })
  ).max(40)
});
var GroundingSchema = z.object({
  districtName: z.string().min(1).max(80),
  topic: z.string().min(2).max(200)
});
var SemanticSearchSchema = z.object({
  query: z.string().min(2).max(200),
  districtId: z.string().min(1).max(40)
});
var PlacesSearchSchema = z.object({
  query: z.string().min(2).max(160),
  lat: z.number().finite(),
  lng: z.number().finite()
});
async function startServer() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(getGeminiClient()),
      placesServerConfigured: Boolean(
        (process.env.GOOGLE_MAPS_SERVER_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY)?.trim()
      )
    });
  });
  app.post("/api/gemini/showcase", async (req, res) => {
    const parsed = ShowcaseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Param\xE8tres invalides pour la vitrine." });
    }
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: "Cl\xE9 GEMINI_API_KEY manquante c\xF4t\xE9 serveur. Configurez Settings > Secrets."
      });
    }
    const { shopName, category, summary, catalogItems, buildingName, districtName } = parsed.data;
    try {
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        store: false,
        system_instruction: "Tu es un r\xE9dacteur commercial chaleureux bas\xE9 \xE0 Douala. \xC9cris en fran\xE7ais naturel, concis et sans superlatifs exag\xE9r\xE9s ni invention de faits non fournis. R\xE9ponds uniquement avec le JSON demand\xE9.",
        input: [
          `Commerce : ${shopName} (${category})`,
          `Lieu : ${buildingName}, quartier ${districtName}, Douala`,
          `Description existante : ${summary}`,
          `Produits / services : ${catalogItems.join(", ") || "non pr\xE9cis\xE9"}`,
          "Propose : une accroche vitrine (max 140 caract\xE8res), une id\xE9e de promo r\xE9aliste (max 130 caract\xE8res), et un code promo court en majuscules."
        ].join("\n"),
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              tagline: { type: "string" },
              promoIdea: { type: "string" },
              promoCodeSuggestion: { type: "string" }
            },
            required: ["tagline", "promoIdea", "promoCodeSuggestion"]
          }
        },
        generation_config: { thinking_level: "low" }
      });
      const raw = interaction.output_text?.trim() || "{}";
      const json = JSON.parse(raw);
      return res.json({
        tagline: json.tagline ?? "",
        promoIdea: json.promoIdea ?? "",
        promoCodeSuggestion: json.promoCodeSuggestion ?? ""
      });
    } catch (err) {
      return handleGeminiError(res, err, "Erreur lors de la g\xE9n\xE9ration de la vitrine.");
    }
  });
  app.post("/api/gemini/vibe", async (req, res) => {
    const parsed = VibeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Param\xE8tres invalides pour le r\xE9sum\xE9 de quartier." });
    }
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: "Cl\xE9 GEMINI_API_KEY manquante c\xF4t\xE9 serveur. Configurez Settings > Secrets."
      });
    }
    const { districtName, districtDescription, venues } = parsed.data;
    try {
      const venueList = venues.map(
        (v) => `- ${v.name} [${v.category}, affluence: ${v.crowdLevel}, promo: ${v.hasPromo ? "oui" : "non"}] : ${v.summary}`
      ).join("\n");
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        store: false,
        system_instruction: "Tu r\xE9sumes l'ambiance d'un quartier de Douala UNIQUEMENT \xE0 partir des fiches commerces fournies. N'invente aucun lieu, horaire, prix ou fait absent des donn\xE9es. Ton pos\xE9, chaleureux et utile.",
        input: `Quartier : ${districtName}
Contexte : ${districtDescription}
Fiches locales :
${venueList}
R\xE9dige un r\xE9sum\xE9 de l'ambiance en 2 \xE0 3 phrases et 3 points forts concrets.`,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              summary: { type: "string" },
              highlights: {
                type: "array",
                items: { type: "string" }
              }
            },
            required: ["summary", "highlights"]
          }
        },
        generation_config: { thinking_level: "low" }
      });
      const raw = interaction.output_text?.trim() || "{}";
      const json = JSON.parse(raw);
      return res.json({
        summary: json.summary ?? "",
        highlights: Array.isArray(json.highlights) ? json.highlights.slice(0, 4) : []
      });
    } catch (err) {
      return handleGeminiError(res, err, "Erreur lors du r\xE9sum\xE9 d'ambiance.");
    }
  });
  app.post("/api/gemini/search-grounding", async (req, res) => {
    const parsed = GroundingSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Requ\xEAte de recherche web invalide." });
    }
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: "Cl\xE9 GEMINI_API_KEY manquante c\xF4t\xE9 serveur. Configurez Settings > Secrets."
      });
    }
    const { districtName, topic } = parsed.data;
    try {
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        store: false,
        tools: [{ type: "google_search" }],
        system_instruction: "R\xE9ponds en fran\xE7ais de mani\xE8re concise (3 \xE0 5 phrases factuelles) en t\u2019appuyant sur les r\xE9sultats de recherche Google \xE0 jour. Ne fabrique aucun d\xE9tail.",
        input: `Quartier ${districtName} \xE0 Douala, Cameroun : ${topic}`
      });
      const text = interaction.output_text?.trim() ?? "";
      const sources = [];
      const seen = /* @__PURE__ */ new Set();
      for (const step of interaction.steps ?? []) {
        if (step.type === "model_output") {
          for (const block of step.content ?? []) {
            if (block.type === "text") {
              for (const ann of block.annotations ?? []) {
                if (ann.type === "url_citation" && ann.url && !seen.has(ann.url)) {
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
      return handleGeminiError(res, err, "Erreur lors de la recherche web actualis\xE9e.");
    }
  });
  app.post("/api/search/semantic", async (req, res) => {
    const parsed = SemanticSearchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Saisissez au moins 2 caract\xE8res pour la recherche IA." });
    }
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: "Cl\xE9 GEMINI_API_KEY manquante c\xF4t\xE9 serveur pour la recherche s\xE9mantique."
      });
    }
    const { query, districtId } = parsed.data;
    try {
      const [cached, queryResult] = await Promise.all([
        ensureVenueEmbeddings(ai),
        ai.models.embedContent({
          model: "gemini-embedding-2",
          contents: [query]
        })
      ]);
      const queryVector = queryResult.embeddings?.[0]?.values;
      if (!Array.isArray(queryVector) || queryVector.length === 0) {
        return res.status(502).json({ error: "Impossible de calculer l'embedding de la requ\xEAte." });
      }
      const ranked = cached.filter((item) => item.districtId === districtId).map((item) => ({
        buildingId: item.buildingId,
        shopId: item.shopId,
        score: Number(cosineSimilarity(queryVector, item.vector).toFixed(4))
      })).sort((a, b) => b.score - a.score).filter((item) => item.score >= 0.42).slice(0, 6);
      return res.json({ matches: ranked });
    } catch (err) {
      return handleGeminiError(res, err, "Erreur lors de la recherche s\xE9mantique.");
    }
  });
  app.post("/api/maps/places-search", async (req, res) => {
    const parsed = PlacesSearchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Requ\xEAte Places invalide." });
    }
    const apiKey = (process.env.GOOGLE_MAPS_SERVER_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY)?.trim();
    if (!apiKey || apiKey.includes("MY_")) {
      return res.json({
        source: "unavailable",
        results: [],
        message: "Cl\xE9 serveur Places API (New) non configur\xE9e \u2014 r\xE9sultats locaux utilis\xE9s."
      });
    }
    try {
      const upstream = await fetch("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.location,places.currentOpeningHours.openNow"
        },
        body: JSON.stringify({
          textQuery: `${parsed.data.query} Douala`,
          languageCode: "fr",
          regionCode: "CM",
          maxResultCount: 5,
          locationBias: {
            circle: {
              center: { latitude: parsed.data.lat, longitude: parsed.data.lng },
              radius: 1500
            }
          }
        })
      });
      if (upstream.status === 429) {
        return res.status(429).json({
          error: "RESOURCE_EXHAUSTED",
          message: "Quota Google Maps Platform atteint."
        });
      }
      if (!upstream.ok) {
        const text = await upstream.text();
        console.warn("[Places API proxy]", upstream.status, text.slice(0, 240));
        return res.json({
          source: "unavailable",
          results: [],
          message: "Places API (New) non activ\xE9e ou restreinte pour cette cl\xE9."
        });
      }
      const payload = await upstream.json();
      const results = (payload.places ?? []).map((p) => ({
        placeId: p.id ?? "",
        displayName: p.displayName?.text ?? "",
        formattedAddress: p.formattedAddress ?? "",
        lat: p.location?.latitude,
        lng: p.location?.longitude,
        openNow: p.currentOpeningHours?.openNow
      }));
      return res.json({ source: "google_places_new", results });
    } catch (err) {
      console.error("[Places API proxy error]", err);
      return res.status(502).json({
        error: "UPSTREAM_ERROR",
        message: "Erreur r\xE9seau lors du contact avec Places API (New)."
      });
    }
  });
  if (isProd) {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Douala Diorama Maps server listening on http://localhost:${PORT}`);
  });
}
startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
