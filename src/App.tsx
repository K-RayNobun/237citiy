import { useCallback, useEffect, useMemo, useState } from 'react';
import { DioramaCanvas, type CameraPreset, type NavMode } from './components/DioramaCanvas';
import { GoogleMapsView } from './components/GoogleMapsView';
import { TopBar } from './components/TopBar';
import { BottomDock } from './components/BottomDock';
import { BuildingDrawer } from './components/BuildingDrawer';
import { PlaceDrawer } from './components/PlaceDrawer';
import { MerchantModal } from './components/MerchantModal';
import { VibeModal } from './components/VibeModal';
import { PipelineModal } from './components/PipelineModal';
import { AuthModal } from './components/AuthModal';
import { useSession } from './hooks/useSession';
import { downloadMyData } from './services/authService';
import type {
  BuildingRecord,
  DistrictId,
  FilterState,
  ShopListing,
} from './types/diorama';
import type { MapIrV2 } from './types/irV2';
import type { OverlayEntry } from './types/overlay';
import {
  getDefaultIrV2,
  getDistrictById,
  getDistricts,
  getFeaturedOverlay,
  getMapsProviderConfig,
  type MapsMode,
} from './services/mapsProvider';
import { semanticSearchShops } from './services/geminiService';
import { CATEGORY_META, formatXaf, getMatchingBuildingIds } from './utils/filters';
import { irToLonLat } from './pipeline/irConverter';
import { WORLD_MAX_SPAN, type IrFeaturedRef } from './scene/buildIrDiorama';

const PROMO_STORAGE_KEY = 'ddm_revealed_promos_v1';

