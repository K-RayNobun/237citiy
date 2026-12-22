import type { Request, RequestHandler } from 'express';
import crypto from 'crypto';
import { safeEqual } from './crypto';

/**
 * Amélioration 5 — durcissement du transport.
 *
 * a) En-têtes de sécurité (CSP adaptée à Three.js / Google Fonts / Google
 *    Maps, HSTS derrière le reverse-proxy, nosniff, anti-clickjacking).
 * b) trust proxy borné (configuré dans server.ts via TRUST_PROXY) : le rate
 *    limiter lit req.ip résolu par Express, plus le X-Forwarded-For brut
 *    falsifiable par le client.
 * c) Vérification HMAC des webhooks agrégateur de paiement.
 */

/** En-têtes de sécurité appliqués à toutes les réponses. */
export function securityHeaders(): RequestHandler {
  return (req, res, next) => {
    const isHttps =
      req.secure || req.headers['x-forwarded-proto'] === 'https';

    // CSP adaptée : Vite/React (self + styles inline), Google Fonts,
    // Google Maps Platform chargé dynamiquement, Three.js (blob: workers).
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' https://maps.googleapis.com https://maps.gstatic.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "img-src 'self' data: blob: https://maps.googleapis.com https://maps.gstatic.com https://*.googleusercontent.com https://*.ggpht.com",
        "connect-src 'self' https://maps.googleapis.com",
        "worker-src 'self' blob:",
        "manifest-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
      ].join('; ')
    );

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(self), payment=(self)'
    );
    if (isHttps) {
      // HSTS uniquement sur du TLS effectif (évite de piéger le HTTP de dev).
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains'
      );
    }
    next();
  };
}

function webhookSecret(): string {
  const value = process.env.PAYMENT_WEBHOOK_SECRET?.trim();
  if (value && value.length >= 16) return value;
  // Dev uniquement : la production refuse de démarrer sans secret (voir
  // server.ts) — ici on dérive une valeur locale déterministe.
  return 'dev-payment-webhook-secret-do-not-use-in-prod';
}

export function requireWebhookSecretInProduction(): void {
  const value = process.env.PAYMENT_WEBHOOK_SECRET?.trim();
  if (process.env.NODE_ENV === 'production' && (!value || value.length < 16)) {
    throw new Error(
      'PAYMENT_WEBHOOK_SECRET doit être définie (≥ 16 caractères) en production.'
    );
  }
}

/**
 * Vérifie la signature HMAC-SHA256 d'un webhook agrégateur.
 * En-tête attendu : `x-ddm-signature: sha256=<hex>`, calculé sur le corps
 * brut de la requête (capturé par le middleware express.json via `verify`).
 */
export function verifyPaymentSignature(req: Request): boolean {
  const header = req.headers['x-ddm-signature'];
  if (typeof header !== 'string') return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!match) return false;
  const raw = (req as { rawBody?: Buffer }).rawBody;
  if (!raw || raw.length === 0) return false;
  const expected = crypto
    .createHmac('sha256', webhookSecret())
    .update(raw)
    .digest('hex');
  return safeEqual(match[1].toLowerCase(), expected);
}
