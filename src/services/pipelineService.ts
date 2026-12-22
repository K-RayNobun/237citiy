import type { GeoBounds, MapIrV2, SemanticPatchResponse } from '../types/irV2';

export async function fetchLiveOverpassIr(params: {
  mapId: string;
  name: string;
  bounds: GeoBounds;
  simplifyEpsilon: number;
  snapRadius: number;
  includeBuildings: boolean;
}): Promise<{ ir: MapIrV2; rawElementCount: number }> {
  const res = await fetch('/api/pipeline/overpass', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    ir?: MapIrV2;
    rawElementCount?: number;
    error?: string;
  };
  if (!res.ok || !data.ir) {
    throw new Error(data.error ?? 'Impossible de récupérer les vecteurs OSM.');
  }
  return { ir: data.ir, rawElementCount: data.rawElementCount ?? 0 };
}

function approxCenter(points: Array<[number, number]>): [number, number] {
  if (points.length === 0) return [0, 0];
  let sx = 0;
  let sy = 0;
  for (const [x, y] of points) {
    sx += x;
    sy += y;
  }
  return [sx / points.length, sy / points.length];
}

/**
 * Sends a compact, coordinate-locked feature manifest (+ optional base64 screenshot for Voie B)
 * to Gemini so the model returns strictly a semantic patch without altering geometry.
 */
export async function runSemanticEnrichPass(
  ir: MapIrV2,
  sourceDataUrl?: string | null
): Promise<SemanticPatchResponse> {
  // Prioritize unlabeled or low-confidence features first (cap 48 items for snappy response)
  const candidates: Array<{
    id: string;
    target: 'road' | 'park' | 'water' | 'landmark';
    currentClass?: string;
    currentLabel: string | null;
    layer?: number;
    confidence: number;
    approxCenter: [number, number];
    vertexCount: number;
  }> = [];

  for (const w of ir.layers.water) {
    candidates.push({
      id: w.id,
      target: 'water',
      currentLabel: w.label,
      confidence: w.confidence,
      approxCenter: approxCenter(w.points),
      vertexCount: w.points.length,
    });
  }
  for (const p of ir.layers.parks) {
    candidates.push({
      id: p.id,
      target: 'park',
      currentLabel: p.label,
      confidence: p.confidence,
      approxCenter: approxCenter(p.points),
      vertexCount: p.points.length,
    });
  }
  const sortedRoads = [...ir.layers.roads].sort((a, b) => {
    const labelDiff = Number(Boolean(a.label)) - Number(Boolean(b.label));
    if (labelDiff !== 0) return labelDiff;
    return a.confidence - b.confidence;
  });
  for (const r of sortedRoads.slice(0, 36)) {
    candidates.push({
      id: r.id,
      target: 'road',
      currentClass: r.class,
      currentLabel: r.label,
      layer: r.layer,
      confidence: r.confidence,
      approxCenter: approxCenter(r.points),
      vertexCount: r.points.length,
    });
  }

  let imageBase64: string | undefined;
  let imageMimeType: 'image/png' | 'image/jpeg' | 'image/webp' | undefined;
  if (sourceDataUrl && sourceDataUrl.startsWith('data:image/')) {
    const match = sourceDataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
    if (match) {
      imageMimeType = match[1] as 'image/png' | 'image/jpeg' | 'image/webp';
      imageBase64 = match[2];
    }
  }

  const res = await fetch('/api/pipeline/semantic-enrich', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mapName: ir.meta.name,
      method: ir.meta.method,
      imageBase64,
      imageMimeType,
      features: candidates.slice(0, 48),
    }),
  });

  const data = (await res.json()) as SemanticPatchResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? "Passe sémantique IA indisponible.");
  }
  return data;
}
