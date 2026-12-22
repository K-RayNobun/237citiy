import { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  ChevronDown,
  LogOut,
  Search,
  Sparkles,
  Store,
  UserRound,
  X,
} from 'lucide-react';
import type {
  DistrictId,
  DistrictMeta,
  FilterState,
  VenueCategory,
} from '../types/diorama';
import { CATEGORY_META } from '../utils/filters';
import type { PublicUser } from '../services/authService';

interface TopBarProps {
  districts: DistrictMeta[];
  activeDistrictId: DistrictId;
  onChangeDistrict: (id: DistrictId) => void;
  filters: FilterState;
  onChangeFilters: (next: FilterState) => void;
  onSemanticSearch: () => void;
  semanticLoading: boolean;
  semanticActive: boolean;
  onClearSemantic: () => void;
  matchedCount: number;
  onOpenMerchantModal: () => void;
  user: PublicUser | null;
  onOpenAuth: () => void;
  onLogout: () => void;
  onExportData: () => void;
  onOpenDashboard: () => void;
}

export function TopBar({
  districts,
  activeDistrictId,
  onChangeDistrict,
  filters,
  onChangeFilters,
  onSemanticSearch,
  semanticLoading,
  semanticActive,
  onClearSemantic,
  matchedCount,
  onOpenMerchantModal,
  user,
  onOpenAuth,
  onLogout,
  onExportData,
  onOpenDashboard,
}: TopBarProps) {
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!profileOpen) return;
    const onClick = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, [profileOpen]);

  const update = (patch: Partial<FilterState>) => {
    onChangeFilters({ ...filters, ...patch });
  };

  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-30 flex flex-col gap-2 p-3 sm:p-4">
      <div className="pointer-events-auto mx-auto flex w-full max-w-[1380px] flex-wrap items-center justify-between gap-2.5 rounded-2xl bg-[rgba(255,255,255,0.95)] px-3.5 py-2.5 shadow-[0_8px_28px_rgba(30,41,59,0.08)] border border-slate-200/80 lg:flex-nowrap">
        {/* Zone 1: Brand wordmark + District selector */}
        <div className="flex items-center gap-3 shrink-0">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Douala Diorama
          </span>
          <span className="hidden h-4 w-px bg-slate-200 sm:inline-block" aria-hidden="true" />
          <div className="relative flex items-center">
            <label htmlFor="district-select" className="sr-only">
              Choisir un quartier de Douala
            </label>
            <select
              id="district-select"
              value={activeDistrictId}
              onChange={(e) => onChangeDistrict(e.target.value as DistrictId)}
              className="appearance-none rounded-lg bg-slate-100 py-1.5 pl-3 pr-7 text-sm font-medium text-slate-800 hover:bg-slate-200/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 cursor-pointer transition-colors"
            >
              {districts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-slate-500" />
          </div>
        </div>

        {/* Zone 2: Search input + Semantic AI button + Quick filters (desktop) */}
        <div className="order-3 flex w-full items-center gap-2 lg:order-2 lg:w-auto lg:flex-1 lg:max-w-xl">
          <form
            className="relative flex flex-1 items-center"
            onSubmit={(e) => {
              e.preventDefault();
              onSemanticSearch();
            }}
          >
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
            <label htmlFor="venue-search" className="sr-only">
              Rechercher un commerce, un plat ou un service
            </label>
            <input
              id="venue-search"
              type="text"
              value={filters.query}
              onChange={(e) => {
                if (semanticActive) onClearSemantic();
                update({ query: e.target.value });
              }}
              placeholder="Rechercher café, wax, poisson braisé..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-20 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:outline-none transition-colors"
            />
            <div className="absolute right-1.5 flex items-center gap-1">
              {filters.query && (
                <button
                  type="button"
                  aria-label="Effacer la recherche"
                  onClick={() => {
                    onClearSemantic();
                    update({ query: '' });
                  }}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="submit"
                disabled={semanticLoading || filters.query.trim().length < 2}
                title="Recherche sémantique IA"
                aria-label="Lancer la recherche intelligente"
                className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                  semanticActive
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{semanticLoading ? '...' : 'IA'}</span>
              </button>
            </div>
          </form>

          <button
            type="button"
            onClick={() => setMobileFiltersOpen((v) => !v)}
            aria-expanded={mobileFiltersOpen}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 xl:hidden"
          >
            Filtres
          </button>
        </div>

        {/* Zone 3: Quick Filters (desktop xl+) & Merchant CTA */}
        <div className="order-2 flex items-center gap-2 shrink-0 lg:order-3">
          <div className="hidden xl:flex items-center gap-1.5 pr-1">
            <label htmlFor="category-filter-desktop" className="sr-only">
              Filtrer par catégorie
            </label>
            <select
              id="category-filter-desktop"
              value={filters.category}
              onChange={(e) => update({ category: e.target.value as VenueCategory | 'all' })}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 focus:outline-none cursor-pointer"
            >
              <option value="all">Catégories ({matchedCount})</option>
              {(Object.keys(CATEGORY_META) as VenueCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORY_META[cat].label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => update({ openNow: !filters.openNow })}
              aria-pressed={filters.openNow}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                filters.openNow
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
              }`}
            >
              Ouvert
            </button>

            <button
              type="button"
              onClick={() => update({ hasPromo: !filters.hasPromo })}
              aria-pressed={filters.hasPromo}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                filters.hasPromo
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
              }`}
            >
              Promos
            </button>

            <button
              type="button"
              onClick={() => update({ hasWhatsapp: !filters.hasWhatsapp })}
              aria-pressed={filters.hasWhatsapp}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                filters.hasWhatsapp
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
              }`}
            >
              WhatsApp
            </button>
          </div>

          {/* Compte citoyen — Évolution 4 */}
          {user ? (
            <div className="relative flex items-center" ref={profileRef}>
              <button
                type="button"
                onClick={() => setProfileOpen((v) => !v)}
                aria-expanded={profileOpen}
                aria-label="Mon profil citoyen"
                className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <span className="flex h-5 w-5 items-center justify-center rounded-md bg-[#3E6B8C] font-display text-[10px] font-bold text-white">
                  {(user.display_name ?? user.phone_masked).replace(/[^A-Za-z0-9•]/g, '').slice(0, 1).toUpperCase()}
                </span>
                <span className="hidden sm:inline">Niv. {user.level}</span>
                <ChevronDown className="h-3 w-3 text-slate-400" />
              </button>
              {profileOpen && (
                <div className="absolute right-0 top-full mt-2 w-60 rounded-xl border border-slate-200 bg-white p-2 shadow-xl z-40">
                  <div className="px-2.5 py-2 border-b border-slate-100 mb-1">
                    <p className="text-xs font-semibold text-slate-900 truncate">
                      {user.display_name ?? 'Citoyen de Douala'}
                    </p>
                    <p className="text-[11px] text-slate-500">{user.phone_masked}</p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {user.xp} XP · niveau {user.level}
                      {user.badges.length > 0 && (
                        <span className="ml-1 rounded-md bg-[#E6F0F6] px-1.5 py-0.5 text-[10px] font-medium text-[#3E6B8C]">
                          {user.badges.length} badge{user.badges.length > 1 ? 's' : ''}
                        </span>
                      )}
                    </p>
                  </div>
                  {user.role === 'merchant' && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onOpenDashboard();
                      }}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <BarChart3 className="h-3.5 w-3.5 text-slate-400" />
                      Tableau de bord marchand
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onExportData();
                    }}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <UserRound className="h-3.5 w-3.5 text-slate-400" />
                    Exporter mes données
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onLogout();
                    }}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50 cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Se déconnecter
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserRound className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Se connecter</span>
              <span className="sm:hidden">Compte</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenMerchantModal}
            className="flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Store className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Offre Commerçant</span>
            <span className="sm:hidden">Commerçant</span>
          </button>
        </div>
      </div>

      {/* Expandable mobile/tablet quick filters bar */}
      {mobileFiltersOpen && (
        <div className="pointer-events-auto mx-auto flex w-full max-w-[1380px] items-center gap-2 overflow-x-auto no-scrollbar rounded-xl bg-[rgba(255,255,255,0.96)] px-3 py-2 shadow-md border border-slate-200/80 xl:hidden">
          <label htmlFor="category-filter-mobile" className="sr-only">
            Catégorie
          </label>
          <select
            id="category-filter-mobile"
            value={filters.category}
            onChange={(e) => update({ category: e.target.value as VenueCategory | 'all' })}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shrink-0"
          >
            <option value="all">Toutes ({matchedCount})</option>
            {(Object.keys(CATEGORY_META) as VenueCategory[]).map((cat) => (
              <option key={cat} value={cat}>
                {CATEGORY_META[cat].label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => update({ openNow: !filters.openNow })}
            aria-pressed={filters.openNow}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium shrink-0 whitespace-nowrap ${
              filters.openNow ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            Ouvert maintenant
          </button>

          <button
            type="button"
            onClick={() => update({ hasPromo: !filters.hasPromo })}
            aria-pressed={filters.hasPromo}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium shrink-0 whitespace-nowrap ${
              filters.hasPromo ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            Promos
          </button>

          <button
            type="button"
            onClick={() => update({ hasWhatsapp: !filters.hasWhatsapp })}
            aria-pressed={filters.hasWhatsapp}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium shrink-0 whitespace-nowrap ${
              filters.hasWhatsapp ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            Livraison / WhatsApp
          </button>
        </div>
      )}
    </header>
  );
}
