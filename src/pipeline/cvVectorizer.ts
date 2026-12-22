import {
  computeDisconnectedEdgeRatio,
  computeGeometryHash,
  douglasPeucker,
  polygonArea,
  roadClassToWidthHint,
} from './irConverter';
import { STYLE_PRESETS } from './irConverter';
import type {
  GeoBounds,
  IrNode,
  IrPolygonFeature,
  IrRoadFeature,
  MapIrV2,
} from '../types/irV2';

export interface CvPipelineOptions {
  /** Morphological closing radius (pixels) to seal holes left by labels/pins over roads */
  morphCloseRadius: number;
  /** Douglas-Peucker simplification epsilon in normalized IR space */
  simplifyEpsilon: number;
  /** Junction snap radius in normalized IR space */
  snapRadius: number;
  /** Optional geo bounds if user specifies an anchor box */
  geoBounds?: GeoBounds;
  mapName?: string;
}

export interface BinaryLayerMasks {
  width: number;
  height: number;
  water: Uint8Array;
  parks: Uint8Array;
  roads: Uint8Array;
}

/**
 * Computes Intersection over Union (IoU) between two binary masks of equal dimensions.
 * Pure & deterministic so it can be unit-tested in Node without DOM.
 */
export function computeMaskIoU(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let inter = 0;
  let union = 0;
  for (let i = 0; i < len; i++) {
    const av = a[i] > 0;
    const bv = b[i] > 0;
    if (av && bv) inter++;
    if (av || bv) union++;
  }
  if (union === 0) return 1.0;
  return Number((inter / union).toFixed(4));
}

/**
 * Morphological dilation on a binary mask (square structuring element of radius r).
 */
export function dilateMask(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return src.slice();
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      let found = 0;
      for (let yy = y0; yy <= y1 && !found; yy++) {
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) {
          if (src[row + xx]) {
            found = 1;
            break;
          }
        }
      }
      out[y * w + x] = found;
    }
  }
  return out;
}

/**
 * Morphological erosion on a binary mask.
 */
export function erodeMask(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return src.slice();
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      let all = 1;
      for (let yy = y0; yy <= y1 && all; yy++) {
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) {
          if (!src[row + xx]) {
            all = 0;
            break;
          }
        }
      }
      out[y * w + x] = all;
    }
  }
  return out;
}

/**
 * Morphological closing (dilate → erode) fills text/icon breaks inside roads & water polygons.
 */
export function closeMask(src: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  return erodeMask(dilateMask(src, w, h, radius), w, h, radius);
}

/**
 * Zhang-Suen thinning / skeletonization reduces binary road masks to 1-pixel centerlines.
 */
export function zhangSuenSkeletonize(src: Uint8Array, w: number, h: number, maxIter = 24): Uint8Array {
  const img = src.slice();
  const toDelete: number[] = [];

  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false;

    for (let step = 0; step < 2; step++) {
      toDelete.length = 0;
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const idx = row + x;
          if (!img[idx]) continue;

          const p2 = img[(y - 1) * w + x];
          const p3 = img[(y - 1) * w + (x + 1)];
          const p4 = img[y * w + (x + 1)];
          const p5 = img[(y + 1) * w + (x + 1)];
          const p6 = img[(y + 1) * w + x];
          const p7 = img[(y + 1) * w + (x - 1)];
          const p8 = img[y * w + (x - 1)];
          const p9 = img[(y - 1) * w + (x - 1)];

          const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (b < 2 || b > 6) continue;

          const neighbors = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
          let a = 0;
          for (let k = 0; k < 8; k++) {
            if (neighbors[k] === 0 && neighbors[k + 1] === 1) a++;
          }
          if (a !== 1) continue;

          if (step === 0) {
            if (p2 * p4 * p6 === 0 && p4 * p6 * p8 === 0) toDelete.push(idx);
          } else {
            if (p2 * p4 * p8 === 0 && p2 * p6 * p8 === 0) toDelete.push(idx);
          }
        }
      }
      if (toDelete.length > 0) {
        changed = true;
        for (const i of toDelete) img[i] = 0;
      }
    }
    if (!changed) break;
  }

  return img;
}

/**
 * Classifies RGBA pixels from a north-up flat map screenshot into water, parks, and roads masks.
 */
