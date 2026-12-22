import { useState } from 'react';
import {
  BadgeCheck,
  Building2,
  Clock,
  Compass,
  Heart,
  MapPin,
  Navigation,
  Sparkles,
  Store,
  Tag,
  X,
} from 'lucide-react';
import type { OverlayEntry } from '../types/overlay';
import type { DistrictMeta } from '../types/diorama';
import { CATEGORY_META, buildGoogleMapsDirectionsUrl, formatXaf } from '../utils/filters';
import { ReviewsSection } from './ReviewsSection';

interface PlaceDrawerProps {
  entry: OverlayEntry;
  /** Position réelle WGS84 calculée depuis l'empreinte */
  lat: number;
  lng: number;
  district: DistrictMeta;
  loggedIn: boolean;
  onRequireLogin: () => void;
  onReviewPosted: (xpGained: number) => void;
  onClaim: (entry: OverlayEntry) => void;
  /** Amélioration 1 — favori ancré sur l'osm_id de l'entrée overlay */
  isFavorite: boolean;
  onToggleFavorite: () => void;
  onClose: () => void;
}

/**
 * Pop-up « lieu recensé » de la couche overlay — même langage visuel que la
 * maquette pastel : pastille de catégorie colorée, papier crème, chiffres
 * arrondis, accents doux. S'ouvre au clic sur un bâtiment spécifique.
 */
