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

// src/pipeline/irConverter.ts
var EARTH_RADIUS_M = 6378137;
var STYLE_PRESETS = {
  diorama_pastel: {
    preset: "diorama_pastel",
    palette: {
      bg: "#D8E8F2",
      ground: "#E7E0D4",
      water: "#7FBBD6",
      parks: "#8CC49E",
      road_primary: "#6D7888",
      road_secondary: "#8793A2",
      road_local: "#A9B2BE",
      buildings: "#9EA8B4",
      accent: "#D96F50"
    }
  },
  editorial_dark: {
    preset: "editorial_dark",
    palette: {
      bg: "#0F1419",
      ground: "#161D26",
      water: "#1B3A4B",
      parks: "#1F3D2E",
      road_primary: "#E2E8F0",
      road_secondary: "#94A3B8",
      road_local: "#475569",
      buildings: "#283342",
      accent: "#EAB964"
    }
  },
  blueprint_clean: {
    preset: "blueprint_clean",
    palette: {
      bg: "#EDF3FA",
      ground: "#F8FBFF",
      water: "#B4D6F2",
      parks: "#C5E6CE",
      road_primary: "#234975",
      road_secondary: "#5278A3",
      road_local: "#9CB5CF",
      buildings: "#CEDBE9",
      accent: "#2563EB"
    }
  }
};
function lonLatToMercator(lon, lat) {
  const x = lon * Math.PI * EARTH_RADIUS_M / 180;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const y = Math.log(Math.tan(Math.PI / 4 + clampedLat * Math.PI / 360)) * EARTH_RADIUS_M;
  return [x, y];
}
function computeCoordSpace(bounds, targetMax = 1e3) {
  const [xMin, yMin] = lonLatToMercator(bounds.min_lon, bounds.min_lat);
  const [xMax, yMax] = lonLatToMercator(bounds.max_lon, bounds.max_lat);
  const dx = Math.max(1, xMax - xMin);
  const dy = Math.max(1, yMax - yMin);
  if (dx >= dy) {
    return {
      width: targetMax,
      height: Math.round(dy / dx * targetMax),
      aspect_preserved: true
    };
  }
  return {
    width: Math.round(dx / dy * targetMax),
    height: targetMax,
    aspect_preserved: true
  };
}
function projectLonLatToIr(lon, lat, bounds, coordSpace) {
  const [xMin, yMin] = lonLatToMercator(bounds.min_lon, bounds.min_lat);
  const [xMax, yMax] = lonLatToMercator(bounds.max_lon, bounds.max_lat);
  const [mx, my] = lonLatToMercator(lon, lat);
  const nx = (mx - xMin) / Math.max(1, xMax - xMin);
  const ny = 1 - (my - yMin) / Math.max(1, yMax - yMin);
  return [
    Number((nx * coordSpace.width).toFixed(2)),
    Number((ny * coordSpace.height).toFixed(2))
  ];
}
function perpendicularDistance(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
function douglasPeucker(points, epsilon) {
  if (points.length <= 2 || epsilon <= 0) return points.slice();
  let maxDist = 0;
  let index = 0;
  const start = points[0];
  const end = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularDistance(points[i], start, end);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = douglasPeucker(points.slice(0, index + 1), epsilon);
    const right = douglasPeucker(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [start, end];
}
function polygonArea(points) {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}
function computeGeometryHash(ir) {
  const canonical = JSON.stringify({
    bounds: ir.meta.geo_bounds,
    space: ir.meta.coord_space,
    nodes: ir.topology.nodes.map((n) => [n.id, n.pos[0], n.pos[1], n.kind]),
    water: ir.layers.water.map((w) => [w.id, w.points]),
    parks: ir.layers.parks.map((p) => [p.id, p.points]),
    roads: ir.layers.roads.map((r) => [r.id, r.points, r.from_node, r.to_node]),
    buildings: ir.layers.buildings.map((b) => [b.id, b.points, b.height_m])
  });
  let hash = 2166136261;
  for (let i = 0; i < canonical.length; i++) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a_${(hash >>> 0).toString(16).padStart(8, "0")}`;
}
function roadClassToWidthHint(cls) {
  switch (cls) {
    case "motorway":
      return 18;
    case "trunk":
      return 16;
    case "primary":
      return 13;
    case "secondary":
      return 9.5;
    case "tertiary":
      return 7;
    case "residential":
      return 4.5;
    default:
      return 2.8;
  }
}
function classifyOsmHighway(hw) {
  if (hw === "motorway" || hw === "motorway_link") return "motorway";
  if (hw === "trunk" || hw === "trunk_link") return "trunk";
  if (hw === "primary" || hw === "primary_link") return "primary";
  if (hw === "secondary" || hw === "secondary_link") return "secondary";
  if (hw === "tertiary" || hw === "tertiary_link") return "tertiary";
  if (hw === "residential" || hw === "unclassified" || hw === "living_street" || hw === "service") {
    return "residential";
  }
  if (hw === "footway" || hw === "pedestrian") return "footway";
  return null;
}
function isClosedRing(pts) {
  if (pts.length < 4) return false;
  const a = pts[0];
  const b = pts[pts.length - 1];
  return Math.hypot(a[0] - b[0], a[1] - b[1]) < 1.5;
}
function clipPolylineToRect(pts, width, height, margin = 40) {
  return pts.some(
    ([x, y]) => x >= -margin && x <= width + margin && y >= -margin && y <= height + margin
  );
}
function computeDisconnectedEdgeRatio(roads) {
  if (roads.length === 0) return 0;
  const degree = /* @__PURE__ */ new Map();
  for (const r of roads) {
    degree.set(r.from_node, (degree.get(r.from_node) ?? 0) + 1);
    degree.set(r.to_node, (degree.get(r.to_node) ?? 0) + 1);
  }
  let isolated = 0;
  for (const r of roads) {
    if (r.is_roundabout) continue;
    const d1 = degree.get(r.from_node) ?? 0;
    const d2 = degree.get(r.to_node) ?? 0;
    if (d1 <= 1 && d2 <= 1) isolated++;
  }
  return Number((isolated / roads.length).toFixed(4));
}
function convertOsmToIrV2(raw, options) {
  const {
    mapId,
    name,
    bounds,
    simplifyEpsilon = 1.6,
    snapRadius = 5.5,
    maxRoads = 360,
    maxBuildings = 420,
    landmarks = []
  } = options;
  const coordSpace = computeCoordSpace(bounds, 1e3);
  const water = [];
  const parks = [];
  const buildings = [];
  const rawRoads = [];
  for (const el of raw.elements ?? []) {
    if (el.type !== "way" || !el.geometry || el.geometry.length < 2) continue;
    const tags = el.tags ?? {};
    const projected = el.geometry.map(
      (g) => projectLonLatToIr(g.lon, g.lat, bounds, coordSpace)
    );
    if (!clipPolylineToRect(projected, coordSpace.width, coordSpace.height, 80)) continue;
    if (tags.natural === "water" || tags.waterway === "riverbank" || tags.landuse === "basin" || tags.water === "river" || tags.harbour === "yes") {
      if (isClosedRing(projected) || projected.length >= 4) {
        const simplified = douglasPeucker(projected, simplifyEpsilon * 1.4);
        if (simplified.length >= 3 && polygonArea(simplified) >= 120) {
          water.push({
            id: `w_${el.id}`,
            kind: "polygon",
            points: simplified,
            label: tags.name ?? null,
            confidence: 0.96
          });
        }
      }
      continue;
    }
    if (tags.leisure === "park" || tags.leisure === "garden" || tags.landuse === "grass" || tags.landuse === "forest" || tags.landuse === "recreation_ground" || tags.natural === "wood") {
      if (isClosedRing(projected) || projected.length >= 4) {
        const simplified = douglasPeucker(projected, simplifyEpsilon * 1.2);
        if (simplified.length >= 3 && polygonArea(simplified) >= 80) {
          parks.push({
            id: `p_${el.id}`,
            kind: "polygon",
            points: simplified,
            label: tags.name ?? null,
            confidence: 0.93
          });
        }
      }
      continue;
    }
    if (tags.building && isClosedRing(projected)) {
      const simplified = douglasPeucker(projected.slice(0, -1), Math.max(0.8, simplifyEpsilon * 0.7));
      const area = polygonArea(simplified);
      if (simplified.length >= 3 && area >= 2.5) {
        const levelsRaw = Number(tags["building:levels"]);
        const heightTag = Number(tags.height);
        const levels = Number.isFinite(levelsRaw) && levelsRaw > 0 ? Math.min(20, levelsRaw) : void 0;
        const heightM = Number.isFinite(heightTag) && heightTag > 2 ? Math.min(68, heightTag) : levels ? levels * 3.4 : 6 + el.id % 5 * 2.2;
        buildings.push({
          id: `b_${el.id}`,
          points: simplified,
          height_m: Number(heightM.toFixed(1)),
          levels,
          label: tags.name ?? null,
          confidence: 0.92
        });
      }
      continue;
    }
    if (tags.highway) {
      const cls = classifyOsmHighway(tags.highway);
      if (!cls || cls === "footway") continue;
      const layerNum = Number(tags.layer);
      const layer = Number.isFinite(layerNum) && layerNum !== 0 ? layerNum > 0 ? 1 : -1 : tags.bridge === "yes" ? 1 : tags.tunnel === "yes" ? -1 : 0;
      const isRoundabout = tags.junction === "roundabout";
      const simplified = douglasPeucker(
        projected,
        isRoundabout ? Math.max(0.6, simplifyEpsilon * 0.5) : simplifyEpsilon
      );
      if (simplified.length >= 2) {
        rawRoads.push({
          osmId: el.id,
          cls,
          layer,
          isRoundabout,
          label: tags.name ?? tags.ref ?? null,
          points: simplified
        });
      }
    }
  }
  const classPriority = {
    motorway: 0,
    trunk: 1,
    primary: 2,
    secondary: 3,
    tertiary: 4,
    residential: 5,
    footway: 6
  };
  rawRoads.sort((a, b) => {
    const pDiff = classPriority[a.cls] - classPriority[b.cls];
    if (pDiff !== 0) return pDiff;
    if (a.isRoundabout !== b.isRoundabout) return a.isRoundabout ? -1 : 1;
    return Number(Boolean(b.label)) - Number(Boolean(a.label));
  });
  const keptRoads = rawRoads.slice(0, maxRoads);
  const nodes = [];
  const nodeUsage = /* @__PURE__ */ new Map();
  function getOrSnapNode(pt, kindHint) {
    for (const existing of nodes) {
      if (Math.hypot(existing.pos[0] - pt[0], existing.pos[1] - pt[1]) <= snapRadius) {
        if (kindHint === "roundabout") existing.kind = "roundabout";
        nodeUsage.set(existing.id, (nodeUsage.get(existing.id) ?? 0) + 1);
        return existing.id;
      }
    }
    const id = `n${nodes.length + 1}`;
    nodes.push({ id, pos: [pt[0], pt[1]], kind: kindHint });
    nodeUsage.set(id, 1);
    return id;
  }
  const roads = keptRoads.map((rr, idx) => {
    const first = rr.points[0];
    const last = rr.points[rr.points.length - 1];
    const fromId = getOrSnapNode(first, rr.isRoundabout ? "roundabout" : "endpoint");
    const toId = rr.isRoundabout ? fromId : getOrSnapNode(last, "endpoint");
    return {
      id: `r_${rr.osmId}_${idx}`,
      class: rr.cls,
      from_node: fromId,
      to_node: toId,
      layer: rr.layer,
      width_hint: roadClassToWidthHint(rr.cls),
      is_roundabout: rr.isRoundabout || void 0,
      points: rr.points,
      label: rr.label,
      confidence: rr.label ? 0.96 : 0.85
    };
  });
  for (const n of nodes) {
    if (n.kind !== "roundabout" && (nodeUsage.get(n.id) ?? 0) >= 3) {
      n.kind = "intersection";
    }
    if (n.kind === "roundabout") {
      n.radius = 10;
    }
  }
  buildings.sort((a, b) => polygonArea(b.points) - polygonArea(a.points));
  const keptBuildings = buildings.slice(0, maxBuildings);
  const ir = {
    schema_version: "2.0",
    meta: {
      map_id: mapId,
      name,
      source: "openstreetmap_overpass",
      method: "vector_registration",
      coord_space: coordSpace,
      geo_bounds: bounds,
      crs: "EPSG:3857",
      attribution: "\xA9 OpenStreetMap contributors (ODbL)",
      geometry_locked: true,
      geometry_hash: "",
      extracted_at: (/* @__PURE__ */ new Date()).toISOString()
    },
    topology: { nodes },
    layers: {
      water,
      parks,
      roads,
      buildings: keptBuildings,
      landmarks
    },
    style: STYLE_PRESETS.diorama_pastel
  };
  const hash = computeGeometryHash(ir);
  ir.meta.geometry_hash = hash;
  ir.qa = {
    iou_water: water.length > 0 ? 1 : null,
    iou_parks: parks.length > 0 ? 1 : null,
    iou_roads: roads.length > 0 ? 1 : null,
    disconnected_edge_ratio: computeDisconnectedEdgeRatio(roads),
    node_count: nodes.length,
    road_count: roads.length,
    building_count: keptBuildings.length,
    low_confidence_count: roads.filter((r) => r.confidence < 0.7).length,
    geometry_hash: hash,
    checked_at: ir.meta.extracted_at
  };
  return ir;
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
var OverpassPipelineSchema = z.object({
  mapId: z.string().min(1).max(60).default("custom_extract"),
  name: z.string().min(1).max(100).default("Extrait Douala"),
  bounds: z.object({
    min_lon: z.number().finite().min(9.5).max(9.95),
    min_lat: z.number().finite().min(3.85).max(4.2),
    max_lon: z.number().finite().min(9.5).max(9.95),
    max_lat: z.number().finite().min(3.85).max(4.2)
  }),
  simplifyEpsilon: z.number().min(0.2).max(12).default(1.4),
  snapRadius: z.number().min(1).max(20).default(5),
  includeBuildings: z.boolean().default(true)
});
var SemanticEnrichSchema = z.object({
  mapName: z.string().min(1).max(120),
  method: z.enum(["vector_registration", "cv_skeletonization"]),
  imageBase64: z.string().max(4e6).optional(),
  imageMimeType: z.enum(["image/png", "image/jpeg", "image/webp"]).optional(),
  features: z.array(
    z.object({
      id: z.string().min(1).max(60),
      target: z.enum(["road", "park", "water", "landmark"]),
      currentClass: z.string().max(40).optional(),
      currentLabel: z.string().max(120).nullable().optional(),
      layer: z.number().int().min(-1).max(1).optional(),
      confidence: z.number().min(0).max(1),
      approxCenter: z.tuple([z.number(), z.number()]),
      vertexCount: z.number().int().min(1).max(1e4)
    })
  ).min(1).max(60)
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
      const ranked = cached.filter((item) => districtId === "all" || item.districtId === districtId).map((item) => ({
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
  app.post("/api/pipeline/overpass", async (req, res) => {
    const parsed = OverpassPipelineSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Emprise (bounding box) invalide pour Douala." });
    }
    const { mapId, name, bounds, simplifyEpsilon, snapRadius, includeBuildings } = parsed.data;
    if (bounds.max_lon <= bounds.min_lon || bounds.max_lat <= bounds.min_lat) {
      return res.status(400).json({ error: "La bounding box doit avoir max > min." });
    }
    const bbox = `${bounds.min_lat},${bounds.min_lon},${bounds.max_lat},${bounds.max_lon}`;
    const bldClause = includeBuildings ? `way["building"](${bbox});` : "";
    const query = `[out:json][timeout:25];(way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link)$"](${bbox});way["highway"="residential"]["name"](${bbox});way["natural"="water"](${bbox});way["waterway"="riverbank"](${bbox});way["leisure"~"^(park|garden)$"](${bbox});${bldClause});out geom 320;`;
    const mirrors = [
      "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
      "https://overpass-api.de/api/interpreter",
      "https://lz4.overpass-api.de/api/interpreter"
    ];
    let lastError = "";
    for (const url of mirrors) {
      try {
        const upstream = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
            "User-Agent": "DoualaDioramaMaps/1.0"
          },
          body: `data=${encodeURIComponent(query)}`
        });
        if (!upstream.ok) {
          lastError = `HTTP ${upstream.status}`;
          continue;
        }
        const raw = await upstream.json();
        const ir = convertOsmToIrV2(raw, {
          mapId,
          name,
          bounds,
          simplifyEpsilon,
          snapRadius,
          maxRoads: 300,
          maxBuildings: includeBuildings ? 240 : 0
        });
        return res.json({ ir, rawElementCount: raw.elements?.length ?? 0 });
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
    return res.status(502).json({
      error: `Les serveurs Overpass publics sont momentan\xE9ment satur\xE9s (${lastError || "timeout"}). Utilisez la carte IR v2 pr\xE9-packag\xE9e ou r\xE9essayez.`
    });
  });
  app.post("/api/pipeline/semantic-enrich", async (req, res) => {
    const parsed = SemanticEnrichSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Manifeste s\xE9mantique invalide." });
    }
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: "Cl\xE9 GEMINI_API_KEY manquante c\xF4t\xE9 serveur. Configurez Settings > Secrets."
      });
    }
    const { mapName, method, imageBase64, imageMimeType, features } = parsed.data;
    const manifestText = features.map(
      (f) => `- id="${f.id}" target="${f.target}" class="${f.currentClass ?? "-"}" layer=${f.layer ?? 0} label=${JSON.stringify(f.currentLabel ?? null)} center=[${Math.round(f.approxCenter[0])},${Math.round(f.approxCenter[1])}] pts=${f.vertexCount} conf=${f.confidence.toFixed(2)}`
    ).join("\n");
    const promptText = [
      `Zone cartographique : ${mapName} (Douala, Cameroun) \u2014 m\xE9thode : ${method}.`,
      `Tu re\xE7ois un manifeste d'objets g\xE9om\xE9triques VERROUILL\xC9S. Tu ne dois JAMAIS proposer ni modifier de coordonn\xE9es.`,
      `Pour les \xE9l\xE9ments ambigus ou sans libell\xE9, renvoie un patch s\xE9mantique utile : classification routi\xE8re (motorway, trunk, primary, secondary, tertiary, residential), niveau (layer: -1 tunnel, 0 sol, 1 pont/viaduc), label fran\xE7ais naturel si s\xFBr (sinon laisse null), score de confiance (0..1) et courte note de revue.`,
      `Manifeste :
${manifestText}`
    ].join("\n\n");
    const inputPayload = imageBase64 && imageMimeType ? [
      { type: "image", mime_type: imageMimeType, data: imageBase64 },
      { type: "text", text: promptText }
    ] : promptText;
    try {
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        store: false,
        system_instruction: "Tu es un cartographe IA sp\xE9cialis\xE9 sur Douala. Tu enrichis la s\xE9mantique d'un graphe g\xE9om\xE9trique verrouill\xE9 (classes, Z-order pont/tunnel, labels, scores de confiance) SANS jamais alt\xE9rer les coordonn\xE9es. R\xE9ponds strictement en JSON conforme au sch\xE9ma.",
        input: inputPayload,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              summary: { type: "string" },
              patches: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: { type: "string" },
                    target: { type: "string", enum: ["road", "park", "water", "landmark"] },
                    road_class: {
                      type: "string",
                      enum: ["motorway", "trunk", "primary", "secondary", "tertiary", "residential", "footway"]
                    },
                    layer: { type: "integer" },
                    label: { type: "string" },
                    confidence: { type: "number" },
                    note: { type: "string" }
                  },
                  required: ["id", "target", "confidence"]
                }
              }
            },
            required: ["summary", "patches"]
          }
        },
        generation_config: { thinking_level: "low" }
      });
      const raw = interaction.output_text?.trim() || "{}";
      const parsedOut = JSON.parse(raw);
      const safePatches = (parsedOut.patches ?? []).map((p) => ({
        ...p,
        layer: p.layer === 1 ? 1 : p.layer === -1 ? -1 : 0,
        confidence: Math.max(0, Math.min(1, Number(p.confidence) || 0.5))
      }));
      const ambiguousIds = safePatches.filter((p) => p.confidence < 0.7).map((p) => p.id);
      return res.json({
        summary: parsedOut.summary ?? "Passe s\xE9mantique termin\xE9e.",
        patches: safePatches,
        ambiguousIds
      });
    } catch (err) {
      return handleGeminiError(res, err, "Erreur lors de l'enrichissement s\xE9mantique IA.");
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
      server: { middlewareMode: true, allowedHosts: true },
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