export function segmentMapImageData(
  imageData: ImageData,
  morphCloseRadius: number
): BinaryLayerMasks {
  const { width: w, height: h, data } = imageData;
  const waterRaw = new Uint8Array(w * h);
  const parksRaw = new Uint8Array(w * h);
  const roadsRaw = new Uint8Array(w * h);

  for (let i = 0; i < w * h; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    // Water: bluish hues (handles both Google pastel water, OSM blue, and dark editorial water)
    if (b > g + 6 && b > r + 18 && b >= 90 && sat >= 0.14) {
      waterRaw[i] = 1;
    }
    // Parks: greenish hues
    else if (g > r + 8 && g > b + 6 && g >= 90 && sat >= 0.1) {
      parksRaw[i] = 1;
    }
    // Roads: bright pure-white/cream lines OR warm highway yellows/ambers
    else if (
      (lum >= 244 && sat <= 0.06) ||
      (r > 225 && g > 190 && b < 175 && sat >= 0.2) ||
      (r > 215 && g > 155 && b < 130 && sat >= 0.35)
    ) {
      roadsRaw[i] = 1;
    }
  }

  return {
    width: w,
    height: h,
    water: closeMask(waterRaw, w, h, Math.max(1, morphCloseRadius)),
    parks: closeMask(parksRaw, w, h, Math.max(1, morphCloseRadius)),
    roads: closeMask(roadsRaw, w, h, morphCloseRadius),
  };
}

/**
 * Extracts coarse rectangular/convex-ish polygon contours for connected regions in a binary mask.
 */
function traceMaskRegionsToPolygons(
  mask: Uint8Array,
  w: number,
  h: number,
  scaleX: number,
  scaleY: number,
  prefix: string,
  simplifyEpsilon: number
): IrPolygonFeature[] {
  const visited = new Uint8Array(w * h);
  const polygons: IrPolygonFeature[] = [];
  const minRegionPixels = Math.max(24, Math.floor((w * h) * 0.002));

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const startIdx = y * w + x;
      if (!mask[startIdx] || visited[startIdx]) continue;

      const queue: number[] = [startIdx];
      visited[startIdx] = 1;
      const boundary: Array<[number, number]> = [];
      let count = 0;

      while (queue.length > 0) {
        const cur = queue.pop()!;
        const cx = cur % w;
        const cy = (cur - cx) / w;
        count++;

        let isEdge = cx === 0 || cy === 0 || cx === w - 1 || cy === h - 1;
        const dirs = [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ];
        for (const [dx, dy] of dirs) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const nIdx = ny * w + nx;
          if (!mask[nIdx]) {
            isEdge = true;
          } else if (!visited[nIdx]) {
            visited[nIdx] = 1;
            queue.push(nIdx);
          }
        }
        if (isEdge) {
          boundary.push([cx, cy]);
        }
      }

      if (count < minRegionPixels || boundary.length < 6) continue;

      // Sort boundary radially around centroid for clean non-self-intersecting contour
      let sumX = 0;
      let sumY = 0;
      for (const [bx, by] of boundary) {
        sumX += bx;
        sumY += by;
      }
      const cX = sumX / boundary.length;
      const cY = sumY / boundary.length;

      // Angular binning (48 sectors) keeps smooth outer perimeter
      const bins = 48;
      const farthest = new Array<{ pt: [number, number]; d: number } | null>(bins).fill(null);
      for (const pt of boundary) {
        const angle = Math.atan2(pt[1] - cY, pt[0] - cX);
        const bin = Math.floor(((angle + Math.PI) / (Math.PI * 2)) * bins) % bins;
        const d = Math.hypot(pt[0] - cX, pt[1] - cY);
        if (!farthest[bin] || d > farthest[bin]!.d) {
          farthest[bin] = { pt, d };
        }
      }

      const ring: Array<[number, number]> = farthest
        .filter((item): item is { pt: [number, number]; d: number } => item !== null)
        .map(({ pt }) => [
          Number((pt[0] * scaleX).toFixed(2)),
          Number((pt[1] * scaleY).toFixed(2)),
        ]);

      const simplified = douglasPeucker(ring, simplifyEpsilon * 1.8);
      if (simplified.length >= 3 && polygonArea(simplified) >= 120) {
        polygons.push({
          id: `${prefix}_${polygons.length + 1}`,
          kind: 'polygon',
          points: simplified,
          label: null,
          confidence: 0.78,
        });
      }
    }
  }

  return polygons.slice(0, 24);
}

/**
 * Traces 1-pixel skeletonized road mask into simplified polylines + snapped node graph.
 */
