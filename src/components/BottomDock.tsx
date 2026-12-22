import { useMemo, useState } from 'react';
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Globe2,
  Hand,
  Heart,
  Layers,
  Map as MapIcon,
  Orbit,
  RotateCcw,
  Star,
} from 'lucide-react';
import type { BuildingRecord, VenueCategory } from '../types/diorama';
import type { OverlayEntry } from '../types/overlay';
import type { CameraPreset, NavMode } from './DioramaCanvas';
import type { MapsMode } from '../services/mapsProvider';
import { CATEGORY_META, getBuildingAccentColor } from '../utils/filters';

interface BottomDockProps {
  buildings: BuildingRecord[];
  matchedIds: Set<string>;
  selectedBuildingId: string | null;
  onSelectBuilding: (b: BuildingRecord) => void;
  /** Couche 2 : lieux recensés (≤5% des bâtiments) */
  places: OverlayEntry[];
  activeCategory: VenueCategory | 'all';
  onSelectPlace: (entry: OverlayEntry) => void;
  /** Amélioration 1 — entrées overlay favorites (recentrage caméra au clic) */
  favoritePlaces: OverlayEntry[];
  loggedIn: boolean;
  cameraPreset: CameraPreset;
  onChangeCameraPreset: (p: CameraPreset) => void;
  navMode: NavMode;
  onChangeNavMode: (m: NavMode) => void;
  onResetCamera: () => void;
  mapsMode: MapsMode;
  onChangeMapsMode: (m: MapsMode) => void;
  onOpenVibeModal: () => void;
  onOpenPipelineModal: () => void;
}

type DirectoryTab = 'commerces' | 'recenses' | 'favoris';

