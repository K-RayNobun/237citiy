import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CreditCard,
  Loader2,
  Smartphone,
  Store,
  UserRound,
  X,
} from 'lucide-react';
import type { BuildingRecord, ShopListing } from '../types/diorama';
import { formatXaf } from '../utils/filters';
import type { PublicUser } from '../services/authService';
import {
  confirmClaimPayment,
  createClaim,
  fetchClaimPacks,
  type ClaimPackInfo,
} from '../services/claimsService';

/**
 * Tunnel de revendication — Évolution 8.
 * 4 étapes : identité → bâtiment → pack → paiement Mobile Money (sandbox).
 * Nécessite un compte citoyen (évolution 4) : le marchand est d'abord un
 * citoyen connecté.
 */

interface MerchantModalProps {
  open: boolean;
  initialBuilding?: BuildingRecord | null;
  initialShop?: ShopListing | null;
  /** Cible de réclamation (osm_id) si un lieu/bâtiment est sélectionné. */
  claimTarget: { osmId: string; name: string; address: string } | null;
  user: PublicUser | null;
  onRequireLogin: () => void;
  onClaimed: () => void;
  onClose: () => void;
}

type Step = 1 | 2 | 3 | 4 | 5;

const PACK_ORDER: ('trial' | 'standard' | 'premium')[] = ['trial', 'standard', 'premium'];

const PACK_TAGLINES: Record<string, string> = {
  trial: 'Un mois pour essayer, sans engagement',
  standard: 'La visibilité complète au quotidien',
  premium: 'Tout Standard, en mieux',
};

