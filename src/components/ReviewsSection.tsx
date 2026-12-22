import { useCallback, useEffect, useState } from 'react';
import { Loader2, Star, UserRound } from 'lucide-react';
import {
  fetchPlaceReviews,
  postPlaceReview,
  type PlaceReview,
  type ReviewsSummary,
} from '../services/claimsService';

/**
 * Section avis d'un lieu — Évolution 6.
 * Note globale + 4 aspects (accueil, qualité, prix, rapidité), un avis par
 * utilisateur, +10 XP à la publication. Utilisée dans PlaceDrawer.
 */

interface ReviewsSectionProps {
  osmId: string;
  loggedIn: boolean;
  onRequireLogin: () => void;
  onPosted: (xpGained: number) => void;
}

const ASPECT_LABELS: Record<string, string> = {
  accueil: 'Accueil',
  qualite: 'Qualité',
  prix: 'Prix',
  rapidite: 'Rapidité',
};

function Stars({ value, small = false }: { value: number; small?: boolean }) {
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
    const res = await postPlaceReview(osmId, { rating_overall: rating, comment: comment.trim() });
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? 'Publication impossible.');
      return;
    }
    if (res.xp_gained) onPosted(res.xp_gained);
    setFormOpen(false);
    setRating(0);
    setComment('');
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
          </div>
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
