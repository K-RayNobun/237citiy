import { useEffect, useState } from 'react';
import { Check, Eye, MousePointerClick, Store, X } from 'lucide-react';
import type { BuildingRecord, ShopListing } from '../types/diorama';
import { simulateBoostProjection, validateClaimForm } from '../utils/filters';

interface MerchantModalProps {
  open: boolean;
  initialBuilding?: BuildingRecord | null;
  initialShop?: ShopListing | null;
  onClose: () => void;
}

export function MerchantModal({
  open,
  initialBuilding,
  initialShop,
  onClose,
}: MerchantModalProps) {
  const [plan, setPlan] = useState<'gratuit' | 'boost'>('boost');
  const [businessName, setBusinessName] = useState(
    initialShop?.name ?? initialBuilding?.name ?? ''
  );
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState(initialShop?.whatsapp ?? '');
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (open) {
      setBusinessName(initialShop?.name ?? initialBuilding?.name ?? '');
      setPhone(initialShop?.whatsapp ?? '');
      setError(null);
      setSubmitted(false);
    }
  }, [open, initialBuilding?.id, initialShop?.id]);

  if (!open) return null;

  const projection = simulateBoostProjection(
    initialShop?.simulatedViews ?? 1120,
    initialShop?.simulatedClicks ?? 195
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const validationError = validateClaimForm({
      businessName,
      contactName,
      phone,
      plan,
    });
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    setSubmitted(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="merchant-modal-title"
    >
      <div className="relative max-h-[90vh] w-full max-w-2xl overflow-y-auto diorama-scroll rounded-2xl bg-white p-6 shadow-2xl border border-slate-200">
        <button
          type="button"
          onClick={() => {
            setSubmitted(false);
            onClose();
          }}
          aria-label="Fermer la fenêtre commerçant"
          className="absolute right-4 top-4 rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="pr-10">
          <h2 id="merchant-modal-title" className="font-display text-2xl font-bold text-slate-900">
            Visibilité Commerçants
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Faites ressortir votre boutique dans le diorama 3D pastel de Douala.
          </p>
        </div>

        {/* Comparison Grid: Gratuit vs Boost 3D */}
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setPlan('gratuit')}
            className={`rounded-xl border p-4 text-left transition-colors cursor-pointer ${
              plan === 'gratuit'
                ? 'border-slate-900 bg-slate-50'
                : 'border-slate-200 bg-white hover:bg-slate-50'
            }`}
          >
            <div className="flex items-baseline justify-between">
              <span className="font-display text-base font-bold text-slate-900">Gratuit</span>
              <span className="text-xs font-semibold text-slate-600 font-mono-num">0 XAF / mois</span>
            </div>
            <ul className="mt-3 space-y-2 text-xs text-slate-600">
              <li className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                <span>Fiche adresse, horaires & WhatsApp</span>
              </li>
              <li className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                <span>Bâtiment coloré selon catégorie</span>
              </li>
              <li className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                <span>Enseigne visible au zoom ou survol</span>
              </li>
            </ul>
            <div className="mt-4 flex items-center gap-4 border-t border-slate-200/80 pt-3 text-xs font-mono-num text-slate-600">
              <span className="flex items-center gap-1">
                <Eye className="h-3.5 w-3.5" />
                {projection.freeViews.toLocaleString('fr-FR')} vues
              </span>
              <span className="flex items-center gap-1">
                <MousePointerClick className="h-3.5 w-3.5" />
                {projection.freeClicks} clics
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setPlan('boost')}
            className={`rounded-xl border p-4 text-left transition-colors cursor-pointer ${
              plan === 'boost'
                ? 'border-[#C99432] bg-[#FFFBF2]'
                : 'border-slate-200 bg-white hover:bg-[#FFFBF2]/60'
            }`}
          >
            <div className="flex items-baseline justify-between">
              <span className="font-display text-base font-bold text-slate-900">Boost 3D</span>
              <span className="text-xs font-semibold text-[#9A6E1B] font-mono-num">
                15 000 XAF / mois
              </span>
            </div>
            <ul className="mt-3 space-y-2 text-xs text-slate-700">
              <li className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-[#B47E1E] shrink-0" />
                <span>Enseigne 3D flottante toujours visible</span>
              </li>
              <li className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-[#B47E1E] shrink-0" />
                <span>Priorité dans la recherche & filtres</span>
              </li>
              <li className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-[#B47E1E] shrink-0" />
                <span>Chasse aux promos & statistiques clics</span>
              </li>
            </ul>
            <div className="mt-4 flex items-center gap-4 border-t border-amber-200/80 pt-3 text-xs font-mono-num font-semibold text-[#8A6114]">
              <span className="flex items-center gap-1">
                <Eye className="h-3.5 w-3.5" />
                {projection.boostViews.toLocaleString('fr-FR')} vues*
              </span>
              <span className="flex items-center gap-1">
                <MousePointerClick className="h-3.5 w-3.5" />
                {projection.boostClicks} clics*
              </span>
            </div>
          </button>
        </div>
        <p className="mt-2 text-[11px] text-slate-400">
          *Chiffres de démonstration simulés sur un mois type à Akwa.
        </p>

        {/* Claim / Enrollment Form */}
        {submitted ? (
          <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
            <p className="font-semibold">Demande enregistrée (maquette démo)</p>
            <p className="mt-1 text-xs text-emerald-800">
              Merci {contactName}. Votre fiche « {businessName} » est pré-enregistrée pour la
              formule {plan === 'boost' ? 'Boost 3D' : 'Gratuit'} ({phone}).
            </p>
            <button
              type="button"
              onClick={() => {
                setSubmitted(false);
                onClose();
              }}
              className="mt-3 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-900 cursor-pointer"
            >
              Retourner à la carte
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-3 border-t border-slate-100 pt-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="claim-business" className="block text-xs font-medium text-slate-700 mb-1">
                  Nom du commerce
                </label>
                <input
                  id="claim-business"
                  type="text"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="Ex. Maison Kora Café"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="claim-contact" className="block text-xs font-medium text-slate-700 mb-1">
                  Votre nom
                </label>
                <input
                  id="claim-contact"
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Ex. Nadine Mbarga"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="claim-phone" className="block text-xs font-medium text-slate-700 mb-1">
                Téléphone ou WhatsApp
              </label>
              <input
                id="claim-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+237 6XX XX XX XX"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:bg-white focus:outline-none"
              />
            </div>

            {error && <p className="text-xs font-medium text-rose-600">{error}</p>}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                <Store className="h-3.5 w-3.5" />
                <span>
                  {plan === 'boost' ? 'Demander le Boost 3D' : 'Revendiquer gratuitement'}
                </span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
