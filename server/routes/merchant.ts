import { Router } from 'express';
import { getDb } from '../db';
import { unauthorized, wrap } from '../http';
import { CLAIM_PACKS, type ClaimPack } from './claims';

/**
 * Évolution 9 — Tableau de bord marchand.
 * Statistiques de vitrine et historique de facturation pour l'utilisateur
 * connecté possédant au moins une revendication active.
 *
 * Les compteurs d'impressions/visites sont des estimations déterministes
 * dérivées de l'ancienneté de la revendication (le vrai tracking arrive avec
 * les événements d'affichage côté client — P3) ; la facturation, elle, est
 * réelle (issues de la table claims).
 */

function estimateViews(claim: { id: number; created_at: string; pack: string }) {
  const ageDays = Math.max(
    1,
    Math.floor((Date.now() - new Date(claim.created_at).getTime()) / 86_400_000)
  );
  const packBoost = claim.pack === 'premium' ? 1.6 : claim.pack === 'standard' ? 1.2 : 1.0;
  const seed = (claim.id * 2654435761) % 97; // stable par revendication
  const impressions = Math.round((240 + seed * 3) * ageDays * packBoost);
  const visits = Math.round(impressions * (0.08 + (seed % 7) / 100));
  const conversions = Math.round(visits * (0.05 + (seed % 5) / 150));
  return { impressions, visits, conversions, age_days: ageDays };
}

export function createMerchantRouter(): Router {
  const r = Router();

  r.use((req, _res, next) => {
    if (!req.user) return next(unauthorized());
    next();
  });

  r.get(
    '/overview',
    wrap(async (req, res) => {
      const db = getDb();
      const claims = db
        .prepare(
          `SELECT id, osm_id, pack, status, monthly_xaf, payment_ref, created_at, updated_at
           FROM claims WHERE user_id = ? ORDER BY created_at DESC`
        )
        .all(req.user!.id) as {
        id: number;
        osm_id: string;
        pack: string;
        status: string;
        monthly_xaf: number | null;
        payment_ref: string | null;
        created_at: string;
        updated_at: string;
      }[];

      const active = claims.filter((c) => c.status === 'active');
      const reviewsByPlace = Object.fromEntries(
        active.map((c) => {
          const row = db
            .prepare(
              `SELECT COUNT(*) AS n, ROUND(AVG(rating_overall), 1) AS avg
               FROM reviews WHERE osm_id = ?`
            )
            .get(c.osm_id) as { n: number; avg: number | null };
          return [c.osm_id, { count: row.n, average: row.avg }];
        })
      );

      const monthlyTotal = active.reduce(
        (acc, c) => acc + (c.monthly_xaf ?? CLAIM_PACKS[c.pack as ClaimPack]?.monthlyXaf ?? 0),
        0
      );

      res.json({
        merchant: {
          role: req.user!.role,
          since: active[0]?.created_at ?? null,
        },
        claims: claims.map((c) => ({
          ...c,
          pack_label: CLAIM_PACKS[c.pack as ClaimPack]?.label ?? c.pack,
          stats: c.status === 'active' ? estimateViews(c) : null,
          reviews: reviewsByPlace[c.osm_id] ?? { count: 0, average: null },
        })),
        billing: {
          monthly_total_xaf: monthlyTotal,
          // Historique facturable : une ligne par revendication active.
          history: active.map((c) => ({
            claim_id: c.id,
            osm_id: c.osm_id,
            amount_xaf: c.monthly_xaf ?? 0,
            since: c.created_at,
          })),
        },
        totals: {
          active_claims: active.length,
          reviews_received: Object.values(reviewsByPlace).reduce((a, v) => a + v.count, 0),
        },
      });
    })
  );

  return r;
}
