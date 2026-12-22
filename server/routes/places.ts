import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db';
import { badRequest, unauthorized, wrap } from '../http';
import { rateLimit } from '../rateLimit';
import { audit } from '../audit';
import { awardXp } from '../users';

/**
 * Évolution 6 — Avis, notes et photos.
 * Note globale 1..5 + détail par aspect (accueil, qualité, prix, rapidité).
 * Un avis par utilisateur et par lieu ; +10 XP à la publication.
 * La synthèse « points forts / faibles » (Gemini) arrive en passe suivante ;
 * P2 livre les agrégats par aspect.
 */

export const REVIEW_XP = 10;

const ASPECTS = ['accueil', 'qualite', 'prix', 'rapidite'] as const;
type Aspect = (typeof ASPECTS)[number];

const CreateReviewSchema = z.object({
  rating_overall: z.number().int().min(1).max(5),
  rating_detail: z
    .record(z.string(), z.number().int().min(1).max(5))
    .optional()
    .default({}),
  comment: z.string().trim().max(600).optional().default(''),
});

interface ReviewRow {
  id: number;
  osm_id: string;
  user_id: number;
  rating_overall: number;
  rating_detail: string;
  comment: string | null;
  created_at: string;
  /** Amélioration 2 — pondération de la note affichée par la réputation. */
  reputation: number | null;
}

/**
 * Amélioration 2 — poids d'un avis selon la réputation de son auteur :
 * un contributeur régulier (réputation élevée) pèse jusqu'à 3× plus qu'un
 * compte fraîchement créé. La réputation est gagnée en publiant des avis
 * constructifs (+1 par lieu noté pour la première fois).
 */
function reviewWeight(reputation: number | null): number {
  return 1 + Math.min(reputation ?? 0, 20) / 10;
}

function summarize(rows: ReviewRow[]) {
  if (rows.length === 0) {
    return {
      count: 0,
      average: null,
      weighted_average: null,
      aspects: {},
      distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    };
  }
  const sum = rows.reduce((acc, r) => acc + r.rating_overall, 0);
  let weightedSum = 0;
  let weightTotal = 0;
  for (const r of rows) {
    const w = reviewWeight(r.reputation);
    weightedSum += r.rating_overall * w;
    weightTotal += w;
  }
  const distribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const r of rows) distribution[r.rating_overall] += 1;

  const aspects: Record<string, { average: number; count: number }> = {};
  for (const aspect of ASPECTS) {
    const values: number[] = [];
    for (const r of rows) {
      const detail = JSON.parse(r.rating_detail) as Record<string, number>;
      if (typeof detail[aspect] === 'number') values.push(detail[aspect]);
    }
    if (values.length > 0) {
      aspects[aspect] = {
        average: Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10,
        count: values.length,
      };
    }
  }
  return {
    count: rows.length,
    average: Math.round((sum / rows.length) * 10) / 10,
    weighted_average: Math.round((weightedSum / weightTotal) * 10) / 10,
    aspects,
    distribution,
  };
}

function maskAuthor(user: { display_name: string | null; id: number } | undefined, row: ReviewRow) {
  if (!user) return { author: 'Citoyen', level: 1 };
  const name = user.display_name ?? `Citoyen #${row.user_id}`;
  return { author: name, level: null };
}

export function createPlacesRouter(): Router {
  const r = Router();

  r.get(
    '/:osmId/reviews',
    wrap(async (req, res) => {
      const osmId = String(req.params.osmId);
      if (!/^[a-z]{1,2}_?\d{1,12}$/i.test(osmId)) throw badRequest('Identifiant de lieu invalide.');
      const db = getDb();
      const rows = db
        .prepare(
          `SELECT r.id, r.osm_id, r.user_id, r.rating_overall, r.rating_detail, r.comment, r.created_at,
                  u.display_name, u.level, u.reputation
           FROM reviews r LEFT JOIN users u ON u.id = r.user_id AND u.deleted_at IS NULL
           WHERE r.osm_id = ? ORDER BY r.created_at DESC`
        )
        .all(osmId) as (ReviewRow & { display_name: string | null; level: number | null })[];
      res.json({
        reviews: rows.map((row) => ({
          id: row.id,
          rating_overall: row.rating_overall,
          rating_detail: JSON.parse(row.rating_detail) as Record<string, number>,
          comment: row.comment,
          created_at: row.created_at,
          mine: req.user ? row.user_id === req.user.id : false,
          author: row.display_name ?? `Citoyen #${row.user_id}`,
          author_level: row.level ?? 1,
        })),
        summary: summarize(rows),
      });
    })
  );

  r.post(
    '/:osmId/reviews',
    wrap(async (req, res) => {
      if (!req.user) throw unauthorized();
      rateLimit(req, 'reviews-create', { windowSec: 3600, max: 30 });
      const osmId = String(req.params.osmId);
      if (!/^[a-z]{1,2}_?\d{1,12}$/i.test(osmId)) throw badRequest('Identifiant de lieu invalide.');
      const parsed = CreateReviewSchema.safeParse(req.body);
      if (!parsed.success) throw badRequest('Avis invalide (note 1 à 5 requise).');

      // Filtre le détail aux aspects connus.
      const detail: Record<string, number> = {};
      for (const aspect of ASPECTS) {
        const v = parsed.data.rating_detail?.[aspect];
        if (typeof v === 'number') detail[aspect] = v;
      }

      const db = getDb();
      const existing = db
        .prepare('SELECT id FROM reviews WHERE osm_id = ? AND user_id = ?')
        .get(osmId, req.user.id);
      if (existing) {
        // Mise à jour de son propre avis (pas de double XP).
        db.prepare(
          `UPDATE reviews SET rating_overall = ?, rating_detail = ?, comment = ?, created_at = ?
           WHERE id = ?`
        ).run(
          parsed.data.rating_overall,
          JSON.stringify(detail),
          parsed.data.comment,
          new Date().toISOString(),
          (existing as { id: number }).id
        );
        audit('review.updated', req.user.id, { osm_id: osmId });
        res.json({ ok: true, updated: true });
        return;
      }

      db.prepare(
        `INSERT INTO reviews (osm_id, user_id, rating_overall, rating_detail, comment, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        osmId,
        req.user.id,
        parsed.data.rating_overall,
        JSON.stringify(detail),
        parsed.data.comment,
        new Date().toISOString()
      );
      awardXp(req.user.id, REVIEW_XP, 'review.published');
      // Amélioration 2 — la réputation devient vivante : +1 par lieu noté
      // pour la première fois (les mises à jour n'en redonnent pas), ce qui
      // alimente la pondération de la moyenne affichée.
      db.prepare('UPDATE users SET reputation = reputation + 1 WHERE id = ?').run(
        req.user.id
      );
      audit('review.published', req.user.id, { osm_id: osmId });
      res.status(201).json({ ok: true, updated: false, xp_gained: REVIEW_XP });
    })
  );

  return r;
}
