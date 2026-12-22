import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { DioramaCanvas, type CameraPreset, type NavMode } from './components/DioramaCanvas';
// Évolution 15 — code splitting : vues et modales secondaires en chunks
// séparés (GoogleMapsView embarque @vis.gl/react-google-maps).
const GoogleMapsView = lazy(() =>
  import('./components/GoogleMapsView').then((m) => ({ default: m.GoogleMapsView }))
);
import { TopBar } from './components/TopBar';
import { BottomDock } from './components/BottomDock';
import { BuildingDrawer } from './components/BuildingDrawer';
import { PlaceDrawer } from './components/PlaceDrawer';
const MerchantModal = lazy(() =>
  import('./components/MerchantModal').then((m) => ({ default: m.MerchantModal }))
);
const VibeModal = lazy(() =>
  import('./components/VibeModal').then((m) => ({ default: m.VibeModal }))
);
const PipelineModal = lazy(() =>
  import('./components/PipelineModal').then((m) => ({ default: m.PipelineModal }))
);
const MerchantDashboard = lazy(() =>
  import('./components/MerchantDashboard').then((m) => ({ default: m.MerchantDashboard }))
);
import { AuthModal } from './components/AuthModal';
import { useSession } from './hooks/useSession';
import { useFavorites } from './hooks/useFavorites';
import type { QueueEventDetail } from './services/offlineQueue';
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
  getDistrictById,
  getDistricts,
  getMapsProviderConfig,
  loadFeaturedOverlay,
  loadIrProgressive,
  type MapsMode,
} from './services/mapsProvider';
import { semanticSearchShops } from './services/geminiService';
import { CATEGORY_META, formatXaf, getMatchingBuildingIds } from './utils/filters';
import { irToLonLat } from './pipeline/irConverter';
import { WORLD_MAX_SPAN, type IrFeaturedRef } from './scene/buildIrDiorama';
import type { FeaturedOverlay } from './types/overlay';

const PROMO_STORAGE_KEY = 'ddm_revealed_promos_v1';