function traceSkeletonToRoads(
  skel: Uint8Array,
  w: number,
  h: number,
  scaleX: number,
  scaleY: number,
  snapRadius: number,
  simplifyEpsilon: number
): { nodes: IrNode[]; roads: IrRoadFeature[] } {
  const visitedEdges = new Set<string>();
  const neighborOffsets = [
    [-1, -1], [0, -1], [1, -1],
    [-1, 0],           [1, 0],
    [-1, 1],  [0, 1],  [1, 1],
  ];

  const getNeighbors = (x: number, y: number): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    for (const [dx, dy] of neighborOffsets) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && skel[ny * w + nx]) {
        out.push([nx, ny]);
      }
    }
    return out;
  };

  const edgeKey = (ax: number, ay: number, bx: number, by: number) =>
    ax < bx || (ax === bx && ay < by) ? `${ax},${ay}-${bx},${by}` : `${bx},${by}-${ax},${ay}`;

  const rawChains: Array<Array<[number, number]>> = [];

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      if (!skel[y * w + x]) continue;
      const nbs = getNeighbors(x, y);
      if (nbs.length === 2) continue; // Walk only from endpoints or junctions (>=3)

      for (const [nx, ny] of nbs) {
        const k = edgeKey(x, y, nx, ny);
        if (visitedEdges.has(k)) continue;
        visitedEdges.add(k);

        const chain: Array<[number, number]> = [
          [x, y],
          [nx, ny],
        ];
        let px = x;
        let py = y;
        let cx = nx;
        let cy = ny;

        for (let guard = 0; guard < 240; guard++) {
          const nextNbs = getNeighbors(cx, cy).filter(([tx, ty]) => !(tx === px && ty === py));
          if (nextNbs.length !== 1) break;
          const [tx, ty] = nextNbs[0];
          const ek = edgeKey(cx, cy, tx, ty);
          if (visitedEdges.has(ek)) break;
          visitedEdges.add(ek);
          chain.push([tx, ty]);
          px = cx;
          py = cy;
          cx = tx;
          cy = ty;
        }

        if (chain.length >= 6) {
          rawChains.push(chain);
        }
      }
    }
  }

  const nodes: IrNode[] = [];
  const usage = new Map<string, number>();

  const snapNode = (pt: [number, number]): string => {
    for (const existing of nodes) {
      if (Math.hypot(existing.pos[0] - pt[0], existing.pos[1] - pt[1]) <= snapRadius) {
        usage.set(existing.id, (usage.get(existing.id) ?? 0) + 1);
        return existing.id;
      }
    }
    const id = `cn${nodes.length + 1}`;
    nodes.push({ id, pos: pt, kind: 'endpoint' });
    usage.set(id, 1);
    return id;
  };

  const roads: IrRoadFeature[] = [];
  for (const chain of rawChains.slice(0, 180)) {
    const irPts: Array<[number, number]> = chain.map(([px, py]) => [
      Number((px * scaleX).toFixed(2)),
      Number((py * scaleY).toFixed(2)),
    ]);
    const simplified = douglasPeucker(irPts, simplifyEpsilon);
    if (simplified.length < 2) continue;

    const fromNode = snapNode(simplified[0]);
    const toNode = snapNode(simplified[simplified.length - 1]);
    roads.push({
      id: `cr_${roads.length + 1}`,
      class: simplified.length >= 5 ? 'primary' : 'secondary',
      from_node: fromNode,
      to_node: toNode,
      layer: 0,
      width_hint: roadClassToWidthHint(simplified.length >= 5 ? 'primary' : 'secondary'),
      points: simplified,
      label: null,
      confidence: 0.68, // Flagged below 0.7 for Gemini semantic pass / review!
    });
  }

  for (const n of nodes) {
    if ((usage.get(n.id) ?? 0) >= 3) {
      n.kind = 'intersection';
    }
  }

  return { nodes, roads };
}

/**
 * Full Voie B pipeline: Screenshot Image -> Masks -> Morph Closing -> Skeletonization -> IR v2 + IoU QA.
 */
