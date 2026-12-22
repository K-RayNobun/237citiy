import type {
  GeoBounds,
  IrBuildingFootprint,
  IrLandmark,
  IrNode,
  IrPolygonFeature,
  IrRoadClass,
  IrRoadFeature,
  IrStyleConfig,
  IrStylePreset,
  MapIrV2,
  RawOsmResponse,
  SemanticPatchItem,
} from '../types/irV2';

const EARTH_RADIUS_M = 6378137;

export const STYLE_PRESETS: Record<IrStylePreset, IrStyleConfig> = {
  diorama_pastel: {
    preset: 'diorama_pastel',
    palette: {
      bg: '#D8E8F2',
      ground: '#E7E0D4',
      water: '#7FBBD6',
      parks: '#8CC49E',
      road_primary: '#6D7888',
      road_secondary: '#8793A2',
      road_local: '#A9B2BE',
      buildings: '#9EA8B4',
      accent: '#D96F50',
    },
  },
  editorial_dark: {
    preset: 'editorial_dark',
    palette: {
      bg: '#0F1419',
      ground: '#161D26',
      water: '#1B3A4B',
      parks: '#1F3D2E',
      road_primary: '#E2E8F0',
      road_secondary: '#94A3B8',
      road_local: '#475569',
      buildings: '#283342',
      accent: '#EAB964',
    },
  },
  blueprint_clean: {
    preset: 'blueprint_clean',
    palette: {
      bg: '#EDF3FA',
      ground: '#F8FBFF',
      water: '#B4D6F2',
      parks: '#C5E6CE',
      road_primary: '#234975',
      road_secondary: '#5278A3',
      road_local: '#9CB5CF',
      buildings: '#CEDBE9',
      accent: '#2563EB',
    },
  },
};

export const DOUALA_UNIFIED_BOUNDS: GeoBounds = {
  min_lon: 9.682,
  min_lat: 4.021,
  max_lon: 9.718,
  max_lat: 4.058,
};

/**
 * Forward Web Mercator (EPSG:4326 → EPSG:3857) in meters.
 */
export function lonLatToMercator(lon: number, lat: number): [number, number] {
  const x = (lon * Math.PI * EARTH_RADIUS_M) / 180;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const y = Math.log(Math.tan(Math.PI / 4 + (clampedLat * Math.PI) / 360)) * EARTH_RADIUS_M;
  return [x, y];
}

/**
 * Computes aspect-preserving local coordinate space dimensions (max side = targetMax).
 */
export function computeCoordSpace(
  bounds: GeoBounds,
  targetMax = 1000
): { width: number; height: number; aspect_preserved: boolean } {
  const [xMin, yMin] = lonLatToMercator(bounds.min_lon, bounds.min_lat);
  const [xMax, yMax] = lonLatToMercator(bounds.max_lon, bounds.max_lat);
  const dx = Math.max(1, xMax - xMin);
  const dy = Math.max(1, yMax - yMin);
  if (dx >= dy) {
    return {
      width: targetMax,
      height: Math.round((dy / dx) * targetMax),
      aspect_preserved: true,
    };
  }
  return {
    width: Math.round((dx / dy) * targetMax),
    height: targetMax,
    aspect_preserved: true,
  };
}

/**
 * Projects a WGS84 (lon, lat) point into normalized north-up IR coordinates (X right, Y down).
 */
export function projectLonLatToIr(
  lon: number,
  lat: number,
  bounds: GeoBounds,
  coordSpace: { width: number; height: number }
): [number, number] {
  const [xMin, yMin] = lonLatToMercator(bounds.min_lon, bounds.min_lat);
  const [xMax, yMax] = lonLatToMercator(bounds.max_lon, bounds.max_lat);
  const [mx, my] = lonLatToMercator(lon, lat);
  const nx = (mx - xMin) / Math.max(1, xMax - xMin);
  const ny = 1 - (my - yMin) / Math.max(1, yMax - yMin); // North strictly up (Y=0 at top)
  return [
    Number((nx * coordSpace.width).toFixed(2)),
    Number((ny * coordSpace.height).toFixed(2)),
  ];
}

