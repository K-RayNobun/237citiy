// server.ts
import "dotenv/config";
import express from "express";
import path2 from "path";
import fs2 from "fs";
import { GoogleGenAI } from "@google/genai";
import { z as z5 } from "zod";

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

// server/routes/v1.ts
import { Router as Router8 } from "express";

// server/db.ts
import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
function resolveDbPath() {
  const raw = process.env.DATABASE_URL?.trim();
  if (raw && raw.startsWith("file:")) {
    return raw.slice("file:".length);
  }
  return path.resolve(process.cwd(), "var/ddm.sqlite");
}
var db = null;
function getDb() {
  if (db) return db;
  const dbPath = resolveDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  return db;
}
var MIGRATIONS = [
  {
    name: "001_core",
    sql: `
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      phone TEXT UNIQUE NOT NULL,
      role TEXT NOT NULL DEFAULT 'citizen',
      display_name TEXT,
      level INTEGER NOT NULL DEFAULT 1,
      xp INTEGER NOT NULL DEFAULT 0,
      reputation INTEGER NOT NULL DEFAULT 0,
      adopted_districts TEXT NOT NULL DEFAULT '[]',
      badges TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      last_login_at TEXT,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      token_hash TEXT UNIQUE NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS otp_codes (
      id INTEGER PRIMARY KEY,
      phone TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      consumed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_codes(phone, created_at);

    CREATE TABLE IF NOT EXISTS favorites (
      user_id INTEGER NOT NULL REFERENCES users(id),
      osm_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, osm_id)
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY,
      user_id INTEGER,
      action TEXT NOT NULL,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user_id);
    `
  },
  {
    name: "002_claims_reviews",
    sql: `
    CREATE TABLE IF NOT EXISTS claims (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      osm_id TEXT NOT NULL UNIQUE,
      pack TEXT NOT NULL,
      status TEXT NOT NULL,
      monthly_xaf INTEGER,
      payment_ref TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_claims_user ON claims(user_id);

    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY,
      osm_id TEXT NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id),
      rating_overall INTEGER NOT NULL,
      rating_detail TEXT NOT NULL DEFAULT '{}',
      comment TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (osm_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_reviews_place ON reviews(osm_id);
    `
  },
  {
    // Correctif revue stricte — l'ancien `osm_id TEXT UNIQUE` rendait un
    // bâtiment à jamais irrécupérable après l'annulation de sa revendication
    // (INSERT rejeté par la contrainte alors que le code autorise le
    // statut cancelled à libérer la place). Rebuild de table : l'unicité
    // passe sur un index partiel ne couvrant que les statuts bloquants.
    name: "003_claims_reusable_osm",
    sql: `
    CREATE TABLE claims_new (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      osm_id TEXT NOT NULL,
      pack TEXT NOT NULL,
      status TEXT NOT NULL,
      monthly_xaf INTEGER,
      payment_ref TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO claims_new (id, user_id, osm_id, pack, status, monthly_xaf, payment_ref, created_at, updated_at)
      SELECT id, user_id, osm_id, pack, status, monthly_xaf, payment_ref, created_at, updated_at FROM claims;
    DROP TABLE claims;
    ALTER TABLE claims_new RENAME TO claims;
    CREATE INDEX IF NOT EXISTS idx_claims_user ON claims(user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_claims_osm_active
      ON claims(osm_id) WHERE status IN ('pending_payment','active','suspended');
    `
  }
];
function migrate(database = getDb()) {
  database.exec(
    `CREATE TABLE IF NOT EXISTS _migrations (
       id INTEGER PRIMARY KEY,
       name TEXT UNIQUE NOT NULL,
       applied_at TEXT NOT NULL
     );`
  );
  const applied = new Set(
    database.prepare("SELECT name FROM _migrations").all().map((r) => r.name)
  );
  const done = [];
  const insert = database.prepare(
    "INSERT INTO _migrations (name, applied_at) VALUES (?, ?)"
  );
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.name)) continue;
    const tx = database.transaction(() => {
      database.exec(migration.sql);
      insert.run(migration.name, (/* @__PURE__ */ new Date()).toISOString());
    });
    tx();
    done.push(migration.name);
  }
  return done;
}
function pruneExpired(database = getDb()) {
  const cutoffSessions = new Date(
    Date.now() - 90 * 24 * 3600 * 1e3
  ).toISOString();
  const cutoffOtp = new Date(Date.now() - 24 * 3600 * 1e3).toISOString();
  database.prepare("DELETE FROM sessions WHERE expires_at < ? AND revoked_at IS NULL").run(cutoffSessions);
  database.prepare("DELETE FROM otp_codes WHERE expires_at < ?").run(cutoffOtp);
  database.prepare("DELETE FROM audit_log WHERE created_at < ?").run(cutoffSessions);
}

// server/http.ts
var ApiError = class extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
};
function badRequest(message, code = "bad_request") {
  return new ApiError(400, code, message);
}
function unauthorized(message = "Authentification requise.") {
  return new ApiError(401, "unauthorized", message);
}
function tooMany(message, retryAfterSec) {
  const err = new ApiError(429, "rate_limited", message);
  err.retryAfter = retryAfterSec;
  return err;
}
function apiErrorHandler(err, _req, res, _next) {
  if (err instanceof ApiError) {
    const retryAfter = err.retryAfter;
    if (retryAfter) res.setHeader("Retry-After", String(retryAfter));
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  console.error("[api/v1] erreur inattendue:", err);
  res.status(500).json({ error: "Erreur interne.", code: "internal" });
}
function wrap(fn) {
  return (req, res, next) => {
    fn(req, res).catch(next);
  };
}

// server/crypto.ts
import crypto from "crypto";
function secret(name) {
  const value = process.env[name]?.trim();
  if (value && value.length >= 16) return value;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      `${name} doit \xEAtre d\xE9finie (\u2265 16 caract\xE8res) en production.`
    );
  }
  return `dev-${name.toLowerCase()}-secret-do-not-use-in-prod`;
}
function hashSessionToken(token) {
  return crypto.createHmac("sha256", secret("SESSION_SECRET")).update(token).digest("hex");
}
function hashOtp(phone, code) {
  return crypto.createHmac("sha256", secret("OTP_SECRET")).update(`${phone}:${code}`).digest("hex");
}
function newSessionToken() {
  return crypto.randomBytes(32).toString("base64url");
}
function newOtpCode() {
  return String(crypto.randomInt(0, 1e6)).padStart(6, "0");
}
function safeEqual(a, b) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

