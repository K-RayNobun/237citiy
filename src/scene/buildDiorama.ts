import * as THREE from 'three';
import type { BuildingRecord, DistrictMeta } from '../types/diorama';
import { CATEGORY_META, getBuildingAccentColor } from '../utils/filters';
import {
  createContactShadowTexture,
  createPlasterBumpTexture,
  createRoadTexture,
  createSignboardTexture,
} from './textures';

export interface BuildingSceneRef {
  id: string;
  record: BuildingRecord;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  signGroup: THREE.Group | null;
  highlightRing: THREE.Mesh | null;
  baseMaterials: THREE.MeshStandardMaterial[];
  baseY: number;
  isBoosted: boolean;
  isGray: boolean;
  signAnchorWorld: THREE.Vector3;
}

export interface BuiltDiorama {
  root: THREE.Group;
  buildingRefs: BuildingSceneRef[];
  interactiveMeshes: THREE.Object3D[];
  dispose: () => void;
}

const GRAY_BLOCK_COLOR = '#9EA8B4';
const GRAY_ROOF_COLOR = '#85909E';

export function buildDistrictDiorama(
  district: DistrictMeta,
  buildings: BuildingRecord[],
  maxAnisotropy: number
): BuiltDiorama {
  const root = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const buildingRefs: BuildingSceneRef[] = [];
  const interactiveMeshes: THREE.Object3D[] = [];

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

  const plasterBump = trackTex(createPlasterBumpTexture());
  const shadowTex = trackTex(createContactShadowTexture());
  const roadTexV = trackTex(createRoadTexture(false));
  const roadTexH = trackTex(createRoadTexture(true));

  // Shared materials for secondary architectural parts
  const sidewalkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#DCD7CE',
      roughness: 0.9,
      metalness: 0.0,
    })
  );
  const plinthMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#CFC8BD',
      roughness: 0.88,
      metalness: 0.0,
    })
  );
  const glassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#4F7FA8',
      roughness: 0.16,
      metalness: 0.3,
    })
  );
  const brassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#C7922E',
      roughness: 0.28,
      metalness: 0.72,
    })
  );
  const whiteTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#F4F0E8',
      roughness: 0.76,
      metalness: 0.0,
    })
  );
  const grayBodyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: GRAY_BLOCK_COLOR,
      roughness: 0.94,
      metalness: 0.0,
      bumpMap: plasterBump,
      bumpScale: 0.03,
    })
  );
  const grayRoofMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: GRAY_ROOF_COLOR,
      roughness: 0.92,
      metalness: 0.0,
    })
  );
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.78,
    })
  );

  // 1. Extended horizon terrain so the diorama never floats in a void
  const horizonGeo = trackGeo(new THREE.CircleGeometry(140, 48));
  const horizonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#C9DBE6',
      roughness: 0.98,
      metalness: 0.0,
    })
  );
  const horizonMesh = new THREE.Mesh(horizonGeo, horizonMat);
  horizonMesh.rotation.x = -Math.PI / 2;
  horizonMesh.position.y = -0.88;
  horizonMesh.receiveShadow = true;
  root.add(horizonMesh);

  // 2. Sculpted cozy diorama base plinth (layered cream & warm sandstone strata)
  const boardW = 40;
  const boardD = 38;
  const topGroundMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: district.groundTint,
      roughness: 0.94,
      metalness: 0.0,
      bumpMap: plasterBump,
      bumpScale: 0.025,
    })
  );
  const soilStrataMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#BAA994',
      roughness: 0.92,
      metalness: 0.0,
    })
  );
  const basePlate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(boardW, 0.55, boardD)), topGroundMat);
  basePlate.position.y = -0.275;
  basePlate.receiveShadow = true;
  root.add(basePlate);

  const lowerStrata = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(boardW + 0.8, 0.42, boardD + 0.8)),
    soilStrataMat
  );
  lowerStrata.position.y = -0.72;
  lowerStrata.receiveShadow = true;
  root.add(lowerStrata);

  // 3. Crossroads & boulevard network (offset +0.03 Y to avoid Z-fighting)
  const roadMatV = trackMat(
    new THREE.MeshStandardMaterial({
      map: roadTexV,
      color: '#FFFFFF',
      roughness: 0.88,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );
  const roadMatH = trackMat(
    new THREE.MeshStandardMaterial({
      map: roadTexH,
      color: '#FFFFFF',
      roughness: 0.88,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );

  // Main North-South Boulevard
  const roadNS = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(4.6, boardD - 0.6)), roadMatV);
  roadNS.rotation.x = -Math.PI / 2;
  roadNS.position.set(0, 0.03, 0);
  roadNS.receiveShadow = true;
  root.add(roadNS);

  // Main East-West Avenue
  const roadEW = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(boardW - 0.6, 4.4)), roadMatH);
  roadEW.rotation.x = -Math.PI / 2;
  roadEW.position.set(0, 0.035, 0);
  roadEW.receiveShadow = true;
  root.add(roadEW);

  // Crosswalk stripes at central roundabout approaches
  const stripeGeo = trackGeo(new THREE.PlaneGeometry(0.45, 1.1));
  const stripeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#F8FAFC',
      roughness: 0.85,
      metalness: 0.0,
    })
  );
  for (let i = -2; i <= 2; i++) {
    const sNorth = new THREE.Mesh(stripeGeo, stripeMat);
    sNorth.rotation.x = -Math.PI / 2;
    sNorth.position.set(i * 0.72, 0.05, -3.1);
    root.add(sNorth);

    const sSouth = new THREE.Mesh(stripeGeo, stripeMat);
    sSouth.rotation.x = -Math.PI / 2;
    sSouth.position.set(i * 0.72, 0.05, 3.1);
    root.add(sSouth);

    const sWest = new THREE.Mesh(stripeGeo, stripeMat);
    sWest.rotation.x = -Math.PI / 2;
    sWest.rotation.z = Math.PI / 2;
    sWest.position.set(-3.2, 0.05, i * 0.68);
    root.add(sWest);

    const sEast = new THREE.Mesh(stripeGeo, stripeMat);
    sEast.rotation.x = -Math.PI / 2;
    sEast.rotation.z = Math.PI / 2;
    sEast.position.set(3.2, 0.05, i * 0.68);
    root.add(sEast);
  }

  // Secondary neighborhood lanes separating blocks cleanly
  const laneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#9BA5B2',
      roughness: 0.9,
      metalness: 0.0,
    })
  );
  const laneOffsets = [-10.5, 10.5];
  for (const lz of laneOffsets) {
    const lane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(boardW - 1.2, 1.8)), laneMat);
    lane.rotation.x = -Math.PI / 2;
    lane.position.set(0, 0.025, lz);
    lane.receiveShadow = true;
    root.add(lane);
  }

  // Raised corner sidewalk pads in the 4 inner quadrants
  const quadrantPads: Array<[number, number, number, number]> = [
    [-7.1, -6.0, 10.2, 8.0],
    [7.1, -6.0, 10.2, 8.0],
    [-7.1, 6.0, 10.2, 8.0],
    [7.1, 6.0, 10.2, 8.0],
  ];
  for (const [qx, qz, qw, qd] of quadrantPads) {
    const pad = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(qw, 0.09, qd)), sidewalkMat);
    pad.position.set(qx, 0.045, qz);
    pad.receiveShadow = true;
    root.add(pad);
  }

  // 4. Central Roundabout landmark (composite 5-part miniature monument + water basin)
  const roundabout = buildRoundaboutLandmark(trackGeo, trackMat, brassMat, whiteTrimMat, shadowMat);
  roundabout.position.set(0, 0.04, 0);
  root.add(roundabout);

  // 5. Build every building (active pastel composite vs neutral matte gray block)
  for (const b of buildings) {
    const built = buildSingleBuilding(
      b,
      plasterBump,
      sidewalkMat,
      plinthMat,
      glassMat,
      brassMat,
      whiteTrimMat,
      grayBodyMat,
      grayRoofMat,
      shadowMat,
      trackGeo,
      trackMat,
      trackTex
    );
    root.add(built.group);
    buildingRefs.push(built);
    interactiveMeshes.push(built.hitMesh);
  }

  // 6. Tropical palm trees & instanced ornamental bushes along avenues
  const palmPositions: Array<[number, number, number]> = [
    [-2.85, -3.5, 1.05],
    [2.85, -3.5, 0.96],
    [-2.85, 3.5, 1.0],
    [2.85, 3.5, 1.08],
    [-11.5, -2.8, 0.92],
    [11.5, 2.8, 1.0],
    [-11.5, 2.8, 0.88],
    [11.5, -2.8, 0.95],
    [-17.2, -5.2, 1.1],
    [17.2, 5.2, 1.05],
    [-17.0, 11.2, 0.9],
    [17.0, -11.8, 0.95],
  ];
  const trunkMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#8C6A4A', roughness: 0.92, metalness: 0.0 })
  );
  const frondMatA = trackMat(
    new THREE.MeshStandardMaterial({ color: '#4E946C', roughness: 0.78, metalness: 0.0 })
  );
  const frondMatB = trackMat(
    new THREE.MeshStandardMaterial({ color: '#3E7A58', roughness: 0.8, metalness: 0.0 })
  );

  for (const [px, pz, scale] of palmPositions) {
    const palm = buildPalmTree(trunkMat, frondMatA, frondMatB, shadowMat, trackGeo);
    palm.position.set(px, 0.09, pz);
    palm.scale.setScalar(scale);
    root.add(palm);
  }

  // Instanced low-poly pastel hedge tufts (> 20 instances for performance)
  const bushCoords: Array<[number, number]> = [];
  for (let x = -16; x <= 16; x += 4) {
    if (Math.abs(x) < 3.6) continue;
    bushCoords.push([x, -2.65], [x, 2.65]);
  }
  for (let z = -15; z <= 15; z += 5) {
    if (Math.abs(z) < 3.6 || Math.abs(Math.abs(z) - 10.5) < 1.5) continue;
    bushCoords.push([-2.75, z], [2.75, z]);
  }
  const bushGeo = trackGeo(new THREE.DodecahedronGeometry(0.32, 0));
  const bushMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.86, metalness: 0.0 })
  );
  const bushes = new THREE.InstancedMesh(bushGeo, bushMat, bushCoords.length);
  bushes.castShadow = true;
  bushes.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const bushPalette = ['#75B28D', '#89BE98', '#68A381'];
  bushCoords.forEach(([bx, bz], idx) => {
    const s = 0.82 + ((idx * 17) % 10) * 0.036;
    dummy.position.set(bx, 0.22, bz);
    dummy.scale.set(s * 1.15, s * 0.85, s);
    dummy.rotation.y = (idx * 1.1) % (Math.PI * 2);
    dummy.updateMatrix();
    bushes.setMatrixAt(idx, dummy.matrix);
    tint.set(bushPalette[idx % bushPalette.length]);
    bushes.setColorAt(idx, tint);
  });
  bushes.instanceMatrix.needsUpdate = true;
  if (bushes.instanceColor) bushes.instanceColor.needsUpdate = true;
  bushes.computeBoundingSphere();
  root.add(bushes);

  // 7. Miniature pastel cars (including iconic Douala soft-yellow taxis!)
  const carConfigs: Array<{ x: number; z: number; rotY: number; color: string }> = [
    { x: -1.15, z: -7.5, rotY: 0, color: '#F3C959' }, // Taxi yellow
    { x: 1.15, z: 7.8, rotY: Math.PI, color: '#F3C959' }, // Taxi yellow
    { x: -8.6, z: -1.1, rotY: Math.PI / 2, color: '#FFFFFF' },
    { x: 8.8, z: 1.1, rotY: -Math.PI / 2, color: '#8BB2DB' },
    { x: 1.15, z: -14.2, rotY: Math.PI, color: '#E39784' },
    { x: -13.4, z: 1.1, rotY: Math.PI / 2, color: '#F3C959' },
  ];
  for (const cfg of carConfigs) {
    const car = buildMiniCar(cfg.color, glassMat, shadowMat, trackGeo, trackMat);
    car.position.set(cfg.x, 0.04, cfg.z);
    car.rotation.y = cfg.rotY;
    root.add(car);
  }

  return {
    root,
    buildingRefs,
    interactiveMeshes,
    dispose: () => {
      for (const item of disposables) {
        item.dispose();
      }
    },
  };
}