export function BottomDock({
  buildings,
  matchedIds,
  selectedBuildingId,
  onSelectBuilding,
  places,
  activeCategory,
  onSelectPlace,
  favoritePlaces,
  loggedIn,
  cameraPreset,
  onChangeCameraPreset,
  navMode,
  onChangeNavMode,
  onResetCamera,
  mapsMode,
  onChangeMapsMode,
  onOpenVibeModal,
  onOpenPipelineModal,
}: BottomDockProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [directoryTab, setDirectoryTab] = useState<DirectoryTab>('recenses');
  const [placeSort, setPlaceSort] = useState<'name' | 'category'>('category');

  const activeBuildings = buildings.filter((b) => b.kind !== 'gray' && matchedIds.has(b.id));

  // Lieux recensés triés/filtrés : détection restaurants, lieux publics,
  // entreprises… parmi les bâtiments enregistrés de l'overlay.
  const sortedPlaces = useMemo(() => {
    const filtered =
      activeCategory === 'all' ? places : places.filter((p) => p.category === activeCategory);
    const named = (p: OverlayEntry) => p.registered?.name ?? p.label ?? 'Lieu recensé';
    return [...filtered].sort((a, b) =>
      placeSort === 'name'
        ? named(a).localeCompare(named(b), 'fr')
        : CATEGORY_META[a.category].label.localeCompare(CATEGORY_META[b.category].label, 'fr') ||
          named(a).localeCompare(named(b), 'fr')
    );
  }, [places, activeCategory, placeSort]);

  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-2 max-w-[calc(100vw-16px)]">
      {/* Quick directory popover: lieux recensés (overlay) + commerces vitrines */}
      {directoryOpen && !collapsed && (
        <div className="pointer-events-auto w-[min(400px,92vw)] max-h-72 overflow-hidden rounded-2xl bg-[rgba(255,255,255,0.97)] p-2 shadow-xl border border-slate-200/80 flex flex-col">
          {/* Onglets */}
          <div className="flex items-center justify-between gap-2 px-1 pb-2">
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 flex-1">
              {(
                [
                  ['recenses', `Lieux (${sortedPlaces.length})`],
                  ['commerces', `Vitrines (${activeBuildings.length})`],
                  ['favoris', `Favoris (${favoritePlaces.length})`],
                ] as Array<[DirectoryTab, string]>
              ).map(([tabKey, label]) => (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setDirectoryTab(tabKey)}
                  className={`rounded-lg px-2 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    directoryTab === tabKey
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setDirectoryOpen(false)}
              className="text-xs text-slate-400 hover:text-slate-800 shrink-0 cursor-pointer px-1"
            >
              Fermer
            </button>
          </div>

          {directoryTab === 'recenses' && (
            <>
              {/* Tri : par catégorie (restaurants, lieux publics, entreprises…) ou nom */}
              <div className="flex items-center justify-between px-2 pb-1.5">
                <span className="text-[11px] font-medium text-slate-500">
                  {activeCategory === 'all'
                    ? 'Bâtiments spécifiques enregistrés (≤5% de la maquette)'
                    : `Filtre actif · ${CATEGORY_META[activeCategory].label}`}
                </span>
                <button
                  type="button"
                  onClick={() => setPlaceSort((s) => (s === 'category' ? 'name' : 'category'))}
                  className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Trier : {placeSort === 'category' ? 'catégorie' : 'nom A→Z'}
                </button>
              </div>
              <div className="overflow-y-auto diorama-scroll">
                {sortedPlaces.length === 0 ? (
                  <p className="px-3 py-4 text-center text-xs text-slate-500">
                    Aucun lieu recensé dans cette catégorie.
                  </p>
                ) : (
                  <ul className="space-y-0.5 pb-1">
                    {sortedPlaces.slice(0, 120).map((p) => {
                      const catMeta = CATEGORY_META[p.category];
                      const name = p.registered?.name ?? p.label ?? 'Lieu recensé';
                      return (
                        <li key={p.osmId}>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectPlace(p);
                              setDirectoryOpen(false);
                            }}
                            className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-sm text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="flex h-5 w-5 items-center justify-center rounded-md text-white shrink-0"
                                style={{ backgroundColor: catMeta.color }}
                                aria-hidden="true"
                              >
                                {p.origin === 'poi' && <Star className="h-3 w-3" />}
                              </span>
                              <span className="truncate font-medium">{name}</span>
                            </span>
                            <span className="ml-2 flex items-center gap-1.5 text-[11px] whitespace-nowrap shrink-0 text-slate-500">
                              <span
                                className="rounded-md px-1.5 py-0.5 font-medium"
                                style={{ backgroundColor: catMeta.softBg, color: catMeta.textHex }}
                              >
                                {catMeta.label}
                              </span>
                              {p.status === 'spot' && <span aria-hidden="true">·</span>}
                              {p.status === 'spot' && <span>à réclamer</span>}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </>
          )}

          {directoryTab === 'favoris' && (
            <div className="overflow-y-auto diorama-scroll">
              {!loggedIn ? (
                <p className="px-3 py-4 text-center text-xs text-slate-500">
                  Connectez-vous pour retrouver vos lieux favoris sur tous vos appareils.
                </p>
              ) : favoritePlaces.length === 0 ? (
                <p className="px-3 py-4 text-center text-xs text-slate-500">
                  Aucun favori pour l'instant — touchez le cœur sur la fiche d'un lieu pour le
                  retrouver ici (+2 XP à l'ajout).
                </p>
              ) : (
                <ul className="space-y-0.5 pb-1">
                  {favoritePlaces.map((p) => {
                    const catMeta = CATEGORY_META[p.category];
                    const name = p.registered?.name ?? p.label ?? 'Lieu recensé';
                    return (
                      <li key={p.osmId}>
                        <button
                          type="button"
                          onClick={() => {
                            if (p.business) onSelectBuilding(p.business);
                            else onSelectPlace(p);
                            setDirectoryOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-sm text-slate-800 hover:bg-rose-50 transition-colors cursor-pointer"
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Heart className="h-3.5 w-3.5 shrink-0 fill-rose-500 text-rose-500" aria-hidden="true" />
                            <span className="truncate font-medium">{name}</span>
                          </span>
                          <span
                            className="ml-2 rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0"
                            style={{ backgroundColor: catMeta.softBg, color: catMeta.textHex }}
                          >
                            {catMeta.label}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {directoryTab === 'commerces' && (
            <div className="overflow-y-auto diorama-scroll">
              {activeBuildings.length === 0 ? (
                <p className="px-3 py-4 text-center text-xs text-slate-500">
                  Aucun commerce vitrine ne correspond aux filtres actuels.
                </p>
              ) : (
                <ul className="space-y-0.5 pb-1">
                  {activeBuildings.map((b) => {
                    const isSelected = b.id === selectedBuildingId;
                    return (
                      <li key={b.id}>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectBuilding(b);
                            setDirectoryOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-sm transition-colors ${
                            isSelected
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-800 hover:bg-slate-100'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="h-2.5 w-2.5 rounded-sm shrink-0"
                              style={{ backgroundColor: getBuildingAccentColor(b) }}
                              aria-hidden="true"
                            />
                            <span className="truncate font-medium">{b.name}</span>
                          </span>
                          <span
                            className={`ml-2 text-xs whitespace-nowrap shrink-0 ${
                              isSelected ? 'text-slate-300' : 'text-slate-500'
                            }`}
                          >
                            {b.kind === 'multi' ? `${b.shops.length} boutiques` : 'Boutique'}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* Collapse handle */}
      <button
        type="button"
        onClick={() => {
          setCollapsed((v) => !v);
          setDirectoryOpen(false);
        }}
        aria-expanded={!collapsed}
        aria-label={collapsed ? 'Afficher les contrôles' : 'Masquer les contrôles'}
        className="pointer-events-auto flex items-center gap-1 rounded-t-lg bg-[rgba(255,255,255,0.92)] px-3 py-1 text-[11px] font-medium text-slate-600 shadow-sm border border-b-0 border-slate-200/80 hover:text-slate-900 transition-colors cursor-pointer"
      >
        {collapsed ? (
          <>
            <ChevronUp className="h-3.5 w-3.5" />
            <span>Outils</span>
          </>
        ) : (
          <>
            <ChevronDown className="h-3.5 w-3.5" />
            <span>Masquer</span>
          </>
        )}
      </button>

      {/* Main compact control dock */}
      {!collapsed && (
        <nav
          aria-label="Contrôles de la carte"
          className="pointer-events-auto flex max-w-full items-center gap-1 sm:gap-1.5 overflow-x-auto no-scrollbar rounded-2xl bg-[rgba(255,255,255,0.96)] px-1.5 sm:px-2.5 py-1.5 sm:py-2 shadow-[0_10px_30px_rgba(30,41,59,0.12)] border border-slate-200/80"
        >
          <button
            type="button"
            onClick={() => setDirectoryOpen((v) => !v)}
            aria-expanded={directoryOpen}
            className="flex items-center gap-1 sm:gap-1.5 rounded-xl bg-slate-100 px-2 sm:px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-200/80 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Building2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Lieux ({sortedPlaces.length} recensés · {activeBuildings.length} vitrines)</span>
            <span className="sm:hidden">{sortedPlaces.length + activeBuildings.length}</span>
          </button>

          <span className="h-4 w-px bg-slate-200 shrink-0" aria-hidden="true" />

          {/* View mode toggle: Maquette 3D vs Google Maps */}
          <div className="flex items-center rounded-xl bg-slate-100 p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onChangeMapsMode('diorama')}
              className={`rounded-lg px-2 sm:px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                mapsMode === 'diorama'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span className="hidden sm:inline">Diorama 3D</span>
              <span className="sm:hidden">3D</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeMapsMode('google-2d')}
              className={`flex items-center gap-1 rounded-lg px-2 sm:px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                mapsMode !== 'diorama'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapIcon className="h-3 w-3" />
              <span className="hidden sm:inline">Google Maps</span>
              <span className="sm:hidden">Maps</span>
            </button>
          </div>

          {mapsMode === 'diorama' && (
            <>
              <span className="h-4 w-px bg-slate-200 shrink-0" aria-hidden="true" />
              {/* Mouse navigation mode: Pan across map vs Orbit 360 */}
              <div
                className="flex items-center rounded-xl bg-slate-100 p-0.5 shrink-0"
                role="group"
                aria-label="Mode de navigation souris"
              >
                <button
                  type="button"
                  onClick={() => onChangeNavMode('pan')}
                  title="Mode Déplacer : glisser la carte au curseur · Clavier : ZQSD / WASD / flèches pour avancer, +/- pour zoomer"
                  aria-pressed={navMode === 'pan'}
                  className={`flex items-center gap-1 rounded-lg px-1.5 sm:px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    navMode === 'pan'
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Hand className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Déplacer</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeNavMode('orbit')}
                  title="Mode Orbite : pivoter la vue à 360° avec le curseur · Molette: zoom · Clic droit: déplacer · Clavier: ZQSD / flèches"
                  aria-pressed={navMode === 'orbit'}
                  className={`flex items-center gap-1 rounded-lg px-1.5 sm:px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    navMode === 'orbit'
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Orbit className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Orbite</span>
                </button>
              </div>

              <span className="hidden h-4 w-px bg-slate-200 sm:inline-block shrink-0" aria-hidden="true" />
              <div className="hidden sm:flex items-center gap-1 shrink-0">
                {(
                  [
                    ['isometric', 'Iso'],
                    ['overview', 'Haut'],
                    ['street', 'Rue'],
                  ] as Array<[CameraPreset, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onChangeCameraPreset(key)}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      cameraPreset === key
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={onResetCamera}
                  aria-label="Réinitialiser la caméra"
                  title="Réinitialiser la vue"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          )}

          <span className="h-4 w-px bg-slate-200 shrink-0" aria-hidden="true" />

          <button
            type="button"
            onClick={onOpenPipelineModal}
            className="flex items-center gap-1 sm:gap-1.5 rounded-xl bg-amber-50 px-1.5 sm:px-3 py-1.5 text-xs font-medium text-amber-900 border border-amber-200/70 hover:bg-amber-100/80 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Convertisseur Carte → IR v2"
          >
            <Layers className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Pipeline IR v2</span>
            <span className="sm:hidden">IR</span>
          </button>

          <button
            type="button"
            onClick={onOpenVibeModal}
            className="flex items-center gap-1 sm:gap-1.5 rounded-xl bg-[#ECF2FB] px-1.5 sm:px-3 py-1.5 text-xs font-medium text-[#2E4F88] hover:bg-[#DCE8F8] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Globe2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Ambiance & Web</span>
            <span className="sm:hidden">Web</span>
          </button>
        </nav>
      )}
    </div>
  );
}
