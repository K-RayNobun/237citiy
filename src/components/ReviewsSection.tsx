import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Loader2, Star, ThumbsUp, UserRound } from 'lucide-react';
import {
  fetchPlaceReviews,
  postPlaceReview,
  type PlaceReview,
  type ReviewsSummary,
} from '../services/claimsService';

/**
 * Section avis d'un lieu — Évolution 6 + amélioration 2.
 * Note globale + 4 aspects collectés (accueil, qualité, prix, rapidité),
 * un avis par utilisateur, +10 XP à la publication. La moyenne affichée
 * est pondérée par la réputation des auteurs côté serveur.
 */

interface ReviewsSectionProps {
  osmId: string;
  loggedIn: boolean;
  onRequireLogin: () => void;
  onPosted: (xpGained: number) => void;
}

const ASPECTS: Array<{ key: string; label: string }> = [
  { key: 'accueil', label: 'Accueil' },
  { key: 'qualite', label: 'Qualité' },
  { key: 'prix', label: 'Prix' },
  { key: 'rapidite', label: 'Rapidité' },
];

const ASPECT_LABELS: Record<string, string> = Object.fromEntries(
  ASPECTS.map((a) => [a.key, a.label])
);

function Stars({
  value,
  small = false,
  onSelect,
}: {
  value: number;
  small?: boolean;
  onSelect?: (v: number) => void;
}) {
  if (onSelect) {
    return (
      <span className="inline-flex items-center gap-0.5" role="radiogroup">
        {[1, 2, 3, 4, 5].map((i) => (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={value === i}
            aria-label={`${i} étoile${i > 1 ? 's' : ''}`}
            onClick={() => onSelect(value === i ? 0 : i)}
            className="cursor-pointer"
          >
            <Star
              className={`${small ? 'h-3.5 w-3.5' : 'h-4 w-4'} transition-colors ${
                i <= value ? 'fill-amber-400 text-amber-400' : 'text-slate-300 hover:text-amber-300'
              }`}
            />
          </button>
        ))}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} sur 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          className={`${small ? 'h-3 w-3' : 'h-4 w-4'} ${
            i <= Math.round(value) ? 'fill-amber-400 text-amber-400' : 'text-slate-300'
          }`}
        />
      ))}
    </span>
  );
}

