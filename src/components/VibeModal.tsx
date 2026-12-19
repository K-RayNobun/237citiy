import { useEffect, useState } from 'react';
import { ExternalLink, Globe2, Sparkles, X } from 'lucide-react';
import type { BuildingRecord, DistrictMeta, GroundingSource } from '../types/diorama';
import {
  fetchDistrictSearchGrounding,
  generateDistrictVibe,
} from '../services/geminiService';

interface VibeModalProps {
  open: boolean;
  district: DistrictMeta;
  buildings: BuildingRecord[];
  onClose: () => void;
}

export function VibeModal({ open, district, buildings, onClose }: VibeModalProps) {
  const [vibeSummary, setVibeSummary] = useState<string | null>(null);
  const [highlights, setHighlights] = useState<string[]>([]);
  const [vibeLoading, setVibeLoading] = useState(false);
  const [vibeError, setVibeError] = useState<string | null>(null);

  const [topic, setTopic] = useState('actualités, mobilité et bonnes adresses');
  const [groundingText, setGroundingText] = useState<string | null>(null);
  const [sources, setSources] = useState<GroundingSource[]>([]);
  const [groundingLoading, setGroundingLoading] = useState(false);
  const [groundingError, setGroundingError] = useState<string | null>(null);

  useEffect(() => {
    setVibeSummary(null);
    setHighlights([]);
    setVibeError(null);
    setGroundingText(null);
    setSources([]);
    setGroundingError(null);
  }, [district.id]);

  if (!open) return null;

  const handleVibe = async () => {
    setVibeLoading(true);
    setVibeError(null);
    try {
      const res = await generateDistrictVibe(district, buildings);
      setVibeSummary(res.summary);
      setHighlights(res.highlights);
    } catch (err) {
      setVibeError(err instanceof Error ? err.message : 'Résumé indisponible.');
    } finally {
      setVibeLoading(false);
    }
  };

  const handleSearchGrounding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (topic.trim().length < 2) return;
    setGroundingLoading(true);
    setGroundingError(null);
    try {
      const res = await fetchDistrictSearchGrounding(district.name, topic.trim());
      setGroundingText(res.text);
      setSources(res.sources);
    } catch (err) {
      setGroundingError(err instanceof Error ? err.message : 'Recherche web indisponible.');
    } finally {
      setGroundingLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vibe-modal-title"
    >
      <div className="relative max-h-[88vh] w-full max-w-xl overflow-y-auto diorama-scroll rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 space-y-5">
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer la fenêtre ambiance"
          className="absolute right-4 top-4 rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="pr-10">
          <p className="text-xs font-medium text-slate-500">Quartier sélectionné</p>
          <h2 id="vibe-modal-title" className="font-display text-2xl font-bold text-slate-900">
            {district.name}
          </h2>
          <p className="mt-1 text-sm text-slate-600">{district.description}</p>
        </div>

        {/* Section 1: Grounded strictly on local directory records */}
        <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Ambiance des boutiques locales
            </h3>
            <button
              type="button"
              onClick={handleVibe}
              disabled={vibeLoading}
              className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{vibeLoading ? 'Analyse...' : 'Résumer'}</span>
            </button>
          </div>
          {vibeError && <p className="text-xs text-rose-600">{vibeError}</p>}
          {vibeSummary ? (
            <div className="space-y-2 text-sm text-slate-700">
              <p className="leading-relaxed">{vibeSummary}</p>
              {highlights.length > 0 && (
                <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600">
                  {highlights.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            !vibeError && (
              <p className="text-xs text-slate-500">
                Synthèse rédigée uniquement à partir des fiches commerces du quartier, sans faits
                inventés.
              </p>
            )
          )}
        </section>

        {/* Section 2: Google Search Grounding (live web information) */}
        <section className="rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Globe2 className="h-4 w-4 text-sky-700 shrink-0" />
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Actualités & infos web en direct
            </h3>
          </div>
          <form onSubmit={handleSearchGrounding} className="flex gap-2">
            <label htmlFor="grounding-topic" className="sr-only">
              Sujet de recherche sur le quartier
            </label>
            <input
              id="grounding-topic"
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Ex. transports, événements, histoire..."
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-slate-500 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={groundingLoading}
              className="rounded-xl bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {groundingLoading ? '...' : 'Chercher'}
            </button>
          </form>

          {groundingError && <p className="text-xs text-rose-600">{groundingError}</p>}
          {groundingText && (
            <div className="space-y-3 text-sm text-slate-700">
              <p className="leading-relaxed whitespace-pre-line">{groundingText}</p>
              {sources.length > 0 && (
                <div className="border-t border-slate-100 pt-2.5">
                  <p className="text-[11px] font-medium text-slate-500 mb-1.5">Sources Google</p>
                  <ul className="space-y-1">
                    {sources.map((src) => (
                      <li key={src.url}>
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-sky-700 hover:underline break-all"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                          <span>{src.title || src.url}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