function buildRoundaboutLandmark(
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  trackMat: <T extends THREE.Material>(m: T) => T,
  brassMat: THREE.MeshStandardMaterial,
  whiteTrimMat: THREE.MeshStandardMaterial,
  shadowMat: THREE.MeshBasicMaterial
): THREE.Group {
  const group = new THREE.Group();

  const shadow = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(2.6, 28)), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  group.add(shadow);

  const curb = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(2.15, 2.3, 0.24, 28)), whiteTrimMat);
  curb.position.y = 0.12;
  curb.receiveShadow = true;
  curb.castShadow = true;
  group.add(curb);

  const waterMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#88C4DC',
      roughness: 0.12,
      metalness: 0.15,
    })
  );
  const water = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.75, 1.75, 0.1, 28)), waterMat);
  water.position.y = 0.22;
  group.add(water);

  const pedestal = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.45, 0.62, 0.9, 16)), whiteTrimMat);
  pedestal.position.y = 0.65;
  pedestal.castShadow = true;
  group.add(pedestal);

  // Stylized coastal spire / sail sculpture inspired by Douala's monuments
  const sailShape = new THREE.Shape();
  sailShape.moveTo(0, 0);
  sailShape.quadraticCurveTo(0.85, 0.9, 0.18, 2.25);
  sailShape.quadraticCurveTo(-0.35, 1.1, -0.18, 0);
  const sailGeo = trackGeo(
    new THREE.ExtrudeGeometry(sailShape, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.04,
      bevelSegments: 2,
    })
  );
  sailGeo.center();
  const sail = new THREE.Mesh(sailGeo, brassMat);
  sail.position.set(0, 2.1, 0);
  sail.castShadow = true;
  group.add(sail);

  return group;
}

