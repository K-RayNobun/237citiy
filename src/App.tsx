import { useCallback, useEffect, useMemo, useState } from 'react';
import { DioramaCanvas, type CameraPreset, type NavMode } from './components/DioramaCanvas';
import { GoogleMapsView } from './components/GoogleMapsView';
import { TopBar } from './components/TopBar';
import { BottomDock } from './components/BottomDock';
import { BuildingDrawer } from './components/BuildingDrawer';
import { MerchantModal } from './components/MerchantModal';
import { VibeModal } from './components/VibeModal';
import { PipelineModal } from './components/PipelineModal';
import type {
  BuildingRecord,
  DistrictId,
  FilterState,
  ShopListing,
} from './types/diorama';
import type { MapIrV2 } from './types/irV2';
import {
  getAllBuildings,
  getDefaultIrV2,
  getDistrictById,
  getDistricts,
  getMapsProviderConfig,
  type MapsMode,
} from './services/mapsProvider';
import { semanticSearchShops } from './services/geminiService';
import { getMatchingBuildingIds, CATEGORY_META } from './utils/filters';
import { irToLonLat } from './pipeline/irConverter';
import { WORLD_MAX_SPAN, type IrFeaturedRef } from './scene/buildIrDiorama';

const PROMO_STORAGE_KEY = 'ddm_revealed_promos_v1';

