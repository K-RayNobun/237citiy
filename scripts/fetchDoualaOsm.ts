import fs from 'fs';
import path from 'path';
import {
  DOUALA_UNIFIED_BOUNDS,
  computeGeometryHash,
  douglasPeucker,
  polygonArea,
  projectLonLatToIr,
} from '../src/pipeline/irConverter';
import type {
  IrBuildingFootprint,
  MapIrV2,
  RawOsmElement,
  RawOsmResponse,
} from '../src/types/irV2';

const FAST_ENDPOINTS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

async function queryTile(bbox: string, limit: number, endpointIdx: number): Promise<RawOsmElement[]> {
  const query = `[out:json][timeout:14];way["building"](${bbox});out geom ${limit};`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const url = FAST_ENDPOINTS[(endpointIdx + attempt) % FAST_ENDPOINTS.length];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'DoualaDioramaMaps/1.1',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = (await res.json()) as RawOsmResponse;
      return data.elements ?? [];
    } catch {
      clearTimeout(timer);
    }
  }
  return [];
}

function convertBuildingElement(
  el: RawOsmElement,
  ir: MapIrV2
): IrBuildingFootprint | null {
  if (el.type !== 'way' || !el.geometry || el.geometry.length < 4) return null;
  const tags = el.tags ?? {};
  if (!tags.building) return null;

  const projected = el.geometry.map((g) =>
    projectLonLatToIr(g.lon, g.lat, ir.meta.geo_bounds, ir.meta.coord_space)
  );
  const first = projected[0];
  const last = projected[projected.length - 1];
  if (Math.hypot(first[0] - last[0], first[1] - last[1]) > 2.0) return null;

  const simplified = douglasPeucker(projected.slice(0, -1), 1.0);
  if (simplified.length < 3) return null;
  const area = polygonArea(simplified);
  if (area < 2.2) return null;

  // Clip out far-outside polygons
  const { width, height } = ir.meta.coord_space;
  const inside = simplified.some(([x, y]) => x >= 0 && x <= width && y >= 0 && y <= height);
  if (!inside) return null;

  const levelsRaw = Number(tags['building:levels']);
  const heightTag = Number(tags.height);
  const levels = Number.isFinite(levelsRaw) && levelsRaw > 0 ? Math.min(20, levelsRaw) : undefined;
  const heightM =
    Number.isFinite(heightTag) && heightTag > 2
      ? Math.min(68, heightTag)
      : levels
        ? levels * 3.4
        : 8.5;

  return {
    id: `b_${el.id}`,
    points: simplified.map(([x, y]) => [round1(x), round1(y)]),
    height_m: Number(heightM.toFixed(1)),
    levels,
    label: tags.name ?? null,
    confidence: 0.92,
  };
}

async function run() {
  const irPath = path.resolve(process.cwd(), 'src/data/doualaIrV2.json');
  const existing = JSON.parse(fs.readFileSync(irPath, 'utf-8')) as MapIrV2;
  const b = DOUALA_UNIFIED_BOUNDS;

  const buildingMap = new Map<string, IrBuildingFootprint>();
  for (const fb of existing.layers.buildings) {
    buildingMap.set(fb.id, {
      ...fb,
      points: fb.points.map(([x, y]) => [round1(x), round1(y)]),
    });
  }
  console.log(`Starting from ${buildingMap.size} existing real OSM buildings`);

  const rows = 6;
  const cols = 6;
  const latStep = (b.max_lat - b.min_lat) / rows;
  const lonStep = (b.max_lon - b.min_lon) / cols;
  const perTileCap = 95;

  const tiles: Array<{ label: string; bbox: string; idx: number }> = [];
  let idx = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const s = (b.min_lat + r * latStep).toFixed(5);
      const w = (b.min_lon + c * lonStep).toFixed(5);
      const n = (b.min_lat + (r + 1) * latStep).toFixed(5);
      const e = (b.min_lon + (c + 1) * lonStep).toFixed(5);
      tiles.push({ label: `[${r},${c}]`, bbox: `${s},${w},${n},${e}`, idx: idx++ });
    }
  }

  // Fetch in fast parallel batches of 4 alternating between overpass-rust and mail.ru
  const batchSize = 4;
  for (let i = 0; i < tiles.length; i += batchSize) {
    const batch = tiles.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (t) => {
        const els = await queryTile(t.bbox, perTileCap, t.idx);
        let added = 0;
        for (const el of els) {
          const conv = convertBuildingElement(el, existing);
          if (conv && !buildingMap.has(conv.id)) {
            buildingMap.set(conv.id, conv);
            added++;
          }
        }
        return `${t.label}:${els.length}(+${added})`;
      })
    );
    console.log(`Batch ${Math.floor(i / batchSize) + 1}/${Math.ceil(tiles.length / batchSize)}: ${results.join('  ')}`);
  }

  const allBuildings = Array.from(buildingMap.values());
  existing.layers.buildings = allBuildings;
  existing.meta.extracted_at = new Date().toISOString();

  const hash = computeGeometryHash(existing);
  existing.meta.geometry_hash = hash;
  if (existing.qa) {
    existing.qa.building_count = allBuildings.length;
    existing.qa.geometry_hash = hash;
    existing.qa.checked_at = existing.meta.extracted_at;
  }

  fs.writeFileSync(irPath, JSON.stringify(existing), 'utf-8');
  const sizeKB = Math.round(fs.statSync(irPath).size / 1024);

  // Verify spatial coverage across 3x3 macro-sectors of the board
  const sectors: Record<string, number> = {};
  for (const fb of allBuildings) {
    const [x, y] = fb.points[0];
    const sx = Math.min(2, Math.floor((x / existing.meta.coord_space.width) * 3));
    const sy = Math.min(2, Math.floor((y / existing.meta.coord_space.height) * 3));
    const k = `(${sx},${sy})`;
    sectors[k] = (sectors[k] ?? 0) + 1;
  }

  console.log('DONE!', {
    totalBuildings: allBuildings.length,
    roads: existing.layers.roads.length,
    parks: existing.layers.parks.length,
    sizeKB,
    hash,
    sectorCounts3x3: sectors,
  });
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
