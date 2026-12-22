import dataset from '../data/doualaData.json';
import type { BuildingRecord, DistrictId, DistrictMeta, DoualaDataset } from '../types/diorama';
import type { MapIrV2 } from '../types/irV2';
import type { FeaturedOverlay } from '../types/overlay';

const typedDataset = dataset as unknown as DoualaDataset;

/**
 * Évolution 15 — performance : l'overlay (≈300 Ko) est chargé en chunk
 * séparé via import dynamique, avec cache de promesse.
 *
 * Amélioration 3 — l'IR v2 (≈3 Mo) est découpé par quartier (script
 * scripts/splitIrByDistrict.ts) : un noyau commun (routes, eau, parcs,
 * méta) + un chunk de bâtiments par quartier. Le rendu démarre dès que le
 * premier quartier est prêt, les autres sont fusionnés en arrivée — et un
 * visiteur qui ne regarde qu'un quartier ne télécharge que son chunk
 * (≈0,7–1,1 Mo au lieu de 2,99 Mo), chaque chunk étant caché séparément
 * par le service worker.
 */
let overlayPromise: Promise<FeaturedOverlay> | null = null;

export interface IrDistrictPayload {
  district: string;
  buildings: import('../types/irV2').IrBuildingFootprint[];
  landmarks: import('../types/irV2').IrLandmark[];
}

const corePromise: Promise<MapIrV2> = import('../data/ir/core.json').then(
  (m) => m.default as unknown as MapIrV2
);

const DISTRICT_LOADERS: Record<string, () => Promise<IrDistrictPayload>> = {
  akwa: () => import('../data/ir/district_akwa.json').then((m) => m.default as unknown as IrDistrictPayload),
  bonanjo: () => import('../data/ir/district_bonanjo.json').then((m) => m.default as unknown as IrDistrictPayload),
  bonapriso: () => import('../data/ir/district_bonapriso.json').then((m) => m.default as unknown as IrDistrictPayload),
};

export const IR_DISTRICTS = ['akwa', 'bonanjo', 'bonapriso'] as const;

/** Charge le noyau + les quartiers demandés et assemble un MapIrV2 complet. */
export async function loadIrForDistricts(
  districtIds: readonly string[] = IR_DISTRICTS
): Promise<MapIrV2> {
  const [core, ...parts] = await Promise.all([
    Promise.resolve(corePromise),
    ...districtIds.map((id) => DISTRICT_LOADERS[id]?.() ?? Promise.resolve(null)),
  ]);
  const valid = parts.filter((p): p is IrDistrictPayload => p !== null);
  return assembleIr(core, valid);
}

function assembleIr(core: MapIrV2, parts: IrDistrictPayload[]): MapIrV2 {
  return {
    ...core,
    layers: {
      ...core.layers,
      buildings: parts.flatMap((p) => p.buildings),
      landmarks: parts.flatMap((p) => p.landmarks),
    },
  };
}

/** Charge progressivement : résout dès le premier quartier, puis notifie. */
export function loadIrProgressive(
  onDistrictLoaded: (ir: MapIrV2) => void,
  districtIds: readonly string[] = IR_DISTRICTS
): { first: Promise<MapIrV2>; done: Promise<MapIrV2> } {
  let assembled: IrDistrictPayload[] = [];
  const coreP = Promise.resolve(corePromise);

  // Chaque chunk est promis indépendamment ; dès l'arrivée d'un chunk
  // (après le noyau), on émet une version assemblée exploitable.
  const districtPs = districtIds.map((id) =>
    (DISTRICT_LOADERS[id]?.() ?? Promise.resolve(null)).then((payload) => {
      if (!payload) return null;
      assembled = [...assembled, payload];
      return payload;
    })
  );

  const first = coreP.then(async (core) => {
    const firstPayload = await Promise.race(
      districtPs.filter((p) => p !== null) as Promise<IrDistrictPayload>[]
    );
    const ir = assembleIr(core, [firstPayload]);
    onDistrictLoaded(ir);
    return ir;
  });

  const done = coreP.then(async (core) => {
    const payloads = (await Promise.all(districtPs)).filter(
      (p): p is IrDistrictPayload => p !== null
    );
    const ir = assembleIr(core, payloads);
    onDistrictLoaded(ir);
    return ir;
  });

  return { first, done };
}

/** Compat : IR complet (les 3 quartiers) en une seule promesse. */
export function loadDefaultIrV2(): Promise<MapIrV2> {
  return loadIrForDistricts(IR_DISTRICTS);
}

export function loadFeaturedOverlay(): Promise<FeaturedOverlay> {
  if (!overlayPromise) {
    overlayPromise = import('../data/doualaOverlay.json').then(
      (m) => m.default as unknown as FeaturedOverlay
    );
  }
  return overlayPromise;
}

