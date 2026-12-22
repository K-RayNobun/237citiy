import { useEffect, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Gift,
  Heart,
  MapPin,
  MessageCircle,
  Navigation,
  Share2,
  Sparkles,
  Star,
  Store,
  Users,
  X,
} from 'lucide-react';
import type { BuildingRecord, DistrictMeta, ShopListing } from '../types/diorama';
import {
  CATEGORY_META,
  buildGoogleMapsDirectionsUrl,
  buildWhatsAppLink,
  formatXaf,
  isShopOpenAtHour,
} from '../utils/filters';
import { generateShopShowcase, type ShowcaseCopyResponse } from '../services/geminiService';

type DrawerTab = 'infos' | 'vitrine' | 'jeu';

interface BuildingDrawerProps {
  building: BuildingRecord;
  district: DistrictMeta;
  initialShopId?: string | null;
  revealedPromoCodes: Record<string, boolean>;
  onRevealPromo: (shopId: string) => void;
  onRequestRoute: (building: BuildingRecord) => void;
  onClaimPlace: (building: BuildingRecord, shop?: ShopListing) => void;
  /** Amélioration 1 — ancre OSM du bâtiment si l'overlay le référence */
  favoriteOsmId?: string | null;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
  onClose: () => void;
}

export function BuildingDrawer({
  building,
  district,
  initialShopId,
  revealedPromoCodes,
  onRevealPromo,
  onRequestRoute,
  onClaimPlace,
  favoriteOsmId,
  isFavorite = false,
  onToggleFavorite,
  onClose,
}: BuildingDrawerProps) {
  const [selectedShopId, setSelectedShopId] = useState<string>(
    initialShopId && building.shops.some((s) => s.id === initialShopId)
      ? initialShopId
      : (building.shops[0]?.id ?? '')
  );
  const [activeTab, setActiveTab] = useState<DrawerTab>('infos');
  const [imgError, setImgError] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'code' | 'share' | null>(null);
  const [aiCopy, setAiCopy] = useState<ShowcaseCopyResponse | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    const nextId =
      initialShopId && building.shops.some((s) => s.id === initialShopId)
        ? initialShopId
        : (building.shops[0]?.id ?? '');
    setSelectedShopId(nextId);
    setImgError(false);
    setAiCopy(null);
    setAiError(null);
    setCopiedKey(null);
  }, [building.id, initialShopId]);

  useEffect(() => {
    setImgError(false);
    setAiCopy(null);
    setAiError(null);
  }, [selectedShopId]);

  const activeShop =
    building.shops.find((s) => s.id === selectedShopId) ?? building.shops[0];

  if (!activeShop) return null;

  const catMeta = CATEGORY_META[activeShop.category];
  const currentHour = new Date().getHours();
  const isOpen = isShopOpenAtHour(activeShop, currentHour);
  const promoRevealed = Boolean(revealedPromoCodes[activeShop.id]);

  const handleCopy = async (text: string, type: 'code' | 'share') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(type);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard unavailable in restricted sandbox; fallback cleanly.
      setCopiedKey(type);
      window.setTimeout(() => setCopiedKey(null), 2000);
    }
  };

  const handleShare = () => {
    const shareText = `${activeShop.name} (${building.name}, ${district.name}) — ${building.address}`;
    if (navigator.share) {
      navigator
        .share({
          title: activeShop.name,
          text: shareText,
          url: window.location.href,
        })
        .catch(() => handleCopy(shareText, 'share'));
    } else {
      handleCopy(shareText, 'share');
    }
  };

  const handleGenerateCopy = async () => {
    setAiLoading(true);
    setAiError(null);
    try {
      const result = await generateShopShowcase(activeShop, building.name, district.name);
      setAiCopy(result);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Génération indisponible.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <aside
      aria-label={`Fiche de ${building.name}`}
      className="fixed inset-x-0 bottom-0 z-40 flex max-h-[78vh] w-full flex-col rounded-t-3xl bg-white shadow-[0_-12px_40px_rgba(15,23,42,0.14)] border-t border-slate-200/80 md:inset-x-auto md:bottom-4 md:right-4 md:top-[84px] md:max-h-none md:w-[392px] md:rounded-2xl md:border md:shadow-[0_16px_48px_rgba(15,23,42,0.14)]"
    >
      {/* Mobile drag indicator */}
      <div className="flex justify-center pt-2 md:hidden" aria-hidden="true">
        <div className="h-1 w-10 rounded-full bg-slate-200" />
      </div>

      {/* Header */}
      <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <span
              className="inline-block h-2 w-2 rounded-sm shrink-0"
              style={{ backgroundColor: catMeta.color }}
              aria-hidden="true"
            />
            <span className="truncate">{catMeta.label}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{district.name}</span>
            {activeShop.isBoosted && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-[#9A6E1B]">Boost 3D</span>
              </>
            )}
          </div>
          <h2 className="mt-1 font-display text-xl font-bold leading-tight text-slate-900 truncate">
            {building.name}
          </h2>
          {building.kind === 'multi' && (
            <p className="mt-0.5 text-xs text-slate-500">
              Immeuble multi-boutiques · {building.shops.length} enseignes référencées
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {favoriteOsmId && onToggleFavorite && (
            <button
              type="button"
              onClick={onToggleFavorite}
              aria-pressed={isFavorite}
              aria-label={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
              title={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris (+2 XP)'}
              className="rounded-xl p-2 transition-colors cursor-pointer hover:bg-slate-100"
            >
              <Heart
                className={`h-5 w-5 transition-colors ${
                  isFavorite ? 'fill-rose-500 text-rose-500' : 'text-slate-300 hover:text-rose-400'
                }`}
              />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la fiche"
            className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Multi-shop switcher (1 building = 1 primary sheet grouping inner shops) */}
      {building.shops.length > 1 && (
        <div className="px-5 pb-3">
          <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
            {building.shops.map((shop) => {
              const active = shop.id === activeShop.id;
              return (
                <button
                  key={shop.id}
                  type="button"
                  onClick={() => setSelectedShopId(shop.id)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                  }`}
                >
                  {shop.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 3 Unified Tabs */}
      <div
        role="tablist"
        aria-label="Sections de la fiche"
        className="mx-5 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1"
      >
        {(
          [
            ['infos', 'Infos'],
            ['vitrine', 'Vitrine'],
            ['jeu', 'Jeu & Ambiance'],
          ] as Array<[DrawerTab, string]>
        ).map(([tabKey, label]) => (
          <button
            key={tabKey}
            type="button"
            role="tab"
            aria-selected={activeTab === tabKey}
            onClick={() => setActiveTab(tabKey)}
            className={`rounded-lg py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === tabKey
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto diorama-scroll px-5 py-4 space-y-5">
        {/* Selected Shop Subtitle */}
        <div className="border-b border-slate-100 pb-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-base font-semibold text-slate-900">
              {activeShop.name}
            </h3>
            <span className="flex items-center gap-1 text-xs font-semibold text-slate-800 font-mono-num shrink-0">
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
              {activeShop.rating.toFixed(1)}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {activeShop.floor} · {isOpen ? 'Ouvert actuellement' : 'Fermé actuellement'}
          </p>
        </div>

        {/* Tab 1: Infos */}
        {activeTab === 'infos' && (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-slate-700">{activeShop.summary}</p>

            <dl className="space-y-3 text-sm">
              <div className="flex items-start gap-2.5">
                <MapPin className="mt-0.5 h-4 w-4 text-slate-400 shrink-0" />
                <div>
                  <dt className="text-xs font-medium text-slate-500">Adresse</dt>
                  <dd className="text-slate-800">{building.address}</dd>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Clock className="mt-0.5 h-4 w-4 text-slate-400 shrink-0" />
                <div>
                  <dt className="text-xs font-medium text-slate-500">Horaires</dt>
                  <dd className="text-slate-800 font-mono-num">
                    {activeShop.hours.label}{' '}
                    <span className={isOpen ? 'text-emerald-700' : 'text-slate-500'}>
                      · {isOpen ? 'Ouvert' : 'Fermé'}
                    </span>
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Users className="mt-0.5 h-4 w-4 text-slate-400 shrink-0" />
                <div>
                  <dt className="text-xs font-medium text-slate-500">Ambiance estimée</dt>
                  <dd className="text-slate-800">
                    {activeShop.crowdLevel}
                    {activeShop.hasDelivery ? ' · Livraison locale disponible' : ''}
                  </dd>
                </div>
              </div>
            </dl>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => onRequestRoute(building)}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Navigation className="h-3.5 w-3.5" />
                <span>Itinéraire</span>
              </button>
              <a
                href={buildGoogleMapsDirectionsUrl(
                  building.lat,
                  building.lng,
                  `${activeShop.name}, ${building.address}`
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
              >
                <span>Ouvrir Maps</span>
              </a>
            </div>
          </div>
        )}

        {/* Tab 2: Vitrine / Commerce */}
        {activeTab === 'vitrine' && (
          <div className="space-y-4">
            {/* Editorial Visual with resilient fallback */}
            <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-slate-100">
              {activeShop.imageUrl && !imgError ? (
                <img
                  src={activeShop.imageUrl}
                  alt={activeShop.name}
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div
                  className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center"
                  style={{ backgroundColor: catMeta.softBg, color: catMeta.textHex }}
                >
                  <Store className="h-8 w-8 opacity-75" />
                  <span className="font-display text-sm font-semibold">{activeShop.name}</span>
                </div>
              )}
            </div>

            {/* Quick catalog */}
            <div>
              <h4 className="text-xs font-semibold text-slate-500 mb-2">
                Sélection & tarifs indicatifs
              </h4>
              <ul className="divide-y divide-slate-100 border-t border-b border-slate-100">
                {activeShop.catalog.map((item) => (
                  <li key={item.name} className="flex items-baseline justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-800">{item.name}</p>
                      {item.note && <p className="text-xs text-slate-500">{item.note}</p>}
                    </div>
                    <span className="text-xs font-semibold text-slate-900 font-mono-num whitespace-nowrap shrink-0">
                      {formatXaf(item.priceXaf)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Gemini AI Showcase Writer */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Idée de vitrine & promo (IA)
                </span>
                <button
                  type="button"
                  onClick={handleGenerateCopy}
                  disabled={aiLoading}
                  className="flex items-center gap-1 rounded-lg bg-white border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{aiLoading ? 'Génération...' : 'Générer'}</span>
                </button>
              </div>
              {aiError && <p className="text-xs text-rose-600">{aiError}</p>}
              {aiCopy && (
                <div className="space-y-1.5 text-xs text-slate-700">
                  <p className="font-medium text-slate-900">« {aiCopy.tagline} »</p>
                  <p>{aiCopy.promoIdea}</p>
                  <p className="font-mono font-semibold text-slate-900">
                    Code suggéré : {aiCopy.promoCodeSuggestion}
                  </p>
                </div>
              )}
              {!aiCopy && !aiError && !aiLoading && (
                <p className="text-xs text-slate-500">
                  Générez une accroche courte et une idée de promotion adaptée à cette enseigne.
                </p>
              )}
            </div>

            {/* Actions */}
            <div className="flex flex-col gap-2">
              {activeShop.whatsapp && (
                <a
                  href={buildWhatsAppLink(activeShop.whatsapp, activeShop.name)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-800 transition-colors"
                >
                  <MessageCircle className="h-4 w-4" />
                  <span>Contacter sur WhatsApp</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => onClaimPlace(building, activeShop)}
                className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <Store className="h-3.5 w-3.5" />
                <span>Revendiquer ce lieu</span>
              </button>
            </div>
          </div>
        )}

        {/* Tab 3: Jeu & Ambiance */}
        {activeTab === 'jeu' && (
          <div className="space-y-4">
            {/* Promo Hunt / Secret Code Reveal */}
            <div className="rounded-xl border border-slate-200 bg-[#FBF8F1] p-4 space-y-3">
              <div className="flex items-center gap-2 text-slate-900">
                <Gift className="h-4 w-4 text-[#B47E1E] shrink-0" />
                <h4 className="font-display text-sm font-semibold">
                  {activeShop.promo ? activeShop.promo.title : 'Chasse aux promos du quartier'}
                </h4>
              </div>

              {activeShop.promo ? (
                <>
                  <p className="text-xs text-slate-600">
                    {activeShop.promo.discountLabel} · Valable jusqu’au {activeShop.promo.validUntil}
                  </p>
                  {promoRevealed ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-300/70 bg-white px-3 py-2.5">
                      <span className="font-mono text-sm font-semibold tracking-wide text-slate-900">
                        {activeShop.promo.code}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(activeShop.promo!.code, 'code')}
                        className="flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                      >
                        {copiedKey === 'code' ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-700" />
                            <span>Copié</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copier</span>
                          </>
                        )}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onRevealPromo(activeShop.id)}
                      className="w-full rounded-xl bg-slate-900 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      Révéler le code secret
                    </button>
                  )}
                </>
              ) : (
                <p className="text-xs text-slate-600">
                  Aucun code secret actif aujourd’hui pour cette enseigne. Revenez bientôt ou
                  explorez les bâtiments voisins.
                </p>
              )}
            </div>

            {/* Activity / Crowd indicator */}
            <div className="space-y-2 rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800">Affluence du moment</span>
                <span className="text-slate-600 font-mono-num">
                  {activeShop.crowdLevel} · {activeShop.crowdPercent}%
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${activeShop.crowdPercent}%`,
                    backgroundColor: catMeta.color,
                  }}
                />
              </div>
              <p className="text-xs text-slate-500">
                Estimation locale de démonstration basée sur la fréquentation habituelle du secteur.
              </p>
            </div>

            {/* Share button */}
            <button
              type="button"
              onClick={handleShare}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              {copiedKey === 'share' ? (
                <>
                  <Check className="h-4 w-4 text-emerald-700" />
                  <span>Fiche copiée pour partage</span>
                </>
              ) : (
                <>
                  <Share2 className="h-4 w-4" />
                  <span>Partager cette adresse</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
