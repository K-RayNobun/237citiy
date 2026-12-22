import crypto from 'crypto';

/**
 * Primitives crypto — Évolution 4.
 * Secrets tirés de l'environnement avec valeur de dérivation locale pour
 * le développement (en production : SESSION_SECRET et OTP_SECRET obligatoires).
 */

function secret(name: 'SESSION_SECRET' | 'OTP_SECRET'): string {
  const value = process.env[name]?.trim();
  if (value && value.length >= 16) return value;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `${name} doit être définie (≥ 16 caractères) en production.`
    );
  }
  return `dev-${name.toLowerCase()}-secret-do-not-use-in-prod`;
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/** Hash d'un token de session (liés au secret de l'application). */
export function hashSessionToken(token: string): string {
  return crypto
    .createHmac('sha256', secret('SESSION_SECRET'))
    .update(token)
    .digest('hex');
}

/** Hash d'un code OTP (lié à l'expéditeur, non rejouable si base volée). */
export function hashOtp(phone: string, code: string): string {
  return crypto
    .createHmac('sha256', secret('OTP_SECRET'))
    .update(`${phone}:${code}`)
    .digest('hex');
}

/** Token de session opaque, 256 bits, encodé URL-safe. */
export function newSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/** Code OTP à 6 chiffres, uniformément distribué. */
export function newOtpCode(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

/** Comparaison à temps constant. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}
