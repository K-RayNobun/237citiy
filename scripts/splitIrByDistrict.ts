/**
 * Amélioration 3 — découpage géographique de l'IR v2 par quartier.
 *
 * Transforme le chunk monolithique doualaIrV2.json (2,99 Mo) en :
 *   - src/data/ir/core.json          : méta, topologie, eau, parcs, routes,
 *                                      style, QA (commun aux 3 quartiers)
 *   - src/data/ir/district_<id>.json : bâtiments + landmarks du quartier
 *
 * Chaque bâtiment est affecté au quartier le plus proche de son centroïde
 * (Akwa, Bonanjo, Bonapriso). Un visiteur qui ne regarde qu'un quartier ne
 * télécharge plus que ~1/3 des empreintes.
 *
 * Usage : npx tsx scripts/splitIrByDistrict.ts
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { irToLonLat } from '../src/pipeline/irConverter';
import type { MapIrV2, IrBuildingFootprint, IrLandmark } from '../src/types/irV2';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src/data/doualaIrV2.json');
const OUT_DIR = path.join(ROOT, 'src/data/ir');

interface DistrictCenter {
  id: 'akwa' | 'bonanjo' | 'bonapriso';
  lon: number;
  lat: number;
}

// Centres issus de doualaData.json (districts desservis par la maquette).
const DISTRICTS: DistrictCenter[] = [
  { id: 'akwa', lon: 9.7085, lat: 4.0511 },
  { id: 'bonanjo', lon: 9.6908, lat: 4.0429 },
  { id: 'bonapriso', lon: 9.6993, lat: 4.0268 },
];

function nearestDistrict(lon: number, lat: number): DistrictCenter['id'] {
  let best = DISTRICTS[0];
  let bestD = Infinity;
  for (const d of DISTRICTS) {
    // Distance euclidienne en degrés, pondérée par le cos(lat) pour l'axe lon.
    const dx = (d.lon - lon) * Math.cos((lat * Math.PI) / 180);
    const dy = d.lat - lat;
    const dist = dx * dx + dy * dy;
    if (dist < bestD) {
      bestD = dist;
      best = d;
    }
  }
  return best.id;
}

function main(): void {
  const ir = JSON.parse(fs.readFileSync(SRC, 'utf-8')) as MapIrV2;
  const { coord_space, geo_bounds } = ir.meta;

  const buildings: Record<string, IrBuildingFootprint[]> = {
    akwa: [],
    bonanjo: [],
    bonapriso: [],
  };
  const landmarks: Record<string, IrLandmark[]> = {
    akwa: [],
    bonanjo: [],
    bonapriso: [],
  };

  for (const b of ir.layers.buildings) {
    if (b.points.length === 0) continue;
    let cx = 0;
    let cy = 0;
    for (const [x, y] of b.points) {
      cx += x;
      cy += y;
    }
    const [lon, lat] = irToLonLat([cx / b.points.length, cy / b.points.length], geo_bounds, coord_space);
    buildings[nearestDistrict(lon, lat)].push(b);
  }

  for (const l of ir.layers.landmarks) {
    const [lon, lat] = irToLonLat(l.pos, geo_bounds, coord_space);
    landmarks[nearestDistrict(lon, lat)].push(l);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Noyau commun : tout sauf bâtiments/landmarks.
  const core: MapIrV2 = {
    ...ir,
    layers: {
      ...ir.layers,
      buildings: [],
      landmarks: [],
    },
  };
  const corePath = path.join(OUT_DIR, 'core.json');
  fs.writeFileSync(corePath, JSON.stringify(core));

  const report: string[] = [];
  let totalBuildings = 0;
  for (const d of DISTRICTS) {
    const filePath = path.join(OUT_DIR, `district_${d.id}.json`);
    const payload = { district: d.id, buildings: buildings[d.id], landmarks: landmarks[d.id] };
    fs.writeFileSync(filePath, JSON.stringify(payload));
    totalBuildings += buildings[d.id].length;
    report.push(
      `${d.id.padEnd(11)} ${String(buildings[d.id].length).padStart(6)} bâtiments, ` +
        `${String(landmarks[d.id].length).padStart(3)} landmarks, ` +
        `${(fs.statSync(filePath).size / 1024).toFixed(0)} Ko`
    );
  }

  const sum =
    fs.statSync(corePath).size +
    DISTRICTS.reduce(
      (acc, d) => acc + fs.statSync(path.join(OUT_DIR, `district_${d.id}.json`)).size,
      0
    );

  console.log('Découpage IR v2 par quartier — amélioration 3');
  console.log(report.join('\n'));
  console.log(
    `core.json    ${(fs.statSync(corePath).size / 1024).toFixed(0)} Ko (routes, eau, parcs, méta)\n` +
      `total       ${(sum / 1024 / 1024).toFixed(2)} Mo — intégrité: ${totalBuildings}/${ir.layers.buildings.length} bâtiments`
  );

  if (totalBuildings !== ir.layers.buildings.length) {
    console.error('ERREUR : des bâtiments ont été perdus au découpage !');
    process.exit(1);
  }
}

main();