export default function App() {
  const districts = useMemo(() => getDistricts(), []);
  const mapsConfig = useMemo(() => getMapsProviderConfig(), []);

  // Évolution 15 + amélioration 3 — IR v2 découpé par quartier, chargé en
  // chunks séparés en parallèle du boot : écran d'attente pastel pendant le
  // chargement, premier rendu dès l'arrivée du noyau + premier quartier,
  // fusion des suivants à leur arrivée (progressif).
  const [defaultIr, setDefaultIr] = useState<MapIrV2 | null>(null);
  const [overlay, setOverlay] = useState<FeaturedOverlay | null>(null);
  /** IR personnalisé appliqué via PipelineModal (prioritaire sur le défaut). */
  const [customIrApplied, setCustomIrApplied] = useState(false);
  useEffect(() => {
    let alive = true;
    // Amélioration 3 — chaque quartier arrivé déclenche un rendu
    // exploitable ; le premier suffit à devenir interactif.
    const { first, done } = loadIrProgressive((ir) => {
      if (alive) setDefaultIr(ir);
    });
    Promise.all([first, loadFeaturedOverlay()]).then(([ir, ov]) => {
      if (alive) {
        setDefaultIr((prev) => prev ?? ir);
        setOverlay(ov);
      }
    });
    done.catch(() => {
      /* un chunk en échec ne bloque pas le rendu des autres */
    });
    return () => {
      alive = false;
    };
  }, []);
  const emptyOverlay = useMemo<FeaturedOverlay>(
    () => ({ schema_version: '0', generated_at: '', source_ir_hash: null, featured_pct: 0, category_meta: {}, entries: [] }),
    []
  );
  const activeOverlay = overlay ?? emptyOverlay;

  // Couche 2 — commerces enregistrés issus de l'overlay (snappés sur des
  // empreintes OSM réelles) ; la couche de base reste 100% neutre.
  const allActiveBuildings = useMemo(
    () =>
      activeOverlay.entries
        .filter((e) => e.business)
        .map((e) => e.business as BuildingRecord),
    [activeOverlay]
  );
  const overlayByOsm = useMemo(
    () => new Map(activeOverlay.entries.map((e) => [e.osmId, e] as const)),
    [activeOverlay]
  );
  const footprintById = useMemo(
    () =>
      new Map((defaultIr?.layers.buildings ?? []).map((b) => [b.id, b] as const)),
    [defaultIr]
  );

  /** Coordonnées réelles WGS84 d'une entrée overlay (centroïde d'empreinte). */
  const entryLonLat = useCallback(
    (entry: OverlayEntry): [number, number] => {
      const fb = footprintById.get(entry.osmId);
      if (!fb || fb.points.length === 0 || !defaultIr) return [9.7, 4.041];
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

  const [mapIr, setMapIr] = useState<MapIrV2 | null>(null);
  useEffect(() => {
    // Suit l'IR progressif (nouveau quartier fusionné) tant que
    // l'utilisateur n'a pas appliqué un IR personnalisé via PipelineModal.
    if (defaultIr && !customIrApplied) setMapIr(defaultIr);
  }, [defaultIr, customIrApplied]);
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
  // Amélioration 1 — favoris synchronisés avec /api/v1/me/favorites
  const favorites = useFavorites(Boolean(session.user));
  const [claimContext, setClaimContext] = useState<{
    building: BuildingRecord | null;
    shop: ShopListing | null;
    osmId: string | null;
  }>({ building: null, shop: null, osmId: null });
  const [vibeOpen, setVibeOpen] = useState(false);
  const [pipelineOpen, setPipelineOpen] = useState(false);
  const [dashboardOpen, setDashboardOpen] = useState(false);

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

  // Amélioration 4 — notifications de la file hors-ligne (mise en file,
  // synchronisation, conflits résolus au rejeu).
  useEffect(() => {
    const onQueue = (e: Event) => {
      const detail = (e as CustomEvent<QueueEventDetail>).detail;
      if (detail.type === 'synced') {
        showToast(`« ${detail.label} » synchronisé.`);
      } else if (detail.type === 'conflict') {
        showToast(`« ${detail.label} » non applicable (déjà fait entre-temps) — retiré de la file.`);
      } else if (detail.type === 'rejected') {
        showToast(`« ${detail.label} » refusé par le serveur — retiré de la file.`);
      } else if (detail.type === 'flushed') {
        if (detail.conflicts > 0) {
          showToast(`${detail.ok} action(s) synchronisée(s), ${detail.conflicts} conflit(s) résolu(s).`);
        }
      }
    };
    window.addEventListener('ddm-queue', onQueue);
    return () => window.removeEventListener('ddm-queue', onQueue);
  }, [showToast]);

  // Amélioration 1 — bascule favori avec retour utilisateur (+2 XP à l'ajout)
  const handleToggleFavorite = useCallback(
    async (osmId: string) => {
      if (!session.user) {
        setAuthOpen(true);
        return;
      }
      const res = await favorites.toggle(osmId);
      if (!res.ok) {
        showToast(res.error ?? 'Action impossible.');
        return;
      }
      if (res.queued) {
        showToast('Hors-ligne : favori enregistré, synchronisé au retour du réseau.');
        return;
      }
      if (res.added && res.xpGained) {
        session.refresh();
        showToast(`Favori ajouté — +${res.xpGained} XP !`);
      } else if (res.added) {
        showToast('Favori ajouté.');
      } else {
        showToast('Favori retiré.');
      }
    },
    [session, favorites, showToast]
  );

  /** Entrées overlay favorites (recensés + vitrines), pour l'onglet du dock. */
  const favoriteEntries = useMemo(
    () =>
      [...favorites.ids]
        .map((id) => overlayByOsm.get(id))
        .filter((e): e is OverlayEntry => Boolean(e)),
    [favorites.ids, overlayByOsm]
  );

  /** Ancre OSM du bâtiment vitrine ouvert (si l'overlay le référence). */
  const selectedBuildingOsmId = useMemo(() => {
    if (!selectedBuilding) return null;
    for (const entry of overlayByOsm.values()) {
      if (entry.business?.id === selectedBuilding.id) return entry.osmId;
    }
    return null;
  }, [selectedBuilding, overlayByOsm]);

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

  const handleClaimPlace = useCallback(
    (building: BuildingRecord, shop?: ShopListing) => {
      // Résout l'ancre OSM du commerce (couche overlay) pour le tunnel.
      const entry = [...overlayByOsm.values()].find(
        (e) => e.business?.id === building.id
      );
      setClaimContext({ building, shop: shop ?? null, osmId: entry?.osmId ?? null });
      setMerchantOpen(true);
    },
    [overlayByOsm]
  );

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
      setClaimContext({ building: synthetic, shop: null, osmId: entry.osmId });
      setMerchantOpen(true);
    },
    [entryLonLat]
  );

  const handleOpenMerchantModal = useCallback(() => {
    setClaimContext((prev) => ({ ...prev }));
    setMerchantOpen(true);
  }, []);

  // Évolution 15 — écran d'attente tant que l'IR n'est pas prêt
  // (le noyau + premier quartier suffisent : amélioration 3).
  if (!mapIr || !defaultIr) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-[#E6F0F6] gap-4">
        <span className="font-display text-2xl font-bold tracking-tight text-slate-900">
          Douala Diorama Maps
        </span>
        <div className="h-1.5 w-48 overflow-hidden rounded-full bg-white/70">
          <div className="h-full w-1/3 animate-[loadingbar_1.1s_ease-in-out_infinite] rounded-full bg-[#3E6B8C]" />
        </div>
        <p className="text-xs text-slate-500">
          Chargement des quartiers d’Akwa, Bonanjo et Bonapriso — le premier
          prêt s’affiche immédiatement…
        </p>
        <style>{`@keyframes loadingbar { 0% { transform: translateX(-120%);} 100% { transform: translateX(320%);} }`}</style>
      </div>
    );
  }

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
            overlay={activeOverlay}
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
          <Suspense
            fallback={
              <div className="flex h-full w-full items-center justify-center bg-[#E6F0F6]">
                <p className="text-xs text-slate-500">Chargement de la vue Google Maps…</p>
              </div>
            }
          >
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
          </Suspense>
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
        onOpenDashboard={() => setDashboardOpen(true)}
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
          favoriteOsmId={selectedBuildingOsmId}
          isFavorite={
            selectedBuildingOsmId ? favorites.ids.has(selectedBuildingOsmId) : false
          }
          onToggleFavorite={
            selectedBuildingOsmId
              ? () => handleToggleFavorite(selectedBuildingOsmId)
              : undefined
          }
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
          loggedIn={Boolean(session.user)}
          onRequireLogin={() => setAuthOpen(true)}
          onReviewPosted={(xp) => {
            session.refresh();
            showToast(`Avis publié — +${xp} XP !`);
          }}
          onClaim={handleClaimPlaceEntry}
          isFavorite={favorites.ids.has(selectedPlace.osmId)}
          onToggleFavorite={() => handleToggleFavorite(selectedPlace.osmId)}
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
          places={activeOverlay.entries}
          activeCategory={filters.category}
          onSelectPlace={handleSelectPlaceFromList}
          favoritePlaces={favoriteEntries}
          loggedIn={Boolean(session.user)}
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

      {/* Merchant Freemium Modal — tunnel 4 étapes (chunk différé) */}
      {merchantOpen && (
        <Suspense fallback={null}>
          <MerchantModal
            open={merchantOpen}
            initialBuilding={claimContext.building}
            initialShop={claimContext.shop}
            claimTarget={
              claimContext.osmId
                ? {
                    osmId: claimContext.osmId,
                    name:
                      claimContext.shop?.name ??
                      claimContext.building?.name ??
                      'Bâtiment sélectionné',
                    address: claimContext.building?.address ?? 'Douala',
                  }
                : null
            }
            user={session.user}
            onRequireLogin={() => {
              setMerchantOpen(false);
              setAuthOpen(true);
            }}
            onClaimed={() => {
              session.refresh();
              showToast('Vitrine active ! Vous êtes maintenant marchand.');
            }}
            onClose={() => setMerchantOpen(false)}
          />
        </Suspense>
      )}

      {/* Tableau de bord marchand — Évolution 9 (chunk différé) */}
      {dashboardOpen && (
        <Suspense fallback={null}>
          <MerchantDashboard open onClose={() => setDashboardOpen(false)} />
        </Suspense>
      )}

      {/* Authentification citoyen — Évolution 4 */}
      <AuthModal
        open={authOpen}
        session={session}
        onClose={() => setAuthOpen(false)}
      />

      {/* District Vibe & Google Search Grounding Modal (chunk différé) */}
      {vibeOpen && (
        <Suspense fallback={null}>
          <VibeModal
            open={vibeOpen}
            district={activeDistrict}
            buildings={districtBuildings}
            onClose={() => setVibeOpen(false)}
          />
        </Suspense>
      )}

      {/* Pipeline IR v2 Converter & QA Studio (chunk différé) */}
      {pipelineOpen && (
        <Suspense fallback={null}>
          <PipelineModal
            open={pipelineOpen}
            currentIr={mapIr}
            defaultIr={defaultIr}
            onApplyIr={(next) => {
              setMapIr(next);
              setCustomIrApplied(true);
              setMapsMode('diorama');
              showToast(`Carte IR v2 appliquée (${next.layers.roads.length} routes, ${next.layers.buildings.length} bâtiments).`);
            }}
            onClose={() => setPipelineOpen(false)}
          />
        </Suspense>
      )}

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