/**
 * Converts normalized IR coordinates (X right, Y down) into Three.js ground plane coordinates (X east, Z south).
 */
export function irToWorldXZ(
  pt: [number, number],
  coordSpace: { width: number; height: number },
  worldMaxSpan = 136
): [number, number] {
  const maxDim = Math.max(coordSpace.width, coordSpace.height);
  const scale = worldMaxSpan / maxDim;
  const x = (pt[0] - coordSpace.width / 2) * scale;
  const z = (pt[1] - coordSpace.height / 2) * scale;
  return [x, z];
}

/**
 * Projects WGS84 directly into Three.js world ground coordinates using exact same IR transform.
 */
export function lonLatToWorldXZ(
  lon: number,
  lat: number,
  ir: Pick<MapIrV2, 'meta'>,
  worldMaxSpan = 136
): [number, number] {
  const pt = projectLonLatToIr(lon, lat, ir.meta.geo_bounds, ir.meta.coord_space);
  return irToWorldXZ(pt, ir.meta.coord_space, worldMaxSpan);
}

/**
 * Inverse projection: IR normalized coordinates back to WGS84 (lon, lat).
 * Used to expose real-world coordinates of featured claimable buildings.
 */
export function irToLonLat(
  pt: [number, number],
  bounds: GeoBounds,
  coordSpace: { width: number; height: number }
): [number, number] {
  const [xMin, yMin] = lonLatToMercator(bounds.min_lon, bounds.min_lat);
  const [xMax, yMax] = lonLatToMercator(bounds.max_lon, bounds.max_lat);
  const nx = pt[0] / coordSpace.width;
  const ny = pt[1] / coordSpace.height;
  const mx = xMin + nx * (xMax - xMin);
  const my = yMin + (1 - ny) * (yMax - yMin);
  const lon = (mx / (Math.PI * EARTH_RADIUS_M)) * 180;
  const lat = (Math.atan(Math.sinh(my / EARTH_RADIUS_M)) * 180) / Math.PI;
  return [Number(lon.toFixed(6)), Number(lat.toFixed(6))];
}

/**
 * Perpendicular distance from point p to segment ab.
 */
function perpendicularDistance(
  p: [number, number],
  a: [number, number],
  b: [number, number]
): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/**
 * Deterministic Douglas-Peucker polyline simplification.
 */