function buildPalmTree(
  trunkMat: THREE.MeshStandardMaterial,
  frondMatA: THREE.MeshStandardMaterial,
  frondMatB: THREE.MeshStandardMaterial,
  shadowMat: THREE.MeshBasicMaterial,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T
): THREE.Group {
  const g = new THREE.Group();

  const shadow = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(1.15, 16)), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.01;
  g.add(shadow);

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.08, 1.1, 0.04),
    new THREE.Vector3(0.18, 2.2, -0.05),
    new THREE.Vector3(0.1, 3.15, -0.08),
  ]);
  const trunk = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(curve, 8, 0.11, 7, false)), trunkMat);
  trunk.castShadow = true;
  g.add(trunk);

  const crown = new THREE.Group();
  crown.position.set(0.1, 3.12, -0.08);
  const frondGeo = trackGeo(new THREE.ConeGeometry(0.32, 1.48, 4));
  frondGeo.scale(1.0, 1.0, 0.2);
  frondGeo.translate(0, 0.72, 0);

  for (let i = 0; i < 7; i++) {
    const spoke = new THREE.Group();
    spoke.rotation.y = (i / 7) * Math.PI * 2;
    const frond = new THREE.Mesh(frondGeo, i % 2 === 0 ? frondMatA : frondMatB);
    frond.rotation.x = Math.PI * 0.44 + (i % 2) * 0.08;
    frond.castShadow = true;
    spoke.add(frond);
    crown.add(spoke);
  }
  const tuft = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.24, 8, 6)),
    frondMatB
  );
  tuft.position.y = 0.05;
  crown.add(tuft);
  g.add(crown);

  return g;
}