export function ReviewsSection({ osmId, loggedIn, onRequireLogin, onPosted }: ReviewsSectionProps) {
  const [reviews, setReviews] = useState<PlaceReview[]>([]);
  const [summary, setSummary] = useState<ReviewsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Amélioration 2 — collecte des notes par aspect (0 = non noté).
  const [aspectsOpen, setAspectsOpen] = useState(false);
  const [aspectRatings, setAspectRatings] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    setLoading(true);
    const { reviews, summary } = await fetchPlaceReviews(osmId);
    setReviews(reviews);
    setSummary(summary);
    setLoading(false);
  }, [osmId]);

  useEffect(() => {
    load();
  }, [load]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rating < 1) {
      setError('Choisissez une note de 1 à 5 étoiles.');
      return;
    }
    setBusy(true);
    setError(null);
    // Seuls les aspects réellement notés partent vers le serveur.
    const rating_detail = Object.fromEntries(
      Object.entries(aspectRatings).filter(([, v]) => v >= 1)
    );
    const res = await postPlaceReview(osmId, {
      rating_overall: rating,
      rating_detail,
      comment: comment.trim(),
    });
    setBusy(false);
    if (res.queued) {
      // Amélioration 4 — publié dès le retour du réseau.
      setNotice('Hors-ligne : votre avis est enregistré et sera publié au retour de la connexion.');
      setFormOpen(false);
      setRating(0);
      setComment('');
      setAspectRatings({});
      return;
    }
    if (!res.ok) {
      setError(res.error ?? 'Publication impossible.');
      return;
    }
    if (res.xp_gained) onPosted(res.xp_gained);
    setNotice(null);
    setFormOpen(false);
    setRating(0);
    setComment('');
    setAspectRatings({});
    load();
  };

  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-slate-900">Avis des citoyens</p>
        {summary && summary.count > 0 && (
          <span className="text-xs text-slate-500">
            {summary.average} / 5 · {summary.count} avis
          </span>
        )}
      </div>

      {notice && (
        <p
          role="status"
          className="mt-2 flex items-center gap-1.5 rounded-lg bg-sky-50 px-2.5 py-2 text-[11px] text-sky-800"
        >
          {notice}
        </p>
      )}

      {loading ? (
        <div className="flex items-center gap-2 py-3 text-xs text-slate-400">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Chargement des avis…
        </div>
      ) : summary && summary.count > 0 ? (
        <>
          <div className="mt-2.5 flex items-center gap-2">
            <Stars value={summary.average ?? 0} />
            <span className="text-xs font-semibold text-slate-700">
              {summary.average?.toFixed(1) ?? '—'}
            </span>
            {summary.weighted_average != null &&
              summary.weighted_average !== summary.average && (
                <span
                  className="text-[11px] text-slate-400"
                  title="Moyenne pondérée par la réputation des auteurs"
                >
                  ({summary.weighted_average.toFixed(1)} pondérée)
                </span>
              )}
          </div>
          {/* Amélioration 2 — points forts : aspects ≥ 4/5 */}
          {Object.values(summary.aspects).some((s) => s.average >= 4) && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                <ThumbsUp className="h-3 w-3" /> Points forts
              </span>
              {Object.entries(summary.aspects)
                .filter(([, s]) => s.average >= 4)
                .map(([aspect, s]) => (
                  <span
                    key={aspect}
                    className="rounded-lg bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700"
                  >
                    {ASPECT_LABELS[aspect] ?? aspect} {s.average}/5
                  </span>
                ))}
            </div>
          )}
          {Object.keys(summary.aspects).length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {Object.entries(summary.aspects).map(([aspect, s]) => (
                <span
                  key={aspect}
                  className="rounded-lg bg-slate-50 px-2 py-1 text-[11px] text-slate-600"
                >
                  {ASPECT_LABELS[aspect] ?? aspect} {s.average}/5
                </span>
              ))}
            </div>
          )}
          <ul className="mt-3 space-y-2.5">
            {reviews.slice(0, 4).map((r) => (
              <li key={r.id} className="rounded-xl bg-slate-50/70 px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                    <UserRound className="h-3 w-3 text-slate-400" />
                    {r.mine ? 'Votre avis' : r.author}
                    {r.author_level > 1 && (
                      <span className="rounded bg-[#E6F0F6] px-1 text-[10px] font-medium text-[#3E6B8C]">
                        niv. {r.author_level}
                      </span>
                    )}
                  </span>
                  <Stars value={r.rating_overall} small />
                </div>
                {r.comment && (
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{r.comment}</p>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="mt-2 text-xs text-slate-500">
          Aucun avis pour l'instant — soyez le premier à partager votre expérience.
        </p>
      )}

      {/* Formulaire */}
      {loggedIn ? (
        formOpen ? (
          <form onSubmit={submit} className="mt-3 border-t border-slate-100 pt-3">
            <div className="flex items-center gap-1" role="radiogroup" aria-label="Votre note">
              {[1, 2, 3, 4, 5].map((i) => (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={rating === i}
                  aria-label={`${i} étoile${i > 1 ? 's' : ''}`}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(0)}
                  onClick={() => setRating(i)}
                  className="cursor-pointer"
                >
                  <Star
                    className={`h-5 w-5 transition-colors ${
                      i <= (hover || rating) ? 'fill-amber-400 text-amber-400' : 'text-slate-300'
                    }`}
                  />
                </button>
              ))}
            </div>

            {/* Amélioration 2 — notation par aspect, repliable et facultative */}
            <button
              type="button"
              onClick={() => setAspectsOpen((v) => !v)}
              aria-expanded={aspectsOpen}
              className="mt-2.5 flex w-full items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <span>
                Noter par aspect (facultatif)
                {Object.values(aspectRatings).some((v) => v > 0) && (
                  <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">
                    {Object.values(aspectRatings).filter((v) => v > 0).length}/4
                  </span>
                )}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${aspectsOpen ? 'rotate-180' : ''}`}
              />
            </button>
            {aspectsOpen && (
              <div className="mt-1.5 space-y-1 rounded-xl border border-slate-100 px-2.5 py-2">
                {ASPECTS.map((a) => (
                  <div key={a.key} className="flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-600">{a.label}</span>
                    <Stars
                      value={aspectRatings[a.key] ?? 0}
                      onSelect={(v) =>
                        setAspectRatings((prev) => ({ ...prev, [a.key]: v }))
                      }
                    />
                  </div>
                ))}
                <p className="text-[10px] text-slate-400">
                  Les aspects non notés restent ignorés — vous ne notez que ce que
                  vous avez réellement expérimenté.
                </p>
              </div>
            )}
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Votre expérience (facultatif, 600 caractères max)…"
              maxLength={600}
              rows={2}
              className="mt-2 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-slate-400 focus:bg-white focus:outline-none"
            />
            {error && <p className="mt-1.5 text-xs text-red-600">{error}</p>}
            <div className="mt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                {busy && <Loader2 className="h-3 w-3 animate-spin" />}
                Publier (+10 XP)
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setFormOpen(true)}
            className="mt-3 w-full rounded-xl border border-dashed border-slate-300 px-3 py-2 text-xs font-medium text-slate-600 hover:border-slate-400 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            Laisser un avis
          </button>
        )
      ) : (
        <button
          type="button"
          onClick={onRequireLogin}
          className="mt-3 w-full rounded-xl border border-dashed border-slate-300 px-3 py-2 text-xs font-medium text-slate-600 hover:border-slate-400 hover:bg-slate-50 transition-colors cursor-pointer"
        >
          Connectez-vous pour laisser un avis
        </button>
      )}
    </div>
  );
}