// server/sessions.ts
var SESSION_COOKIE = "ddm_session";
var SESSION_TTL_DAYS = 30;
function createSession(userId) {
  const token = newSessionToken();
  const expiresAt = new Date(
    Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1e3
  ).toISOString();
  getDb().prepare(
    `INSERT INTO sessions (user_id, token_hash, created_at, expires_at)
       VALUES (?, ?, ?, ?)`
  ).run(userId, hashSessionToken(token), (/* @__PURE__ */ new Date()).toISOString(), expiresAt);
  return { token, expiresAt };
}
function findSession(token) {
  return getDb().prepare(
    `SELECT id, user_id, expires_at, revoked_at FROM sessions
       WHERE token_hash = ?`
  ).get(hashSessionToken(token));
}
function resolveSessionUser(token) {
  if (!token) return null;
  const row = findSession(token);
  if (!row || row.revoked_at) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  const user = getDb().prepare(
    `SELECT id, phone, role, display_name, level, xp, reputation,
              adopted_districts, badges, created_at
       FROM users WHERE id = ? AND deleted_at IS NULL`
  ).get(row.user_id);
  if (!user) return null;
  getDb().prepare("UPDATE sessions SET expires_at = ? WHERE id = ?").run(
    new Date(Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1e3).toISOString(),
    row.id
  );
  return user;
}
function revokeSession(token) {
  if (!token) return;
  getDb().prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?").run((/* @__PURE__ */ new Date()).toISOString(), hashSessionToken(token));
}
function revokeAllUserSessions(userId) {
  getDb().prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run((/* @__PURE__ */ new Date()).toISOString(), userId);
}
function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}
function sessionCookie(token, secure) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_TTL_DAYS * 24 * 3600}`
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}
function clearedSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}
function attachUser(req, _res, next) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  req.sessionToken = token;
  req.user = resolveSessionUser(token) ?? void 0;
  next();
}
function readSessionToken(req) {
  return parseCookies(req.headers.cookie)[SESSION_COOKIE];
}

// server/routes/auth.ts
import { Router } from "express";
import { z } from "zod";

// server/rateLimit.ts
var buckets = /* @__PURE__ */ new Map();
function clientIp(req) {
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}
function rateLimit(req, context, rule) {
  const key = `${context}:${clientIp(req)}`;
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { hits: [] };
    buckets.set(key, bucket);
  }
  bucket.hits = bucket.hits.filter((t) => now - t < rule.windowSec * 1e3);
  if (bucket.hits.length >= rule.max) {
    const oldest = bucket.hits[0];
    const retryAfter = Math.max(1, Math.ceil((oldest + rule.windowSec * 1e3 - now) / 1e3));
    throw tooMany(
      `Trop de requ\xEAtes. R\xE9essayez dans ${retryAfter} s.`,
      retryAfter
    );
  }
  bucket.hits.push(now);
  if (buckets.size > 5e3) {
    for (const [k, b] of buckets) {
      if (b.hits.length === 0 || now - b.hits[b.hits.length - 1] > 36e5) {
        buckets.delete(k);
      }
    }
  }
}

// server/sms.ts
var MockSmsSender = class {
  constructor() {
    this.name = "mock";
  }
  async send(phone, body) {
    const ref = `mock-${Date.now().toString(36)}`;
    console.info(`[sms:mock] \u2192 ${phone} :: ${body} (ref ${ref})`);
    return ref;
  }
};
var TwilioSmsSender = class {
  constructor() {
    this.name = "twilio";
  }
  async send(phone, body) {
    const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
    const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
    const from = process.env.TWILIO_FROM?.trim();
    if (!accountSid || !authToken || !from) {
      throw new Error("Twilio mal configur\xE9 (TWILIO_ACCOUNT_SID/AUTH_TOKEN/FROM).");
    }
    const params = new URLSearchParams({ To: phone, From: from, Body: body });
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: params.toString()
      }
    );
    if (!res.ok) {
      throw new Error(`Twilio a r\xE9pondu ${res.status}.`);
    }
    const json = await res.json();
    return json.sid;
  }
};
var cached = null;
function getSmsSender() {
  if (cached) return cached;
  const provider = process.env.SMS_PROVIDER?.trim().toLowerCase();
  cached = provider === "twilio" ? new TwilioSmsSender() : new MockSmsSender();
  return cached;
}
function otpDevEchoAllowed() {
  const provider = process.env.SMS_PROVIDER?.trim().toLowerCase();
  return provider === "mock" && process.env.NODE_ENV !== "production";
}

// server/audit.ts
function audit(action, userId, metadata = {}) {
  try {
    getDb().prepare(
      "INSERT INTO audit_log (user_id, action, metadata, created_at) VALUES (?, ?, ?, ?)"
    ).run(userId, action, JSON.stringify(metadata), (/* @__PURE__ */ new Date()).toISOString());
  } catch (err) {
    console.error("[audit] \xE9chec d\u2019\xE9criture:", err);
  }
}
function maskPhone(phone) {
  if (phone.length < 6) return "\u2022\u2022\u2022";
  const head = phone.slice(0, 8);
  const tail = phone.slice(-3);
  return `${head}\u2022\u2022 \u2022\u2022\u2022 ${tail}`;
}

// server/users.ts
function levelFromXp(xp) {
  return Math.floor(Math.sqrt(Math.max(0, xp) / 50)) + 1;
}
function upsertUserByPhone(phone) {
  const db2 = getDb();
  const now = (/* @__PURE__ */ new Date()).toISOString();
  let user = db2.prepare(
    `SELECT id, phone, role, display_name, level, xp, reputation,
              adopted_districts, badges, created_at
       FROM users WHERE phone = ? AND deleted_at IS NULL`
  ).get(phone);
  if (!user) {
    const info = db2.prepare(
      `INSERT INTO users (phone, role, display_name, level, xp, reputation,
                            adopted_districts, badges, created_at, last_login_at)
         VALUES (?, 'citizen', NULL, 1, 0, 0, '[]', ?, ?, ?)`
    ).run(phone, JSON.stringify(["early_adopter"]), now, now);
    user = db2.prepare(
      `SELECT id, phone, role, display_name, level, xp, reputation,
                adopted_districts, badges, created_at
         FROM users WHERE id = ?`
    ).get(info.lastInsertRowid);
    audit("user.created", user.id, { phone: maskPhone(phone) });
    return { user, isNew: true };
  }
  db2.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(
    now,
    user.id
  );
  return { user, isNew: false };
}
function publicUser(u) {
  return {
    id: u.id,
    phone_masked: maskPhone(u.phone),
    role: u.role,
    display_name: u.display_name,
    level: u.level,
    xp: u.xp,
    xp_next_level: xpForNextLevel(u.level),
    reputation: u.reputation,
    adopted_districts: JSON.parse(u.adopted_districts),
    badges: JSON.parse(u.badges),
    created_at: u.created_at
  };
}
function xpForNextLevel(level) {
  return 50 * level * level;
}
function awardXp(userId, amount, reason) {
  const db2 = getDb();
  const row = db2.prepare("SELECT xp, level FROM users WHERE id = ? AND deleted_at IS NULL").get(userId);
  if (!row) throw new Error("Utilisateur introuvable.");
  const xp = row.xp + amount;
  const level = levelFromXp(xp);
  const leveledUp = level > row.level;
  db2.prepare("UPDATE users SET xp = ?, level = ? WHERE id = ?").run(
    xp,
    level,
    userId
  );
  audit("user.xp", userId, { amount, reason, leveled_up: leveledUp });
  return { xp, level, leveledUp };
}

// server/routes/auth.ts
var OTP_TTL_SEC = 5 * 60;
var OTP_RESEND_SEC = 60;
var OTP_MAX_ATTEMPTS = 3;
function normalizePhone(input) {
  const digits = input.replace(/[^\d+]/g, "");
  let local;
  if (digits.startsWith("+237")) local = digits.slice(4);
  else if (digits.startsWith("237")) local = digits.slice(3);
  else if (digits.startsWith("+")) local = "";
  else local = digits;
  if (!/^6\d{8}$/.test(local)) {
    throw badRequest(
      "Num\xE9ro invalide. Format attendu : 6XX XX XX XX (mobile camerounais).",
      "invalid_phone"
    );
  }
  return `+237${local}`;
}
var RequestSchema = z.object({
  phone: z.string().min(6).max(24)
});
function latestOtp(phone) {
  return getDb().prepare(
    `SELECT id, code_hash, attempts, expires_at, consumed_at
       FROM otp_codes WHERE phone = ? AND consumed_at IS NULL
       ORDER BY id DESC LIMIT 1`
  ).get(phone);
}
function createAuthOtpRouter(isSecure) {
  const r = Router();
  r.post(
    "/otp/request",
    wrap(async (req, res) => {
      rateLimit(req, "otp-request-ip", { windowSec: 3600, max: 5 });
      const parsed = RequestSchema.safeParse(req.body);
      if (!parsed.success) throw badRequest("Corps de requ\xEAte invalide.");
      const phone = normalizePhone(parsed.data.phone);
      rateLimit(req, `otp-request-phone:${phone}`, { windowSec: 600, max: 3 });
      const existing = latestOtp(phone);
      const now = Date.now();
      if (existing) {
        const ageSec = (now - new Date(existing.expires_at).getTime() + OTP_TTL_SEC * 1e3) / 1e3;
        if (ageSec < OTP_RESEND_SEC) {
          throw new ApiError(
            429,
            "rate_limited",
            `Un code a d\xE9j\xE0 \xE9t\xE9 envoy\xE9. Renvoi possible dans ${Math.ceil(OTP_RESEND_SEC - ageSec)} s.`
          );
        }
      }
      const code = newOtpCode();
      const expiresAt = new Date(now + OTP_TTL_SEC * 1e3).toISOString();
      getDb().prepare(
        `INSERT INTO otp_codes (phone, code_hash, attempts, created_at, expires_at)
           VALUES (?, ?, 0, ?, ?)`
      ).run(phone, hashOtp(phone, code), new Date(now).toISOString(), expiresAt);
      const sender = getSmsSender();
      const smsRef = await sender.send(
        phone,
        `Douala Diorama Maps \u2014 votre code est ${code}. Valable ${OTP_TTL_SEC / 60} min.`
      );
      audit("auth.otp_request", null, { phone: maskPhone(phone), sms_ref: smsRef });
      res.json({
        phone_masked: maskPhone(phone),
        expires_in: OTP_TTL_SEC,
        resend_after: OTP_RESEND_SEC,
        ...otpDevEchoAllowed() ? { dev_code: code } : {}
      });
    })
  );
  const VerifySchema = z.object({
    phone: z.string().min(6).max(24),
    code: z.string().regex(/^\d{6}$/, "Code \xE0 6 chiffres requis.")
  });
  r.post(
    "/otp/verify",
    wrap(async (req, res) => {
      const parsed = VerifySchema.safeParse(req.body);
      if (!parsed.success) throw badRequest("Corps de requ\xEAte invalide.");
      const phone = normalizePhone(parsed.data.phone);
      rateLimit(req, `otp-verify:${phone}`, { windowSec: 900, max: 10 });
      const row = latestOtp(phone);
      if (!row) {
        throw new ApiError(404, "no_code", "Aucun code en attente pour ce num\xE9ro.");
      }
      if (new Date(row.expires_at).getTime() < Date.now()) {
        throw new ApiError(410, "expired", "Code expir\xE9 \u2014 demandez-en un nouveau.");
      }
      if (row.attempts >= OTP_MAX_ATTEMPTS) {
        throw new ApiError(
          410,
          "locked",
          "Trop d\u2019essais \u2014 demandez un nouveau code."
        );
      }
      if (!safeEqual(row.code_hash, hashOtp(phone, parsed.data.code))) {
        const attempts = row.attempts + 1;
        getDb().prepare("UPDATE otp_codes SET attempts = ? WHERE id = ?").run(
          attempts,
          row.id
        );
        throw new ApiError(
          401,
          "bad_code",
          `Code incorrect. ${OTP_MAX_ATTEMPTS - attempts} essai(s) restant(s).`
        );
      }
      getDb().prepare("UPDATE otp_codes SET consumed_at = ? WHERE id = ?").run((/* @__PURE__ */ new Date()).toISOString(), row.id);
      const { user, isNew } = upsertUserByPhone(phone);
      const { token } = createSession(user.id);
      audit("auth.login", user.id, { phone: maskPhone(phone), new: isNew });
      res.setHeader("Set-Cookie", sessionCookie(token, isSecure));
      res.json({ user: publicUser(user), new_account: isNew });
    })
  );
  r.post(
    "/logout",
    wrap(async (req, res) => {
      const token = readSessionToken(req);
      if (token) {
        revokeSession(token);
        audit("auth.logout", null, {});
      }
      res.setHeader("Set-Cookie", clearedSessionCookie());
      res.json({ ok: true });
    })
  );
  return r;
}

// server/routes/me.ts
import { Router as Router2 } from "express";
function requireUser(req) {
  if (!req.user) throw unauthorized();
  return req.user;
}
function createMeRouter() {
  const r = Router2();
  r.get(
    "/",
    wrap(async (req, res) => {
      const user = requireUser(req);
      res.json({ user: publicUser(user) });
    })
  );
  r.put(
    "/",
    wrap(async (req, res) => {
      const user = requireUser(req);
      const displayName = typeof req.body?.display_name === "string" ? req.body.display_name.trim().slice(0, 40) : null;
      if (displayName !== null && displayName.length < 2) {
        throw badRequest("Nom d\u2019affichage trop court (2 caract\xE8res minimum).");
      }
      const adopted = Array.isArray(req.body?.adopted_districts) ? req.body.adopted_districts.filter((d) => typeof d === "string").filter((d) => ["akwa", "bonanjo", "bonapriso"].includes(d)).slice(0, 3) : null;
      const db2 = getDb();
      if (displayName !== null) {
        db2.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(
          displayName,
          user.id
        );
      }
      if (adopted !== null) {
        db2.prepare("UPDATE users SET adopted_districts = ? WHERE id = ?").run(
          JSON.stringify(adopted),
          user.id
        );
      }
      audit("user.profile_update", user.id, { display_name: displayName !== null, adopted });
      const fresh = db2.prepare(
        `SELECT id, phone, role, display_name, level, xp, reputation,
                  adopted_districts, badges, created_at
           FROM users WHERE id = ?`
      ).get(user.id);
      res.json({ user: publicUser(fresh) });
    })
  );
  r.get(
    "/export",
    wrap(async (req, res) => {
      const user = requireUser(req);
      const db2 = getDb();
      const favorites = db2.prepare("SELECT osm_id, created_at FROM favorites WHERE user_id = ?").all(user.id);
      const claims = db2.prepare(
        "SELECT osm_id, pack, status, monthly_xaf, created_at FROM claims WHERE user_id = ?"
      ).all(user.id);
      const reviews = db2.prepare(
        "SELECT osm_id, rating_overall, rating_detail, comment, created_at FROM reviews WHERE user_id = ?"
      ).all(user.id);
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="ddm-donnees-personnelles.json"'
      );
      res.json({
        exported_at: (/* @__PURE__ */ new Date()).toISOString(),
        profile: publicUser(user),
        favorites,
        claims,
        reviews
      });
    })
  );
  r.delete(
    "/",
    wrap(async (req, res) => {
      const user = requireUser(req);
      const db2 = getDb();
      const now = (/* @__PURE__ */ new Date()).toISOString();
      db2.prepare(
        `UPDATE users SET deleted_at = ?, phone = ?, display_name = NULL,
                          badges = '[]', adopted_districts = '[]'
         WHERE id = ?`
      ).run(now, `deleted-${user.id}@deleted`, user.id);
      db2.prepare("DELETE FROM favorites WHERE user_id = ?").run(user.id);
      revokeAllUserSessions(user.id);
      audit("user.deleted", user.id, {});
      res.json({ ok: true, deleted_at: now });
    })
  );
  return r;
}

// server/routes/favorites.ts
import { Router as Router3 } from "express";
import { z as z2 } from "zod";
var FAVORITE_XP = 2;
var OsmIdSchema = z2.string().regex(/^[a-z]{1,2}_?\d{1,12}$/i, "Identifiant de lieu invalide (ex. w123456 ou b_299546526).");
function createFavoritesRouter() {
  const r = Router3();
  r.use((req, _res, next) => {
    if (!req.user) return next(unauthorized());
    next();
  });
  r.get(
    "/",
    wrap(async (req, res) => {
      const rows = getDb().prepare(
        "SELECT osm_id, created_at FROM favorites WHERE user_id = ? ORDER BY created_at DESC"
      ).all(req.user.id);
      res.json({
        favorites: rows.map((row) => ({
          osm_id: row.osm_id,
          created_at: row.created_at
        }))
      });
    })
  );
  r.put(
    "/:osmId",
    wrap(async (req, res) => {
      const parsed = OsmIdSchema.safeParse(req.params.osmId);
      if (!parsed.success) throw badRequest("Identifiant de lieu invalide.");
      const db2 = getDb();
      const existing = db2.prepare("SELECT 1 AS x FROM favorites WHERE user_id = ? AND osm_id = ?").get(req.user.id, parsed.data);
      if (existing) {
        res.json({ ok: true, already: true });
        return;
      }
      db2.prepare(
        "INSERT INTO favorites (user_id, osm_id, created_at) VALUES (?, ?, ?)"
      ).run(req.user.id, parsed.data, (/* @__PURE__ */ new Date()).toISOString());
      awardXp(req.user.id, FAVORITE_XP, "favorite.add");
      audit("favorite.add", req.user.id, { osm_id: parsed.data });
      res.json({ ok: true, already: false, xp_gained: FAVORITE_XP });
    })
  );
  r.delete(
    "/:osmId",
    wrap(async (req, res) => {
      const parsed = OsmIdSchema.safeParse(req.params.osmId);
      if (!parsed.success) throw badRequest("Identifiant de lieu invalide.");
      const info = getDb().prepare("DELETE FROM favorites WHERE user_id = ? AND osm_id = ?").run(req.user.id, parsed.data);
      if (info.changes > 0) audit("favorite.remove", req.user.id, {});
      res.json({ ok: true, removed: info.changes > 0 });
    })
  );
  return r;
}

// server/routes/claims.ts
import { Router as Router4 } from "express";
import { z as z3 } from "zod";

// server/security.ts
import crypto2 from "crypto";
function securityHeaders() {
  return (req, res, next) => {
    const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        "script-src 'self' https://maps.googleapis.com https://maps.gstatic.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "img-src 'self' data: blob: https://maps.googleapis.com https://maps.gstatic.com https://*.googleusercontent.com https://*.ggpht.com",
        "connect-src 'self' https://maps.googleapis.com",
        "worker-src 'self' blob:",
        "manifest-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'"
      ].join("; ")
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(self), payment=(self)"
    );
    if (isHttps) {
      res.setHeader(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains"
      );
    }
    next();
  };
}
function webhookSecret() {
  const value = process.env.PAYMENT_WEBHOOK_SECRET?.trim();
  if (value && value.length >= 16) return value;
  return "dev-payment-webhook-secret-do-not-use-in-prod";
}
function requireWebhookSecretInProduction() {
  const value = process.env.PAYMENT_WEBHOOK_SECRET?.trim();
  if (process.env.NODE_ENV === "production" && (!value || value.length < 16)) {
    throw new Error(
      "PAYMENT_WEBHOOK_SECRET doit \xEAtre d\xE9finie (\u2265 16 caract\xE8res) en production."
    );
  }
}
function verifyPaymentSignature(req) {
  const header = req.headers["x-ddm-signature"];
  if (typeof header !== "string") return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!match) return false;
  const raw = req.rawBody;
  if (!raw || raw.length === 0) return false;
  const expected = crypto2.createHmac("sha256", webhookSecret()).update(raw).digest("hex");
  return safeEqual(match[1].toLowerCase(), expected);
}

// server/routes/claims.ts
var CLAIM_PACKS = {
  trial: { label: "Essai", monthlyXaf: 0, durationDays: 30, features: ["Vitrine couleur 1 mois", "Fiche horaires"] },
  standard: { label: "Standard", monthlyXaf: 5e3, durationDays: 30, features: ["Vitrine couleur", "Fiche compl\xE8te", "Promotions"] },
  premium: { label: "Premium", monthlyXaf: 15e3, durationDays: 30, features: ["Tout Standard", "Vitrine 3D enrichie", "Qu\xEAtes marchandes", "Statistiques avanc\xE9es"] }
};
var CLAIM_XP = 25;
var CreateSchema = z3.object({
  osm_id: z3.string().regex(/^[a-z]{1,2}_?\d{1,12}$/i),
  pack: z3.enum(["trial", "standard", "premium"]),
  business_name: z3.string().trim().min(2).max(60),
  contact_name: z3.string().trim().min(2).max(60),
  phone: z3.string().trim().min(6).max(24)
});
function paymentRef() {
  const rnd = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `MOMO-${rnd}`;
}
function createClaimsRouter() {
  const r = Router4();
  r.get(
    "/packs",
    (_req, res) => {
      res.json({ packs: CLAIM_PACKS });
    }
  );
  r.post(
    "/webhooks/payments",
    wrap(async (req, res) => {
      rateLimit(req, "webhook-payments", { windowSec: 60, max: 60 });
      if (!verifyPaymentSignature(req)) {
        throw new ApiError(
          401,
          "invalid_signature",
          "Signature de webhook invalide ou absente."
        );
      }
      const parsed = z3.object({
        ref: z3.string().regex(/^MOMO-[A-Z0-9]{4,12}$/),
        status: z3.enum(["success", "failed"])
      }).safeParse(req.body);
      if (!parsed.success) throw badRequest("Corps de webhook invalide.");
      const { ref, status } = parsed.data;
      const db2 = getDb();
      const claim = db2.prepare("SELECT * FROM claims WHERE payment_ref = ?").get(ref);
      if (!claim || claim.status !== "pending_payment") {
        if (claim) {
          res.json({ ok: true, idempotent: true, claim_status: claim.status });
          return;
        }
        throw new ApiError(404, "not_found", `R\xE9f\xE9rence ${ref} inconnue.`);
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      if (status === "failed") {
        db2.prepare(`UPDATE claims SET status = 'cancelled', updated_at = ? WHERE id = ?`).run(
          now,
          claim.id
        );
        audit("claim.webhook_failed", claim.user_id, { osm_id: claim.osm_id, ref });
        res.json({ ok: true, cancelled: true });
        return;
      }
      db2.prepare(`UPDATE claims SET status = 'active', updated_at = ? WHERE id = ?`).run(
        now,
        claim.id
      );
      const wasCitizen = db2.prepare("SELECT role FROM users WHERE id = ?").get(claim.user_id)?.role === "citizen";
      if (wasCitizen) {
        db2.prepare(`UPDATE users SET role = 'merchant' WHERE id = ?`).run(claim.user_id);
      }
      awardXp(claim.user_id, CLAIM_XP, "claim.active");
      audit("claim.webhook_confirmed", claim.user_id, {
        osm_id: claim.osm_id,
        amount: claim.monthly_xaf,
        ref,
        promoted_merchant: wasCitizen
      });
      res.json({ ok: true, claim_status: "active", promoted_to_merchant: wasCitizen });
    })
  );
  r.use((req, _res, next) => {
    if (!req.user) return next(unauthorized());
    next();
  });
  r.get(
    "/mine",
    wrap(async (req, res) => {
      const rows = getDb().prepare(
        `SELECT id, osm_id, pack, status, monthly_xaf, payment_ref, created_at, updated_at
           FROM claims WHERE user_id = ? ORDER BY created_at DESC`
      ).all(req.user.id);
      res.json({ claims: rows });
    })
  );
  r.post(
    "/",
    wrap(async (req, res) => {
      rateLimit(req, "claims-create", { windowSec: 3600, max: 20 });
      const parsed = CreateSchema.safeParse(req.body);
      if (!parsed.success) throw badRequest("Champs de revendication invalides.");
      const { osm_id, pack, business_name, contact_name, phone } = parsed.data;
      const db2 = getDb();
      const existing = db2.prepare(
        `SELECT id, status FROM claims WHERE osm_id = ? AND status IN ('pending_payment','active','suspended')`
      ).get(osm_id);
      if (existing) {
        throw new ApiError(
          409,
          "already_claimed",
          "Ce b\xE2timent est d\xE9j\xE0 revendiqu\xE9 ou en cours de revendication."
        );
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const price = CLAIM_PACKS[pack].monthlyXaf;
      const ref = price > 0 ? paymentRef() : null;
      const info = db2.prepare(
        `INSERT INTO claims (user_id, osm_id, pack, status, monthly_xaf, payment_ref, created_at, updated_at)
           VALUES (?, ?, ?, 'pending_payment', ?, ?, ?, ?)`
      ).run(req.user.id, osm_id, pack, price, ref, now, now);
      audit("claim.created", req.user.id, { osm_id, pack, price });
      res.status(201).json({
        claim: {
          id: Number(info.lastInsertRowid),
          osm_id,
          pack,
          status: "pending_payment",
          monthly_xaf: price,
          payment_ref: ref,
          created_at: now,
          updated_at: now
        },
        next_step: price === 0 ? "activate_trial" : "pay",
        // Mode agrégateur simulé : référence affichée au marchand pour payer.
        payment: price > 0 ? { provider: "mobile-money-sandbox", ref, amount_xaf: price } : null,
        business: { business_name, contact_name, phone }
      });
    })
  );
  r.post(
    "/:id/confirm-payment",
    wrap(async (req, res) => {
      if (process.env.PAYMENT_SANDBOX === "false") {
        throw new ApiError(
          403,
          "sandbox_disabled",
          "Confirmation directe d\xE9sactiv\xE9e : le paiement est confirm\xE9 par le webhook de l\u2019agr\xE9gateur."
        );
      }
      const db2 = getDb();
      const claim = db2.prepare("SELECT * FROM claims WHERE id = ? AND user_id = ?").get(Number(req.params.id), req.user.id);
      if (!claim) throw new ApiError(404, "not_found", "Revendication introuvable.");
      if (claim.status !== "pending_payment") {
        throw new ApiError(409, "bad_state", `Revendication d\xE9j\xE0 dans l'\xE9tat ${claim.status}.`);
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      db2.prepare(
        `UPDATE claims SET status = 'active', updated_at = ? WHERE id = ?`
      ).run(now, claim.id);
      const wasCitizen = req.user.role === "citizen";
      if (wasCitizen) {
        db2.prepare(`UPDATE users SET role = 'merchant' WHERE id = ?`).run(req.user.id);
      }
      awardXp(req.user.id, CLAIM_XP, "claim.active");
      audit("claim.payment_confirmed", req.user.id, {
        osm_id: claim.osm_id,
        amount: claim.monthly_xaf,
        promoted_merchant: wasCitizen
      });
      res.json({
        claim: { ...claim, status: "active", updated_at: now },
        promoted_to_merchant: wasCitizen
      });
    })
  );
  r.post(
    "/:id/cancel",
    wrap(async (req, res) => {
      const db2 = getDb();
      const info = db2.prepare(
        `UPDATE claims SET status = 'cancelled', updated_at = ?
           WHERE id = ? AND user_id = ? AND status = 'pending_payment'`
      ).run((/* @__PURE__ */ new Date()).toISOString(), Number(req.params.id), req.user.id);
      if (info.changes === 0) {
        throw new ApiError(409, "bad_state", "Aucune revendication annulable.");
      }
      audit("claim.cancelled", req.user.id, { claim_id: Number(req.params.id) });
      res.json({ ok: true });
    })
  );
  return r;
}