function buildMiniCar(
  color: string,
  glassMat: THREE.MeshStandardMaterial,
  shadowMat: THREE.MeshBasicMaterial,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  trackMat: <T extends THREE.Material>(m: T) => T
): THREE.Group {
  const g = new THREE.Group();

  const shadow = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.15, 2.0)), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.012;
  g.add(shadow);

  const bodyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color,
      roughness: 0.34,
      metalness: 0.15,
    })
  );
  const wheelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#2B3440',
      roughness: 0.85,
      metalness: 0.0,
    })
  );

  const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.76, 0.32, 1.48)), bodyMat);
  body.position.y = 0.28;
  body.castShadow = true;
  g.add(body);

  const cabin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.64, 0.26, 0.78)), glassMat);
  cabin.position.set(0, 0.54, -0.04);
  cabin.castShadow = true;
  g.add(cabin);

  const roof = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.66, 0.06, 0.76)), bodyMat);
  roof.position.set(0, 0.68, -0.04);
  g.add(roof);

  const wheelGeo = trackGeo(new THREE.CylinderGeometry(0.14, 0.14, 0.1, 10));
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelCoords: Array<[number, number]> = [
    [-0.38, 0.44],
    [0.38, 0.44],
    [-0.38, -0.44],
    [0.38, -0.44],
  ];
  for (const [wx, wz] of wheelCoords) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(wx, 0.14, wz);
    g.add(w);
  }

  return g;
}