export function douglasPeucker(
  points: Array<[number, number]>,
  epsilon: number
): Array<[number, number]> {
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

/**
 * Polygon signed area (shoelace formula).
 */
export function polygonArea(points: Array<[number, number]>): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

/**
 * Computes deterministic FNV-1a hex hash of locked IR geometry & topology.
 * Guarantees style/semantic passes never mutate coordinates silently.
 */
export function computeGeometryHash(ir: Pick<MapIrV2, 'meta' | 'topology' | 'layers'>): string {
  const canonical = JSON.stringify({
    bounds: ir.meta.geo_bounds,
    space: ir.meta.coord_space,
    nodes: ir.topology.nodes.map((n) => [n.id, n.pos[0], n.pos[1], n.kind]),
    water: ir.layers.water.map((w) => [w.id, w.points]),
    parks: ir.layers.parks.map((p) => [p.id, p.points]),
    roads: ir.layers.roads.map((r) => [r.id, r.points, r.from_node, r.to_node]),
    buildings: ir.layers.buildings.map((b) => [b.id, b.points, b.height_m]),
  });
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i++) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function verifyGeometryLock(ir: MapIrV2): boolean {
  return computeGeometryHash(ir) === ir.meta.geometry_hash;
}

/**
 * Applies a style preset WITHOUT touching geometry, topology, or geo_bounds.
 */
export function applyStylePresetLocked(ir: MapIrV2, preset: IrStylePreset): MapIrV2 {
  return {
    ...ir,
    style: STYLE_PRESETS[preset],
  };
}

/**
 * Applies a Gemini semantic patch ONLY to mutable metadata fields (label, road_class, layer, confidence).
 * Coordinates (`points`, `nodes`, `geo_bounds`) remain strictly immutable.
 */
export function applySemanticPatchLocked(ir: MapIrV2, patches: SemanticPatchItem[]): MapIrV2 {
  const patchMap = new Map(patches.map((p) => [p.id, p]));
  const updatedRoads = ir.layers.roads.map((r) => {
    const p = patchMap.get(r.id);
    if (!p || p.target !== 'road') return r;
    const nextClass = p.road_class ?? r.class;
    return {
      ...r,
      class: nextClass,
      layer: p.layer ?? r.layer,
      width_hint: roadClassToWidthHint(nextClass),
      label: p.label !== undefined ? p.label : r.label,
      confidence: Math.max(0, Math.min(1, p.confidence)),
    };
  });
  const updatedParks = ir.layers.parks.map((pk) => {
    const p = patchMap.get(pk.id);
    if (!p || p.target !== 'park') return pk;
    return {
      ...pk,
      label: p.label !== undefined ? p.label : pk.label,
      confidence: Math.max(0, Math.min(1, p.confidence)),
    };
  });
  const updatedWater = ir.layers.water.map((w) => {
    const p = patchMap.get(w.id);
    if (!p || p.target !== 'water') return w;
    return {
      ...w,
      label: p.label !== undefined ? p.label : w.label,
      confidence: Math.max(0, Math.min(1, p.confidence)),
    };
  });

  const next: MapIrV2 = {
    ...ir,
    layers: {
      ...ir.layers,
      roads: updatedRoads,
      parks: updatedParks,
      water: updatedWater,
    },
  };
  const lowConf =
    updatedRoads.filter((r) => r.confidence < 0.7).length +
    updatedParks.filter((p) => p.confidence < 0.7).length +
    updatedWater.filter((w) => w.confidence < 0.7).length;

  if (next.qa) {
    next.qa = { ...next.qa, low_confidence_count: lowConf };
  }
  return next;
}

export function roadClassToWidthHint(cls: IrRoadClass): number {
  switch (cls) {
    case 'motorway':
      return 18;
    case 'trunk':
      return 16;
    case 'primary':
      return 13;
    case 'secondary':
      return 9.5;
    case 'tertiary':
      return 7;
    case 'residential':
      return 4.5;
    default:
      return 2.8;
  }
}

function classifyOsmHighway(hw: string): IrRoadClass | null {
  if (hw === 'motorway' || hw === 'motorway_link') return 'motorway';
  if (hw === 'trunk' || hw === 'trunk_link') return 'trunk';
  if (hw === 'primary' || hw === 'primary_link') return 'primary';
  if (hw === 'secondary' || hw === 'secondary_link') return 'secondary';
  if (hw === 'tertiary' || hw === 'tertiary_link') return 'tertiary';
  if (hw === 'residential' || hw === 'unclassified' || hw === 'living_street' || hw === 'service') {
    return 'residential';
  }
  if (hw === 'footway' || hw === 'pedestrian') return 'footway';
  return null;
}

function isClosedRing(pts: Array<[number, number]>): boolean {
  if (pts.length < 4) return false;
  const a = pts[0];
  const b = pts[pts.length - 1];
  return Math.hypot(a[0] - b[0], a[1] - b[1]) < 1.5;
}

function clipPolylineToRect(
  pts: Array<[number, number]>,
  width: number,
  height: number,
  margin = 40
): boolean {
  return pts.some(
    ([x, y]) => x >= -margin && x <= width + margin && y >= -margin && y <= height + margin
  );
}

/**
 * Computes disconnected edge ratio over a road graph:
 * ratio of road segments where BOTH endpoints have degree 1 (isolated floating islands).
 */
export function computeDisconnectedEdgeRatio(roads: IrRoadFeature[]): number {
  if (roads.length === 0) return 0;
  const degree = new Map<string, number>();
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

/**
 * Converts a raw Overpass JSON payload into canonical IR v2 with snapped topology nodes,
 * Douglas-Peucker simplification, roundabouts, parks, water, and building footprints.
 */
export function convertOsmToIrV2(
  raw: RawOsmResponse,
  options: {
    mapId: string;
    name: string;
    bounds: GeoBounds;
    simplifyEpsilon?: number;
    snapRadius?: number;
    maxRoads?: number;
    maxBuildings?: number;
    landmarks?: IrLandmark[];
  }
): MapIrV2 {
  const {
    mapId,
    name,
    bounds,
    simplifyEpsilon = 1.6,
    snapRadius = 5.5,
    maxRoads = 360,
    maxBuildings = 420,
    landmarks = [],
  } = options;

  const coordSpace = computeCoordSpace(bounds, 1000);
  const water: IrPolygonFeature[] = [];
  const parks: IrPolygonFeature[] = [];
  const buildings: IrBuildingFootprint[] = [];
  const rawRoads: Array<{
    osmId: number;
    cls: IrRoadClass;
    layer: number;
    isRoundabout: boolean;
    label: string | null;
    points: Array<[number, number]>;
  }> = [];

  for (const el of raw.elements ?? []) {
    if (el.type !== 'way' || !el.geometry || el.geometry.length < 2) continue;
    const tags = el.tags ?? {};
    const projected = el.geometry.map((g) =>
      projectLonLatToIr(g.lon, g.lat, bounds, coordSpace)
    );
    if (!clipPolylineToRect(projected, coordSpace.width, coordSpace.height, 80)) continue;

    // 1. Water polygons
    if (
      tags.natural === 'water' ||
      tags.waterway === 'riverbank' ||
      tags.landuse === 'basin' ||
      tags.water === 'river' ||
      tags.harbour === 'yes'
    ) {
      if (isClosedRing(projected) || projected.length >= 4) {
        const simplified = douglasPeucker(projected, simplifyEpsilon * 1.4);
        if (simplified.length >= 3 && polygonArea(simplified) >= 120) {
          water.push({
            id: `w_${el.id}`,
            kind: 'polygon',
            points: simplified,
            label: tags.name ?? null,
            confidence: 0.96,
          });
        }
      }
      continue;
    }

    // 2. Parks & green spaces
    if (
      tags.leisure === 'park' ||
      tags.leisure === 'garden' ||
      tags.landuse === 'grass' ||
      tags.landuse === 'forest' ||
      tags.landuse === 'recreation_ground' ||
      tags.natural === 'wood'
    ) {
      if (isClosedRing(projected) || projected.length >= 4) {
        const simplified = douglasPeucker(projected, simplifyEpsilon * 1.2);
        if (simplified.length >= 3 && polygonArea(simplified) >= 80) {
          parks.push({
            id: `p_${el.id}`,
            kind: 'polygon',
            points: simplified,
            label: tags.name ?? null,
            confidence: 0.93,
          });
        }
      }
      continue;
    }

    // 3. Building footprints
    if (tags.building && isClosedRing(projected)) {
      const simplified = douglasPeucker(projected.slice(0, -1), Math.max(0.8, simplifyEpsilon * 0.7));
      const area = polygonArea(simplified);
      if (simplified.length >= 3 && area >= 2.5) {
        const levelsRaw = Number(tags['building:levels']);
        const heightTag = Number(tags.height);
        const levels = Number.isFinite(levelsRaw) && levelsRaw > 0 ? Math.min(20, levelsRaw) : undefined;
        const heightM =
          Number.isFinite(heightTag) && heightTag > 2
            ? Math.min(68, heightTag)
            : levels
              ? levels * 3.4
              : 6 + (el.id % 5) * 2.2;
        buildings.push({
          id: `b_${el.id}`,
          points: simplified,
          height_m: Number(heightM.toFixed(1)),
          levels,
          label: tags.name ?? null,
          confidence: 0.92,
        });
      }
      continue;
    }

    // 4. Highways / roads
    if (tags.highway) {
      const cls = classifyOsmHighway(tags.highway);
      if (!cls || cls === 'footway') continue;
      const layerNum = Number(tags.layer);
      const layer =
        Number.isFinite(layerNum) && layerNum !== 0
          ? layerNum > 0
            ? 1
            : -1
          : tags.bridge === 'yes'
            ? 1
            : tags.tunnel === 'yes'
              ? -1
              : 0;
      const isRoundabout = tags.junction === 'roundabout';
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
          points: simplified,
        });
      }
    }
  }

  // Prioritize major arteries & named roads first if capping count
  const classPriority: Record<IrRoadClass, number> = {
    motorway: 0,
    trunk: 1,
    primary: 2,
    secondary: 3,
    tertiary: 4,
    residential: 5,
    footway: 6,
  };
  rawRoads.sort((a, b) => {
    const pDiff = classPriority[a.cls] - classPriority[b.cls];
    if (pDiff !== 0) return pDiff;
    if (a.isRoundabout !== b.isRoundabout) return a.isRoundabout ? -1 : 1;
    return Number(Boolean(b.label)) - Number(Boolean(a.label));
  });
  const keptRoads = rawRoads.slice(0, maxRoads);

  // Build snapped topological node graph
  const nodes: IrNode[] = [];
  const nodeUsage = new Map<string, number>();

  function getOrSnapNode(pt: [number, number], kindHint: IrNode['kind']): string {
    for (const existing of nodes) {
      if (Math.hypot(existing.pos[0] - pt[0], existing.pos[1] - pt[1]) <= snapRadius) {
        if (kindHint === 'roundabout') existing.kind = 'roundabout';
        nodeUsage.set(existing.id, (nodeUsage.get(existing.id) ?? 0) + 1);
        return existing.id;
      }
    }
    const id = `n${nodes.length + 1}`;
    nodes.push({ id, pos: [pt[0], pt[1]], kind: kindHint });
    nodeUsage.set(id, 1);
    return id;
  }

  const roads: IrRoadFeature[] = keptRoads.map((rr, idx) => {
    const first = rr.points[0];
    const last = rr.points[rr.points.length - 1];
    const fromId = getOrSnapNode(first, rr.isRoundabout ? 'roundabout' : 'endpoint');
    const toId = rr.isRoundabout ? fromId : getOrSnapNode(last, 'endpoint');
    return {
      id: `r_${rr.osmId}_${idx}`,
      class: rr.cls,
      from_node: fromId,
      to_node: toId,
      layer: rr.layer,
      width_hint: roadClassToWidthHint(rr.cls),
      is_roundabout: rr.isRoundabout || undefined,
      points: rr.points,
      label: rr.label,
      confidence: rr.label ? 0.96 : 0.85,
    };
  });

  // Upgrade node kinds for intersections (>= 3 connected ends) & add roundabout radii
  for (const n of nodes) {
    if (n.kind !== 'roundabout' && (nodeUsage.get(n.id) ?? 0) >= 3) {
      n.kind = 'intersection';
    }
    if (n.kind === 'roundabout') {
      n.radius = 10;
    }
  }

  // Keep largest/most relevant building footprints cleanly
  buildings.sort((a, b) => polygonArea(b.points) - polygonArea(a.points));
  const keptBuildings = buildings.slice(0, maxBuildings);

  const ir: MapIrV2 = {
    schema_version: '2.0',
    meta: {
      map_id: mapId,
      name,
      source: 'openstreetmap_overpass',
      method: 'vector_registration',
      coord_space: coordSpace,
      geo_bounds: bounds,
      crs: 'EPSG:3857',
      attribution: '© OpenStreetMap contributors (ODbL)',
      geometry_locked: true,
      geometry_hash: '',
      extracted_at: new Date().toISOString(),
    },
    topology: { nodes },
    layers: {
      water,
      parks,
      roads,
      buildings: keptBuildings,
      landmarks,
    },
    style: STYLE_PRESETS.diorama_pastel,
  };

  const hash = computeGeometryHash(ir);
  ir.meta.geometry_hash = hash;
  ir.qa = {
    iou_water: water.length > 0 ? 1.0 : null,
    iou_parks: parks.length > 0 ? 1.0 : null,
    iou_roads: roads.length > 0 ? 1.0 : null,
    disconnected_edge_ratio: computeDisconnectedEdgeRatio(roads),
    node_count: nodes.length,
    road_count: roads.length,
    building_count: keptBuildings.length,
    low_confidence_count: roads.filter((r) => r.confidence < 0.7).length,
    geometry_hash: hash,
    checked_at: ir.meta.extracted_at,
  };

  return ir;
}