export default function App() {
  const districts = useMemo(() => getDistricts(), []);
  const mapsConfig = useMemo(() => getMapsProviderConfig(), []);
  const defaultIr = useMemo(() => getDefaultIrV2(), []);
  const allActiveBuildings = useMemo(
    () => getAllBuildings().filter((b) => b.kind !== 'gray'),
    []
  );

  const [mapIr, setMapIr] = useState<MapIrV2>(defaultIr);
  const [activeDistrictId, setActiveDistrictId] = useState<DistrictId>('all');
  const [mapsMode, setMapsMode] = useState<MapsMode>(mapsConfig.defaultMode);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('isometric');
  // Cursor orbits 360° by default; keyboard (ZQSD/WASD/arrows) moves point-to-point
  const [navMode, setNavMode] = useState<NavMode>('orbit');
  const [resetTrigger, setResetTrigger] = useState(0);
  const [selectedFeatured, setSelectedFeatured] = useState<IrFeaturedRef | null>(null);

  const [filters, setFilters] = useState<FilterState>({
    query: '',
    category: 'all',
    openNow: false,
    hasPromo: false,
    hasWhatsapp: false,
  });

  const [selectedBuilding, setSelectedBuilding] = useState<BuildingRecord | null>(null);
  const [selectedShopHint, setSelectedShopHint] = useState<string | null>(null);
  const [routeOrigin, setRouteOrigin] = useState<{ lat: number; lng: number } | null>(null);

  const [merchantOpen, setMerchantOpen] = useState(false);
  const [claimContext, setClaimContext] = useState<{
    building: BuildingRecord | null;
    shop: ShopListing | null;
  }>({ building: null, shop: null });
  const [vibeOpen, setVibeOpen] = useState(false);
  const [pipelineOpen, setPipelineOpen] = useState(false);

  const [semanticIds, setSemanticIds] = useState<Set<string> | null>(null);
  const [semanticLoading, setSemanticLoading] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);

  const [revealedPromoCodes, setRevealedPromoCodes] = useState<Record<string, boolean>>(() => {
    try {
      const raw = window.localStorage.getItem(PROMO_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  const activeDistrict = useMemo(
    () => getDistrictById(activeDistrictId),
    [activeDistrictId]
  );
  const districtBuildings = allActiveBuildings;

  // Listen for Demo-Key Google Maps quota / auth failures
  useEffect(() => {
    const onQuota = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  // Close open panels on Escape key
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pipelineOpen) setPipelineOpen(false);
        else if (merchantOpen) setMerchantOpen(false);
        else if (vibeOpen) setVibeOpen(false);
        else if (selectedBuilding) setSelectedBuilding(null);
        else if (selectedFeatured) setSelectedFeatured(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pipelineOpen, merchantOpen, vibeOpen, selectedBuilding, selectedFeatured]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3400);
  }, []);

  const currentHour = new Date().getHours();
  const matchedBuildingIds = useMemo(() => {
    if (semanticIds) return semanticIds;
    return getMatchingBuildingIds(districtBuildings, activeDistrictId, filters, currentHour);
  }, [semanticIds, districtBuildings, activeDistrictId, filters, currentHour]);

  const handleChangeDistrict = useCallback((id: DistrictId) => {
    setActiveDistrictId(id);
    setSelectedBuilding(null);
    setSelectedShopHint(null);
    setSemanticIds(null);
    setRouteOrigin(null);
    setCameraPreset('isometric');
  }, []);

  const handleSemanticSearch = useCallback(async () => {
    const q = filters.query.trim();
    if (q.length < 2) return;
    setSemanticLoading(true);
    try {
      const matches = await semanticSearchShops(q, activeDistrictId);
      if (matches.length === 0) {
        setSemanticIds(new Set());
        showToast('Aucune correspondance sémantique proche dans ce quartier.');
      } else {
        setSemanticIds(new Set(matches.map((m) => m.buildingId)));
        const top = matches[0];
        const targetBuilding = districtBuildings.find((b) => b.id === top.buildingId);
        if (targetBuilding) {
          setSelectedBuilding(targetBuilding);
          setSelectedShopHint(top.shopId);
        }
      }
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Recherche sémantique indisponible — filtre texte actif.'
      );
      setSemanticIds(null);
    } finally {
      setSemanticLoading(false);
    }
  }, [filters.query, activeDistrictId, districtBuildings, showToast]);

  const handleRevealPromo = useCallback((shopId: string) => {
    setRevealedPromoCodes((prev) => {
      const next = { ...prev, [shopId]: true };
      try {
        window.localStorage.setItem(PROMO_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage failure in private mode
      }
      return next;
    });
  }, []);

  const handleRequestRoute = useCallback(
    (building: BuildingRecord) => {
      setRouteOrigin(activeDistrict.center);
      setSelectedBuilding(building);
      if (mapsConfig.hasLiveKey) {
        setMapsMode('google-2d');
      } else {
        showToast('Ajoutez une clé Google Maps pour tracer l’itinéraire en direct.');
      }
    },
    [activeDistrict.center, mapsConfig.hasLiveKey, showToast]
  );

  const handleClaimPlace = useCallback((building: BuildingRecord, shop?: ShopListing) => {
    setClaimContext({ building, shop: shop ?? null });
    setMerchantOpen(true);
  }, []);

  // Click on a colored claimable featured building (~5% of the OSM inventory):
  // convert it into a synthetic claimable BuildingRecord and open the claim flow.
  const handleSelectFeatured = useCallback(
    (ref: IrFeaturedRef | null) => {
      setSelectedFeatured(ref);
      if (!ref) return;

      // world → IR → WGS84 for a real-world address anchor
      const { coord_space, geo_bounds } = mapIr.meta;
      const maxDim = Math.max(coord_space.width, coord_space.height);
      const scale = WORLD_MAX_SPAN / maxDim;
      const irPt: [number, number] = [
        ref.worldPos.x / scale + coord_space.width / 2,
        ref.worldPos.z / scale + coord_space.height / 2,
      ];
      const [lng, lat] = irToLonLat(irPt, geo_bounds, coord_space);

      // Nearest district for contextual labeling
      let nearest = districts[0];
      let bestDist = Infinity;
      for (const d of districts) {
        const dist = Math.hypot(d.center.lng - lng, d.center.lat - lat);
        if (dist < bestDist) {
          bestDist = dist;
          nearest = d;
        }
      }

      const catMeta = CATEGORY_META[ref.category];
      const synthetic: BuildingRecord = {
        id: `featured-${ref.id}`,
        districtId: nearest.id === 'all' ? 'akwa' : nearest.id,
        name: ref.label ?? 'Emplacement à réclamer',
        kind: 'single',
        style: 'block',
        address: `Douala · ${nearest.name} · ${catMeta.label} — emplacement disponible`,
        lat,
        lng,
        x: ref.worldPos.x,
        z: ref.worldPos.z,
        width: ref.size.w,
        depth: ref.size.d,
        height: 1.45,
        bodyColor: catMeta.color,
        shops: [],
      };
      setClaimContext({ building: synthetic, shop: null });
      setMerchantOpen(true);
      showToast(
        ref.label
          ? `« ${ref.label} » — emplacement ${catMeta.label.toLowerCase()} disponible à la réclamation.`
          : `Emplacement ${catMeta.label.toLowerCase()} disponible à la réclamation.`
      );
    },
    [mapIr, districts, showToast]
  );

  const handleOpenMerchantModal = useCallback(() => {
    setClaimContext({ building: selectedBuilding, shop: null });
    setMerchantOpen(true);
  }, [selectedBuilding]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#E6F0F6]">
      {/* Demo-Key Quota Banner (rendered only when gmp-quota-exceeded fires) */}
      {gmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center fixed inset-x-0 top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Full-bleed Interactive Viewport (Diorama 3D Pastel or Google Maps Platform) */}
      <main className="h-full w-full">
        {mapsMode === 'diorama' ? (
          <DioramaCanvas
            mapIr={mapIr}
            district={activeDistrict}
            buildings={districtBuildings}
            matchedBuildingIds={matchedBuildingIds}
            selectedBuildingId={selectedBuilding?.id ?? null}
            selectedFeaturedId={selectedFeatured?.id ?? null}
            cameraPreset={cameraPreset}
            navMode={navMode}
            onSelectBuilding={(b) => {
              setSelectedBuilding(b);
              setSelectedShopHint(null);
            }}
            onSelectFeatured={handleSelectFeatured}
            resetTrigger={resetTrigger}
          />
        ) : (
          <GoogleMapsView
            mode={mapsMode}
            district={activeDistrict}
            buildings={districtBuildings}
            matchedBuildingIds={matchedBuildingIds}
            selectedBuilding={selectedBuilding}
            routeOrigin={routeOrigin}
            onSelectBuilding={(b) => {
              setSelectedBuilding(b);
              setSelectedShopHint(null);
            }}
            onClearRoute={() => setRouteOrigin(null)}
          />
        )}
      </main>

      {/* Top Navigation & Filters */}
      <TopBar
        districts={districts}
        activeDistrictId={activeDistrictId}
        onChangeDistrict={handleChangeDistrict}
        filters={filters}
        onChangeFilters={(next) => {
          setFilters(next);
          if (semanticIds) setSemanticIds(null);
        }}
        onSemanticSearch={handleSemanticSearch}
        semanticLoading={semanticLoading}
        semanticActive={semanticIds !== null}
        onClearSemantic={() => setSemanticIds(null)}
        matchedCount={matchedBuildingIds.size}
        onOpenMerchantModal={handleOpenMerchantModal}
      />

      {/* Unified Building Drawer (Desktop right panel / Mobile bottom sheet) */}
      {selectedBuilding && (
        <BuildingDrawer
          building={selectedBuilding}
          district={activeDistrict}
          initialShopId={selectedShopHint}
          revealedPromoCodes={revealedPromoCodes}
          onRevealPromo={handleRevealPromo}
          onRequestRoute={handleRequestRoute}
          onClaimPlace={handleClaimPlace}
          onClose={() => {
            setSelectedBuilding(null);
            setSelectedShopHint(null);
          }}
        />
      )}

      {/* Collapsible Bottom Control Dock */}
      {!selectedBuilding && (
        <BottomDock
          buildings={districtBuildings}
          matchedIds={matchedBuildingIds}
          selectedBuildingId={null}
          onSelectBuilding={(b) => {
            setSelectedBuilding(b);
            setSelectedShopHint(null);
          }}
          cameraPreset={cameraPreset}
          onChangeCameraPreset={(p) => {
            setCameraPreset(p);
            setResetTrigger((n) => n + 1);
          }}
          navMode={navMode}
          onChangeNavMode={setNavMode}
          onResetCamera={() => {
            setCameraPreset('isometric');
            setResetTrigger((n) => n + 1);
          }}
          mapsMode={mapsMode}
          onChangeMapsMode={setMapsMode}
          onOpenVibeModal={() => setVibeOpen(true)}
          onOpenPipelineModal={() => setPipelineOpen(true)}
        />
      )}

      {/* Merchant Freemium Modal */}
      <MerchantModal
        open={merchantOpen}
        initialBuilding={claimContext.building}
        initialShop={claimContext.shop}
        onClose={() => setMerchantOpen(false)}
      />

      {/* District Vibe & Google Search Grounding Modal */}
      <VibeModal
        open={vibeOpen}
        district={activeDistrict}
        buildings={districtBuildings}
        onClose={() => setVibeOpen(false)}
      />

      {/* Pipeline IR v2 Converter & QA Studio */}
      <PipelineModal
        open={pipelineOpen}
        currentIr={mapIr}
        defaultIr={defaultIr}
        onApplyIr={(next) => {
          setMapIr(next);
          setMapsMode('diorama');
          showToast(`Carte IR v2 appliquée (${next.layers.roads.length} routes, ${next.layers.buildings.length} bâtiments).`);
        }}
        onClose={() => setPipelineOpen(false)}
      />

      {/* Subtle transient feedback toast */}
      {toastMessage && (
        <div
          role="status"
          className="pointer-events-none fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-medium text-white shadow-lg"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