function buildSingleBuilding(
  b: BuildingRecord,
  plasterBump: THREE.CanvasTexture,
  sidewalkMat: THREE.MeshStandardMaterial,
  plinthMat: THREE.MeshStandardMaterial,
  glassMat: THREE.MeshStandardMaterial,
  brassMat: THREE.MeshStandardMaterial,
  whiteTrimMat: THREE.MeshStandardMaterial,
  grayBodyMat: THREE.MeshStandardMaterial,
  grayRoofMat: THREE.MeshStandardMaterial,
  shadowMat: THREE.MeshBasicMaterial,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  trackMat: <T extends THREE.Material>(m: T) => T,
  trackTex: <T extends THREE.Texture>(t: T) => T
): BuildingSceneRef {
  const group = new THREE.Group();
  group.position.set(b.x, 0, b.z);
  if (b.rotationY) group.rotation.y = b.rotationY;

  const isGray = b.kind === 'gray';
  const isBoosted = !isGray && b.shops.some((s) => s.isBoosted);
  const accentHex = getBuildingAccentColor(b);

  // Soft contact shadow directly underneath footprint
  const contact = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(b.width + 1.5, b.depth + 1.5)),
    shadowMat
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = 0.055;
  group.add(contact);

  const baseMaterials: THREE.MeshStandardMaterial[] = [];

  if (isGray) {
    // Unreferenced buildings: clean matte gray blocks — NO signs, NO awnings, NO decoration
    const plinth = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(b.width + 0.3, 0.24, b.depth + 0.3)),
      grayRoofMat
    );
    plinth.position.y = 0.12;
    plinth.receiveShadow = true;
    group.add(plinth);

    const body = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(b.width, b.height, b.depth)),
      grayBodyMat
    );
    body.position.y = b.height / 2 + 0.24;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    const parapet = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(b.width + 0.14, 0.26, b.depth + 0.14)),
      grayRoofMat
    );
    parapet.position.y = b.height + 0.35;
    parapet.receiveShadow = true;
    group.add(parapet);

    // Invisible simplified hit proxy
    const hitMesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(b.width + 0.3, b.height + 0.5, b.depth + 0.3)),
      trackMat(new THREE.MeshBasicMaterial({ visible: false }))
    );
    hitMesh.position.y = b.height / 2 + 0.25;
    hitMesh.userData.buildingId = b.id;
    group.add(hitMesh);

    return {
      id: b.id,
      record: b,
      group,
      hitMesh,
      signGroup: null,
      highlightRing: null,
      baseMaterials: [],
      baseY: 0,
      isBoosted: false,
      isGray: true,
      signAnchorWorld: new THREE.Vector3(b.x, b.height + 1.8, b.z),
    };
  }

  // Active pastel composite building (6–12 distinct parts)
  const bodyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: b.bodyColor ?? '#F6EFE8',
      roughness: 0.74,
      metalness: 0.0,
      bumpMap: plasterBump,
      bumpScale: 0.035,
    })
  );
  const accentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: accentHex,
      roughness: 0.58,
      metalness: 0.05,
    })
  );
  const awningMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: accentHex,
      roughness: 0.84,
      metalness: 0.0,
    })
  );
  baseMaterials.push(bodyMat, accentMat, awningMat);

  // 1) Stepped foundation plinth
  const plinth = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(b.width + 0.55, 0.32, b.depth + 0.55)),
    plinthMat
  );
  plinth.position.y = 0.16;
  plinth.receiveShadow = true;
  group.add(plinth);

  // 2) Ground-floor retail base
  const groundH = Math.min(1.65, b.height * 0.3);
  const groundFloor = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(b.width + 0.12, groundH, b.depth + 0.12)),
    whiteTrimMat
  );
  groundFloor.position.y = 0.32 + groundH / 2;
  groundFloor.castShadow = true;
  groundFloor.receiveShadow = true;
  group.add(groundFloor);

  // 3) Ground-floor storefront glazed window wrap
  const storefrontGlass = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(b.width + 0.18, groundH * 0.62, b.depth - 0.8)),
    glassMat
  );
  storefrontGlass.position.y = 0.32 + groundH * 0.44;
  group.add(storefrontGlass);
  const storefrontGlassZ = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(b.width - 0.8, groundH * 0.62, b.depth + 0.18)),
    glassMat
  );
  storefrontGlassZ.position.y = 0.32 + groundH * 0.44;
  group.add(storefrontGlassZ);

  // 4) Slanted storefront awning on front face (+Z)
  const awning = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(b.width - 0.5, 0.14, 0.95)),
    awningMat
  );
  awning.position.set(0, 0.32 + groundH - 0.12, b.depth / 2 + 0.42);
  awning.rotation.x = 0.28;
  awning.castShadow = true;
  group.add(awning);

  // 5) Main upper pastel facade volume
  const upperH = Math.max(1.8, b.height - groundH);
  const mainBody = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(b.width, upperH, b.depth)),
    bodyMat
  );
  mainBody.position.y = 0.32 + groundH + upperH / 2;
  mainBody.castShadow = true;
  mainBody.receiveShadow = true;
  group.add(mainBody);

  // 6) Recessed horizontal window bands per floor (glossy contrast vs matte plaster)
  const floors = Math.max(1, Math.floor(upperH / 1.7));
  for (let f = 0; f < floors; f++) {
    const wy = 0.32 + groundH + (f + 0.52) * (upperH / floors);
    const bandX = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(b.width + 0.06, 0.62, b.depth - 0.9)),
      glassMat
    );
    bandX.position.y = wy;
    group.add(bandX);

    const bandZ = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(b.width - 0.9, 0.62, b.depth + 0.06)),
      glassMat
    );
    bandZ.position.y = wy;
    group.add(bandZ);
  }

  // 7) Cornice & accent parapet cap
  const topY = 0.32 + b.height;
  const cornice = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(b.width + 0.36, 0.32, b.depth + 0.36)),
    isBoosted ? brassMat : accentMat
  );
  cornice.position.y = topY + 0.16;
  cornice.castShadow = true;
  cornice.receiveShadow = true;
  group.add(cornice);

  // 8) Architectural style rooftop silhouette
  let signY = topY + 1.9;
  if (b.style === 'modern_tower') {
    const penthouse = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(b.width * 0.62, 1.35, b.depth * 0.62)),
      whiteTrimMat
    );
    penthouse.position.y = topY + 0.98;
    penthouse.castShadow = true;
    group.add(penthouse);

    const cap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(b.width * 0.66, 0.2, b.depth * 0.66)),
      accentMat
    );
    cap.position.y = topY + 1.72;
    group.add(cap);

    const spire = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.05, 0.08, 1.2, 8)),
      brassMat
    );
    spire.position.set(b.width * 0.18, topY + 2.35, -b.depth * 0.16);
    group.add(spire);
    signY = topY + 3.2;
  } else if (b.style === 'gallery_hub') {
    const skylight = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(b.width * 0.54, 0.5, b.depth * 0.44)),
      glassMat
    );
    skylight.position.y = topY + 0.55;
    group.add(skylight);

    const frame = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(b.width * 0.6, 0.14, b.depth * 0.5)),
      accentMat
    );
    frame.position.y = topY + 0.84;
    group.add(frame);
    signY = topY + 2.25;
  } else if (b.style === 'colonial_arcade') {
    // Low pitched hipped roof via 4-sided cone
    const roof = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(Math.max(b.width, b.depth) * 0.72, 1.35, 4)),
      accentMat
    );
    roof.rotation.y = Math.PI / 4;
    roof.position.y = topY + 0.96;
    roof.scale.set(1, 1, b.depth / b.width);
    roof.castShadow = true;
    group.add(roof);
    signY = topY + 2.65;
  } else if (b.style === 'boutique_terrace') {
    const deck = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(b.width * 0.76, 0.18, b.depth * 0.72)),
      plinthMat
    );
    deck.position.y = topY + 0.4;
    group.add(deck);
    const pergola = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(b.width * 0.56, 0.14, b.depth * 0.44)),
      whiteTrimMat
    );
    pergola.position.set(0, topY + 1.05, -0.35);
    pergola.castShadow = true;
    group.add(pergola);
    signY = topY + 2.4;
  } else {
    // Glass pavilion crown
    const crown = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(b.width * 0.36, b.width * 0.42, 0.55, 20)),
      accentMat
    );
    crown.position.y = topY + 0.58;
    crown.castShadow = true;
    group.add(crown);
    signY = topY + 2.2;
  }

  // 9) Subtle selection / Boost 3D ground ring
  const ringGeo = trackGeo(
    new THREE.RingGeometry(
      Math.max(b.width, b.depth) * 0.62,
      Math.max(b.width, b.depth) * 0.7,
      36
    )
  );
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: isBoosted ? '#D4A143' : accentHex,
      transparent: true,
      opacity: isBoosted ? 0.55 : 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  const highlightRing = new THREE.Mesh(ringGeo, ringMat);
  highlightRing.position.y = 0.095;
  group.add(highlightRing);

  // 10) Floating 3D Signboard (visible on hover, select, close zoom, or Boost 3D)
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
  signGroup.position.set(0, signY - 0.45, 0);

  const stem = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.05, 0.05, 0.75, 6)),
    brassMat
  );
  stem.position.y = -0.72;
  signGroup.add(stem);

  const signSpriteMat = trackMat(
    new THREE.SpriteMaterial({
      map: signTex,
      transparent: true,
      depthTest: false,
      fog: false,
      toneMapped: false,
    })
  );
  const signSprite = new THREE.Sprite(signSpriteMat);
  signSprite.scale.set(isBoosted ? 4.9 : 4.2, isBoosted ? 1.42 : 1.22, 1);
  signSprite.renderOrder = 20;
  signGroup.add(signSprite);

  // Hide by default unless boosted (controlled dynamically in DioramaCanvas)
  signGroup.visible = isBoosted;
  group.add(signGroup);

  // Invisible hit proxy covering full building footprint + slight vertical margin
  const hitMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(b.width + 0.6, b.height + 1.4, b.depth + 0.6)),
    trackMat(new THREE.MeshBasicMaterial({ visible: false }))
  );
  hitMesh.position.y = (b.height + 1.4) / 2;
  hitMesh.userData.buildingId = b.id;
  group.add(hitMesh);

  return {
    id: b.id,
    record: b,
    group,
    hitMesh,
    signGroup,
    highlightRing,
    baseMaterials,
    baseY: 0,
    isBoosted,
    isGray: false,
    signAnchorWorld: new THREE.Vector3(b.x, signY, b.z),
  };
}