export async function convertScreenshotToIrV2(
  file: File,
  options: CvPipelineOptions
): Promise<{
  ir: MapIrV2;
  sourceDataUrl: string;
  sourceMasks: BinaryLayerMasks;
}> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Impossible de lire l'image."));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Format d'image invalide."));
    el.src = dataUrl;
  });

  // Downscale for deterministic, snappy browser CV processing (max 280px working grid)
  const maxWork = 260;
  const ratio = img.width >= img.height ? maxWork / img.width : maxWork / img.height;
  const workW = Math.max(48, Math.round(img.width * ratio));
  const workH = Math.max(48, Math.round(img.height * ratio));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = workW;
  workCanvas.height = workH;
  const ctx = workCanvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, workW, workH);
  const imgData = ctx.getImageData(0, 0, workW, workH);

  const masks = segmentMapImageData(imgData, options.morphCloseRadius);
  const coordMax = 1000;
  const coordSpace =
    img.width >= img.height
      ? { width: coordMax, height: Math.round((img.height / img.width) * coordMax), aspect_preserved: true }
      : { width: Math.round((img.width / img.height) * coordMax), height: coordMax, aspect_preserved: true };

  const scaleX = coordSpace.width / workW;
  const scaleY = coordSpace.height / workH;

  const water = traceMaskRegionsToPolygons(masks.water, workW, workH, scaleX, scaleY, 'cw', options.simplifyEpsilon);
  const parks = traceMaskRegionsToPolygons(masks.parks, workW, workH, scaleX, scaleY, 'cp', options.simplifyEpsilon);
  const skel = zhangSuenSkeletonize(masks.roads, workW, workH);
  const { nodes, roads } = traceSkeletonToRoads(
    skel,
    workW,
    workH,
    scaleX,
    scaleY,
    options.snapRadius,
    options.simplifyEpsilon
  );

  const ir: MapIrV2 = {
    schema_version: '2.0',
    meta: {
      map_id: `cv_${Date.now().toString(36)}`,
      name: options.mapName ?? file.name.replace(/\.[^.]+$/, ''),
      source: 'screenshot_cv',
      method: 'cv_skeletonization',
      coord_space: coordSpace,
      geo_bounds: options.geoBounds ?? {
        min_lon: 9.682,
        min_lat: 4.021,
        max_lon: 9.718,
        max_lat: 4.058,
      },
      crs: 'EPSG:3857',
      attribution: 'Extraction CV locale depuis capture utilisateur',
      geometry_locked: true,
      geometry_hash: '',
      extracted_at: new Date().toISOString(),
    },
    topology: { nodes },
    layers: {
      water,
      parks,
      roads,
      buildings: [],
      landmarks: [],
    },
    style: STYLE_PRESETS.diorama_pastel,
  };

  const hash = computeGeometryHash(ir);
  ir.meta.geometry_hash = hash;

  // Rasterize IR back onto working grid to compute authentic per-layer IoU metrics!
  const rasterMasks = rasterizeIrToMasks(ir, workW, workH);
  const iouWater = masks.water.some((v) => v > 0) ? computeMaskIoU(masks.water, rasterMasks.water) : null;
  const iouParks = masks.parks.some((v) => v > 0) ? computeMaskIoU(masks.parks, rasterMasks.parks) : null;
  const iouRoads = masks.roads.some((v) => v > 0) ? computeMaskIoU(masks.roads, rasterMasks.roads) : null;

  ir.qa = {
    iou_water: iouWater,
    iou_parks: iouParks,
    iou_roads: iouRoads,
    disconnected_edge_ratio: computeDisconnectedEdgeRatio(roads),
    node_count: nodes.length,
    road_count: roads.length,
    building_count: 0,
    low_confidence_count: roads.filter((r) => r.confidence < 0.7).length,
    geometry_hash: hash,
    checked_at: ir.meta.extracted_at,
  };

  return { ir, sourceDataUrl: dataUrl, sourceMasks: masks };
}

/**
 * Rasterizes IR v2 polygons and road polylines to binary masks for exact IoU comparison.
 */
export function rasterizeIrToMasks(ir: MapIrV2, w: number, h: number): BinaryLayerMasks {
  const sx = w / ir.meta.coord_space.width;
  const sy = h / ir.meta.coord_space.height;

  const drawLayer = (fn: (ctx: CanvasRenderingContext2D) => void): Uint8Array => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    fn(ctx);
    const data = ctx.getImageData(0, 0, w, h).data;
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      if (data[i * 4] > 100) mask[i] = 1;
    }
    return mask;
  };

  const water = drawLayer((ctx) => {
    ctx.fillStyle = '#FFFFFF';
    for (const poly of ir.layers.water) {
      if (poly.points.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(poly.points[0][0] * sx, poly.points[0][1] * sy);
      for (let i = 1; i < poly.points.length; i++) {
        ctx.lineTo(poly.points[i][0] * sx, poly.points[i][1] * sy);
      }
      ctx.closePath();
      ctx.fill();
    }
  });

  const parks = drawLayer((ctx) => {
    ctx.fillStyle = '#FFFFFF';
    for (const poly of ir.layers.parks) {
      if (poly.points.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(poly.points[0][0] * sx, poly.points[0][1] * sy);
      for (let i = 1; i < poly.points.length; i++) {
        ctx.lineTo(poly.points[i][0] * sx, poly.points[i][1] * sy);
      }
      ctx.closePath();
      ctx.fill();
    }
  });

  const roads = drawLayer((ctx) => {
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const road of ir.layers.roads) {
      if (road.points.length < 2) continue;
      ctx.lineWidth = Math.max(2, road.width_hint * sx * 0.65);
      ctx.beginPath();
      ctx.moveTo(road.points[0][0] * sx, road.points[0][1] * sy);
      for (let i = 1; i < road.points.length; i++) {
        ctx.lineTo(road.points[i][0] * sx, road.points[i][1] * sy);
      }
      ctx.stroke();
    }
  });

  return { width: w, height: h, water, parks, roads };
}
