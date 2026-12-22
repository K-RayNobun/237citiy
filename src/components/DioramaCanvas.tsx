import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { BuildingRecord, DistrictMeta, VenueCategory } from '../types/diorama';
import type { MapIrV2 } from '../types/irV2';
import type { FeaturedOverlay } from '../types/overlay';
import { lonLatToWorldXZ } from '../pipeline/irConverter';
import {
  WORLD_MAX_SPAN,
  buildUnifiedIrDiorama,
  type BuiltIrDiorama,
  type IrBuildingSceneRef,
  type IrFeaturedRef,
} from '../scene/buildIrDiorama';

export type CameraPreset = 'isometric' | 'overview' | 'street';
export type NavMode = 'pan' | 'orbit';

interface DioramaCanvasProps {
  mapIr: MapIrV2;
  district: DistrictMeta;
  /** Couche 2 : bâtiments spécifiques (≤5%) avec données enregistrées */
  overlay: FeaturedOverlay;
  /** Catégorie de filtre active pour atténuer les catégories non ciblées */
  activeCategory: VenueCategory | 'all';
  matchedBuildingIds: Set<string>;
  selectedBuildingId: string | null;
  selectedFeaturedId: string | null;
  cameraPreset: CameraPreset;
  navMode: NavMode;
  onSelectBuilding: (building: BuildingRecord | null) => void;
  onSelectFeatured: (featured: IrFeaturedRef | null) => void;
  resetTrigger: number;
}

const _camTargetPos = new THREE.Vector3();
const _camTargetLook = new THREE.Vector3();
const _pointer = new THREE.Vector2();

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function getCameraGoalForDistrict(
  district: DistrictMeta,
  ir: MapIrV2,
  preset: CameraPreset
): { pos: [number, number, number]; target: [number, number, number] } {
  if (district.id === 'all') {
    if (preset === 'overview') return { pos: [0, 152, 48], target: [0, 0, 2] };
    if (preset === 'street') return { pos: [26, 20, 44], target: [-6, 1, 0] };
    return { pos: [68, 92, 114], target: [0, 0, 2] };
  }

  const [wx, wz] = lonLatToWorldXZ(district.center.lng, district.center.lat, ir, WORLD_MAX_SPAN);
  if (preset === 'overview') return { pos: [wx, 44, wz + 14], target: [wx, 0, wz] };
  if (preset === 'street') return { pos: [wx + 10, 7.5, wz + 12], target: [wx, 1.0, wz] };
  return { pos: [wx + 16, 16, wz + 20], target: [wx, 0.8, wz] };
}

