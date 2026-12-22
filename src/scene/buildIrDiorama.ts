import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BuildingRecord } from '../types/diorama';
import type { IrRoadFeature, MapIrV2 } from '../types/irV2';
import { irToWorldXZ, lonLatToWorldXZ } from '../pipeline/irConverter';
import { CATEGORY_META, getBuildingAccentColor } from '../utils/filters';
import {
  createContactShadowTexture,
  createPlasterBumpTexture,
  createSignboardTexture,
} from './textures';

export const WORLD_MAX_SPAN = 132;
export const UNIFORM_BUILDING_HEIGHT = 1.45;

export type FeaturedCategory = 'cafe' | 'restaurant' | 'mode' | 'tech' | 'beaute' | 'services';

/** Bâtiment « spécifique » réclamable, rendu en couleur et cliquable. */
export interface IrFeaturedRef {
  id: string;
  category: FeaturedCategory;
  label: string | null;
  worldPos: THREE.Vector3;
  size: { w: number; d: number };
  worldPoints: Array<[number, number]>;
  meshIndex: number;
  triStart: number;
  triEnd: number;
}

export interface IrBuildingSceneRef {
  id: string;
  record: BuildingRecord;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  signGroup: THREE.Group | null;
  markerSprite: THREE.Sprite | null;
  highlightRing: THREE.Mesh | null;
  baseMaterials: THREE.MeshStandardMaterial[];
  isBoosted: boolean;
  isGray: boolean;
  worldPos: THREE.Vector3;
  height: number;
}

export interface BuiltIrDiorama {
  root: THREE.Group;
  buildingRefs: IrBuildingSceneRef[];
  interactiveMeshes: THREE.Object3D[];
  districtLabels: THREE.Sprite[];
  boardW: number;
  boardD: number;
  /** Bâtiments réclamables (~5% de l'inventaire OSM), fusionnés par catégorie */
  featuredRefs: IrFeaturedRef[];
  /** Meshes fusionnés par catégorie — cibles du raycast (faceIndex → triangle → ref) */
  featuredMeshes: THREE.Mesh[];
  /** Par mesh: index de triangle → index dans featuredRefs */
  featuredTriMaps: Array<Uint32Array>;
  /** Surbrillance dynamique (survol / sélection) d'un bâtiment réclamable */
  setFeaturedHighlight: (hovered: IrFeaturedRef | null, selected: IrFeaturedRef | null) => void;
  dispose: () => void;
}

/**
 * Clips a segment [p0, p1] to the axis-aligned rect [0..w, 0..h] using Liang-Barsky.
 */
function clipSegmentToRect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  w: number,
  h: number
): [[number, number], [number, number]] | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const checks: Array<[number, number]> = [
    [-dx, x0],
    [dx, w - x0],
    [-dy, y0],
    [dy, h - y0],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  return [
    [x0 + t0 * dx, y0 + t0 * dy],
    [x0 + t1 * dx, y0 + t1 * dy],
  ];
}

/**
 * Builds a flat ribbon BufferGeometry from clipped 2D world polylines with exact road width.
 */