export const UNIFIED_DOUALA_META: DistrictMeta = {
  id: 'all',
  name: 'Tout Douala',
  subtitle: 'Akwa · Bonanjo · Bonapriso (Carte unifiée IR v2)',
  center: { lat: 4.041, lng: 9.700 },
  zoom: 13.8,
  cameraPosition: [74, 86, 108],
  cameraTarget: [0, 0, 2],
  groundTint: '#E7E0D4',
  landmarks: ['Akwa', 'Bonanjo', 'Bonapriso', 'Boulevard de la Liberté', 'Place de l’Indépendance'],
  description:
    'Vue unifiée haute fidélité construite à partir des vecteurs réels OpenStreetMap (EPSG:3857) reliant Akwa, Bonanjo et Bonapriso.',
};

export type MapsMode = 'diorama' | 'google-2d' | 'google-3d';

export interface MapsProviderConfig {
  apiKey: string;
  mapId: string;
  photorealistic3dEnabled: boolean;
  defaultMode: MapsMode;
  hasLiveKey: boolean;
}

export function getMapsProviderConfig(): MapsProviderConfig {
  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() ?? '';
  const mapId =
    (import.meta.env.VITE_GOOGLE_MAPS_MAP_ID as string | undefined)?.trim() || 'DEMO_MAP_ID';
  const photorealistic3dEnabled =
    String(import.meta.env.VITE_ENABLE_PHOTOREALISTIC_3D ?? 'false').toLowerCase() === 'true';
  const envMode = (import.meta.env.VITE_GOOGLE_MAPS_MODE as string | undefined)?.toLowerCase();
  const defaultMode: MapsMode =
    envMode === 'google-3d' || envMode === 'google-2d' ? envMode : 'diorama';

  return {
    apiKey,
    mapId,
    photorealistic3dEnabled,
    defaultMode,
    hasLiveKey: apiKey.length > 0 && !apiKey.includes('MY_'),
  };
}

/**
 * Lightweight metadata-only cache for permitted IDs/labels (never caches Google map tiles
 * or bulk Google Places content, respecting Google Maps Platform Terms of Service).
 */
const ALLOWED_CACHE_PREFIX = 'ddm_meta_id_';

export function getCachedPlaceId(buildingId: string): string | null {
  try {
    return window.localStorage.getItem(`${ALLOWED_CACHE_PREFIX}${buildingId}`);
  } catch {
    return null;
  }
}

export function setCachedPlaceId(buildingId: string, placeId: string): void {
  try {
    // Store only the place_id identifier (permitted under Google Maps Platform ToS).
    window.localStorage.setItem(`${ALLOWED_CACHE_PREFIX}${buildingId}`, placeId);
  } catch {
    // Storage quota or private mode; safe no-op.
  }
}

/**
 * Local packaged district scene loader (demo/offline-friendly adapter).
 */
export function getDistricts(): DistrictMeta[] {
  return [UNIFIED_DOUALA_META, ...typedDataset.districts];
}

export function getDistrictById(id: DistrictId): DistrictMeta {
  if (id === 'all') return UNIFIED_DOUALA_META;
  return (
    typedDataset.districts.find((d) => d.id === id) ?? UNIFIED_DOUALA_META
  );
}

export function getBuildingsForDistrict(id: DistrictId): BuildingRecord[] {
  if (id === 'all') return typedDataset.buildings.filter((b) => b.kind !== 'gray');
  return typedDataset.buildings.filter((b) => b.districtId === id);
}

export function getAllBuildings(): BuildingRecord[] {
  return typedDataset.buildings;
}

/**
 * Couche 2 (overlay) : sélection ≤5% de bâtiments spécifiques entièrement
 * enregistrés, validés hors couloirs routiers. La couche de base (IR v2)
 * reste 100% neutre. Chargée via loadFeaturedOverlay() (chunk séparé).
 */

/**
 * Optional server-side proxy lookup for Places API (New) Text Search.
 * Avoids CORS issues (CF1) and keeps server-side quota errors surfaced cleanly.
 */
export interface PlacesSearchSuggestion {
  placeId: string;
  displayName: string;
  formattedAddress: string;
  lat?: number;
  lng?: number;
  openNow?: boolean;
}

export async function searchPlacesProxy(
  query: string,
  district: DistrictMeta
): Promise<{
  results: PlacesSearchSuggestion[];
  source: 'google_places_new' | 'unavailable';
  message?: string;
}> {
  const res = await fetch('/api/maps/places-search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      lat: district.center.lat,
      lng: district.center.lng,
    }),
  });

  if (res.status === 429) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    throw new Error('Quota Google Maps Platform atteint.');
  }

  const data = (await res.json()) as {
    results?: PlacesSearchSuggestion[];
    source?: 'google_places_new' | 'unavailable';
    message?: string;
    error?: string;
  };

  if (!res.ok) {
    if (data.error === 'RESOURCE_EXHAUSTED') {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
    throw new Error(data.message ?? 'Recherche Places API indisponible.');
  }

  return {
    results: data.results ?? [],
    source: data.source ?? 'unavailable',
    message: data.message,
  };
}
