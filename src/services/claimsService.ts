/**
 * Client API P2 — revendications (év. 8), avis (év. 6), marchand (év. 9).
 * Amélioration 4 : les actions citoyennes passent par la file hors-ligne.
 */

import { queueableFetch } from './offlineQueue';

export interface ClaimPackInfo {
  label: string;
  monthlyXaf: number;
  durationDays: number;
  features: string[];
}

export interface ClaimInfo {
  id: number;
  osm_id: string;
  pack: string;
  status: 'pending_payment' | 'active' | 'suspended' | 'cancelled';
  monthly_xaf: number | null;
  payment_ref: string | null;
  created_at: string;
  updated_at: string;
}

async function jsonFetch<T>(
  url: string,
  init?: RequestInit
): Promise<{ status: number; data: T | null; error: string | null; code: string | null }> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string; code?: string }) | null;
  return {
    status: res.status,
    data: data as T,
    error: data?.error ?? null,
    code: data?.code ?? null,
  };
}

export async function fetchClaimPacks(): Promise<Record<string, ClaimPackInfo>> {
  const { data } = await jsonFetch<{ packs: Record<string, ClaimPackInfo> }>(
    '/api/v1/claims/packs'
  );
  return data?.packs ?? {};
}

export async function createClaim(input: {
  osm_id: string;
  pack: 'trial' | 'standard' | 'premium';
  business_name: string;
  contact_name: string;
  phone: string;
}): Promise<
  | { ok: true; claim: ClaimInfo; payment: { ref: string; amount_xaf: number } | null; next_step: string }
  | { ok: false; error: string; code: string | null }
> {
  const { status, data, error, code } = await jsonFetch<any>('/api/v1/claims', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (status !== 201) return { ok: false, error: error ?? 'Création impossible.', code };
  return { ok: true, ...data };
}

export async function confirmClaimPayment(
  claimId: number
): Promise<{ ok: boolean; error?: string; promoted_to_merchant?: boolean }> {
  const { status, data, error } = await jsonFetch<any>(
    `/api/v1/claims/${claimId}/confirm-payment`,
    { method: 'POST' }
  );
  if (status !== 200) return { ok: false, error: error ?? 'Confirmation impossible.' };
  return { ok: true, promoted_to_merchant: data.promoted_to_merchant };
}

// --- Avis (évolution 6) ---

export interface PlaceReview {
  id: number;
  rating_overall: number;
  rating_detail: Record<string, number>;
  comment: string | null;
  created_at: string;
  mine: boolean;
  author: string;
  author_level: number;
}

export interface ReviewsSummary {
  count: number;
  average: number | null;
  /** Amélioration 2 — moyenne pondérée par la réputation des auteurs. */
  weighted_average: number | null;
  aspects: Record<string, { average: number; count: number }>;
  distribution: Record<string, number>;
}

export async function fetchPlaceReviews(osmId: string): Promise<{
  reviews: PlaceReview[];
  summary: ReviewsSummary;
}> {
  const { data } = await jsonFetch<{ reviews: PlaceReview[]; summary: ReviewsSummary }>(
    `/api/v1/places/${osmId}/reviews`
  );
  return { reviews: data?.reviews ?? [], summary: data?.summary ?? { count: 0, average: null, weighted_average: null, aspects: {}, distribution: {} } };
}

export async function postPlaceReview(
  osmId: string,
  input: { rating_overall: number; rating_detail?: Record<string, number>; comment?: string }
): Promise<{ ok: boolean; queued?: boolean; error?: string; xp_gained?: number }> {
  // Amélioration 4 — hors-ligne, l'avis est mis en file et publié à la
  // reconnexion (résolution des conflits 409 par la file).
  const res = await queueableFetch(`/api/v1/places/${osmId}/reviews`, {
    method: 'POST',
    body: input,
    label: `Avis sur ${osmId}`,
  });
  if (res.queued) return { ok: true, queued: true };
  if (res.status !== 200 && res.status !== 201) {
    return { ok: false, error: (res.data?.error as string) ?? 'Publication impossible.' };
  }
  return { ok: true, xp_gained: res.data?.xp_gained as number | undefined };
}

// --- Tableau de bord marchand (évolution 9) ---

export interface MerchantClaim extends ClaimInfo {
  pack_label: string;
  stats: { impressions: number; visits: number; conversions: number; age_days: number } | null;
  reviews: { count: number; average: number | null };
}

export interface MerchantOverview {
  merchant: { role: string; since: string | null };
  claims: MerchantClaim[];
  billing: { monthly_total_xaf: number; history: { claim_id: number; osm_id: string; amount_xaf: number; since: string }[] };
  totals: { active_claims: number; reviews_received: number };
}

export async function fetchMerchantOverview(): Promise<MerchantOverview | null> {
  const { status, data } = await jsonFetch<MerchantOverview>('/api/v1/merchant/overview');
  return status === 200 ? data : null;
}
