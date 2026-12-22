import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ImagePlus,
  Layers,
  Lock,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import type { GeoBounds, IrStylePreset, MapIrV2 } from '../types/irV2';
import {
  DOUALA_UNIFIED_BOUNDS,
  applySemanticPatchLocked,
  applyStylePresetLocked,
  verifyGeometryLock,
} from '../pipeline/irConverter';
import { convertScreenshotToIrV2 } from '../pipeline/cvVectorizer';
import { renderIrControlCanvas } from '../pipeline/qaMetrics';
import { fetchLiveOverpassIr, runSemanticEnrichPass } from '../services/pipelineService';

interface PipelineModalProps {
  open: boolean;
  currentIr: MapIrV2;
  defaultIr: MapIrV2;
  onApplyIr: (next: MapIrV2) => void;
  onClose: () => void;
}

const BBOX_PRESETS: Array<{ id: string; label: string; bounds: GeoBounds }> = [
  { id: 'all', label: 'Tout Douala (Akwa·Bonanjo·Bonapriso)', bounds: DOUALA_UNIFIED_BOUNDS },
  {
    id: 'akwa',
    label: 'Akwa',
    bounds: { min_lon: 9.703, min_lat: 4.047, max_lon: 9.715, max_lat: 4.056 },
  },
  {
    id: 'bonanjo',
    label: 'Bonanjo',
    bounds: { min_lon: 9.687, min_lat: 4.039, max_lon: 9.697, max_lat: 4.047 },
  },
  {
    id: 'bonapriso',
    label: 'Bonapriso',
    bounds: { min_lon: 9.695, min_lat: 4.022, max_lon: 9.705, max_lat: 4.032 },
  },
];

