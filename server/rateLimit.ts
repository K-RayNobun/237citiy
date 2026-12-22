import type { Request } from 'express';
import { tooMany } from './http';

/**
 * Rate limiting en mémoire, par IP (+ clé de contexte optionnelle).
 * Suffisant en mono-instance ; le jour du multi-process, migrer vers
 * la table audit_log ou Redis (documenté dans CONCEPTION_P1 §7).
 */

interface Bucket {
  hits: number[];
}

const buckets = new Map<string, Bucket>();

function clientIp(req: Request): string {
  // Amélioration 5 — req.ip est résolu par Express selon `trust proxy`
  // (server.ts). On ne lit plus X-Forwarded-For brut, falsifiable par le
  // client : sans trust proxy, req.ip est l'adresse socket réelle.
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

export interface RateRule {
  /** Fenêtre en secondes. */
  windowSec: number;
  /** Nombre max de coups dans la fenêtre. */
  max: number;
}

/**
 * Consomme un jeton pour (ip, contexte). Lève 429 si dépassé.
 * Nettoyage paresseux des seaux froids.
 */
export function rateLimit(req: Request, context: string, rule: RateRule): void {
  const key = `${context}:${clientIp(req)}`;
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { hits: [] };
    buckets.set(key, bucket);
  }
  bucket.hits = bucket.hits.filter((t) => now - t < rule.windowSec * 1000);
  if (bucket.hits.length >= rule.max) {
    const oldest = bucket.hits[0];
    const retryAfter = Math.max(1, Math.ceil((oldest + rule.windowSec * 1000 - now) / 1000));
    throw tooMany(
      `Trop de requêtes. Réessayez dans ${retryAfter} s.`,
      retryAfter
    );
  }
  bucket.hits.push(now);
  if (buckets.size > 5000) {
    // Nettoyage : retire les seaux sans coup récent.
    for (const [k, b] of buckets) {
      if (b.hits.length === 0 || now - b.hits[b.hits.length - 1] > 3600_000) {
        buckets.delete(k);
      }
    }
  }
}