// server/routes/places.ts
import { Router as Router5 } from "express";
import { z as z4 } from "zod";
var REVIEW_XP = 10;
var ASPECTS = ["accueil", "qualite", "prix", "rapidite"];
var CreateReviewSchema = z4.object({
  rating_overall: z4.number().int().min(1).max(5),
  rating_detail: z4.record(z4.string(), z4.number().int().min(1).max(5)).optional().default({}),
  comment: z4.string().trim().max(600).optional().default("")
});
function reviewWeight(reputation) {
  return 1 + Math.min(reputation ?? 0, 20) / 10;
}
function summarize(rows) {
  if (rows.length === 0) {
    return {
      count: 0,
      average: null,
      weighted_average: null,
      aspects: {},
      distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
    };
  }
  const sum = rows.reduce((acc, r) => acc + r.rating_overall, 0);
  let weightedSum = 0;
  let weightTotal = 0;
  for (const r of rows) {
    const w = reviewWeight(r.reputation);
    weightedSum += r.rating_overall * w;
    weightTotal += w;
  }
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const r of rows) distribution[r.rating_overall] += 1;
  const aspects = {};
  for (const aspect of ASPECTS) {
    const values = [];
    for (const r of rows) {
      const detail = JSON.parse(r.rating_detail);
      if (typeof detail[aspect] === "number") values.push(detail[aspect]);
    }
    if (values.length > 0) {
      aspects[aspect] = {
        average: Math.round(values.reduce((a, b) => a + b, 0) / values.length * 10) / 10,
        count: values.length
      };
    }
  }
  return {
    count: rows.length,
    average: Math.round(sum / rows.length * 10) / 10,
    weighted_average: Math.round(weightedSum / weightTotal * 10) / 10,
    aspects,
    distribution
  };
}
function createPlacesRouter() {
  const r = Router5();
  r.get(
    "/:osmId/reviews",
    wrap(async (req, res) => {
      const osmId = String(req.params.osmId);
      if (!/^[a-z]{1,2}_?\d{1,12}$/i.test(osmId)) throw badRequest("Identifiant de lieu invalide.");
      const db2 = getDb();
      const rows = db2.prepare(
        `SELECT r.id, r.osm_id, r.user_id, r.rating_overall, r.rating_detail, r.comment, r.created_at,
                  u.display_name, u.level, u.reputation
           FROM reviews r LEFT JOIN users u ON u.id = r.user_id AND u.deleted_at IS NULL
           WHERE r.osm_id = ? ORDER BY r.created_at DESC`
      ).all(osmId);
      res.json({
        reviews: rows.map((row) => ({
          id: row.id,
          rating_overall: row.rating_overall,
          rating_detail: JSON.parse(row.rating_detail),
          comment: row.comment,
          created_at: row.created_at,
          mine: req.user ? row.user_id === req.user.id : false,
          author: row.display_name ?? `Citoyen #${row.user_id}`,
          author_level: row.level ?? 1
        })),
        summary: summarize(rows)
      });
    })
  );
  r.post(
    "/:osmId/reviews",
    wrap(async (req, res) => {
      if (!req.user) throw unauthorized();
      rateLimit(req, "reviews-create", { windowSec: 3600, max: 30 });
      const osmId = String(req.params.osmId);
      if (!/^[a-z]{1,2}_?\d{1,12}$/i.test(osmId)) throw badRequest("Identifiant de lieu invalide.");
      const parsed = CreateReviewSchema.safeParse(req.body);
      if (!parsed.success) throw badRequest("Avis invalide (note 1 \xE0 5 requise).");
      const detail = {};
      for (const aspect of ASPECTS) {
        const v = parsed.data.rating_detail?.[aspect];
        if (typeof v === "number") detail[aspect] = v;
      }
      const db2 = getDb();
      const existing = db2.prepare("SELECT id FROM reviews WHERE osm_id = ? AND user_id = ?").get(osmId, req.user.id);
      if (existing) {
        db2.prepare(
          `UPDATE reviews SET rating_overall = ?, rating_detail = ?, comment = ?, created_at = ?
           WHERE id = ?`
        ).run(
          parsed.data.rating_overall,
          JSON.stringify(detail),
          parsed.data.comment,
          (/* @__PURE__ */ new Date()).toISOString(),
          existing.id
        );
        audit("review.updated", req.user.id, { osm_id: osmId });
        res.json({ ok: true, updated: true });
        return;
      }
      db2.prepare(
        `INSERT INTO reviews (osm_id, user_id, rating_overall, rating_detail, comment, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        osmId,
        req.user.id,
        parsed.data.rating_overall,
        JSON.stringify(detail),
        parsed.data.comment,
        (/* @__PURE__ */ new Date()).toISOString()
      );
      awardXp(req.user.id, REVIEW_XP, "review.published");
      db2.prepare("UPDATE users SET reputation = reputation + 1 WHERE id = ?").run(
        req.user.id
      );
      audit("review.published", req.user.id, { osm_id: osmId });
      res.status(201).json({ ok: true, updated: false, xp_gained: REVIEW_XP });
    })
  );
  return r;
}

// server/routes/merchant.ts
import { Router as Router6 } from "express";
function estimateViews(claim) {
  const ageDays = Math.max(
    1,
    Math.floor((Date.now() - new Date(claim.created_at).getTime()) / 864e5)
  );
  const packBoost = claim.pack === "premium" ? 1.6 : claim.pack === "standard" ? 1.2 : 1;
  const seed = claim.id * 2654435761 % 97;
  const impressions = Math.round((240 + seed * 3) * ageDays * packBoost);
  const visits = Math.round(impressions * (0.08 + seed % 7 / 100));
  const conversions = Math.round(visits * (0.05 + seed % 5 / 150));
  return { impressions, visits, conversions, age_days: ageDays };
}
function createMerchantRouter() {
  const r = Router6();
  r.use((req, _res, next) => {
    if (!req.user) return next(unauthorized());
    next();
  });
  r.get(
    "/overview",
    wrap(async (req, res) => {
      const db2 = getDb();
      const claims = db2.prepare(
        `SELECT id, osm_id, pack, status, monthly_xaf, payment_ref, created_at, updated_at
           FROM claims WHERE user_id = ? ORDER BY created_at DESC`
      ).all(req.user.id);
      const active = claims.filter((c) => c.status === "active");
      const reviewsByPlace = Object.fromEntries(
        active.map((c) => {
          const row = db2.prepare(
            `SELECT COUNT(*) AS n, ROUND(AVG(rating_overall), 1) AS avg
               FROM reviews WHERE osm_id = ?`
          ).get(c.osm_id);
          return [c.osm_id, { count: row.n, average: row.avg }];
        })
      );
      const monthlyTotal = active.reduce(
        (acc, c) => acc + (c.monthly_xaf ?? CLAIM_PACKS[c.pack]?.monthlyXaf ?? 0),
        0
      );
      res.json({
        merchant: {
          role: req.user.role,
          since: active[0]?.created_at ?? null
        },
        claims: claims.map((c) => ({
          ...c,
          pack_label: CLAIM_PACKS[c.pack]?.label ?? c.pack,
          stats: c.status === "active" ? estimateViews(c) : null,
          reviews: reviewsByPlace[c.osm_id] ?? { count: 0, average: null }
        })),
        billing: {
          monthly_total_xaf: monthlyTotal,
          // Historique facturable : une ligne par revendication active.
          history: active.map((c) => ({
            claim_id: c.id,
            osm_id: c.osm_id,
            amount_xaf: c.monthly_xaf ?? 0,
            since: c.created_at
          }))
        },
        totals: {
          active_claims: active.length,
          reviews_received: Object.values(reviewsByPlace).reduce((a, v) => a + v.count, 0)
        }
      });
    })
  );
  return r;
}

// server/routes/admin.ts
import { Router as Router7 } from "express";
function createAdminRouter() {
  const r = Router7();
  r.use((req, _res, next) => {
    if (!req.user) return next(new ApiError(401, "unauthorized", "Session requise."));
    if (req.user.role !== "admin") {
      return next(
        new ApiError(403, "forbidden", "R\xE9serv\xE9 aux administrateurs.")
      );
    }
    next();
  });
  r.get(
    "/metrics",
    wrap(async (req, res) => {
      const db2 = getDb();
      const now = /* @__PURE__ */ new Date();
      const cutoff24h = new Date(now.getTime() - 24 * 36e5).toISOString();
      const cutoff14d = new Date(now.getTime() - 14 * 24 * 36e5).toISOString().slice(0, 10);
      const signups = db2.prepare(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n
           FROM users WHERE deleted_at IS NULL AND created_at >= ?
           GROUP BY day ORDER BY day`
      ).all(`${cutoff14d}`);
      const stale = db2.prepare(
        `SELECT id, user_id, osm_id, pack, created_at FROM claims
           WHERE status = 'pending_payment' AND created_at < ?`
      ).all(cutoff24h);
      const xpRows = db2.prepare(
        `SELECT metadata FROM audit_log WHERE action = 'user.xp'`
      ).all();
      let xpDistributed = 0;
      const xpByReason = {};
      for (const row of xpRows) {
        try {
          const meta = JSON.parse(row.metadata);
          if (typeof meta.amount === "number") {
            xpDistributed += meta.amount;
            if (meta.reason) {
              xpByReason[meta.reason] = (xpByReason[meta.reason] ?? 0) + meta.amount;
            }
          }
        } catch {
        }
      }
      const adoptRows = db2.prepare(
        `SELECT adopted_districts FROM users WHERE deleted_at IS NULL`
      ).all();
      const districts = {};
      for (const row of adoptRows) {
        try {
          for (const d of JSON.parse(row.adopted_districts)) {
            districts[d] = (districts[d] ?? 0) + 1;
          }
        } catch {
        }
      }
      const topDistricts = Object.entries(districts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([district, adopters]) => ({ district, adopters }));
      const counters = {
        users: db2.prepare("SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL").get().n,
        merchants: db2.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'merchant'").get().n,
        active_claims: db2.prepare(
          "SELECT COUNT(*) AS n FROM claims WHERE status IN ('active','suspended')"
        ).get().n,
        reviews: db2.prepare("SELECT COUNT(*) AS n FROM reviews").get().n,
        audit_entries: db2.prepare("SELECT COUNT(*) AS n FROM audit_log").get().n
      };
      res.json({
        generated_at: now.toISOString(),
        signups_per_day: signups,
        abandoned_payment_tunnels: {
          count: stale.length,
          claims: stale
        },
        gamification: {
          xp_distributed: xpDistributed,
          xp_by_reason: xpByReason
        },
        top_districts: topDistricts,
        counters
      });
    })
  );
  return r;
}