function buildRoadRibbonGeometry(
  segments: Array<Array<[number, number]>>,
  halfWidth: number,
  y: number
): THREE.BufferGeometry | null {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let vertOffset = 0;

  for (const pts of segments) {
    if (pts.length < 2) continue;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.02) continue;
      const nx = (-dz / len) * halfWidth;
      const nz = (dx / len) * halfWidth;

      // Slight longitudinal pad seals gaps at bends cleanly
      const px = (dx / len) * halfWidth * 0.28;
      const pz = (dz / len) * halfWidth * 0.28;

      positions.push(
        ax - px + nx, y, az - pz + nz,
        ax - px - nx, y, az - pz - nz,
        bx + px + nx, y, bz + pz + nz,
        bx + px - nx, y, bz + pz - nz
      );
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
      indices.push(
        vertOffset, vertOffset + 2, vertOffset + 1,
        vertOffset + 2, vertOffset + 3, vertOffset + 1
      );
      vertOffset += 4;
    }
  }

  if (positions.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

function createDistrictPinTexture(label: string, accent: string): THREE.CanvasTexture {
  const w = 360;
  const h = 96;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Soft crisp capsule plaque
  ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
  ctx.beginPath();
  ctx.roundRect(16, 14, w - 32, h - 32, 18);
  ctx.fill();

  ctx.strokeStyle = accent;
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.font = '700 32px "Bricolage Grotesque", "DM Sans", sans-serif';
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label.toUpperCase(), w / 2, h / 2 - 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBeaconPinTexture(accentHex: string, isBoosted: boolean): THREE.CanvasTexture {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2 - 4;

  // Soft outer halo for contrast over 2,500+ gray roofs
  ctx.fillStyle = isBoosted ? 'rgba(212, 161, 67, 0.34)' : 'rgba(15, 23, 42, 0.20)';
  ctx.beginPath();
  ctx.arc(cx, cy, 34, 0, Math.PI * 2);
  ctx.fill();

  // Subtle downward pointer tip
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.moveTo(cx - 12, cy + 16);
  ctx.lineTo(cx + 12, cy + 16);
  ctx.lineTo(cx, size - 6);
  ctx.closePath();
  ctx.fill();

  // White rimmed teardrop body
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(cx, cy, 24, 0, Math.PI * 2);
  ctx.fill();

  // Saturated category fill
  ctx.fillStyle = accentHex;
  ctx.beginPath();
  ctx.arc(cx, cy, 18.5, 0, Math.PI * 2);
  ctx.fill();

  // Center jewel dot (gold for boosted)
  ctx.fillStyle = isBoosted ? '#FFE28A' : '#FFFFFF';
  ctx.beginPath();
  ctx.arc(cx, cy, isBoosted ? 7.5 : 5.5, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds the unified expanded v1.0 3D pastel diorama directly from canonical IR v2 JSON.
 * Guarantees locked real-world street curvature, parks, water, OSM gray footprints,
 * AND exact Mercator placement of every referenced business across Akwa, Bonanjo, and Bonapriso.
 */
export function buildUnifiedIrDiorama(
  ir: MapIrV2,
  activeBuildings: BuildingRecord[],
  maxAnisotropy: number
): BuiltIrDiorama {
  const root = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const buildingRefs: IrBuildingSceneRef[] = [];
  const interactiveMeshes: THREE.Object3D[] = [];
  const districtLabels: THREE.Sprite[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    t.anisotropy = Math.min(maxAnisotropy, 8);
    disposables.push(t);
    return t;
  };

  const { coord_space } = ir.meta;
  const maxDim = Math.max(coord_space.width, coord_space.height);
  const irScale = WORLD_MAX_SPAN / maxDim;
  const boardW = coord_space.width * irScale;
  const boardD = coord_space.height * irScale;
  const pal = ir.style.palette;

  const plasterBump = trackTex(createPlasterBumpTexture());
  const shadowTex = trackTex(createContactShadowTexture());

  // 1) Extended horizon so the huge unified Douala diorama never floats in empty space
  const horizon = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(320, 48)),
    trackMat(
      new THREE.MeshStandardMaterial({
        color: pal.bg,
        roughness: 0.98,
        metalness: 0.0,
      })
    )
  );
  horizon.rotation.x = -Math.PI / 2;
  horizon.position.y = -2.1;
  horizon.receiveShadow = true;
  root.add(horizon);

  // 2) Sculpted layered diorama base plinth matching exact IR aspect ratio
  const topGroundMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: pal.ground,
      roughness: 0.94,
      metalness: 0.0,
      bumpMap: plasterBump,
      bumpScale: 0.02,
    })
  );
  const basePlate = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(boardW + 2.4, 1.4, boardD + 2.4)),
    topGroundMat
  );
  basePlate.position.y = -0.7;
  basePlate.receiveShadow = true;
  root.add(basePlate);

  const soilStrata = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(boardW + 3.8, 0.9, boardD + 3.8)),
    trackMat(
      new THREE.MeshStandardMaterial({
        color: ir.style.preset === 'editorial_dark' ? '#0B0F15' : '#BAAB96',
        roughness: 0.92,
        metalness: 0.0,
      })
    )
  );
  soilStrata.position.y = -1.75;
  soilStrata.receiveShadow = true;
  root.add(soilStrata);

  // 3) Water layer (exact polygons from IR v2)
  const waterMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: pal.water,
      roughness: 0.16,
      metalness: 0.18,
    })
  );
  for (const wf of ir.layers.water) {
    if (wf.points.length < 3) continue;
    const shape = new THREE.Shape();
    wf.points.forEach((pt, idx) => {
      const [wx, wz] = irToWorldXZ(pt, coord_space, WORLD_MAX_SPAN);
      if (idx === 0) shape.moveTo(wx, -wz);
      else shape.lineTo(wx, -wz);
    });
    shape.closePath();
    const geo = trackGeo(new THREE.ShapeGeometry(shape));
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, waterMat);
    mesh.position.y = 0.03;
    mesh.receiveShadow = true;
    root.add(mesh);
  }

  // 4) Parks layer (exact polygons extruded into lush green terraces, tinted per green_kind)
  const baseParkColor = new THREE.Color(pal.parks);
  const greenTints: Record<string, THREE.Color> = {
    park: baseParkColor.clone(),
    grass: baseParkColor.clone().offsetHSL(0.02, -0.05, 0.06),
    pitch: baseParkColor.clone().offsetHSL(-0.015, 0.06, 0.02),
    cemetery: baseParkColor.clone().offsetHSL(0.01, -0.1, -0.045),
    wetland: baseParkColor.clone().offsetHSL(-0.09, 0.02, -0.01),
  };
  const parkMats = new Map<string, THREE.MeshStandardMaterial>();
  const getGreenMat = (kind: string | undefined): THREE.MeshStandardMaterial => {
    const key = kind ?? 'grass';
    let mat = parkMats.get(key);
    if (!mat) {
      mat = trackMat(
        new THREE.MeshStandardMaterial({
          color: greenTints[key] ?? greenTints.grass,
          roughness: 0.88,
          metalness: 0.0,
        })
      );
      parkMats.set(key, mat);
    }
    return mat;
  };
  const parkCenters: Array<[number, number]> = [];
  for (const pf of ir.layers.parks) {
    if (pf.points.length < 3) continue;
    const shape = new THREE.Shape();
    let cx = 0;
    let cz = 0;
    let count = 0;
    pf.points.forEach((pt, idx) => {
      const [wx, wz] = irToWorldXZ(pt, coord_space, WORLD_MAX_SPAN);
      const clampedX = Math.max(-boardW / 2, Math.min(boardW / 2, wx));
      const clampedZ = Math.max(-boardD / 2, Math.min(boardD / 2, wz));
      cx += clampedX;
      cz += clampedZ;
      count++;
      if (idx === 0) shape.moveTo(clampedX, -clampedZ);
      else shape.lineTo(clampedX, -clampedZ);
    });
    shape.closePath();
    const geo = trackGeo(
      new THREE.ExtrudeGeometry(shape, { depth: 0.14, bevelEnabled: false })
    );
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, getGreenMat((pf as { green_kind?: string }).green_kind));
    mesh.position.y = 0.0;
    mesh.receiveShadow = true;
    root.add(mesh);
    if (count > 0) parkCenters.push([cx / count, cz / count]);
  }

  // 5) Exact curved road network grouped by hierarchy & Z-order layer!
  const roadBuckets: Record<
    string,
    { halfWidth: number; y: number; color: string; segments: Array<Array<[number, number]>> }
  > = {
    major_0: { halfWidth: 0.92, y: 0.09, color: pal.road_primary, segments: [] },
    major_1: { halfWidth: 0.96, y: 0.36, color: pal.road_primary, segments: [] },
    secondary_0: { halfWidth: 0.62, y: 0.072, color: pal.road_secondary, segments: [] },
    secondary_1: { halfWidth: 0.66, y: 0.32, color: pal.road_secondary, segments: [] },
    local_0: { halfWidth: 0.36, y: 0.056, color: pal.road_local, segments: [] },
    path_0: {
      halfWidth: 0.14,
      y: 0.05,
      color: `#${new THREE.Color(pal.road_local).offsetHSL(0, -0.08, -0.06).getHexString()}`,
      segments: [],
    },
  };
  const stripeSegments: Array<Array<[number, number]>> = [];
  const taxiSpots: Array<{ x: number; z: number; rotY: number }> = [];

  const classifyRoadBucket = (r: IrRoadFeature): string => {
    const isMajor = r.class === 'motorway' || r.class === 'trunk' || r.class === 'primary';
    const isMid = r.class === 'secondary' || r.class === 'tertiary';
    const elevated = r.layer > 0;
    if (r.class === 'footway') return 'path_0';
    if (isMajor) return elevated ? 'major_1' : 'major_0';
    if (isMid) return elevated ? 'secondary_1' : 'secondary_0';
    return 'local_0';
  };

  let roadIdx = 0;
  for (const r of ir.layers.roads) {
    if (r.points.length < 2) continue;
    const bucket = roadBuckets[classifyRoadBucket(r)];
    for (let i = 0; i < r.points.length - 1; i++) {
      const a = r.points[i];
      const b = r.points[i + 1];
      const clipped = clipSegmentToRect(a[0], a[1], b[0], b[1], coord_space.width, coord_space.height);
      if (!clipped) continue;
      const wa = irToWorldXZ(clipped[0], coord_space, WORLD_MAX_SPAN);
      const wb = irToWorldXZ(clipped[1], coord_space, WORLD_MAX_SPAN);
      bucket.segments.push([wa, wb]);

      const segLen = Math.hypot(wb[0] - wa[0], wb[1] - wa[1]);
      if (
        (r.class === 'trunk' || r.class === 'primary') &&
        r.layer === 0 &&
        segLen >= 2.2
      ) {
        stripeSegments.push([wa, wb]);
        if (roadIdx % 7 === 0 && taxiSpots.length < 18) {
          const mx = (wa[0] + wb[0]) / 2;
          const mz = (wa[1] + wb[1]) / 2;
          const dx = wb[0] - wa[0];
          const dz = wb[1] - wa[1];
          const nx = (-dz / segLen) * 0.24;
          const nz = (dx / segLen) * 0.24;
          taxiSpots.push({
            x: mx + nx,
            z: mz + nz,
            rotY: Math.atan2(dx, dz),
          });
        }
      }
      roadIdx++;
    }
  }

  const casingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: ir.style.preset === 'editorial_dark' ? '#0F172A' : '#F4F0E8',
      roughness: 0.92,
      metalness: 0.0,
      side: THREE.DoubleSide,
    })
  );
  for (const [key, cfg] of Object.entries(roadBuckets)) {
    if (key.includes('major') || key.includes('secondary')) {
      const casingGeo = buildRoadRibbonGeometry(cfg.segments, cfg.halfWidth + 0.24, cfg.y - 0.014);
      if (casingGeo) {
        trackGeo(casingGeo);
        const casingMesh = new THREE.Mesh(casingGeo, casingMat);
        casingMesh.receiveShadow = true;
        root.add(casingMesh);
      }
    }
    const geo = buildRoadRibbonGeometry(cfg.segments, cfg.halfWidth, cfg.y);
    if (!geo) continue;
    trackGeo(geo);
    const mat = trackMat(
      new THREE.MeshStandardMaterial({
        color: cfg.color,
        roughness: 0.86,
        metalness: 0.0,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: key.includes('major') ? -2 : -1,
      })
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    root.add(mesh);
  }

  // Crisp subtle centerline along primary/trunk roads
  const centerLineGeo = buildRoadRibbonGeometry(stripeSegments, 0.085, 0.112);
  if (centerLineGeo) {
    trackGeo(centerLineGeo);
    const centerMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: ir.style.preset === 'editorial_dark' ? '#94A3B8' : '#F8FAFC',
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
      })
    );
    root.add(new THREE.Mesh(centerLineGeo, centerMat));
  }

  // Subtle roundabout rings on detected topology roundabouts
  const roundaboutRingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#F2EFE8',
      roughness: 0.8,
      metalness: 0.0,
    })
  );
  for (const node of ir.topology.nodes) {
    if (node.kind !== 'roundabout') continue;
    const [wx, wz] = irToWorldXZ(node.pos, coord_space, WORLD_MAX_SPAN);
    if (Math.abs(wx) > boardW / 2 - 1 || Math.abs(wz) > boardD / 2 - 1) continue;
    const rMesh = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.95, 1.05, 0.22, 16)),
      roundaboutRingMat
    );
    rMesh.position.set(wx, 0.14, wz);
    rMesh.receiveShadow = true;
    root.add(rMesh);
  }

  // 6) Merged OSM gray context buildings (2,500+ real footprints → 1 draw call!)
  // Uniform height across the whole city; strictly matte neutral gray blocks, zero signs.
  const activeWorldPositions = activeBuildings.map((ab) => {
    const [ax, az] = lonLatToWorldXZ(ab.lng, ab.lat, ir, WORLD_MAX_SPAN);
    return { x: ax, z: az };
  });

  // Track nearby OSM building sizes so active colored shops match their real neighbors!
  const footprintSizesNear: Array<{ x: number; z: number; w: number; d: number }> = [];

  const grayGeos: THREE.BufferGeometry[] = [];
  for (const fb of ir.layers.buildings) {
    if (fb.points.length < 3) continue;
    // Featured claimable buildings are rendered separately in category colors
    if (fb.featured) continue;
    const worldPts = fb.points.map((pt) => irToWorldXZ(pt, coord_space, WORLD_MAX_SPAN));
    let cx = 0;
    let cz = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [wx, wz] of worldPts) {
      cx += wx;
      cz += wz;
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wz < minZ) minZ = wz;
      if (wz > maxZ) maxZ = wz;
    }
    cx /= worldPts.length;
    cz /= worldPts.length;
    if (Math.abs(cx) > boardW / 2 - 0.6 || Math.abs(cz) > boardD / 2 - 0.6) continue;

    const fw = maxX - minX;
    const fd = maxZ - minZ;
    // Skip ultra-tiny or paper-thin degenerate slivers
    if (Math.min(fw, fd) < 0.22 || Math.max(fw, fd) < 0.32) continue;

    footprintSizesNear.push({ x: cx, z: cz, w: fw, d: fd });

    // Only exclude gray footprints directly overlapping the matched active building center
    const overlapsActive = activeWorldPositions.some(
      (ap) => Math.hypot(ap.x - cx, ap.z - cz) < 0.92
    );
    if (overlapsActive) continue;

    try {
      const shape = new THREE.Shape();
      worldPts.forEach(([wx, wz], idx) => {
        if (idx === 0) shape.moveTo(wx, -wz);
        else shape.lineTo(wx, -wz);
      });
      shape.closePath();
      // Uniform height so ALL buildings across Douala share a clean equal maquette scale
      const eg = new THREE.ExtrudeGeometry(shape, {
        depth: UNIFORM_BUILDING_HEIGHT,
        bevelEnabled: false,
      });
      eg.rotateX(-Math.PI / 2);
      const nonIndexed = eg.index ? eg.toNonIndexed() : eg;
      if (nonIndexed !== eg) eg.dispose();
      grayGeos.push(nonIndexed);
    } catch {
      // Skip degenerate polygon rings safely
    }
  }

  if (grayGeos.length > 0) {
    const mergedGray = mergeGeometries(grayGeos, false);
    grayGeos.forEach((g) => g.dispose());
    if (mergedGray) {
      trackGeo(mergedGray);
      const grayMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: pal.buildings,
          roughness: 0.94,
          metalness: 0.0,
          bumpMap: plasterBump,
          bumpScale: 0.02,
        })
      );
      const grayMesh = new THREE.Mesh(mergedGray, grayMat);
      grayMesh.castShadow = true;
      grayMesh.receiveShadow = true;
      root.add(grayMesh);
    }
  }

  // 6b) Featured claimable buildings (~5% of the OSM inventory): merged into one
  // mesh per category (6 draw calls for ~700 buildings) with a triangle-index pick
  // map so each colored block stays individually hoverable & clickable.
  const featuredRefs: IrFeaturedRef[] = [];
  const featuredMeshes: THREE.Mesh[] = [];
  const featuredTriMaps: Array<Uint32Array> = [];
  {
    const buckets = new Map<FeaturedCategory, Array<{ geo: THREE.BufferGeometry; ref: IrFeaturedRef }>>();
    for (const fb of ir.layers.buildings) {
      if (!fb.featured || !fb.category || fb.points.length < 3) continue;
      const worldPts = fb.points.map((pt) => irToWorldXZ(pt, coord_space, WORLD_MAX_SPAN));
      let cx = 0;
      let cz = 0;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [wx, wz] of worldPts) {
        cx += wx;
        cz += wz;
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wz < minZ) minZ = wz;
        if (wz > maxZ) maxZ = wz;
      }
      cx /= worldPts.length;
      cz /= worldPts.length;
      if (Math.abs(cx) > boardW / 2 - 0.6 || Math.abs(cz) > boardD / 2 - 0.6) continue;
      const fw = maxX - minX;
      const fd = maxZ - minZ;
      if (Math.min(fw, fd) < 0.22 || Math.max(fw, fd) < 0.32) continue;

      // Never duplicate an already referenced pastel shop spot
      const overlapsActive = activeWorldPositions.some(
        (ap) => Math.hypot(ap.x - cx, ap.z - cz) < 0.92
      );
      if (overlapsActive) continue;

      try {
        const shape = new THREE.Shape();
        worldPts.forEach(([wx, wz], idx) => {
          if (idx === 0) shape.moveTo(wx, -wz);
          else shape.lineTo(wx, -wz);
        });
        shape.closePath();
        const eg = new THREE.ExtrudeGeometry(shape, {
          depth: UNIFORM_BUILDING_HEIGHT,
          bevelEnabled: false,
        });
        eg.rotateX(-Math.PI / 2);
        const nonIndexed = eg.index ? eg.toNonIndexed() : eg;
        if (nonIndexed !== eg) eg.dispose();

        const cat = fb.category as FeaturedCategory;
        const ref: IrFeaturedRef = {
          id: fb.id,
          category: cat,
          label: fb.label,
          worldPos: new THREE.Vector3(cx, 0, cz),
          size: { w: fw, d: fd },
          worldPoints: worldPts,
          meshIndex: -1,
          triStart: 0,
          triEnd: 0,
        };
        let bucket = buckets.get(cat);
        if (!bucket) {
          bucket = [];
          buckets.set(cat, bucket);
        }
        bucket.push({ geo: nonIndexed, ref });
      } catch {
        // Skip degenerate rings safely
      }
    }

    let meshIdx = 0;
    for (const [cat, items] of buckets) {
      // Triangle counts must be captured BEFORE merging & disposing the sources
      const triCounts = items.map((it) => it.geo.attributes.position.count / 3);
      const geos = items.map((it) => it.geo);
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) continue;
      trackGeo(merged);
      const catColor = CATEGORY_META[cat].color;
      const catMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: catColor,
          roughness: 0.62,
          metalness: 0.04,
          bumpMap: plasterBump,
          bumpScale: 0.016,
        })
      );
      const mesh = new THREE.Mesh(merged, catMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.featuredMeshIndex = meshIdx;
      root.add(mesh);
      featuredMeshes.push(mesh);

      // Triangle ranges → featuredRefs index (mergeGeometries preserves order)
      let triCursor = 0;
      const triMap: number[] = [];
      items.forEach((it, i) => {
        const triCount = triCounts[i];
        it.ref.meshIndex = meshIdx;
        it.ref.triStart = triCursor;
        it.ref.triEnd = triCursor + triCount;
        const refIdx = featuredRefs.length;
        featuredRefs.push(it.ref);
        for (let t = 0; t < triCount; t++) triMap.push(refIdx);
        triCursor += triCount;
      });
      featuredTriMaps.push(new Uint32Array(triMap));
      meshIdx++;
    }
  }

  // 6c) Hover / selection highlight for featured claimable buildings
  const overlayMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      transparent: true,
      opacity: 0.38,
      emissive: '#FFFFFF',
      emissiveIntensity: 0.22,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    })
  );
  let overlayMesh: THREE.Mesh | null = null;

  const ringGeo = trackGeo(new THREE.RingGeometry(0.86, 1.0, 36));
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#D4A143',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  const ringMesh = new THREE.Mesh(ringGeo, ringMat);
  ringMesh.visible = false;
  ringMesh.renderOrder = 12;
  root.add(ringMesh);

  const signTextures = new Map<string, THREE.Texture>();
  const signMat = trackMat(
    new THREE.SpriteMaterial({
      map: null,
      transparent: true,
      depthTest: false,
      fog: false,
      toneMapped: false,
    })
  );
  const signSprite = new THREE.Sprite(signMat);
  signSprite.visible = false;
  signSprite.renderOrder = 22;
  signSprite.scale.set(3.4, 0.98, 1);
  root.add(signSprite);

  const setFeaturedHighlight = (
    hovered: IrFeaturedRef | null,
    selected: IrFeaturedRef | null
  ) => {
    if (overlayMesh) {
      root.remove(overlayMesh);
      overlayMesh.geometry.dispose();
      overlayMesh = null;
    }
    if (hovered) {
      try {
        const shape = new THREE.Shape();
        hovered.worldPoints.forEach(([wx, wz], idx) => {
          if (idx === 0) shape.moveTo(wx, -wz);
          else shape.lineTo(wx, -wz);
        });
        shape.closePath();
        const eg = new THREE.ExtrudeGeometry(shape, {
          depth: UNIFORM_BUILDING_HEIGHT + 0.055,
          bevelEnabled: false,
        });
        eg.rotateX(-Math.PI / 2);
        overlayMesh = new THREE.Mesh(eg, overlayMat);
        overlayMesh.renderOrder = 11;
        root.add(overlayMesh);
      } catch {
        // ignore degenerate ring
      }
    }

    const target = hovered ?? selected;
    if (target) {
      ringMesh.visible = true;
      ringMesh.position.set(target.worldPos.x, 0.15, target.worldPos.z);
      const r = Math.max(target.size.w, target.size.d) * 0.85 + 0.5;
      ringMesh.scale.set(r, 1, r);
      const isSel = selected !== null && target.id === selected.id;
      ringMat.color.set(isSel ? '#D4A143' : '#64748B');
      ringMat.opacity = isSel ? 0.9 : 0.55;

      let tex = signTextures.get(target.id);
      if (!tex) {
        tex = createSignboardTexture({
          title: target.label ?? 'Emplacement à réclamer',
          subtitle: `${CATEGORY_META[target.category].label} · Disponible`,
          accentColor: CATEGORY_META[target.category].color,
          isBoosted: false,
          isMulti: false,
        });
        tex.anisotropy = 4;
        signTextures.set(target.id, tex);
        disposables.push(tex);
      }
      signMat.map = tex;
      signMat.needsUpdate = true;
      signSprite.visible = true;
      signSprite.position.set(
        target.worldPos.x,
        UNIFORM_BUILDING_HEIGHT + 2.0,
        target.worldPos.z
      );
      const isSelScale = isSel ? 1.16 : 1.0;
      signSprite.scale.set(3.4 * isSelScale, 0.98 * isSelScale, 1);
    } else {
      ringMesh.visible = false;
      signSprite.visible = false;
    }
  };

  // 7) Shared materials for active pastel referenced buildings
  const plinthMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#CFC8BD', roughness: 0.88, metalness: 0.0 })
  );
  const whiteTrimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#F4F0E8', roughness: 0.76, metalness: 0.0 })
  );
  const glassMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#4E7FA8', roughness: 0.16, metalness: 0.3 })
  );
  const brassMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#C7922E', roughness: 0.28, metalness: 0.72 })
  );
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    })
  );

  // Place every active referenced building at its EXACT projected WGS84 → Mercator → IR coordinate,
  // matched to the exact same uniform building size as its real OSM neighbors!
  for (const b of activeBuildings) {
    if (b.kind === 'gray') continue;
    const [wx, wz] = lonLatToWorldXZ(b.lng, b.lat, ir, WORLD_MAX_SPAN);

    // Match width/depth to the nearest real OSM footprint (clamped cleanly to the uniform city range)
    let matchedW = 1.05;
    let matchedD = 0.96;
    let bestDist = 2.4;
    for (const fp of footprintSizesNear) {
      const dist = Math.hypot(fp.x - wx, fp.z - wz);
      if (dist < bestDist) {
        bestDist = dist;
        matchedW = Math.max(0.78, Math.min(1.38, fp.w));
        matchedD = Math.max(0.72, Math.min(1.32, fp.d));
      }
    }

    const ref = buildActivePastelBuilding(
      b,
      wx,
      wz,
      matchedW,
      matchedD,
      plasterBump,
      plinthMat,
      whiteTrimMat,
      glassMat,
      brassMat,
      shadowMat,
      trackGeo,
      trackMat,
      trackTex
    );
    root.add(ref.group);
    buildingRefs.push(ref);
    interactiveMeshes.push(ref.hitMesh);
  }

  // 8) Tropical palm trees placed strictly inside parks so active shop facades stay unobstructed
  const trunkMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#8C6A4A', roughness: 0.92, metalness: 0.0 })
  );
  const frondMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#4E946C', roughness: 0.8, metalness: 0.0 })
  );
  const treeCoords: Array<[number, number]> = [];
  for (const [px, pz] of parkCenters) {
    treeCoords.push([px, pz]);
    treeCoords.push([px + 1.4, pz - 1.0]);
    treeCoords.push([px - 1.3, pz + 1.1]);
  }
  const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.09, 1.25, 6));
  const crownGeo = trackGeo(new THREE.ConeGeometry(0.54, 0.5, 6));
  const palmCount = Math.min(treeCoords.length, 40);
  if (palmCount > 0) {
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, palmCount);
    const crowns = new THREE.InstancedMesh(crownGeo, frondMat, palmCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < palmCount; i++) {
      const [tx, tz] = treeCoords[i];
      const sc = 0.82 + ((i * 7) % 5) * 0.08;
      dummy.position.set(tx, 0.9 * sc, tz);
      dummy.scale.setScalar(sc);
      dummy.rotation.y = i * 0.9;
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);

      dummy.position.set(tx, 1.95 * sc, tz);
      dummy.scale.set(sc * 1.15, sc * 0.85, sc * 1.15);
      dummy.updateMatrix();
      crowns.setMatrixAt(i, dummy.matrix);
    }
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    root.add(trunks, crowns);
  }

  // 9) Miniature soft-yellow Douala taxis oriented along real road curves
  const taxiMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#F3C959', roughness: 0.36, metalness: 0.14 })
  );
  const taxiBodyGeo = trackGeo(new THREE.BoxGeometry(0.36, 0.18, 0.72));
  const taxiRoofGeo = trackGeo(new THREE.BoxGeometry(0.3, 0.14, 0.38));
  for (const t of taxiSpots) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(taxiBodyGeo, taxiMat);
    body.position.y = 0.14;
    const roof = new THREE.Mesh(taxiRoofGeo, glassMat);
    roof.position.y = 0.28;
    g.add(body, roof);
    g.position.set(t.x, 0.08, t.z);
    g.rotation.y = t.rotY;
    root.add(g);
  }

  // 10) Floating District Signifiers (AKWA, BONANJO, BONAPRISO) for instant unified-map orientation
  const districtColors: Record<string, string> = {
    akwa: '#E38A6E',
    bonanjo: '#4B977B',
    bonapriso: '#C96A88',
  };
  for (const lm of ir.layers.landmarks) {
    if (lm.kind !== 'district') continue;
    const [wx, wz] = irToWorldXZ(lm.pos, coord_space, WORLD_MAX_SPAN);
    const tex = trackTex(createDistrictPinTexture(lm.label, districtColors[lm.districtId ?? ''] ?? pal.accent));
    const mat = trackMat(
      new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: false,
        fog: false,
        toneMapped: false,
      })
    );
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(wx, 8.6, wz);
    sprite.scale.set(14.0, 3.7, 1);
    sprite.renderOrder = 15;
    root.add(sprite);
    districtLabels.push(sprite);
  }

  return {
    root,
    buildingRefs,
    interactiveMeshes,
    districtLabels,
    boardW,
    boardD,
    featuredRefs,
    featuredMeshes,
    featuredTriMaps,
    setFeaturedHighlight,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

function buildActivePastelBuilding(
  b: BuildingRecord,
  wx: number,
  wz: number,
  w: number,
  d: number,
  plasterBump: THREE.CanvasTexture,
  plinthMat: THREE.MeshStandardMaterial,
  whiteTrimMat: THREE.MeshStandardMaterial,
  glassMat: THREE.MeshStandardMaterial,
  brassMat: THREE.MeshStandardMaterial,
  shadowMat: THREE.MeshBasicMaterial,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  trackMat: <T extends THREE.Material>(m: T) => T,
  trackTex: <T extends THREE.Texture>(t: T) => T
): IrBuildingSceneRef {
  const group = new THREE.Group();
  group.position.set(wx, 0, wz);

  const isBoosted = b.shops.some((s) => s.isBoosted);
  const accentHex = getBuildingAccentColor(b);

  // EXACT same height as all unreferenced gray OSM buildings!
  const h = UNIFORM_BUILDING_HEIGHT;

  const contact = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(w + 0.55, d + 0.55)),
    shadowMat
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = 0.08;
  group.add(contact);

  const bodyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: accentHex,
      roughness: 0.56,
      metalness: 0.04,
      bumpMap: plasterBump,
      bumpScale: 0.018,
    })
  );
  const accentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: accentHex,
      roughness: 0.42,
      metalness: 0.1,
      emissive: new THREE.Color(accentHex),
      emissiveIntensity: 0.22,
    })
  );

  // Subtle plinth flush with ground
  const plinthH = 0.1;
  const plinth = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(w + 0.12, plinthH, d + 0.12)),
    plinthMat
  );
  plinth.position.y = plinthH / 2;
  group.add(plinth);

  // Main colored body matching uniform city height
  const bodyH = h - plinthH - 0.14;
  const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, bodyH, d)), bodyMat);
  body.position.y = plinthH + bodyH / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Crisp subtle horizontal window band
  const wy = plinthH + bodyH * 0.56;
  const bandX = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(w + 0.03, 0.2, Math.max(0.25, d - 0.26))),
    glassMat
  );
  bandX.position.y = wy;
  group.add(bandX);
  const bandZ = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(Math.max(0.25, w - 0.26), 0.2, d + 0.03)),
    glassMat
  );
  bandZ.position.y = wy;
  group.add(bandZ);

  // Bright roof slab & white rim cornice so it pops clearly from top-down & angled views
  const roofTrim = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(w + 0.08, 0.06, d + 0.08)),
    isBoosted ? brassMat : whiteTrimMat
  );
  roofTrim.position.y = plinthH + bodyH + 0.03;
  group.add(roofTrim);

  const roofCap = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(w + 0.02, 0.08, d + 0.02)),
    accentMat
  );
  roofCap.position.y = h - 0.04;
  roofCap.castShadow = true;
  group.add(roofCap);

  // Crisp visible ground halo ring around every identified shop
  const ringInner = Math.max(w, d) * 0.72;
  const ringOuter = ringInner + (isBoosted ? 0.42 : 0.3);
  const ringGeo = trackGeo(new THREE.RingGeometry(ringInner, ringOuter, 28));
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: isBoosted ? '#D4A143' : accentHex,
      transparent: true,
      opacity: isBoosted ? 0.88 : 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  const highlightRing = new THREE.Mesh(ringGeo, ringMat);
  highlightRing.position.y = 0.14;
  group.add(highlightRing);

  // Compact floating colored beacon pin visible even when zoomed out over 2,500+ gray roofs
  const pinTex = trackTex(createBeaconPinTexture(accentHex, isBoosted));
  const markerSprite = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: pinTex,
        transparent: true,
        depthTest: false,
        fog: false,
        toneMapped: false,
      })
    )
  );
  markerSprite.position.set(0, h + 1.45, 0);
  markerSprite.scale.set(isBoosted ? 2.55 : 2.15, isBoosted ? 2.55 : 2.15, 1);
  markerSprite.renderOrder = 20;
  group.add(markerSprite);

  // Full crisp floating signboard (revealed on hover, selection, close zoom, or boosted mid-zoom)
  const firstShop = b.shops[0];
  const subtitle =
    b.kind === 'multi'
      ? `${b.shops.length} enseignes`
      : firstShop
        ? CATEGORY_META[firstShop.category].label
        : 'Commerce';
  const signTex = trackTex(
    createSignboardTexture({
      title: b.name,
      subtitle,
      accentColor: accentHex,
      isBoosted,
      isMulti: b.kind === 'multi',
    })
  );

  const signGroup = new THREE.Group();
  const signY = h + 1.95;
  signGroup.position.set(0, signY, 0);

  const stem = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.03, 0.03, 1.0, 6)), brassMat);
  stem.position.y = -0.95;
  signGroup.add(stem);

  const signSprite = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: signTex,
        transparent: true,
        depthTest: false,
        fog: false,
        toneMapped: false,
      })
    )
  );
  signSprite.scale.set(isBoosted ? 3.85 : 3.25, isBoosted ? 1.12 : 0.94, 1);
  signSprite.renderOrder = 22;
  signGroup.add(signSprite);
  signGroup.visible = false;
  group.add(signGroup);

  // Generous invisible hitbox so tapping normal-sized shops feels effortless
  const hitMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(Math.max(2.6, w + 1.5), h + 3.2, Math.max(2.6, d + 1.5))),
    trackMat(new THREE.MeshBasicMaterial({ visible: false }))
  );
  hitMesh.position.y = (h + 3.2) / 2;
  hitMesh.userData.buildingId = b.id;
  group.add(hitMesh);

  return {
    id: b.id,
    record: b,
    group,
    hitMesh,
    signGroup,
    markerSprite,
    highlightRing,
    baseMaterials: [bodyMat, accentMat],
    isBoosted,
    isGray: false,
    worldPos: new THREE.Vector3(wx, 0, wz),
    height: h,
  };
}
