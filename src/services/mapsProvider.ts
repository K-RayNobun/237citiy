import dataset from '../data/doualaData.json';
import type { BuildingRecord, DistrictId, DistrictMeta, DoualaDataset } from '../types/diorama';

const typedDataset = dataset as unknown as DoualaDataset;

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
  return typedDataset.districts;
}

export function getDistrictById(id: DistrictId): DistrictMeta {
  return (
    typedDataset.districts.find((d) => d.id === id) ?? typedDataset.districts[0]
  );
}

export function getBuildingsForDistrict(id: DistrictId): BuildingRecord[] {
  return typedDataset.buildings.filter((b) => b.districtId === id);
}

export function getAllBuildings(): BuildingRecord[] {
  return typedDataset.buildings;
}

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
