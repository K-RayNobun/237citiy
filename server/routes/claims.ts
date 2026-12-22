import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db';
import { ApiError, badRequest, unauthorized, wrap } from '../http';
import { rateLimit } from '../rateLimit';
import { audit } from '../audit';
import { awardXp } from '../users';
import { verifyPaymentSignature } from '../security';
import type { SessionUser } from '../sessions';

/**
 * Évolution 8 — Tunnel de revendication avec Mobile Money.
 *
 * Machine à états :
 *   pending_payment → (paiement confirmé) → active
 *   pending_payment → (abandon)           → cancelled
 *   active           → (impayé > 7 j)     → suspended → active / cancelled
 *
 * P2 livre le paiement en mode « agrégateur simulé » (référence MOMO-xxxx,
 * confirmation immédiate par endpoint dédié) : le jour où Campay/MTN MoMo
 * est branché, seul le transport du webhook change, la machine à états reste.
 */

export const CLAIM_PACKS = {
  trial: { label: 'Essai', monthlyXaf: 0, durationDays: 30, features: ['Vitrine couleur 1 mois', 'Fiche horaires'] },
  standard: { label: 'Standard', monthlyXaf: 5000, durationDays: 30, features: ['Vitrine couleur', 'Fiche complète', 'Promotions'] },
  premium: { label: 'Premium', monthlyXaf: 15000, durationDays: 30, features: ['Tout Standard', 'Vitrine 3D enrichie', 'Quêtes marchandes', 'Statistiques avancées'] },
} as const;

export type ClaimPack = keyof typeof CLAIM_PACKS;

export const CLAIM_XP = 25;

interface ClaimRow {
  id: number;
  user_id: number;
  osm_id: string;
  pack: string;
  status: string;
  monthly_xaf: number | null;
  payment_ref: string | null;
  created_at: string;
  updated_at: string;
}

function requireUser(req: { user?: SessionUser }): SessionUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

const CreateSchema = z.object({
  osm_id: z.string().regex(/^[a-z]{1,2}_?\d{1,12}$/i),
  pack: z.enum(['trial', 'standard', 'premium']),
  business_name: z.string().trim().min(2).max(60),
  contact_name: z.string().trim().min(2).max(60),
  phone: z.string().trim().min(6).max(24),
});

function paymentRef(): string {
  const rnd = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `MOMO-${rnd}`;
}