export function PlaceDrawer({
  entry,
  lat,
  lng,
  district,
  loggedIn,
  onRequireLogin,
  onReviewPosted,
  onClaim,
  isFavorite,
  onToggleFavorite,
  onClose,
}: PlaceDrawerProps) {
  const [copied, setCopied] = useState(false);
  const catMeta = CATEGORY_META[entry.category];
  const name = entry.registered?.name ?? entry.label ?? 'Lieu recensé';
  const hours = entry.registered?.hours;
  const isOpen = hours
    ? hours.closeHour > hours.openHour
      ? new Date().getHours() >= hours.openHour && new Date().getHours() < hours.closeHour
      : true
    : null;

  const handleCopyCoords = async () => {
    try {
      await navigator.clipboard.writeText(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
    } catch {
      // Clipboard restreint : feedback visuel quand même
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <aside
      aria-label={`Fiche du lieu ${name}`}
      data-testid="place-drawer"
      className="fixed inset-x-0 bottom-0 z-40 flex max-h-[74vh] w-full flex-col rounded-t-3xl bg-white shadow-[0_-12px_40px_rgba(15,23,42,0.14)] border-t border-slate-200/80 md:inset-x-auto md:bottom-4 md:right-4 md:top-[84px] md:max-h-none md:w-[380px] md:rounded-2xl md:border md:shadow-[0_16px_48px_rgba(15,23,42,0.14)]"
      style={{ borderTopColor: catMeta.color }}
    >
      {/* Mobile drag indicator */}
      <div className="flex justify-center pt-2 md:hidden" aria-hidden="true">
        <div className="h-1 w-10 rounded-full bg-slate-200" />
      </div>

      {/* Bandeau de catégorie façon maquette : pastille douce + liseré */}
      <div
        className="mx-5 mt-3 flex items-center gap-2 rounded-xl px-3 py-2"
        style={{ backgroundColor: catMeta.softBg }}
      >
        <span
          className="flex h-6 w-6 items-center justify-center rounded-md text-white shrink-0"
          style={{ backgroundColor: catMeta.color }}
          aria-hidden="true"
        >
          <Building2 className="h-3.5 w-3.5" />
        </span>
        <span
          className="text-xs font-semibold tracking-wide uppercase truncate"
          style={{ color: catMeta.textHex }}
        >
          {catMeta.label}
        </span>
        {entry.origin === 'poi' && (
          <span
            className="ml-auto flex items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-semibold"
            style={{ color: catMeta.textHex }}
            title="Détecté depuis les données OpenStreetMap"
          >
            <BadgeCheck className="h-3 w-3" />
            Détecté OSM
          </span>
        )}
        {entry.status === 'spot' && (
          <span
            className="ml-auto flex items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-semibold"
            style={{ color: catMeta.textHex }}
          >
            <Tag className="h-3 w-3" />
            Emplacement premium
          </span>
        )}
      </div>

      {/* Header */}
      <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3">
        <div className="min-w-0">
          <h2 className="font-display text-xl font-semibold leading-tight text-slate-900">
            {name}
          </h2>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              Douala · {district.name} · {lat.toFixed(4)}°N {lng.toFixed(4)}°E
            </span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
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

      {/* Corps défilant */}
      <div className="flex-1 overflow-y-auto diorama-scroll px-5 pb-5 space-y-4">
        {/* Services / équipements */}
        {entry.registered?.services && entry.registered.services.length > 0 && (
          <div>
            <p className="text-xs font-medium text-slate-500 mb-2">Repères du lieu</p>
            <div className="flex flex-wrap gap-1.5">
              {entry.registered.services.map((s) => (
                <span
                  key={s}
                  className="rounded-lg px-2.5 py-1 text-xs font-medium text-slate-700"
                  style={{ backgroundColor: catMeta.softBg }}
                >
                  {s}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Horaires */}
        {hours && (
          <div className="flex items-start gap-2.5 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5">
            <Clock className="mt-0.5 h-4 w-4 text-slate-400 shrink-0" />
            <div className="text-sm">
              <span className="font-mono-num text-slate-800">
                {String(hours.openHour).padStart(2, '0')}h – {String(hours.closeHour).padStart(2, '0')}h
              </span>{' '}
              <span
                className={
                  isOpen
                    ? 'text-xs font-semibold text-emerald-700'
                    : 'text-xs font-semibold text-slate-500'
                }
              >
                · {isOpen ? 'Ouvert actuellement' : 'Fermé actuellement'}
              </span>
            </div>
          </div>
        )}

        {/* Origine de la donnée */}
        <div className="flex items-start gap-2.5 text-xs leading-relaxed text-slate-500">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
          <p>
            {entry.origin === 'poi' &&
              'Lieu détecté et catégorisé depuis les données réelles OpenStreetMap, enregistré dans la couche spécifique de la maquette (≤5% des bâtiments).'}
            {entry.origin === 'named' &&
              'Bâtiment nommé dans les données OpenStreetMap, intégré à la couche spécifique de la maquette (≤5% des bâtiments).'}
            {entry.origin === 'fill' &&
              'Emplacement premium sélectionné sur la maquette : bâtiment neutre mis en valeur, prêt à être réclamé par un commerce.'}
          </p>
        </div>

        {/* Avis citoyens — Évolution 6 */}
        <ReviewsSection
          osmId={entry.osmId}
          loggedIn={loggedIn}
          onRequireLogin={onRequireLogin}
          onPosted={onReviewPosted}
        />

        {/* Réclamation / boost */}
        <div className="rounded-2xl border border-slate-100 bg-gradient-to-br from-slate-50 to-white p-4">
          <div className="flex items-center gap-2">
            <Store className="h-4 w-4 text-slate-700 shrink-0" />
            <p className="text-sm font-semibold text-slate-900">
              {entry.status === 'spot'
                ? 'Faire vivre ce lieu'
                : 'Gérer ou mettre en avant cette fiche'}
            </p>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            {entry.status === 'spot'
              ? `Cet emplacement coloré peut devenir la vitrine de votre activité sur la maquette 3D de Douala. ${
                  entry.claim.monthlyXaf ? `À partir de ${formatXaf(entry.claim.monthlyXaf)}/mois.` : ''
                }`
              : 'Vous êtes le gérant de ce lieu ? Réclamez la fiche pour publier vos horaires, votre catalogue et vos promotions.'}
          </p>
          <button
            type="button"
            onClick={() => onClaim(entry)}
            className="mt-3 w-full rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-transform hover:scale-[1.01] active:scale-[0.99] cursor-pointer"
            style={{ backgroundColor: catMeta.color }}
          >
            {entry.status === 'spot' ? 'Réclamer cet emplacement' : 'Réclamer cette fiche'}
          </button>
        </div>
      </div>

      {/* Pied : navigation */}
      <div className="flex items-center gap-2 border-t border-slate-100 px-5 py-3">
        <a
          href={buildGoogleMapsDirectionsUrl(lat, lng, name)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
        >
          <Navigation className="h-3.5 w-3.5" />
          Itinéraire
        </a>
        <button
          type="button"
          onClick={handleCopyCoords}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200/80 transition-colors cursor-pointer"
        >
          <Compass className="h-3.5 w-3.5" />
          {copied ? 'Coordonnées copiées' : 'Copier les coordonnées'}
        </button>
      </div>
    </aside>
  );
}