export function PipelineModal({
  open,
  currentIr,
  defaultIr,
  onApplyIr,
  onClose,
}: PipelineModalProps) {
  const [workingIr, setWorkingIr] = useState<MapIrV2>(currentIr);
  const [pathTab, setPathTab] = useState<'voie-a' | 'voie-b'>('voie-a');
  const [rightTab, setRightTab] = useState<'preview' | 'json'>('preview');

  const [bboxPresetId, setBboxPresetId] = useState<string>('all');
  const [simplifyEps, setSimplifyEps] = useState<number>(1.4);
  const [snapRadius, setSnapRadius] = useState<number>(5.0);
  const [morphClose, setMorphClose] = useState<number>(2);
  const [includeBuildings, setIncludeBuildings] = useState<boolean>(true);

  const [sourceDataUrl, setSourceDataUrl] = useState<string | null>(null);
  const [overlayOpacity, setOverlayOpacity] = useState<number>(0.65);
  const [debugOverlay, setDebugOverlay] = useState<boolean>(true);
  const [showNodes, setShowNodes] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);

  const [busy, setBusy] = useState<'overpass' | 'cv' | 'semantic' | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setWorkingIr(currentIr);
      setErrorMsg(null);
      setStatusMsg(null);
    }
  }, [open, currentIr]);

  const lockValid = useMemo(() => verifyGeometryLock(workingIr), [workingIr]);

  const jsonPreview = useMemo(() => {
    if (!open || rightTab !== 'json') return '';
    return JSON.stringify(
      {
        ...workingIr,
        layers: {
          ...workingIr.layers,
          roads: workingIr.layers.roads.slice(0, 12),
          buildings: workingIr.layers.buildings.slice(0, 8),
        },
      },
      null,
      2
    );
  }, [open, workingIr, rightTab]);

  useEffect(() => {
    if (!open || rightTab !== 'preview' || !canvasRef.current) return;
    renderIrControlCanvas(canvasRef.current, workingIr, {
      debugOverlay,
      transparentBg: Boolean(sourceDataUrl),
      showNodes,
      showLabels,
    });
  }, [open, rightTab, workingIr, debugOverlay, showNodes, showLabels, sourceDataUrl]);

  if (!open) return null;

  const handleFetchOverpass = async () => {
    const preset = BBOX_PRESETS.find((p) => p.id === bboxPresetId) ?? BBOX_PRESETS[0];
    setBusy('overpass');
    setErrorMsg(null);
    setStatusMsg(null);
    setSourceDataUrl(null);
    try {
      const { ir, rawElementCount } = await fetchLiveOverpassIr({
        mapId: `osm_${preset.id}_${Date.now().toString(36)}`,
        name: preset.id === 'all' ? 'Douala — Akwa, Bonanjo & Bonapriso' : `Douala — ${preset.label}`,
        bounds: preset.bounds,
        simplifyEpsilon: simplifyEps,
        snapRadius,
        includeBuildings,
      });
      setWorkingIr(ir);
      setStatusMsg(
        `Voie A terminée : ${rawElementCount} objets OSM extraits → ${ir.layers.roads.length} routes, ${ir.layers.buildings.length} bâtiments.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur Overpass.');
    } finally {
      setBusy(null);
    }
  };

  const handleFileUpload = async (file: File) => {
    setBusy('cv');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const { ir, sourceDataUrl: dataUrl } = await convertScreenshotToIrV2(file, {
        morphCloseRadius: morphClose,
        simplifyEpsilon: simplifyEps,
        snapRadius,
        mapName: file.name.replace(/\.[^.]+$/, ''),
      });
      setSourceDataUrl(dataUrl);
      setWorkingIr(ir);
      setDebugOverlay(true);
      setOverlayOpacity(0.7);
      setStatusMsg(
        `Voie B terminée : ${ir.layers.roads.length} axes vectorisés (squelettisation Zhang-Suen), ${ir.topology.nodes.length} nœuds.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la vectorisation CV.');
    } finally {
      setBusy(null);
    }
  };

  const handleSemanticPass = async () => {
    setBusy('semantic');
    setErrorMsg(null);
    try {
      const result = await runSemanticEnrichPass(workingIr, sourceDataUrl);
      const patched = applySemanticPatchLocked(workingIr, result.patches);
      setWorkingIr(patched);
      setStatusMsg(
        `Passe IA : ${result.patches.length} patchs appliqués (${result.ambiguousIds.length} à vérifier). ${result.summary}`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Passe IA indisponible.');
    } finally {
      setBusy(null);
    }
  };

  const handleStyleSwap = (preset: IrStylePreset) => {
    setWorkingIr((prev) => applyStylePresetLocked(prev, preset));
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(workingIr, null, 2));
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 2000);
    } catch {
      setCopiedJson(false);
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(workingIr, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${workingIr.meta.map_id || 'douala_ir_v2'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const qa = workingIr.qa;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pipeline de conversion Carte vers IR v2"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-slate-700 shrink-0" />
              <h2 className="font-display text-lg font-bold text-slate-900 truncate">
                Pipeline Carte → IR v2
              </h2>
              <span className="hidden sm:inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 border border-emerald-200/70">
                <Lock className="h-3 w-3" />
                <span>{lockValid ? 'Géométrie verrouillée' : 'Modifiée'}</span>
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Séparation stricte : vecteurs déterministes (EPSG:3857) · sémantique IA Gemini · rendu 3D WebGL.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le pipeline"
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="grid flex-1 grid-cols-1 overflow-y-auto diorama-scroll lg:grid-cols-[360px_1fr]">
          {/* Left column: Controls */}
          <div className="border-b border-slate-100 p-4 space-y-4 lg:border-b-0 lg:border-r">
            {/* Path Tabs: Voie A vs Voie B */}
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setPathTab('voie-a')}
                className={`rounded-lg py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  pathTab === 'voie-a'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Voie A · Vecteur OSM
              </button>
              <button
                type="button"
                onClick={() => setPathTab('voie-b')}
                className={`rounded-lg py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  pathTab === 'voie-b'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Voie B · Capture CV
              </button>
            </div>

            {pathTab === 'voie-a' ? (
              <div className="space-y-3">
                <div>
                  <label htmlFor="bbox-preset" className="text-xs font-semibold text-slate-700">
                    Emprise (Bounding Box)
                  </label>
                  <select
                    id="bbox-preset"
                    value={bboxPresetId}
                    onChange={(e) => setBboxPresetId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:border-slate-400 focus:outline-none"
                  >
                    {BBOX_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeBuildings}
                    onChange={(e) => setIncludeBuildings(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Inclure les empreintes bâtiments (OSM)</span>
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={handleFetchOverpass}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${busy === 'overpass' ? 'animate-spin' : ''}`} />
                    <span>{busy === 'overpass' ? 'Extraction...' : 'Extraire OSM'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setWorkingIr(defaultIr);
                      setSourceDataUrl(null);
                      setStatusMsg('Carte IR v2 unifiée pré-packagée rechargée.');
                      setErrorMsg(null);
                    }}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    IR pré-packagé
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileUpload(f);
                  }}
                />
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center hover:border-slate-500 hover:bg-slate-100/70 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <ImagePlus className="h-5 w-5 text-slate-600" />
                  <span className="text-xs font-semibold text-slate-800">
                    {busy === 'cv' ? 'Vectorisation en cours...' : 'Importer une capture PNG (Nord en haut)'}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Segmentation couleur → fermeture → squelettisation Zhang-Suen
                  </span>
                </button>
                <div>
                  <div className="flex justify-between text-[11px] text-slate-600">
                    <span>Fermeture morphologique</span>
                    <span className="font-mono-num">{morphClose} px</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={5}
                    step={1}
                    value={morphClose}
                    onChange={(e) => setMorphClose(Number(e.target.value))}
                    className="w-full accent-slate-900"
                  />
                </div>
              </div>
            )}

            {/* Shared Vector Simplification & Topology Params */}
            <div className="space-y-2.5 border-t border-slate-100 pt-3">
              <div>
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>Tolérance Douglas-Peucker</span>
                  <span className="font-mono-num">{simplifyEps.toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={5.0}
                  step={0.1}
                  value={simplifyEps}
                  onChange={(e) => setSimplifyEps(Number(e.target.value))}
                  className="w-full accent-slate-900"
                />
              </div>
              <div>
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>Rayon de snap des nœuds</span>
                  <span className="font-mono-num">{snapRadius.toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={12}
                  step={0.5}
                  value={snapRadius}
                  onChange={(e) => setSnapRadius(Number(e.target.value))}
                  className="w-full accent-slate-900"
                />
              </div>
            </div>

            {/* Stage 3: Gemini Semantic Enrichment Pass */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Étape 3 · Passe sémantique IA
                </span>
                <span className="text-[10px] font-mono text-slate-500">
                  Sans toucher aux XYZ
                </span>
              </div>
              <button
                type="button"
                disabled={busy !== null}
                onClick={handleSemanticPass}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  {busy === 'semantic' ? 'Analyse Gemini...' : 'Enrichir classes, niveaux & labels'}
                </span>
              </button>
            </div>

            {/* Interchangeable Style Presets (locked geometry!) */}
            <div className="space-y-1.5 border-t border-slate-100 pt-3">
              <span className="text-xs font-semibold text-slate-700">
                Style (géométrie inchangée)
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['diorama_pastel', 'Pastel'],
                    ['editorial_dark', 'Éditorial'],
                    ['blueprint_clean', 'Plan'],
                  ] as Array<[IrStylePreset, string]>
                ).map(([presetKey, label]) => (
                  <button
                    key={presetKey}
                    type="button"
                    onClick={() => handleStyleSwap(presetKey)}
                    className={`rounded-lg py-1.5 text-xs font-medium border transition-colors cursor-pointer ${
                      workingIr.style.preset === presetKey
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {statusMsg && (
              <p className="rounded-lg bg-emerald-50 border border-emerald-200/70 px-3 py-2 text-xs text-emerald-900">
                {statusMsg}
              </p>
            )}
            {errorMsg && (
              <p className="rounded-lg bg-rose-50 border border-rose-200/70 px-3 py-2 text-xs text-rose-800">
                {errorMsg}
              </p>
            )}
          </div>

          {/* Right column: QA Preview Canvas / JSON Viewer */}
          <div className="flex flex-col p-4 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setRightTab('preview')}
                  className={`rounded-md px-3 py-1 text-xs font-semibold cursor-pointer ${
                    rightTab === 'preview' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Rendu de contrôle
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab('json')}
                  className={`rounded-md px-3 py-1 text-xs font-semibold cursor-pointer ${
                    rightTab === 'json' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  JSON IR v2
                </button>
              </div>

              {rightTab === 'preview' && (
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={debugOverlay}
                      onChange={(e) => setDebugOverlay(e.target.checked)}
                    />
                    <span>Masque QA</span>
                  </label>
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showNodes}
                      onChange={(e) => setShowNodes(e.target.checked)}
                    />
                    <span>Nœuds</span>
                  </label>
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showLabels}
                      onChange={(e) => setShowLabels(e.target.checked)}
                    />
                    <span>Labels</span>
                  </label>
                </div>
              )}
            </div>

            {rightTab === 'preview' ? (
              <div className="space-y-2">
                <div className="relative aspect-[16/11] w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                  {sourceDataUrl && (
                    <img
                      src={sourceDataUrl}
                      alt="Capture source"
                      className="absolute inset-0 h-full w-full object-contain"
                    />
                  )}
                  <canvas
                    ref={canvasRef}
                    width={720}
                    height={500}
                    style={{ opacity: sourceDataUrl ? overlayOpacity : 1 }}
                    className="relative h-full w-full"
                  />
                </div>
                {sourceDataUrl && (
                  <div className="flex items-center gap-3 text-xs text-slate-600">
                    <span className="shrink-0">Superposition IR</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={overlayOpacity}
                      onChange={(e) => setOverlayOpacity(Number(e.target.value))}
                      className="flex-1 accent-slate-900"
                    />
                    <span className="font-mono-num w-10 text-right">
                      {Math.round(overlayOpacity * 100)}%
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleCopyJson}
                    className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {copiedJson ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedJson ? 'Copié' : 'Copier'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadJson}
                    className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Exporter JSON</span>
                  </button>
                </div>
                <pre className="max-h-[340px] overflow-auto rounded-xl bg-slate-950 p-3.5 text-[11px] leading-relaxed text-slate-100 font-mono diorama-scroll">
                  {jsonPreview}
                </pre>
                <p className="text-[11px] text-slate-500">
                  Aperçu tronqué dans l’écran ; l’export/copie contient la totalité des{' '}
                  {workingIr.layers.roads.length} routes et {workingIr.layers.buildings.length} bâtiments.
                </p>
              </div>
            )}

            {/* QA Metrics Grid */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 pt-1">
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="text-[11px] text-slate-500">Routes · Bâtiments</div>
                <div className="mt-0.5 text-sm font-semibold text-slate-900 font-mono-num">
                  {workingIr.layers.roads.length} · {workingIr.layers.buildings.length}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="text-[11px] text-slate-500">Nœuds · Déconn.</div>
                <div className="mt-0.5 text-sm font-semibold text-slate-900 font-mono-num">
                  {workingIr.topology.nodes.length} ·{' '}
                  {qa ? `${Math.round(qa.disconnected_edge_ratio * 100)}%` : '—'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="text-[11px] text-slate-500">IoU (Eau / Parc / Route)</div>
                <div className="mt-0.5 text-xs font-semibold text-slate-900 font-mono-num">
                  {qa?.iou_water !== null && qa?.iou_water !== undefined ? qa.iou_water.toFixed(2) : '—'} /{' '}
                  {qa?.iou_parks !== null && qa?.iou_parks !== undefined ? qa.iou_parks.toFixed(2) : '—'} /{' '}
                  {qa?.iou_roads !== null && qa?.iou_roads !== undefined ? qa.iou_roads.toFixed(2) : '—'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="text-[11px] text-slate-500">Hash verrouillé</div>
                <div className="mt-0.5 text-xs font-semibold text-slate-900 font-mono truncate">
                  {workingIr.meta.geometry_hash}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer CTA */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3">
          <span className="text-[11px] text-slate-500">
            Source : {workingIr.meta.attribution}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={() => {
                onApplyIr(workingIr);
                onClose();
              }}
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
            >
              Appliquer au Diorama 3D
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
