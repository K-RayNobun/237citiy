/**
 * Client API /api/v1 — Évolution 4 (côté navigateur).
 * Aucune donnée personnelle en localStorage : tout passe par le cookie
 * HttpOnly posé par le serveur.
 */

export interface PublicUser {
  id: number;
  phone_masked: string;
  role: string;
  display_name: string | null;
  level: number;
  xp: number;
  xp_next_level: number;
  reputation: number;
  adopted_districts: string[];
  badges: string[];
  created_at: string;
}

async function post<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) {
    throw new Error(json?.error ?? `Erreur ${res.status}`);
  }
  return json as T;
}

export interface OtpRequestResult {
  phone_masked: string;
  expires_in: number;
  resend_after: number;
  dev_code?: string;
}

export async function requestOtp(phone: string): Promise<OtpRequestResult> {
  return post<OtpRequestResult>('/api/v1/auth/otp/request', { phone });
}

export async function verifyOtp(
  phone: string,
  code: string
): Promise<{ user: PublicUser; new_account: boolean }> {
  return post('/api/v1/auth/otp/verify', { phone, code });
}

export async function logout(): Promise<void> {
  await post('/api/v1/auth/logout');
}

export async function fetchMe(): Promise<PublicUser | null> {
  try {
    const res = await fetch('/api/v1/me');
    if (res.status === 401 || res.status === 403) return null;
    if (!res.ok) return null;
    const json = (await res.json()) as { user: PublicUser };
    return json.user;
  } catch {
    return null;
  }
}

export async function updateMe(patch: {
  display_name?: string;
  adopted_districts?: string[];
}): Promise<PublicUser> {
  const res = await fetch('/api/v1/me', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const json = (await res.json()) as { user?: PublicUser; error?: string };
  if (!res.ok || !json.user) throw new Error(json.error ?? 'Mise à jour impossible.');
  return json.user;
}

/** Télécharge l'export RGPD (blob → téléchargement navigateur). */
export async function downloadMyData(): Promise<void> {
  const res = await fetch('/api/v1/me/export');
  if (!res.ok) throw new Error('Export indisponible.');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ddm-donnees-personnelles.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function deleteMyAccount(): Promise<void> {
  const res = await fetch('/api/v1/me', { method: 'DELETE' });
  if (!res.ok) {
    const json = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(json?.error ?? 'Suppression impossible.');
  }
}
