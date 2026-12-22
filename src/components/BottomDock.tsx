import { useState } from 'react';
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Globe2,
  Hand,
  Layers,
  Map as MapIcon,
  Orbit,
  RotateCcw,
} from 'lucide-react';
import type { BuildingRecord } from '../types/diorama';
import type { CameraPreset, NavMode } from './DioramaCanvas';
import type { MapsMode } from '../services/mapsProvider';
import { getBuildingAccentColor } from '../utils/filters';

interface BottomDockProps {
  buildings: BuildingRecord[];
  matchedIds: Set<string>;
  selectedBuildingId: string | null;
  onSelectBuilding: (b: BuildingRecord) => void;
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

export function BottomDock({
  buildings,
  matchedIds,
  selectedBuildingId,
  onSelectBuilding,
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

  const activeBuildings = buildings.filter((b) => b.kind !== 'gray' && matchedIds.has(b.id));

  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-2 max-w-[calc(100vw-16px)]">
      {/* Quick directory popover for direct keyboard/touch access to buildings */}
      {directoryOpen && !collapsed && (
        <div className="pointer-events-auto w-[min(360px,90vw)] max-h-64 overflow-y-auto diorama-scroll rounded-2xl bg-[rgba(255,255,255,0.97)] p-2 shadow-xl border border-slate-200/80">
          <div className="flex items-center justify-between px-2.5 py-1.5 text-xs font-medium text-slate-500">
            <span>Adresses actives ({activeBuildings.length})</span>
            <button
              type="button"
              onClick={() => setDirectoryOpen(false)}
              className="text-slate-400 hover:text-slate-800"
            >
              Fermer
            </button>
          </div>
          {activeBuildings.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-slate-500">
              Aucun lieu ne correspond aux filtres actuels.
            </p>
          ) : (
            <ul className="space-y-0.5">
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
            <span className="hidden sm:inline">Lieux ({activeBuildings.length})</span>
            <span className="sm:hidden">{activeBuildings.length}</span>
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