export default function App() {
  const districts = useMemo(() => getDistricts(), []);
  const mapsConfig = useMemo(() => getMapsProviderConfig(), []);
  const defaultIr = useMemo(() => getDefaultIrV2(), []);
  const overlay = useMemo(() => getFeaturedOverlay(), []);

  // Couche 2 — commerces enregistrés issus de l'overlay (snappés sur des
  // empreintes OSM réelles) ; la couche de base reste 100% neutre.
  const allActiveBuildings = useMemo(
    () =>
      overlay.entries
        .filter((e) => e.business)
        .map((e) => e.business as BuildingRecord),
    [overlay]
  );
  const overlayByOsm = useMemo(
    () => new Map(overlay.entries.map((e) => [e.osmId, e] as const)),
    [overlay]
  );
  const footprintById = useMemo(
    () => new Map(defaultIr.layers.buildings.map((b) => [b.id, b] as const)),
    [defaultIr]
  );

  /** Coordonnées réelles WGS84 d'une entrée overlay (centroïde d'empreinte). */
  const entryLonLat = useCallback(
    (entry: OverlayEntry): [number, number] => {
      const fb = footprintById.get(entry.osmId);
      if (!fb || fb.points.length === 0) return [9.7, 4.041];
      const { coord_space, geo_bounds } = defaultIr.meta;
      let cx = 0;
      let cy = 0;
      for (const [x, y] of fb.points) {
        cx += x;
        cy += y;
      }
      return irToLonLat(
        [cx / fb.points.length, cy / fb.points.length],
        geo_bounds,
        coord_space
      );
    },
    [footprintById, defaultIr]
  );

  const [mapIr, setMapIr] = useState<MapIrV2>(defaultIr);
  const [activeDistrictId, setActiveDistrictId] = useState<DistrictId>('all');
  const [mapsMode, setMapsMode] = useState<MapsMode>(mapsConfig.defaultMode);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('isometric');
  // Cursor orbits 360° by default; keyboard (ZQSD/WASD/arrows) moves point-to-point
  const [navMode, setNavMode] = useState<NavMode>('orbit');
  const [resetTrigger, setResetTrigger] = useState(0);
  const [selectedFeatured, setSelectedFeatured] = useState<IrFeaturedRef | null>(null);
  /** Lieu overlay ouvert dans la pop-up « lieu recensé » */
  const [selectedPlace, setSelectedPlace] = useState<OverlayEntry | null>(null);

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
  const [authOpen, setAuthOpen] = useState(false);
  const session = useSession();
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
        else if (selectedPlace) {
          setSelectedPlace(null);
          setSelectedFeatured(null);
        } else if (selectedFeatured) setSelectedFeatured(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pipelineOpen, merchantOpen, vibeOpen, selectedBuilding, selectedFeatured, selectedPlace]);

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

  // Clic sur un bâtiment spécifique de l'overlay (≤5%) : ouvre soit la fiche
  // commerce riche (BuildingDrawer) soit la pop-up « lieu recensé » (PlaceDrawer)
  // stylée comme la maquette. La réclamation se fait depuis la pop-up.
  const handleSelectFeatured = useCallback(
    (ref: IrFeaturedRef | null) => {
      setSelectedFeatured(ref);
      if (!ref) {
        setSelectedPlace(null);
        return;
      }
      const entry = overlayByOsm.get(ref.id);
      if (!entry) return;
      if (entry.business) {
        // Commerce enregistré riche → fiche vitrine complète
        setSelectedPlace(null);
        setSelectedBuilding(entry.business);
        setSelectedShopHint(null);
        return;
      }
      setSelectedBuilding(null);
      setSelectedShopHint(null);
      setSelectedPlace(entry);
    },
    [overlayByOsm]
  );

  // Sélection d'un lieu recensé depuis la liste triée (BottomDock).
  // selectedFeaturedId suffit : DioramaCanvas résout le ref caméra par ID.
  const handleSelectPlaceFromList = useCallback((entry: OverlayEntry) => {
    setSelectedBuilding(null);
    setSelectedShopHint(null);
    setSelectedPlace(entry);
  }, []);

  // Réclamation d'un lieu overlay → MerchantModal avec fiche synthétique
  const handleClaimPlaceEntry = useCallback(
    (entry: OverlayEntry) => {
      const [lng, lat] = entryLonLat(entry);
      const district = getDistrictById(
        (entry.districtId as DistrictId) ?? 'all'
      );
      const catMeta = CATEGORY_META[entry.category];
      const synthetic: BuildingRecord = {
        id: `place-${entry.osmId}`,
        districtId: entry.districtId === 'all' ? 'akwa' : ((entry.districtId as DistrictId) ?? 'akwa'),
        name: entry.registered?.name ?? entry.label ?? 'Lieu recensé',
        kind: 'single',
        style: 'block',
        address: `Douala · ${district.name} · ${catMeta.label}${
          entry.claim.monthlyXaf ? ` — ${formatXaf(entry.claim.monthlyXaf)}/mois` : ''
        }`,
        lat,
        lng,
        x: 0,
        z: 0,
        width: 1,
        depth: 1,
        height: 1.45,
        bodyColor: catMeta.color,
        shops: [],
      };
      setClaimContext({ building: synthetic, shop: null });
      setMerchantOpen(true);
    },
    [entryLonLat]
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
            overlay={overlay}
            activeCategory={filters.category}
            matchedBuildingIds={matchedBuildingIds}
            selectedBuildingId={selectedBuilding?.id ?? null}
            selectedFeaturedId={selectedFeatured?.id ?? selectedPlace?.osmId ?? null}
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
        user={session.user}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={async () => {
          await session.logout();
          showToast('Vous êtes déconnecté. À bientôt dans les rues de Douala.');
        }}
        onExportData={async () => {
          try {
            await downloadMyData();
            showToast('Export de vos données téléchargé.');
          } catch {
            showToast('Export indisponible.');
          }
        }}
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

      {/* Pop-up « lieu recensé » de la couche overlay, stylée maquette */}
      {!selectedBuilding && selectedPlace && mapsMode === 'diorama' && (
        <PlaceDrawer
          entry={selectedPlace}
          lat={entryLonLat(selectedPlace)[1]}
          lng={entryLonLat(selectedPlace)[0]}
          district={getDistrictById((selectedPlace.districtId as DistrictId) ?? 'all')}
          onClaim={handleClaimPlaceEntry}
          onClose={() => {
            setSelectedPlace(null);
            setSelectedFeatured(null);
          }}
        />
      )}

      {/* Collapsible Bottom Control Dock */}
      {!selectedBuilding && !selectedPlace && (
        <BottomDock
          buildings={districtBuildings}
          matchedIds={matchedBuildingIds}
          selectedBuildingId={null}
          onSelectBuilding={(b) => {
            setSelectedBuilding(b);
            setSelectedShopHint(null);
          }}
          places={overlay.entries}
          activeCategory={filters.category}
          onSelectPlace={handleSelectPlaceFromList}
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

      {/* Authentification citoyen — Évolution 4 */}
      <AuthModal
        open={authOpen}
        session={session}
        onClose={() => setAuthOpen(false)}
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
