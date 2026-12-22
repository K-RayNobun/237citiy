import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db';
import { ApiError, badRequest, wrap } from '../http';
import { rateLimit } from '../rateLimit';
import { hashOtp, newOtpCode, safeEqual } from '../crypto';
import { getSmsSender, otpDevEchoAllowed } from '../sms';
import { audit, maskPhone } from '../audit';
import {
  clearedSessionCookie,
  createSession,
  readSessionToken,
  revokeSession,
  sessionCookie,
} from '../sessions';
import { publicUser, upsertUserByPhone } from '../users';

/**
 * Évolution 4 — OTP par téléphone.
 * Inscription = connexion : pas de mot de passe, un numéro suffit.
 */

export const OTP_TTL_SEC = 5 * 60;
export const OTP_RESEND_SEC = 60;
export const OTP_MAX_ATTEMPTS = 3;

/** Normalise un numéro camerounais en E.164 (+2376XXXXXXXX). */
export function normalizePhone(input: string): string {
  const digits = input.replace(/[^\d+]/g, '');
  let local: string;
  if (digits.startsWith('+237')) local = digits.slice(4);
  else if (digits.startsWith('237')) local = digits.slice(3);
  else if (digits.startsWith('+')) local = ''; // autre pays: refusé en P1
  else local = digits;
  // Cameroun : 9 chiffres commençant par 6 (mobile) — cible du produit.
  if (!/^6\d{8}$/.test(local)) {
    throw badRequest(
      'Numéro invalide. Format attendu : 6XX XX XX XX (mobile camerounais).',
      'invalid_phone'
    );
  }
  return `+237${local}`;
}

const RequestSchema = z.object({
  phone: z.string().min(6).max(24),
});

interface OtpRow {
  id: number;
  code_hash: string;
  attempts: number;
  expires_at: string;
  consumed_at: string | null;
}

/** Dernier OTP non consommé d'un numéro. */
function latestOtp(phone: string): OtpRow | undefined {
  return getDb()
    .prepare(
      `SELECT id, code_hash, attempts, expires_at, consumed_at
       FROM otp_codes WHERE phone = ? AND consumed_at IS NULL
       ORDER BY id DESC LIMIT 1`
    )
    .get(phone) as OtpRow | undefined;
}

export function createAuthOtpRouter(isSecure: boolean): Router {
  const r = Router();

  r.post(
    '/otp/request',
    wrap(async (req, res) => {
      // Double barrière : par IP (abus) et par numéro (spam renvoi).
      rateLimit(req, 'otp-request-ip', { windowSec: 3600, max: 5 });
      const parsed = RequestSchema.safeParse(req.body);
      if (!parsed.success) throw badRequest('Corps de requête invalide.');
      const phone = normalizePhone(parsed.data.phone);
      rateLimit(req, `otp-request-phone:${phone}`, { windowSec: 600, max: 3 });

      const existing = latestOtp(phone);
      const now = Date.now();
      if (existing) {
        const ageSec = (now - new Date(existing.expires_at).getTime() + OTP_TTL_SEC * 1000) / 1000;
        if (ageSec < OTP_RESEND_SEC) {
          throw new ApiError(
            429,
            'rate_limited',
            `Un code a déjà été envoyé. Renvoi possible dans ${Math.ceil(OTP_RESEND_SEC - ageSec)} s.`
          );
        }
      }

      const code = newOtpCode();
      const expiresAt = new Date(now + OTP_TTL_SEC * 1000).toISOString();
      getDb()
        .prepare(
          `INSERT INTO otp_codes (phone, code_hash, attempts, created_at, expires_at)
           VALUES (?, ?, 0, ?, ?)`
        )
        .run(phone, hashOtp(phone, code), new Date(now).toISOString(), expiresAt);

      const sender = getSmsSender();
      const smsRef = await sender.send(
        phone,
        `Douala Diorama Maps — votre code est ${code}. Valable ${OTP_TTL_SEC / 60} min.`
      );
      audit('auth.otp_request', null, { phone: maskPhone(phone), sms_ref: smsRef });

      res.json({
        phone_masked: maskPhone(phone),
        expires_in: OTP_TTL_SEC,
        resend_after: OTP_RESEND_SEC,
        ...(otpDevEchoAllowed() ? { dev_code: code } : {}),
      });
    })
  );

  const VerifySchema = z.object({
    phone: z.string().min(6).max(24),
    code: z.string().regex(/^\d{6}$/, 'Code à 6 chiffres requis.'),
  });

  r.post(
    '/otp/verify',
    wrap(async (req, res) => {
      const parsed = VerifySchema.safeParse(req.body);
      if (!parsed.success) throw badRequest('Corps de requête invalide.');
      const phone = normalizePhone(parsed.data.phone);
      rateLimit(req, `otp-verify:${phone}`, { windowSec: 900, max: 10 });

      const row = latestOtp(phone);
      if (!row) {
        throw new ApiError(404, 'no_code', 'Aucun code en attente pour ce numéro.');
      }
      if (new Date(row.expires_at).getTime() < Date.now()) {
        throw new ApiError(410, 'expired', 'Code expiré — demandez-en un nouveau.');
      }
      if (row.attempts >= OTP_MAX_ATTEMPTS) {
        throw new ApiError(
          410,
          'locked',
          'Trop d’essais — demandez un nouveau code.'
        );
      }

      if (!safeEqual(row.code_hash, hashOtp(phone, parsed.data.code))) {
        const attempts = row.attempts + 1;
        getDb().prepare('UPDATE otp_codes SET attempts = ? WHERE id = ?').run(
          attempts,
          row.id
        );
        throw new ApiError(
          401,
          'bad_code',
          `Code incorrect. ${OTP_MAX_ATTEMPTS - attempts} essai(s) restant(s).`
        );
      }

      getDb()
        .prepare('UPDATE otp_codes SET consumed_at = ? WHERE id = ?')
        .run(new Date().toISOString(), row.id);

      // Upsert utilisateur + émission de session (Évolution 4).
      const { user, isNew } = upsertUserByPhone(phone);
      const { token } = createSession(user.id);
      audit('auth.login', user.id, { phone: maskPhone(phone), new: isNew });
      res.setHeader('Set-Cookie', sessionCookie(token, isSecure));
      res.json({ user: publicUser(user), new_account: isNew });
    })
  );

  r.post(
    '/logout',
    wrap(async (req, res) => {
      const token = readSessionToken(req);
      if (token) {
        revokeSession(token);
        audit('auth.logout', null, {});
      }
      res.setHeader('Set-Cookie', clearedSessionCookie());
      res.json({ ok: true });
    })
  );

  return r;
}
