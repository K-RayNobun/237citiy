import { Router } from 'express';
import { getDb } from '../db';
import { ApiError, wrap } from '../http';

/**
 * Amélioration 7 — observabilité.
 * Endpoint /api/v1/admin/metrics protégé par rôle `admin` : la table
 * audit_log (déjà remplie par auth/claims/avis) devient enfin lisible.
 *
 * Le premier compte est promu admin manuellement :
 *   UPDATE users SET role = 'admin' WHERE phone = '…';
 */

export function createAdminRouter(): Router {
  const r = Router();

  // Toutes les routes admin exigent le rôle admin.
  r.use((req, _res, next) => {
    if (!req.user) return next(new ApiError(401, 'unauthorized', 'Session requise.'));
    if (req.user.role !== 'admin') {
      return next(
        new ApiError(403, 'forbidden', 'Réservé aux administrateurs.')
      );
    }
    next();
  });

  r.get(
    '/metrics',
    wrap(async (req, res) => {
      const db = getDb();
      const now = new Date();
      const cutoff24h = new Date(now.getTime() - 24 * 3600_000).toISOString();
      const cutoff14d = new Date(now.getTime() - 14 * 24 * 3600_000)
        .toISOString()
        .slice(0, 10);

      // Inscriptions par jour (14 derniers jours).
      const signups = db
        .prepare(
          `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n
           FROM users WHERE deleted_at IS NULL AND created_at >= ?
           GROUP BY day ORDER BY day`
        )
        .all(`${cutoff14d}`) as { day: string; n: number }[];

      // Tunnels de paiement abandonnés (pending_payment > 24 h).
      const stale = db
        .prepare(
          `SELECT id, user_id, osm_id, pack, created_at FROM claims
           WHERE status = 'pending_payment' AND created_at < ?`
        )
        .all(cutoff24h) as {
        id: number;
        user_id: number;
        osm_id: string;
        pack: string;
        created_at: string;
      }[];

      // XP distribués (somme des montants tracés dans audit_log).
      const xpRows = db
        .prepare(
          `SELECT metadata FROM audit_log WHERE action = 'user.xp'`
        )
        .all() as { metadata: string }[];
      let xpDistributed = 0;
      const xpByReason: Record<string, number> = {};
      for (const row of xpRows) {
        try {
          const meta = JSON.parse(row.metadata) as { amount?: number; reason?: string };
          if (typeof meta.amount === 'number') {
            xpDistributed += meta.amount;
            if (meta.reason) {
              xpByReason[meta.reason] = (xpByReason[meta.reason] ?? 0) + meta.amount;
            }
          }
        } catch {
          // metadata corrompue : ignorée
        }
      }

      // Top quartiers adoptés.
      const adoptRows = db
        .prepare(
          `SELECT adopted_districts FROM users WHERE deleted_at IS NULL`
        )
        .all() as { adopted_districts: string }[];
      const districts: Record<string, number> = {};
      for (const row of adoptRows) {
        try {
          for (const d of JSON.parse(row.adopted_districts) as string[]) {
            districts[d] = (districts[d] ?? 0) + 1;
          }
        } catch {
          // ignoré
        }
      }
      const topDistricts = Object.entries(districts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([district, adopters]) => ({ district, adopters }));

      // Volumétrie générale.
      const counters = {
        users: (
          db
            .prepare('SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL')
            .get() as { n: number }
        ).n,
        merchants: (
          db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'merchant'").get() as {
            n: number;
          }
        ).n,
        active_claims: (
          db
            .prepare(
              "SELECT COUNT(*) AS n FROM claims WHERE status IN ('active','suspended')"
            )
            .get() as { n: number }
        ).n,
        reviews: (
          db.prepare('SELECT COUNT(*) AS n FROM reviews').get() as { n: number }
        ).n,
        audit_entries: (
          db.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as { n: number }
        ).n,
      };

      res.json({
        generated_at: now.toISOString(),
        signups_per_day: signups,
        abandoned_payment_tunnels: {
          count: stale.length,
          claims: stale,
        },
        gamification: {
          xp_distributed: xpDistributed,
          xp_by_reason: xpByReason,
        },
        top_districts: topDistricts,
        counters,
      });
    })
  );

  return r;
}
