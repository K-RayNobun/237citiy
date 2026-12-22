import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db';
import { badRequest, unauthorized, wrap } from '../http';
import { awardXp } from '../users';
import { audit } from '../audit';

/**
 * Évolution 4 — lieux favoris (ancre = osm_id de la couche overlay).
 * Premier gain d'XP branché sur le moteur awardXp : +2 par favori.
 */

export const FAVORITE_XP = 2;

const OsmIdSchema = z
  .string()
  .regex(/^[a-z]{1,2}_?\d{1,12}$/i, 'Identifiant de lieu invalide (ex. w123456 ou b_299546526).');

export function createFavoritesRouter(): Router {
  const r = Router();

  // Toutes les routes favoris exigent une session.
  r.use((req, _res, next) => {
    if (!req.user) return next(unauthorized());
    next();
  });

  r.get(
    '/',
    wrap(async (req, res) => {
      const rows = getDb()
        .prepare(
          'SELECT osm_id, created_at FROM favorites WHERE user_id = ? ORDER BY created_at DESC'
        )
        .all(req.user!.id) as { osm_id: string; created_at: string }[];
      res.json({
        favorites: rows.map((row) => ({
          osm_id: row.osm_id,
          created_at: row.created_at,
        })),
      });
    })
  );

  r.put(
    '/:osmId',
    wrap(async (req, res) => {
      const parsed = OsmIdSchema.safeParse(req.params.osmId);
      if (!parsed.success) throw badRequest('Identifiant de lieu invalide.');
      const db = getDb();
      const existing = db
        .prepare('SELECT 1 AS x FROM favorites WHERE user_id = ? AND osm_id = ?')
        .get(req.user!.id, parsed.data);
      if (existing) {
        res.json({ ok: true, already: true });
        return;
      }
      db.prepare(
        'INSERT INTO favorites (user_id, osm_id, created_at) VALUES (?, ?, ?)'
      ).run(req.user!.id, parsed.data, new Date().toISOString());
      awardXp(req.user!.id, FAVORITE_XP, 'favorite.add');
      audit('favorite.add', req.user!.id, { osm_id: parsed.data });
      res.json({ ok: true, already: false, xp_gained: FAVORITE_XP });
    })
  );

  r.delete(
    '/:osmId',
    wrap(async (req, res) => {
      const parsed = OsmIdSchema.safeParse(req.params.osmId);
      if (!parsed.success) throw badRequest('Identifiant de lieu invalide.');
      const info = getDb()
        .prepare('DELETE FROM favorites WHERE user_id = ? AND osm_id = ?')
        .run(req.user!.id, parsed.data);
      if (info.changes > 0) audit('favorite.remove', req.user!.id, {});
      res.json({ ok: true, removed: info.changes > 0 });
    })
  );

  return r;
}