export function DioramaCanvas({
  mapIr,
  district,
  overlay,
  activeCategory,
  matchedBuildingIds,
  selectedBuildingId,
  selectedFeaturedId,
  cameraPreset,
  navMode,
  onSelectBuilding,
  onSelectFeatured,
  resetTrigger,
}: DioramaCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const onSelectRef = useRef(onSelectBuilding);
  const onSelectFeaturedRef = useRef(onSelectFeatured);
  const matchedIdsRef = useRef(matchedBuildingIds);
  const selectedIdRef = useRef(selectedBuildingId);
  const selectedFeaturedIdRef = useRef(selectedFeaturedId);
  const hoveredIdRef = useRef<string | null>(null);
  const hoveredFeaturedRef = useRef<IrFeaturedRef | null>(null);
  const navModeRef = useRef<NavMode>(navMode);
  const activeCategoryRef = useRef(activeCategory);

  useEffect(() => {
    onSelectRef.current = onSelectBuilding;
  }, [onSelectBuilding]);

  useEffect(() => {
    onSelectFeaturedRef.current = onSelectFeatured;
  }, [onSelectFeatured]);

  useEffect(() => {
    matchedIdsRef.current = matchedBuildingIds;
  }, [matchedBuildingIds]);

  useEffect(() => {
    selectedIdRef.current = selectedBuildingId;
  }, [selectedBuildingId]);

  useEffect(() => {
    selectedFeaturedIdRef.current = selectedFeaturedId;
  }, [selectedFeaturedId]);

  useEffect(() => {
    activeCategoryRef.current = activeCategory;
  }, [activeCategory]);

  const apiRef = useRef<{
    rebuildScene: (ir: MapIrV2, ov: FeaturedOverlay) => void;
    updateHighlights: () => void;
    setNavMode: (mode: NavMode) => void;
    flyTo: (pos: [number, number, number], target: [number, number, number]) => void;
    getBuildingRef: (id: string) => IrBuildingSceneRef | undefined;
    focusFeatured: (id: string | null) => void;
    requestRender: () => void;
  } | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(mapIr.style.palette.bg);
    scene.fog = new THREE.FogExp2(mapIr.style.palette.bg, 0.0022);

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const camera = new THREE.PerspectiveCamera(36, width / height, 1.0, 520);
    const initialGoal = getCameraGoalForDistrict(district, mapIr, cameraPreset);
    camera.position.set(...initialGoal.pos);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.88;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.34;
    pmrem.dispose();

    const hemiLight = new THREE.HemisphereLight('#DCEEFF', '#CBB9A3', 0.64);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight('#FFF0D4', 1.38);
    sunLight.position.set(60, 95, 52);
    sunLight.castShadow = !isSoftwareGl;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 260;
    const dShadow = 85;
    sunLight.shadow.camera.left = -dShadow;
    sunLight.shadow.camera.right = dShadow;
    sunLight.shadow.camera.top = dShadow;
    sunLight.shadow.camera.bottom = -dShadow;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.05;
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight('#B8D6F4', 0.36);
    rimLight.position.set(-55, 42, -55);
    scene.add(rimLight);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enablePan = true;
    controls.screenSpacePanning = false; // Horizontal ground-plane map panning!
    controls.panSpeed = 1.4;
    controls.zoomSpeed = 1.15;
    controls.rotateSpeed = 0.85;
    controls.maxPolarAngle = Math.PI / 2.15;
    controls.minPolarAngle = 0.14;
    controls.minDistance = 8;
    controls.maxDistance = 215;
    controls.target.set(...initialGoal.target);

    const applyNavMode = (mode: NavMode) => {
      navModeRef.current = mode;
      if (mode === 'pan') {
        controls.mouseButtons = {
          LEFT: THREE.MOUSE.PAN,
          MIDDLE: THREE.MOUSE.DOLLY,
          RIGHT: THREE.MOUSE.ROTATE,
        };
        controls.touches = {
          ONE: THREE.TOUCH.PAN,
          TWO: THREE.TOUCH.DOLLY_ROTATE,
        };
        renderer.domElement.style.cursor = 'grab';
      } else {
        controls.mouseButtons = {
          LEFT: THREE.MOUSE.ROTATE,
          MIDDLE: THREE.MOUSE.PAN,
          RIGHT: THREE.MOUSE.PAN,
        };
        controls.touches = {
          ONE: THREE.TOUCH.ROTATE,
          TWO: THREE.TOUCH.DOLLY_PAN,
        };
        renderer.domElement.style.cursor = 'grab';
      }
    };
    applyNavMode(navModeRef.current);
    controls.update();

    let currentDiorama: BuiltIrDiorama | null = null;
    let activeTransition = false;
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();
    // Held keyboard actions for continuous zoom-adaptive movement
    const heldKeys = new Set<'fwd' | 'back' | 'left' | 'right'>();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function clampPanToBoard() {
      if (!currentDiorama) return;
      const limitX = currentDiorama.boardW * 0.56;
      const limitZ = currentDiorama.boardD * 0.56;
      const clampedX = Math.max(-limitX, Math.min(limitX, controls.target.x));
      const clampedZ = Math.max(-limitZ, Math.min(limitZ, controls.target.z));
      const dx = clampedX - controls.target.x;
      const dz = clampedZ - controls.target.z;
      if (dx !== 0 || dz !== 0) {
        controls.target.x = clampedX;
        controls.target.z = clampedZ;
        camera.position.x += dx;
        camera.position.z += dz;
      }
    }

    function updateSignVisibility() {
      if (!currentDiorama) return;
      const dist = camera.position.distanceTo(controls.target);
      const showAllSigns = dist < 44;
      const showDistrictPins = dist >= 68;
      const selectedId = selectedIdRef.current;
      const hoveredId = hoveredIdRef.current;
      const matched = matchedIdsRef.current;

      for (const lbl of currentDiorama.districtLabels) {
        lbl.visible = showDistrictPins;
      }

      for (const ref of currentDiorama.buildingRefs) {
        if (ref.isGray || !ref.signGroup) continue;
        const isMatched = matched.has(ref.id);
        const isFocused = ref.id === selectedId || ref.id === hoveredId;
        const showFullSign =
          isFocused || (isMatched && (showAllSigns || (ref.isBoosted && dist < 82)));
        ref.signGroup.visible = showFullSign;
        if (ref.markerSprite) {
          ref.markerSprite.visible = isMatched && !showFullSign;
        }
      }
    }

    function updateHighlights() {
      if (!currentDiorama) return;
      const matched = matchedIdsRef.current;
      const selectedId = selectedIdRef.current;
      const hoveredId = hoveredIdRef.current;
      const activeCat = activeCategoryRef.current;

      for (const ref of currentDiorama.buildingRefs) {
        if (ref.isGray) continue;
        const isMatched = matched.has(ref.id);
        const isSelected = ref.id === selectedId;
        const isHovered = ref.id === hoveredId;

        ref.group.scale.y = isSelected ? 1.06 : isHovered ? 1.03 : 1.0;

        for (const mat of ref.baseMaterials) {
          mat.opacity = isMatched || isSelected ? 1.0 : 0.34;
          mat.transparent = !isMatched && !isSelected;
          mat.emissive.setHex(isSelected ? 0x2c2218 : isHovered ? 0x1a1a1a : 0x000000);
          mat.emissiveIntensity = isSelected ? 0.38 : isHovered ? 0.25 : 0.22;
        }

        if (ref.highlightRing) {
          const ringMat = ref.highlightRing.material as THREE.MeshBasicMaterial;
          if (isSelected) ringMat.opacity = 1.0;
          else if (isHovered) ringMat.opacity = 0.88;
          else if (ref.isBoosted && isMatched) ringMat.opacity = 0.85;
          else if (isMatched) ringMat.opacity = 0.62;
          else ringMat.opacity = 0.14;
        }
      }

      // Tri par catégorie : les meshes overlay des catégories non ciblées
      // s'estompent au profit de la catégorie filtrée (restaurants, lieux
      // publics, entreprises…)
      currentDiorama.featuredMeshes.forEach((mesh, i) => {
        const mat = mesh.material as THREE.MeshStandardMaterial;
        const cat = currentDiorama!.featuredMeshCategories[i];
        const dim = activeCat !== 'all' && cat !== activeCat;
        mat.transparent = dim;
        mat.opacity = dim ? 0.16 : 1.0;
        mat.needsUpdate = true;
      });

      updateSignVisibility();
    }

    function requestRender() {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;

        // Continuous zoom-adaptive keyboard navigation (point-to-point movement)
        if (heldKeys.size > 0) {
          let forward = 0;
          let right = 0;
          if (heldKeys.has('fwd')) forward += 1;
          if (heldKeys.has('back')) forward -= 1;
          if (heldKeys.has('right')) right += 1;
          if (heldKeys.has('left')) right -= 1;
          if (forward !== 0 || right !== 0) {
            const dist = camera.position.distanceTo(controls.target);
            // Speed scales with zoom level: fast when zoomed out, precise when close
            const speed = Math.min(150, Math.max(3.5, dist * 0.85));
            const viewDir = new THREE.Vector3();
            camera.getWorldDirection(viewDir);
            viewDir.y = 0;
            if (viewDir.lengthSq() < 0.0001) viewDir.set(0, 0, -1);
            viewDir.normalize();
            const rightDir = new THREE.Vector3()
              .crossVectors(viewDir, new THREE.Vector3(0, 1, 0))
              .normalize();
            const move = viewDir
              .multiplyScalar(forward * speed * dt)
              .add(rightDir.multiplyScalar(right * speed * dt));
            camera.position.add(move);
            controls.target.add(move);
            activeTransition = false;
            renderDirty = true;
          }
        }

        if (activeTransition) {
          if (isSoftwareGl) {
            camera.position.copy(_camTargetPos);
            controls.target.copy(_camTargetLook);
            activeTransition = false;
          } else {
            const alpha = 1 - Math.exp(-5.0 * dt);
            camera.position.lerp(_camTargetPos, alpha);
            controls.target.lerp(_camTargetLook, alpha);
            if (
              camera.position.distanceTo(_camTargetPos) < 0.14 &&
              controls.target.distanceTo(_camTargetLook) < 0.14
            ) {
              camera.position.copy(_camTargetPos);
              controls.target.copy(_camTargetLook);
              activeTransition = false;
            } else {
              renderDirty = true;
            }
          }
        }

        controls.update();
        clampPanToBoard();
        updateSignVisibility();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    function rebuildScene(ir: MapIrV2, ov: FeaturedOverlay) {
      if (currentDiorama) {
        scene.remove(currentDiorama.root);
        currentDiorama.dispose();
      }
      scene.background = new THREE.Color(ir.style.palette.bg);
      scene.fog = new THREE.FogExp2(ir.style.palette.bg, 0.0022);
      currentDiorama = buildUnifiedIrDiorama(
        ir,
        ov,
        renderer.capabilities.getMaxAnisotropy()
      );
      scene.add(currentDiorama.root);
      updateHighlights();
      if (!isSoftwareGl) renderer.compile(scene, camera);
      requestRender();
    }

    function flyTo(pos: [number, number, number], target: [number, number, number]) {
      _camTargetPos.set(...pos);
      _camTargetLook.set(...target);
      activeTransition = true;
      requestRender();
    }

    function focusFeatured(id: string | null) {
      if (!currentDiorama) return;
      const ref = id
        ? currentDiorama.featuredRefs.find((r) => r.id === id) ?? null
        : null;
      currentDiorama.setFeaturedHighlight(hoveredFeaturedRef.current, ref);
      if (ref) {
        const span = Math.max(ref.size.w, ref.size.d);
        const dist = Math.max(7.5, span * 4.2);
        flyTo(
          [ref.worldPos.x + dist * 0.72, Math.max(4.2, span * 2.6), ref.worldPos.z + dist * 0.86],
          [ref.worldPos.x, 1.0, ref.worldPos.z]
        );
      }
    }

    apiRef.current = {
      rebuildScene,
      updateHighlights,
      setNavMode: applyNavMode,
      flyTo,
      getBuildingRef: (id: string) => currentDiorama?.buildingRefs.find((r) => r.id === id),
      focusFeatured,
      requestRender,
    };

    rebuildScene(mapIr, overlay);

    // Vagues animées : horloge douce qui redessine la scène ~20×/s
    // (l'eau utilise uTime dans son shader ; le reste de la scène est statique)
    const waterTimer = window.setInterval(() => {
      if (currentDiorama) {
        currentDiorama.waterTime.value = performance.now() * 0.001;
        requestRender();
      }
    }, 50);

    const onControlStart = () => {
      activeTransition = false;
      renderer.domElement.style.cursor = 'grabbing';
    };
    const onControlEnd = () => {
      renderer.domElement.style.cursor = hoveredIdRef.current ? 'pointer' : 'grab';
    };
    const onControlChange = () => {
      clampPanToBoard();
      requestRender();
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('end', onControlEnd);
    controls.addEventListener('change', onControlChange);

    // Free keyboard navigation: ZQSD / WASD / arrows move point-to-point with speed
    // automatically adapted to the current zoom level; +/- zooms; mouse cursor orbits 360°.
    const KEY_ACTIONS: Record<string, 'fwd' | 'back' | 'left' | 'right'> = {
      arrowup: 'fwd',
      w: 'fwd',
      z: 'fwd',
      arrowdown: 'back',
      s: 'back',
      arrowleft: 'left',
      a: 'left',
      q: 'left',
      arrowright: 'right',
      d: 'right',
    };

    const onKeyDownNav = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const key = e.key.toLowerCase();
      const action = KEY_ACTIONS[key];
      if (action) {
        e.preventDefault();
        if (!heldKeys.has(action)) {
          heldKeys.add(action);
          requestRender();
        }
        return;
      }
      // Zoom in / out from the keyboard (laptops without a wheel)
      if (key === '+' || key === '=' || key === 'add') {
        e.preventDefault();
        dollyCamera(0.82);
        return;
      }
      if (key === '-' || key === '_' || key === 'subtract') {
        e.preventDefault();
        dollyCamera(1.22);
        return;
      }
    };
    const onKeyUpNav = (e: KeyboardEvent) => {
      const action = KEY_ACTIONS[e.key.toLowerCase()];
      if (action) heldKeys.delete(action);
    };
    const onBlurClearKeys = () => heldKeys.clear();

    function dollyCamera(factor: number) {
      activeTransition = false;
      const offset = camera.position.clone().sub(controls.target);
      let len = offset.length() * factor;
      len = Math.max(controls.minDistance, Math.min(controls.maxDistance, len));
      camera.position.copy(controls.target).add(offset.setLength(len));
      controls.update();
      requestRender();
    }

    window.addEventListener('keydown', onKeyDownNav);
    window.addEventListener('keyup', onKeyUpNav);
    window.addEventListener('blur', onBlurClearKeys);

    const raycaster = new THREE.Raycaster();
    let downX = 0;
    let downY = 0;
    let lastHoverCheck = 0;

    interface PickResult {
      buildingId: string | null;
      featured: IrFeaturedRef | null;
    }

    const pickAt = (clientX: number, clientY: number): PickResult => {
      if (!currentDiorama) return { buildingId: null, featured: null };
      const rect = renderer.domElement.getBoundingClientRect();
      _pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      _pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(_pointer, camera);
      const targets: THREE.Object3D[] = [
        ...currentDiorama.interactiveMeshes,
        ...currentDiorama.featuredMeshes,
      ];
      const hits = raycaster.intersectObjects(targets, false);
      for (const hit of hits) {
        // Featured merged category mesh → triangle-index pick map
        const meshIdx = hit.object.userData.featuredMeshIndex;
        if (typeof meshIdx === 'number' && hit.faceIndex != null) {
          const triMap = currentDiorama.featuredTriMaps[meshIdx];
          const refIdx = triMap ? triMap[hit.faceIndex] : undefined;
          if (refIdx !== undefined && currentDiorama.featuredRefs[refIdx]) {
            return { buildingId: null, featured: currentDiorama.featuredRefs[refIdx] };
          }
          continue;
        }
        const bid = hit.object.userData.buildingId as string | undefined;
        if (bid) return { buildingId: bid, featured: null };
      }
      return { buildingId: null, featured: null };
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverCheck < 70) return;
      lastHoverCheck = now;
      const hit = pickAt(e.clientX, e.clientY);
      const hitRef = hit.buildingId
        ? currentDiorama?.buildingRefs.find((r) => r.id === hit.buildingId)
        : undefined;
      const nextHover = hitRef && !hitRef.isGray ? hitRef.id : null;
      const nextFeaturedHover = hit.featured;
      if (nextHover !== hoveredIdRef.current || nextFeaturedHover?.id !== hoveredFeaturedRef.current?.id) {
        hoveredIdRef.current = nextHover;
        hoveredFeaturedRef.current = nextFeaturedHover;
        renderer.domElement.style.cursor = nextHover || nextFeaturedHover ? 'pointer' : 'grab';
        if (currentDiorama) {
          const selectedRef = selectedFeaturedIdRef.current
            ? currentDiorama.featuredRefs.find((r) => r.id === selectedFeaturedIdRef.current)
            : undefined;
          currentDiorama.setFeaturedHighlight(
            nextFeaturedHover,
            selectedRef ?? null
          );
        }
        updateHighlights();
        requestRender();
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const hit = pickAt(e.clientX, e.clientY);
      if (hit.featured) {
        onSelectFeaturedRef.current(hit.featured);
        return;
      }
      if (!hit.buildingId) {
        onSelectRef.current(null);
        onSelectFeaturedRef.current(null);
        return;
      }
      const ref = currentDiorama?.buildingRefs.find((r) => r.id === hit.buildingId);
      if (ref && !ref.isGray) {
        onSelectFeaturedRef.current(null);
        onSelectRef.current(ref.record);
      }
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
      requestRender();
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const handleResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    window.addEventListener('resize', handleResize);

    return () => {
      clearInterval(waterTimer);
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', onKeyDownNav);
      window.removeEventListener('keyup', onKeyUpNav);
      window.removeEventListener('blur', onBlurClearKeys);
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('end', onControlEnd);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      if (currentDiorama) currentDiorama.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      apiRef.current = null;
    };
  }, []);

  // Sync mouse navigation mode (Pan across map vs Orbit 360)
  useEffect(() => {
    apiRef.current?.setNavMode(navMode);
  }, [navMode]);

  // Rebuild when IR v2 JSON or overlay changes (strictly faithful to locked IR!)
  useEffect(() => {
    apiRef.current?.rebuildScene(mapIr, overlay);
  }, [mapIr, overlay]);

  // Fly smoothly when district focus changes
  useEffect(() => {
    const goal = getCameraGoalForDistrict(district, mapIr, cameraPreset);
    apiRef.current?.flyTo(goal.pos, goal.target);
  }, [district.id, cameraPreset, resetTrigger]);

  // Sync match highlights & selected building focus
  useEffect(() => {
    apiRef.current?.updateHighlights();
    if (selectedBuildingId) {
      const ref = apiRef.current?.getBuildingRef(selectedBuildingId);
      if (ref) {
        const isDesktop = window.innerWidth >= 768;
        const shift = isDesktop ? 1.6 : 0;
        const targetY = Math.max(0.9, ref.height * 0.65);
        apiRef.current?.flyTo(
          [ref.worldPos.x + 8.5 + shift, ref.height + 6.5, ref.worldPos.z + 10.5 - shift],
          [ref.worldPos.x + shift, targetY, ref.worldPos.z - shift]
        );
      }
    }
    apiRef.current?.requestRender();
  }, [matchedBuildingIds, selectedBuildingId, activeCategory]);

  // Focus the camera & highlight ring on a selected claimable featured building
  useEffect(() => {
    apiRef.current?.focusFeatured(selectedFeaturedId);
    apiRef.current?.requestRender();
  }, [selectedFeaturedId, mapIr]);

  return (
    <div
      className="relative w-full h-full overflow-hidden select-none"
      data-testid="diorama-viewport"
      data-district={district.id}
      data-ir-hash={mapIr.meta.geometry_hash}
      data-selected-building={selectedBuildingId ?? ''}
      data-selected-featured={selectedFeaturedId ?? ''}
      data-active-count={matchedBuildingIds.size}
      data-camera-preset={cameraPreset}
      data-nav-mode={navMode}
    >
      <div ref={mountRef} className="w-full h-full" />
      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#E8F1F6] p-6 text-center">
          <div className="max-w-sm rounded-2xl bg-white p-6 shadow-md">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Scène 3D en pause
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Le contexte WebGL a été interrompu. Rechargez la page ou basculez vers la vue Google Maps.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
