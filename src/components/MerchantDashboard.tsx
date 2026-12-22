import { useEffect, useState } from 'react';
import {
  BarChart3,
  Eye,
  Loader2,
  MousePointerClick,
  Receipt,
  Star,
  Store,
  X,
} from 'lucide-react';
import { fetchMerchantOverview, type MerchantOverview } from '../services/claimsService';
import { formatXaf } from '../utils/filters';

/**
 * Tableau de bord marchand — Évolution 9.
 * Statistiques de vitrine, avis reçus et facturation, alimentés par
 * /api/v1/merchant/overview. Les compteurs d'impressions/visites sont des
 * estimations (le tracking réel arrive avec P3) ; la facturation est issue
 * des revendications réelles.
 */

interface MerchantDashboardProps {
  open: boolean;
  onClose: () => void;
}

export function MerchantDashboard({ open, onClose }: MerchantDashboardProps) {
  const [overview, setOverview] = useState<MerchantOverview | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    fetchMerchantOverview()
      .then(setOverview)
      .finally(() => setLoading(false));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const active = overview?.claims.filter((c) => c.status === 'active') ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="merchant-dash-title"
    >
      <div className="relative max-h-[90vh] w-full max-w-2xl overflow-y-auto diorama-scroll rounded-2xl bg-white p-6 shadow-2xl border border-slate-200">
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer le tableau de bord"
          className="absolute right-4 top-4 rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-3 pr-10">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E6F0F6]">
            <BarChart3 className="h-5 w-5 text-[#3E6B8C]" />
          </span>
          <div>
            <h2 id="merchant-dash-title" className="font-display text-xl font-bold text-slate-900">
              Tableau de bord marchand
            </h2>
            <p className="text-xs text-slate-500">
              Vos vitrines, leur audience et votre facturation.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Chargement…
          </div>
        ) : !overview || overview.totals.active_claims === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
            <Store className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-3 text-sm font-medium text-slate-700">Aucune vitrine active</p>
            <p className="mt-1 text-xs text-slate-500">
              Revendiquez un bâtiment sur la carte (clic sur un lieu recensé → « Réclamer »)
              pour activer votre première vitrine.
            </p>
          </div>
        ) : (
          <>
            {/* Résumé */}
            <div className="mt-5 grid grid-cols-3 gap-3">
              <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
                <p className="text-[11px] font-medium text-slate-500">Vitrines actives</p>
                <p className="mt-1 font-display text-2xl font-bold text-slate-900">
                  {overview.totals.active_claims}
                </p>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
                <p className="text-[11px] font-medium text-slate-500">Avis reçus</p>
                <p className="mt-1 font-display text-2xl font-bold text-slate-900">
                  {overview.totals.reviews_received}
                </p>
              </div>
              <div className="rounded-xl border border-slate-100 bg-[#E6F0F6]/60 p-3.5">
                <p className="text-[11px] font-medium text-slate-500">Facturation / mois</p>
                <p className="mt-1 font-display text-2xl font-bold text-[#3E6B8C]">
                  {formatXaf(overview.billing.monthly_total_xaf)}
                </p>
              </div>
            </div>

            {/* Vitrines */}
            <div className="mt-5 space-y-3">
              {active.map((claim) => (
                <div
                  key={claim.id}
                  className="rounded-xl border border-slate-100 bg-white p-4 shadow-sm"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        Bâtiment {claim.osm_id}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Pack {claim.pack_label} ·{' '}
                        {claim.monthly_xaf ? `${formatXaf(claim.monthly_xaf)}/mois` : 'essai'}
                      </p>
                    </div>
                    <span className="flex items-center gap-1.5 rounded-lg bg-[#E6F0F6] px-2.5 py-1.5 text-xs font-semibold text-[#3E6B8C]">
                      <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                      {claim.reviews.average ? `${claim.reviews.average}/5` : '—'}{' '}
                      <span className="font-normal">({claim.reviews.count})</span>
                    </span>
                  </div>
                  {claim.stats && (
                    <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg bg-slate-50 py-2">
                        <Eye className="mx-auto h-3.5 w-3.5 text-slate-400" />
                        <p className="mt-1 font-mono text-sm font-semibold text-slate-800">
                          {claim.stats.impressions.toLocaleString('fr-FR')}
                        </p>
                        <p className="text-[10px] text-slate-400">impressions</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 py-2">
                        <MousePointerClick className="mx-auto h-3.5 w-3.5 text-slate-400" />
                        <p className="mt-1 font-mono text-sm font-semibold text-slate-800">
                          {claim.stats.visits.toLocaleString('fr-FR')}
                        </p>
                        <p className="text-[10px] text-slate-400">visites de fiche</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 py-2">
                        <Store className="mx-auto h-3.5 w-3.5 text-slate-400" />
                        <p className="mt-1 font-mono text-sm font-semibold text-slate-800">
                          {claim.stats.conversions}
                        </p>
                        <p className="text-[10px] text-slate-400">conversions</p>
                      </div>
                    </div>
                  )}
                  <p className="mt-2 text-[10px] text-slate-300">
                    Estimations sur {claim.stats?.age_days ?? 0} jour(s) — tracking réel à
                    venir.
                  </p>
                </div>
              ))}
            </div>

            {/* Facturation */}
            <div className="mt-5 rounded-xl border border-slate-100 bg-slate-50/70 p-4">
              <div className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-slate-500" />
                <p className="text-sm font-semibold text-slate-900">Historique de facturation</p>
              </div>
              <ul className="mt-2.5 space-y-1.5">
                {overview.billing.history.map((h) => (
                  <li
                    key={h.claim_id}
                    className="flex items-center justify-between text-xs text-slate-600"
                  >
                    <span>
                      {new Date(h.since).toLocaleDateString('fr-FR', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}{' '}
                      · {h.osm_id}
                    </span>
                    <span className="font-mono font-semibold text-slate-800">
                      {formatXaf(h.amount_xaf)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