// server/routes/v1.ts
function createApiV1Router() {
  const router = Router8();
  router.use(attachUser);
  const isSecure = process.env.APP_URL?.startsWith("https://") === true || process.env.FORCE_SECURE_COOKIE === "1";
  router.get("/health", (_req, res) => {
    const db2 = getDb();
    migrate(db2);
    let writeOk = false;
    try {
      db2.exec(
        "CREATE TABLE IF NOT EXISTS _health_probe (id INTEGER PRIMARY KEY, at TEXT NOT NULL)"
      );
      const probe = db2.prepare("INSERT INTO _health_probe (at) VALUES (?)");
      probe.run((/* @__PURE__ */ new Date()).toISOString());
      const read = db2.prepare("SELECT COUNT(*) AS n FROM _health_probe").get();
      db2.prepare("DELETE FROM _health_probe").run();
      writeOk = read.n >= 1;
    } catch {
      writeOk = false;
    }
    const tables = db2.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'").get().n;
    res.json({
      status: writeOk ? "ok" : "degraded",
      api: "v1",
      db: { engine: "sqlite", tables, write_probe: writeOk ? "pass" : "fail" },
      time: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  router.use("/auth", createAuthOtpRouter(Boolean(isSecure)));
  router.use("/me", createMeRouter());
  router.use("/me/favorites", createFavoritesRouter());
  router.use("/claims", createClaimsRouter());
  router.use("/places", createPlacesRouter());
  router.use("/merchant", createMerchantRouter());
  router.use("/admin", createAdminRouter());
  router.use(apiErrorHandler);
  return router;
}

// server.ts
var PORT = Number(process.env.PORT) || 3e3;
var isProd = process.env.NODE_ENV === "production";
var dataPath = path2.resolve(process.cwd(), "src/data/doualaData.json");
var doualaDataset = JSON.parse(fs2.readFileSync(dataPath, "utf-8"));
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
var ShowcaseSchema = z5.object({
  shopName: z5.string().min(1).max(120),
  category: z5.string().min(1).max(60),
  summary: z5.string().max(500).default(""),
  catalogItems: z5.array(z5.string().max(120)).max(12).default([]),
  buildingName: z5.string().min(1).max(120),
  districtName: z5.string().min(1).max(80)
});
var VibeSchema = z5.object({
  districtName: z5.string().min(1).max(80),
  districtDescription: z5.string().max(500).default(""),
  venues: z5.array(
    z5.object({
      name: z5.string(),
      category: z5.string(),
      crowdLevel: z5.string(),
      hasPromo: z5.boolean(),
      summary: z5.string()
    })
  ).max(40)
});
var GroundingSchema = z5.object({
  districtName: z5.string().min(1).max(80),
  topic: z5.string().min(2).max(200)
});
var SemanticSearchSchema = z5.object({
  query: z5.string().min(2).max(200),
  districtId: z5.string().min(1).max(40)
});
var PlacesSearchSchema = z5.object({
  query: z5.string().min(2).max(160),
  lat: z5.number().finite(),
  lng: z5.number().finite()
});
var OverpassPipelineSchema = z5.object({
  mapId: z5.string().min(1).max(60).default("custom_extract"),
  name: z5.string().min(1).max(100).default("Extrait Douala"),
  bounds: z5.object({
    min_lon: z5.number().finite().min(9.5).max(9.95),
    min_lat: z5.number().finite().min(3.85).max(4.2),
    max_lon: z5.number().finite().min(9.5).max(9.95),
    max_lat: z5.number().finite().min(3.85).max(4.2)
  }),
  simplifyEpsilon: z5.number().min(0.2).max(12).default(1.4),
  snapRadius: z5.number().min(1).max(20).default(5),
  includeBuildings: z5.boolean().default(true)
});
var SemanticEnrichSchema = z5.object({
  mapName: z5.string().min(1).max(120),
  method: z5.enum(["vector_registration", "cv_skeletonization"]),
  imageBase64: z5.string().max(4e6).optional(),
  imageMimeType: z5.enum(["image/png", "image/jpeg", "image/webp"]).optional(),
  features: z5.array(
    z5.object({
      id: z5.string().min(1).max(60),
      target: z5.enum(["road", "park", "water", "landmark"]),
      currentClass: z5.string().max(40).optional(),
      currentLabel: z5.string().max(120).nullable().optional(),
      layer: z5.number().int().min(-1).max(1).optional(),
      confidence: z5.number().min(0).max(1),
      approxCenter: z5.tuple([z5.number(), z5.number()]),
      vertexCount: z5.number().int().min(1).max(1e4)
    })
  ).min(1).max(60)
});
async function startServer() {
  migrate(getDb());
  const pruneTimer = setInterval(() => pruneExpired(getDb()), 36e5);
  pruneTimer.unref?.();
  const app = express();
  app.set("trust proxy", process.env.TRUST_PROXY ?? false);
  app.use(securityHeaders());
  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      }
    })
  );
  requireWebhookSecretInProduction();
  app.use("/api/v1", createApiV1Router());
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
      const [cached2, queryResult] = await Promise.all([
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
      const ranked = cached2.filter((item) => districtId === "all" || item.districtId === districtId).map((item) => ({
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
  if (isProd || process.env.SERVE_STATIC === "1") {
    const distDir = path2.resolve(process.cwd(), "dist");
    if (!fs2.existsSync(path2.join(distDir, "index.html"))) {
      throw new Error(
        "dist/ est absent \u2014 lancez `npm run build` avant de servir en statique."
      );
    }
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path2.join(distDir, "index.html"));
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