export function MerchantModal({
  open,
  initialBuilding,
  initialShop,
  claimTarget,
  user,
  onRequireLogin,
  onClaimed,
  onClose,
}: MerchantModalProps) {
  const [step, setStep] = useState<Step>(1);
  const [businessName, setBusinessName] = useState(
    initialShop?.name ?? initialBuilding?.name ?? ''
  );
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState(initialShop?.whatsapp ?? '');
  const [pack, setPack] = useState<'trial' | 'standard' | 'premium'>('standard');
  const [packs, setPacks] = useState<Record<string, ClaimPackInfo>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [momoProvider, setMomoProvider] = useState<'mtn' | 'orange'>('mtn');
  const [paymentRef, setPaymentRef] = useState<string | null>(null);
  const [claimId, setClaimId] = useState<number | null>(null);
  const [claimedName, setClaimedName] = useState('');

  useEffect(() => {
    if (!open) return;
    setBusinessName(initialShop?.name ?? initialBuilding?.name ?? '');
    setPhone(initialShop?.whatsapp ?? '');
    setError(null);
    setStep(1);
    setPaymentRef(null);
    setClaimId(null);
    fetchClaimPacks().then(setPacks).catch(() => setPacks({}));
  }, [open, initialBuilding?.id, initialShop?.id]);

  const packInfo = packs[pack];

  const canNext = useMemo(() => {
    if (step === 1) {
      return (
        businessName.trim().length >= 2 &&
        contactName.trim().length >= 2 &&
        phone.replace(/\D/g, '').length >= 9
      );
    }
    if (step === 2) return Boolean(claimTarget);
    return true;
  }, [step, businessName, contactName, phone, claimTarget]);

  if (!open) return null;

  const submitClaim = async () => {
    if (!claimTarget || !user) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createClaim({
        osm_id: claimTarget.osmId,
        pack,
        business_name: businessName.trim(),
        contact_name: contactName.trim(),
        phone: phone.trim(),
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setClaimId(res.claim.id);
      setClaimedName(claimTarget.name);
      if (res.payment) {
        // Pack payant : afficher la référence Mobile Money puis confirmer.
        setPaymentRef(res.payment.ref);
        setStep(4);
      } else {
        // Essai gratuit : activation immédiate.
        await confirmClaimPayment(res.claim.id);
        onClaimed();
        setStep(5);
      }
    } catch {
      setError('Erreur réseau — réessayez.');
    } finally {
      setBusy(false);
    }
  };

  const confirmPayment = async () => {
    if (claimId === null) return;
    setBusy(true);
    setError(null);
    try {
      const res = await confirmClaimPayment(claimId);
      if (!res.ok) {
        setError(res.error ?? 'Confirmation impossible.');
        return;
      }
      onClaimed();
      setStep(5);
    } finally {
      setBusy(false);
    }
  };

  const stepTitles: Record<number, string> = {
    1: 'Votre identité',
    2: 'Le bâtiment',
    3: 'Votre pack',
    4: 'Paiement Mobile Money',
    5: 'Bienvenue sur la carte !',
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
          onClick={onClose}
          aria-label="Fermer la fenêtre commerçant"
          className="absolute right-4 top-4 rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="pr-10">
          <h2 id="merchant-modal-title" className="font-display text-2xl font-bold text-slate-900">
            {step === 5 ? 'Bâtiment revendiqué' : 'Revendiquer un commerce'}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {step === 5
              ? 'Votre vitrine est active sur la maquette 3D.'
              : `Étape ${Math.min(step, 4)} sur 4 — ${stepTitles[step]}`}
          </p>
        </div>

        {/* Barre de progression */}
        {step < 5 && (
          <div className="mt-4 flex items-center gap-1.5" aria-hidden="true">
            {[1, 2, 3, 4].map((s) => (
              <span
                key={s}
                className={`h-1.5 flex-1 rounded-full ${
                  s <= step ? 'bg-[#3E6B8C]' : 'bg-slate-200'
                }`}
              />
            ))}
          </div>
        )}

        {/* Porte d'entrée : connexion requise (évolution 4) */}
        {!user && step < 5 ? (
          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-6 text-center">
            <UserRound className="mx-auto h-8 w-8 text-[#3E6B8C]" />
            <p className="mt-3 text-sm font-semibold text-slate-900">
              Un compte citoyen est requis pour revendiquer
            </p>
            <p className="mt-1 text-xs text-slate-600">
              La revendication est rattachée à votre numéro de téléphone — c'est ce qui
              garantit qu'un seul commerce occupe un bâtiment. Connexion par SMS, sans
              mot de passe.
            </p>
            <button
              type="button"
              onClick={onRequireLogin}
              className="mt-4 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer"
            >
              Se connecter par téléphone
            </button>
          </div>
        ) : step === 1 ? (
          <div className="mt-5 space-y-4">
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
                Téléphone Mobile Money / WhatsApp
              </label>
              <input
                id="claim-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="6XX XX XX XX"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:bg-white focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                C'est sur ce numéro que vous recevrez les confirmations de paiement.
              </p>
            </div>
          </div>
        ) : step === 2 ? (
          <div className="mt-5">
            {claimTarget ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex items-start gap-3">
                <Building2 className="mt-0.5 h-5 w-5 text-[#3E6B8C] shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">{claimTarget.name}</p>
                  <p className="mt-0.5 text-xs text-slate-600">{claimTarget.address}</p>
                  <p className="mt-1 font-mono text-[11px] text-slate-400">
                    Empreinte OSM {claimTarget.osmId}
                  </p>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
                <Building2 className="mx-auto h-8 w-8 text-slate-300" />
                <p className="mt-3 text-sm font-medium text-slate-700">
                  Sélectionnez le bâtiment à revendiquer sur la carte
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Fermez cette fenêtre, cliquez sur un bâtiment gris (ou un lieu recensé
                  réclamable), puis « Revendiquer ce lieu » — la sélection se conservera.
                </p>
              </div>
            )}
            <p className="mt-3 text-[11px] text-slate-400">
              Un bâtiment = une seule vitrine. La couche de base neutre reste fidèle aux
              empreintes OpenStreetMap : votre commerce s'affiche exactement sur son
              empreinte au sol, jamais hors des rues.
            </p>
          </div>
        ) : step === 3 ? (
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            {PACK_ORDER.map((p) => {
              const info = packs[p];
              const selected = pack === p;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPack(p)}
                  className={`rounded-xl border p-4 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-[#3E6B8C] bg-[#E6F0F6]'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-baseline justify-between">
                    <span className="font-display text-base font-bold text-slate-900">
                      {info?.label ?? p}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs font-semibold text-[#3E6B8C] font-mono">
                    {info ? (info.monthlyXaf === 0 ? 'Gratuit 1 mois' : `${formatXaf(info.monthlyXaf)}/mois`) : '…'}
                  </p>
                  <p className="mt-2 text-[11px] text-slate-500 leading-snug">
                    {PACK_TAGLINES[p]}
                  </p>
                  {info && (
                    <ul className="mt-2.5 space-y-1.5">
                      {info.features.slice(0, 3).map((f) => (
                        <li key={f} className="flex items-start gap-1.5 text-[11px] text-slate-600">
                          <Check className="mt-0.5 h-3 w-3 text-[#3E6B8C] shrink-0" />
                          {f}
                        </li>
                      ))}
                    </ul>
                  )}
                </button>
              );
            })}
          </div>
        ) : step === 4 ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-amber-200 bg-[#FFFBF2] p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-[#8A6114]">Référence de paiement</p>
                  <p className="font-mono text-lg font-bold text-slate-900">{paymentRef}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-medium text-[#8A6114]">Montant mensuel</p>
                  <p className="font-mono text-lg font-bold text-slate-900">
                    {packInfo ? formatXaf(packInfo.monthlyXaf) : '—'}
                  </p>
                </div>
              </div>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-700 mb-2">Choisissez votre opérateur</p>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setMomoProvider('mtn')}
                  className={`rounded-xl border p-3.5 text-left cursor-pointer transition-colors ${
                    momoProvider === 'mtn' ? 'border-[#3E6B8C] bg-[#E6F0F6]' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span className="block text-sm font-bold text-[#FFCC00]">MTN MoMo</span>
                  <span className="text-[11px] text-slate-500">#126# sur votre téléphone</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMomoProvider('orange')}
                  className={`rounded-xl border p-3.5 text-left cursor-pointer transition-colors ${
                    momoProvider === 'orange' ? 'border-[#3E6B8C] bg-[#E6F0F6]' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span className="block text-sm font-bold text-[#FF7900]">Orange Money</span>
                  <span className="text-[11px] text-slate-500">#150# sur votre téléphone</span>
                </button>
              </div>
              <p className="mt-2.5 text-[11px] text-slate-400 leading-relaxed">
                Environnement sandbox : validez ci-dessous comme si vous aviez confirmé le
                paiement sur votre téléphone. En production, c'est le webhook de
                l'agrégateur (Campay, MTN, Orange) qui confirme automatiquement.
              </p>
            </div>
          </div>
        ) : (
          <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-5">
            <Check className="h-7 w-7 text-emerald-700" />
            <p className="mt-2 text-sm font-semibold text-emerald-900">
              « {businessName || claimedName} » est maintenant en couleurs sur la maquette
            </p>
            <p className="mt-1.5 text-xs text-emerald-800 leading-relaxed">
              Votre vitrine {packInfo ? packInfo.label.toLowerCase() : ''} est active sur le
              bâtiment {claimedName ? `« ${claimedName} »` : 'sélectionné'}. Vous êtes
              désormais marchand : votre tableau de bord (statistiques de vitrine,
              facturation) est accessible depuis votre profil.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-3.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-900 cursor-pointer"
            >
              Voir ma vitrine sur la carte
            </button>
          </div>
        )}

        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        )}

        {/* Navigation */}
        {user && step < 5 && (
          <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => (step === 1 ? onClose() : setStep((s) => (s - 1) as Step))}
              className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {step === 1 ? 'Annuler' : 'Retour'}
            </button>
            {step < 3 ? (
              <button
                type="button"
                disabled={!canNext}
                onClick={() => setStep((s) => (s + 1) as Step)}
                className="flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                Continuer
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : step === 3 ? (
              <button
                type="button"
                disabled={busy || !claimTarget}
                onClick={submitClaim}
                className="flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Store className="h-3.5 w-3.5" />}
                {pack === 'trial' ? 'Activer mon essai gratuit' : 'Procéder au paiement'}
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={confirmPayment}
                className="flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CreditCard className="h-3.5 w-3.5" />}
                J'ai payé ({momoProvider === 'mtn' ? 'MTN MoMo' : 'Orange Money'})
              </button>
            )}
          </div>
        )}

        {!user && step < 5 && (
          <p className="mt-4 flex items-center gap-1.5 text-[11px] text-slate-400">
            <Smartphone className="h-3 w-3" />
            Inscription par SMS en 30 secondes — voir l'étape précédente.
          </p>
        )}
      </div>
    </div>
  );
}
