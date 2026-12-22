import { useEffect, useState } from 'react';
import { Loader2, MessageSquareText, Smartphone, X } from 'lucide-react';
import type { UseSession } from '../hooks/useSession';

/**
 * AuthModal — Évolution 4.
 * Écran 1 : numéro de téléphone (indicatif +237 fixé).
 * Écran 2 : code à 6 chiffres, compte à rebours, renvoi, code démo.
 */

interface AuthModalProps {
  open: boolean;
  session: UseSession;
  onClose: () => void;
}

const RESEND_SECONDS = 60;

export function AuthModal({ open, session, onClose }: AuthModalProps) {
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(0);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (countdown <= 0) return;
    const t = window.setInterval(() => setCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearInterval(t);
  }, [countdown]);

  if (!open) return null;

  const submitPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = phone.replace(/[^\d]/g, '');
    if (!/^6\d{8}$/.test(cleaned)) {
      setError('Numéro invalide. Format : 6XX XX XX XX (mobile camerounais).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await session.login(cleaned);
      setDevCode(res.dev_code ?? null);
      setStep('code');
      setCountdown(RESEND_SECONDS);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Envoi impossible.');
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError('Code à 6 chiffres requis.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const cleaned = phone.replace(/[^\d]/g, '');
      await session.verify(cleaned, code);
      onClose();
      setStep('phone');
      setPhone('');
      setCode('');
      setDevCode(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Vérification impossible.');
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (countdown > 0) return;
    setBusy(true);
    setError(null);
    try {
      const cleaned = phone.replace(/[^\d]/g, '');
      const res = await session.login(cleaned);
      setDevCode(res.dev_code ?? null);
      setCountdown(RESEND_SECONDS);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Envoi impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="relative w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200">
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer la connexion"
          className="absolute right-3.5 top-3.5 rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
        >
          <X className="h-4.5 w-4.5" />
        </button>

        <div className="px-6 pt-7 pb-6">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E6F0F6]">
            {step === 'phone' ? (
              <Smartphone className="h-6 w-6 text-[#3E6B8C]" />
            ) : (
              <MessageSquareText className="h-6 w-6 text-[#3E6B8C]" />
            )}
          </div>

          <h2
            id="auth-modal-title"
            className="font-display text-xl font-bold text-center text-slate-900"
          >
            {step === 'phone' ? 'Rejoindre la ville' : 'Votre code'}
          </h2>
          <p className="mt-1.5 mb-5 text-sm text-center text-slate-500">
            {step === 'phone'
              ? 'Un code à 6 chiffres vous sera envoyé par SMS. Pas de mot de passe.'
              : `Saisissez le code envoyé au ${phone.replace(/(\d{3})(\d{2})(\d{2})(\d{2})/, '6$1 $2 $3 $4') || 'numéro saisi'}.`}
          </p>

          {step === 'phone' ? (
            <form onSubmit={submitPhone} className="space-y-3.5">
              <label htmlFor="auth-phone" className="sr-only">
                Numéro de téléphone
              </label>
              <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 focus-within:border-slate-400 focus-within:bg-white transition-colors">
                <span className="text-sm font-semibold text-slate-600 select-none">🇨🇲 +237</span>
                <span className="h-5 w-px bg-slate-200" aria-hidden="true" />
                <input
                  id="auth-phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  placeholder="6 XX XX XX XX"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  autoFocus
                  className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer transition-colors"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Recevoir mon code
              </button>
            </form>
          ) : (
            <form onSubmit={submitCode} className="space-y-3.5">
              <label htmlFor="auth-code" className="sr-only">
                Code à 6 chiffres
              </label>
              <input
                id="auth-code"
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                autoFocus
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-center font-mono text-xl tracking-[0.5em] text-slate-900 focus:border-slate-400 focus:bg-white focus:outline-none transition-colors"
                placeholder="••••••"
              />
              {devCode && (
                <p className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800 text-center">
                  Mode démo — code reçu : <span className="font-mono font-bold">{devCode}</span>
                </p>
              )}
              <button
                type="submit"
                disabled={busy || code.length !== 6}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer transition-colors"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Me connecter
              </button>
              <div className="flex items-center justify-between text-xs text-slate-500">
                <button
                  type="button"
                  onClick={() => {
                    setStep('phone');
                    setCode('');
                    setError(null);
                  }}
                  className="underline hover:text-slate-800 cursor-pointer"
                >
                  Modifier le numéro
                </button>
                <button
                  type="button"
                  onClick={resend}
                  disabled={countdown > 0 || busy}
                  className="underline hover:text-slate-800 disabled:opacity-40 disabled:no-underline cursor-pointer"
                >
                  {countdown > 0 ? `Renvoyer (${countdown} s)` : 'Renvoyer le code'}
                </button>
              </div>
            </form>
          )}

          {error && (
            <p role="alert" className="mt-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 text-center">
              {error}
            </p>
          )}

          <p className="mt-4 text-[11px] leading-relaxed text-center text-slate-400">
            En continuant, vous acceptez que votre numéro serve uniquement à
            identifier votre compte citoyen. Vous pouvez exporter ou supprimer
            vos données à tout moment.
          </p>
        </div>
      </div>
    </div>
  );
}