export function createClaimsRouter(): Router {
  const r = Router();

  // Catalogue public de packs (avant le garde de session).
  r.get(
    '/packs',
    (_req, res) => {
      res.json({ packs: CLAIM_PACKS });
    }
  );

  /** Webhook agrégateur signé HMAC — amélioration 5.
   *
   * POST /api/v1/claims/webhooks/payments
   * En-têtes : x-ddm-signature: sha256=<hmac du corps brut>
   * Corps : { "ref": "MOMO-XXXXXX", "status": "success" | "failed" }
   *
   * Idempotent : un webhook rejoué sur une revendication déjà traitée
   * renvoie 200 { idempotent: true } sans effet de bord.
   */
  r.post(
    '/webhooks/payments',
    wrap(async (req, res) => {
      rateLimit(req, 'webhook-payments', { windowSec: 60, max: 60 });
      if (!verifyPaymentSignature(req)) {
        throw new ApiError(
          401,
          'invalid_signature',
          'Signature de webhook invalide ou absente.'
        );
      }
      const parsed = z
        .object({
          ref: z.string().regex(/^MOMO-[A-Z0-9]{4,12}$/),
          status: z.enum(['success', 'failed']),
        })
        .safeParse(req.body);
      if (!parsed.success) throw badRequest('Corps de webhook invalide.');
      const { ref, status } = parsed.data;

      const db = getDb();
      const claim = db
        .prepare('SELECT * FROM claims WHERE payment_ref = ?')
        .get(ref) as ClaimRow | undefined;

      // Idempotence : webhook rejoué sur une revendication déjà traitée.
      if (!claim || claim.status !== 'pending_payment') {
        if (claim) {
          res.json({ ok: true, idempotent: true, claim_status: claim.status });
          return;
        }
        throw new ApiError(404, 'not_found', `Référence ${ref} inconnue.`);
      }

      const now = new Date().toISOString();
      if (status === 'failed') {
        db.prepare(`UPDATE claims SET status = 'cancelled', updated_at = ? WHERE id = ?`).run(
          now,
          claim.id
        );
        audit('claim.webhook_failed', claim.user_id, { osm_id: claim.osm_id, ref });
        res.json({ ok: true, cancelled: true });
        return;
      }

      db.prepare(`UPDATE claims SET status = 'active', updated_at = ? WHERE id = ?`).run(
        now,
        claim.id
      );
      const wasCitizen =
        (
          db.prepare('SELECT role FROM users WHERE id = ?').get(claim.user_id) as
            | { role: string }
            | undefined
        )?.role === 'citizen';
      if (wasCitizen) {
        db.prepare(`UPDATE users SET role = 'merchant' WHERE id = ?`).run(claim.user_id);
      }
      awardXp(claim.user_id, CLAIM_XP, 'claim.active');
      audit('claim.webhook_confirmed', claim.user_id, {
        osm_id: claim.osm_id,
        amount: claim.monthly_xaf,
        ref,
        promoted_merchant: wasCitizen,
      });
      res.json({ ok: true, claim_status: 'active', promoted_to_merchant: wasCitizen });
    })
  );


  // Toutes les autres routes réclamation exigent une session.
  r.use((req, _res, next) => {
    if (!req.user) return next(unauthorized());
    next();
  });

  r.get(
    '/mine',
    wrap(async (req, res) => {
      const rows = getDb()
        .prepare(
          `SELECT id, osm_id, pack, status, monthly_xaf, payment_ref, created_at, updated_at
           FROM claims WHERE user_id = ? ORDER BY created_at DESC`
        )
        .all(req.user!.id);
      res.json({ claims: rows });
    })
  );

  r.post(
    '/',
    wrap(async (req, res) => {
      rateLimit(req, 'claims-create', { windowSec: 3600, max: 20 });
      const parsed = CreateSchema.safeParse(req.body);
      if (!parsed.success) throw badRequest('Champs de revendication invalides.');
      const { osm_id, pack, business_name, contact_name, phone } = parsed.data;

      const db = getDb();
      const existing = db
        .prepare(
          `SELECT id, status FROM claims WHERE osm_id = ? AND status IN ('pending_payment','active','suspended')`
        )
        .get(osm_id) as { id: number; status: string } | undefined;
      if (existing) {
        throw new ApiError(
          409,
          'already_claimed',
          'Ce bâtiment est déjà revendiqué ou en cours de revendication.'
        );
      }

      const now = new Date().toISOString();
      const price = CLAIM_PACKS[pack as ClaimPack].monthlyXaf;
      const ref = price > 0 ? paymentRef() : null;
      const info = db
        .prepare(
          `INSERT INTO claims (user_id, osm_id, pack, status, monthly_xaf, payment_ref, created_at, updated_at)
           VALUES (?, ?, ?, 'pending_payment', ?, ?, ?, ?)`
        )
        .run(req.user!.id, osm_id, pack, price, ref, now, now);

      audit('claim.created', req.user!.id, { osm_id, pack, price });
      res.status(201).json({
        claim: {
          id: Number(info.lastInsertRowid),
          osm_id,
          pack,
          status: 'pending_payment',
          monthly_xaf: price,
          payment_ref: ref,
          created_at: now,
          updated_at: now,
        },
        next_step: price === 0 ? 'activate_trial' : 'pay',
        // Mode agrégateur simulé : référence affichée au marchand pour payer.
        payment: price > 0 ? { provider: 'mobile-money-sandbox', ref, amount_xaf: price } : null,
        business: { business_name, contact_name, phone },
      });
    })
  );

  /** Confirmation de paiement.
   *
   * Amélioration 5 — en production (PAYMENT_SANDBOX=false), cette route
   * utilisateur est désactivée : seule le webhook signé
   * POST /api/v1/claims/webhooks/payments peut activer une vitrine. En
   * sandbox (défaut, dev/tests), le marchand confirme lui-même sa
   * référence MOMO simulée.
   */
  r.post(
    '/:id/confirm-payment',
    wrap(async (req, res) => {
      if (process.env.PAYMENT_SANDBOX === 'false') {
        throw new ApiError(
          403,
          'sandbox_disabled',
          'Confirmation directe désactivée : le paiement est confirmé par le webhook de l’agrégateur.'
        );
      }
      const db = getDb();
      const claim = db
        .prepare('SELECT * FROM claims WHERE id = ? AND user_id = ?')
        .get(Number(req.params.id), req.user!.id) as ClaimRow | undefined;
      if (!claim) throw new ApiError(404, 'not_found', 'Revendication introuvable.');
      if (claim.status !== 'pending_payment') {
        throw new ApiError(409, 'bad_state', `Revendication déjà dans l'état ${claim.status}.`);
      }
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE claims SET status = 'active', updated_at = ? WHERE id = ?`
      ).run(now, claim.id);

      // Premier bâtiment actif → le citoyen devient marchand (év. 4).
      const wasCitizen = req.user!.role === 'citizen';
      if (wasCitizen) {
        db.prepare(`UPDATE users SET role = 'merchant' WHERE id = ?`).run(req.user!.id);
      }
      awardXp(req.user!.id, CLAIM_XP, 'claim.active');

      audit('claim.payment_confirmed', req.user!.id, {
        osm_id: claim.osm_id,
        amount: claim.monthly_xaf,
        promoted_merchant: wasCitizen,
      });
      res.json({
        claim: { ...claim, status: 'active', updated_at: now },
        promoted_to_merchant: wasCitizen,
      });
    })
  );

  r.post(
    '/:id/cancel',
    wrap(async (req, res) => {
      const db = getDb();
      const info = db
        .prepare(
          `UPDATE claims SET status = 'cancelled', updated_at = ?
           WHERE id = ? AND user_id = ? AND status = 'pending_payment'`
        )
        .run(new Date().toISOString(), Number(req.params.id), req.user!.id);
      if (info.changes === 0) {
        throw new ApiError(409, 'bad_state', 'Aucune revendication annulable.');
      }
      audit('claim.cancelled', req.user!.id, { claim_id: Number(req.params.id) });
      res.json({ ok: true });
    })
  );

  return r;
}
