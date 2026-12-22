/**
 * Finalise l'IR v2 : calcule le hash de géométrie via le code canonique du projet,
 * verrouille la géométrie et met à jour les métriques QA.
 * Usage: bunx tsx scripts/finalizeIr.ts
 */
import fs from 'fs';
import path from 'path';
import {
  computeGeometryHash,
  computeDisconnectedEdgeRatio,
} from '../src/pipeline/irConverter';
import type { MapIrV2 } from '../src/types/irV2';

const irPath = path.resolve(process.cwd(), 'src/data/doualaIrV2.json');
const ir = JSON.parse(fs.readFileSync(irPath, 'utf-8')) as MapIrV2;

const hash = computeGeometryHash(ir);
ir.meta.geometry_hash = hash;
ir.meta.geometry_locked = true;
ir.meta.extracted_at = new Date().toISOString();

if (ir.qa) {
  ir.qa.geometry_hash = hash;
  ir.qa.checked_at = ir.meta.extracted_at;
  ir.qa.disconnected_edge_ratio = computeDisconnectedEdgeRatio(ir.layers.roads);
  ir.qa.node_count = ir.topology.nodes.length;
  ir.qa.road_count = ir.layers.roads.length;
  ir.qa.building_count = ir.layers.buildings.length;
}

fs.writeFileSync(irPath, JSON.stringify(ir));

const featured = ir.layers.buildings.filter((b) => (b as { featured?: boolean }).featured).length;
console.log('IR finalisé:', {
  hash,
  locked: ir.meta.geometry_locked,
  buildings: ir.layers.buildings.length,
  featured,
  featuredPct: `${((featured / ir.layers.buildings.length) * 100).toFixed(2)}%`,
  roads: ir.layers.roads.length,
  nodes: ir.topology.nodes.length,
  water: ir.layers.water.length,
  parks: ir.layers.parks.length,
  disconnected_edge_ratio: ir.qa?.disconnected_edge_ratio,
  sizeKB: Math.round(fs.statSync(irPath).size / 1024),
});
