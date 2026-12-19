import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { BuildingRecord, DistrictMeta } from '../types/diorama';
import { buildDistrictDiorama, type BuildingSceneRef } from '../scene/buildDiorama';

export type CameraPreset = 'isometric' | 'overview' | 'street';

interface DioramaCanvasProps {
  district: DistrictMeta;
  buildings: BuildingRecord[];
  matchedBuildingIds: Set<string>;
  selectedBuildingId: string | null;
  cameraPreset: CameraPreset;
  onSelectBuilding: (building: BuildingRecord | null) => void;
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

export function DioramaCanvas({
  district,
  buildings,
  matchedBuildingIds,
  selectedBuildingId,
  cameraPreset,
  onSelectBuilding,
  resetTrigger,
}: DioramaCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  // Store changing React callbacks/props in refs so WebGLRenderer is mounted once.
  const onSelectRef = useRef(onSelectBuilding);
  const matchedIdsRef = useRef(matchedBuildingIds);
  const selectedIdRef = useRef(selectedBuildingId);
  const hoveredIdRef = useRef<string | null>(null);

  useEffect(() => {
    onSelectRef.current = onSelectBuilding;
  }, [onSelectBuilding]);

  useEffect(() => {
    matchedIdsRef.current = matchedBuildingIds;
  }, [matchedBuildingIds]);

  useEffect(() => {
    selectedIdRef.current = selectedBuildingId;
  }, [selectedBuildingId]);

  const apiRef = useRef<{
    rebuildScene: (d: DistrictMeta, list: BuildingRecord[]) => void;
    updateHighlights: () => void;
    flyTo: (pos: [number, number, number], target: [number, number, number]) => void;
    getBuildingRef: (id: string) => BuildingSceneRef | undefined;
    requestRender: () => void;
  } | null>(null);

  // 1) Mount Three.js renderer, lighting, environment, and OrbitControls once.
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#D8E8F2');
    scene.fog = new THREE.FogExp2('#D8E8F2', 0.0042);

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const camera = new THREE.PerspectiveCamera(35, width / height, 0.5, 220);
    camera.position.set(...district.cameraPosition);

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

    // Mandatory studio environment reflection map (RoomEnvironment) on all devices
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.34;
    pmrem.dispose();

    // Warm/cool balanced three-point lighting rig
    const hemiLight = new THREE.HemisphereLight('#DCEEFF', '#CBB9A3', 0.62);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight('#FFF0D4', 1.38);
    sunLight.position.set(22, 34, 18);
    sunLight.castShadow = !isSoftwareGl;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.near = 6;
    sunLight.shadow.camera.far = 90;
    const dShadow = 26;
    sunLight.shadow.camera.left = -dShadow;
    sunLight.shadow.camera.right = dShadow;
    sunLight.shadow.camera.top = dShadow;
    sunLight.shadow.camera.bottom = -dShadow;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.02;
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight('#B8D6F4', 0.36);
    rimLight.position.set(-20, 14, -18);
    scene.add(rimLight);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI / 2.15;
    controls.minPolarAngle = 0.25;
    controls.minDistance = 12;
    controls.maxDistance = 58;
    controls.target.set(...district.cameraTarget);
    controls.update();

    let currentDiorama: ReturnType<typeof buildDistrictDiorama> | null = null;
    let activeTransition = false;
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();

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

    function updateSignVisibility() {
      if (!currentDiorama) return;
      const dist = camera.position.distanceTo(controls.target);
      const showAllSigns = dist < 24;
      const selectedId = selectedIdRef.current;
      const hoveredId = hoveredIdRef.current;
      const matched = matchedIdsRef.current;

      for (const ref of currentDiorama.buildingRefs) {
        if (ref.isGray || !ref.signGroup) continue;
        const isMatched = matched.has(ref.id);
        const isFocused = ref.id === selectedId || ref.id === hoveredId;
        ref.signGroup.visible =
          isFocused || (isMatched && (ref.isBoosted || showAllSigns));
      }
    }

    function updateHighlights() {
      if (!currentDiorama) return;
      const matched = matchedIdsRef.current;
      const selectedId = selectedIdRef.current;
      const hoveredId = hoveredIdRef.current;

      for (const ref of currentDiorama.buildingRefs) {
        if (ref.isGray) continue;
        const isMatched = matched.has(ref.id);
        const isSelected = ref.id === selectedId;
        const isHovered = ref.id === hoveredId;

        const targetScaleY = isSelected ? 1.045 : isHovered ? 1.025 : 1.0;
        ref.group.scale.y = targetScaleY;

        for (const mat of ref.baseMaterials) {
          mat.opacity = isMatched || isSelected ? 1.0 : 0.34;
          mat.transparent = !isMatched && !isSelected;
          mat.emissive.setHex(
            isSelected ? 0x2c2218 : isHovered ? 0x1a1a1a : 0x000000
          );
          mat.emissiveIntensity = isSelected ? 0.38 : isHovered ? 0.25 : 0;
        }

        if (ref.highlightRing) {
          const ringMat = ref.highlightRing.material as THREE.MeshBasicMaterial;
          if (isSelected) {
            ringMat.opacity = 0.92;
          } else if (isHovered) {
            ringMat.opacity = 0.72;
          } else if (ref.isBoosted && isMatched) {
            ringMat.opacity = 0.52;
          } else {
            ringMat.opacity = 0.0;
          }
        }
      }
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

        if (activeTransition) {
          if (isSoftwareGl) {
            camera.position.copy(_camTargetPos);
            controls.target.copy(_camTargetLook);
            activeTransition = false;
          } else {
            const alpha = 1 - Math.exp(-5.5 * dt);
            camera.position.lerp(_camTargetPos, alpha);
            controls.target.lerp(_camTargetLook, alpha);
            if (
              camera.position.distanceTo(_camTargetPos) < 0.08 &&
              controls.target.distanceTo(_camTargetLook) < 0.08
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

    function rebuildScene(d: DistrictMeta, list: BuildingRecord[]) {
      if (currentDiorama) {
        scene.remove(currentDiorama.root);
        currentDiorama.dispose();
      }
      currentDiorama = buildDistrictDiorama(
        d,
        list,
        renderer.capabilities.getMaxAnisotropy()
      );
      scene.add(currentDiorama.root);
      updateHighlights();
      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }
      requestRender();
    }

    function flyTo(pos: [number, number, number], target: [number, number, number]) {
      _camTargetPos.set(...pos);
      _camTargetLook.set(...target);
      activeTransition = true;
      requestRender();
    }

    apiRef.current = {
      rebuildScene,
      updateHighlights,
      flyTo,
      getBuildingRef: (id: string) =>
        currentDiorama?.buildingRefs.find((r) => r.id === id),
      requestRender,
    };

    // Initial scene build
    rebuildScene(district, buildings);

    // Stop camera fly transition whenever user takes manual control
    const onControlStart = () => {
      activeTransition = false;
    };
    const onControlChange = () => {
      requestRender();
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('change', onControlChange);

    // Raycasting for hover & click (drag-safe!)
    const raycaster = new THREE.Raycaster();
    let downX = 0;
    let downY = 0;
    let lastHoverCheck = 0;

    const getHitBuildingId = (clientX: number, clientY: number): string | null => {
      if (!currentDiorama) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      _pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      _pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(_pointer, camera);
      const hits = raycaster.intersectObjects(currentDiorama.interactiveMeshes, false);
      if (hits.length === 0) return null;
      const id = hits[0].object.userData.buildingId as string | undefined;
      return id ?? null;
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverCheck < 55) return;
      lastHoverCheck = now;

      const hitId = getHitBuildingId(e.clientX, e.clientY);
      const hitRef = hitId
        ? currentDiorama?.buildingRefs.find((r) => r.id === hitId)
        : undefined;
      const nextHover = hitRef && !hitRef.isGray ? hitRef.id : null;
      if (nextHover !== hoveredIdRef.current) {
        hoveredIdRef.current = nextHover;
        renderer.domElement.style.cursor = nextHover ? 'pointer' : 'grab';
        updateHighlights();
        requestRender();
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (dist > 6) return; // Ignore orbit drags
      const hitId = getHitBuildingId(e.clientX, e.clientY);
      if (!hitId) {
        onSelectRef.current(null);
        return;
      }
      const ref = currentDiorama?.buildingRefs.find((r) => r.id === hitId);
      if (ref && !ref.isGray) {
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
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      controls.removeEventListener('start', onControlStart);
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

  // 2) Rebuild diorama scene when district changes
  useEffect(() => {
    apiRef.current?.rebuildScene(district, buildings);
    apiRef.current?.flyTo(district.cameraPosition, district.cameraTarget);
  }, [district.id]);

  // 3) Sync match highlights & selection focus
  useEffect(() => {
    apiRef.current?.updateHighlights();
    if (selectedBuildingId) {
      const ref = apiRef.current?.getBuildingRef(selectedBuildingId);
      if (ref) {
        const isDesktop = window.innerWidth >= 768;
        const shift = isDesktop ? 2.4 : 0;
        const targetY = Math.max(2.0, ref.record.height * 0.72 + 0.8);
        apiRef.current?.flyTo(
          [ref.record.x + 18 + shift, ref.record.height + 14, ref.record.z + 20 - shift],
          [ref.record.x + shift, targetY, ref.record.z - shift]
        );
      }
    }
    apiRef.current?.requestRender();
  }, [matchedBuildingIds, selectedBuildingId]);

  // 4) Respond to camera preset pills
  useEffect(() => {
    if (cameraPreset === 'isometric') {
      apiRef.current?.flyTo(district.cameraPosition, district.cameraTarget);
    } else if (cameraPreset === 'overview') {
      apiRef.current?.flyTo([0, 44, 24], [0, 0, 0]);
    } else if (cameraPreset === 'street') {
      apiRef.current?.flyTo([14, 7.5, 16], [0, 2.5, -1.5]);
    }
  }, [cameraPreset, resetTrigger]);

  return (
    <div
      className="relative w-full h-full overflow-hidden select-none"
      data-testid="diorama-viewport"
      data-district={district.id}
      data-selected-building={selectedBuildingId ?? ''}
      data-active-count={matchedBuildingIds.size}
      data-camera-preset={cameraPreset}
    >
      <div ref={mountRef} className="w-full h-full" />
      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#E8F1F6] p-6 text-center">
          <div className="max-w-sm rounded-2xl bg-white p-6 shadow-md">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Scène 3D en pause
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Le contexte WebGL a été interrompu. Rechargez la page ou basculez vers la vue liste.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
