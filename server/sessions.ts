import type { NextFunction, Request, Response } from 'express';
import { getDb } from './db';
import { hashSessionToken, newSessionToken } from './crypto';

/**
 * Évolution 4 — sessions persistantes.
 * Token opaque 256 bits en cookie HttpOnly ; seule sa forme hashée
 * (HMAC-SHA256 + SESSION_SECRET) repose en base. Révocable côté serveur.
 */

export const SESSION_COOKIE = 'ddm_session';
export const SESSION_TTL_DAYS = 30;

export interface SessionUser {
  id: number;
  phone: string;
  role: string;
  display_name: string | null;
  level: number;
  xp: number;
  reputation: number;
  adopted_districts: string;
  badges: string;
  created_at: string;
}

interface SessionRow {
  id: number;
  user_id: number;
  expires_at: string;
  revoked_at: string | null;
}

export function createSession(userId: number): { token: string; expiresAt: string } {
  const token = newSessionToken();
  const expiresAt = new Date(
    Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1000
  ).toISOString();
  getDb()
    .prepare(
      `INSERT INTO sessions (user_id, token_hash, created_at, expires_at)
       VALUES (?, ?, ?, ?)`
    )
    .run(userId, hashSessionToken(token), new Date().toISOString(), expiresAt);
  return { token, expiresAt };
}

function findSession(token: string): SessionRow | undefined {
  return getDb()
    .prepare(
      `SELECT id, user_id, expires_at, revoked_at FROM sessions
       WHERE token_hash = ?`
    )
    .get(hashSessionToken(token)) as SessionRow | undefined;
}

/** Résout un token en utilisateur valide, sinon null. Glisse l'expiration. */
export function resolveSessionUser(token: string | undefined): SessionUser | null {
  if (!token) return null;
  const row = findSession(token);
  if (!row || row.revoked_at) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  const user = getDb()
    .prepare(
      `SELECT id, phone, role, display_name, level, xp, reputation,
              adopted_districts, badges, created_at
       FROM users WHERE id = ? AND deleted_at IS NULL`
    )
    .get(row.user_id) as SessionUser | undefined;
  if (!user) return null;
  // Glissement : +30 jours à chaque usage.
  getDb()
    .prepare('UPDATE sessions SET expires_at = ? WHERE id = ?')
    .run(
      new Date(Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1000).toISOString(),
      row.id
    );
  return user;
}

export function revokeSession(token: string | undefined): void {
  if (!token) return;
  getDb()
    .prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?')
    .run(new Date().toISOString(), hashSessionToken(token));
}

/** Révoque toutes les sessions d'un utilisateur (suppression de compte). */
export function revokeAllUserSessions(userId: number): void {
  getDb()
    .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
    .run(new Date().toISOString(), userId);
}

// --- Cookies (parse/serialize maison, sans dépendance) ---

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

export function sessionCookie(token: string, secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_DAYS * 24 * 3600}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

// --- Middleware Express ---

declare module 'express-serve-static-core' {
  interface Request {
    user?: SessionUser;
    sessionToken?: string;
  }
}

/** Attache req.user si le cookie de session est valide. */
export function attachUser(req: Request, _res: Response, next: NextFunction): void {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  req.sessionToken = token;
  req.user = resolveSessionUser(token) ?? undefined;
  next();
}

export function readSessionToken(req: Request): string | undefined {
  return parseCookies(req.headers.cookie)[SESSION_COOKIE];
}
