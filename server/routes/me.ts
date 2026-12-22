import { Router } from 'express';
import { getDb } from '../db';
import { badRequest, unauthorized, wrap } from '../http';
import { audit } from '../audit';
import { publicUser } from '../users';
import { revokeAllUserSessions, type SessionUser } from '../sessions';

/**
 * Évolution 4 — profil citoyen, export et suppression (RGPD).
 */

function requireUser(req: { user?: SessionUser }): SessionUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

export function createMeRouter(): Router {
  const r = Router();

  r.get(
    '/',
    wrap(async (req, res) => {
      const user = requireUser(req);
      res.json({ user: publicUser(user) });
    })
  );

  r.put(
    '/',
    wrap(async (req, res) => {
      const user = requireUser(req);
      const displayName =
        typeof req.body?.display_name === 'string'
          ? req.body.display_name.trim().slice(0, 40)
          : null;
      if (displayName !== null && displayName.length < 2) {
        throw badRequest('Nom d’affichage trop court (2 caractères minimum).');
      }
      const adopted = Array.isArray(req.body?.adopted_districts)
        ? (req.body.adopted_districts as unknown[])
            .filter((d): d is string => typeof d === 'string')
            .filter((d) => ['akwa', 'bonanjo', 'bonapriso'].includes(d))
            .slice(0, 3)
        : null;
      const db = getDb();
      if (displayName !== null) {
        db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(
          displayName,
          user.id
        );
      }
      if (adopted !== null) {
        db.prepare('UPDATE users SET adopted_districts = ? WHERE id = ?').run(
          JSON.stringify(adopted),
          user.id
        );
      }
      audit('user.profile_update', user.id, { display_name: displayName !== null, adopted });
      const fresh = db
        .prepare(
          `SELECT id, phone, role, display_name, level, xp, reputation,
                  adopted_districts, badges, created_at
           FROM users WHERE id = ?`
        )
        .get(user.id) as SessionUser;
      res.json({ user: publicUser(fresh) });
    })
  );

  r.get(
    '/export',
    wrap(async (req, res) => {
      const user = requireUser(req);
      const db = getDb();
      const favorites = db
        .prepare('SELECT osm_id, created_at FROM favorites WHERE user_id = ?')
        .all(user.id);
      const claims = db
        .prepare(
          'SELECT osm_id, pack, status, monthly_xaf, created_at FROM claims WHERE user_id = ?'
        )
        .all(user.id);
      const reviews = db
        .prepare(
          'SELECT osm_id, rating_overall, rating_detail, comment, created_at FROM reviews WHERE user_id = ?'
        )
        .all(user.id);
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="ddm-donnees-personnelles.json"'
      );
      res.json({
        exported_at: new Date().toISOString(),
        profile: publicUser(user),
        favorites,
        claims,
        reviews,
      });
    })
  );

  r.delete(
    '/',
    wrap(async (req, res) => {
      const user = requireUser(req);
      const db = getDb();
      const now = new Date().toISOString();
      // Purge des données personnelles + soft delete : l'historique (avis,
      // revendications) reste cohérent mais anonymisé côté jointures.
      db.prepare(
        `UPDATE users SET deleted_at = ?, phone = ?, display_name = NULL,
                          badges = '[]', adopted_districts = '[]'
         WHERE id = ?`
      ).run(now, `deleted-${user.id}@deleted`, user.id);
      db.prepare('DELETE FROM favorites WHERE user_id = ?').run(user.id);
      revokeAllUserSessions(user.id);
      audit('user.deleted', user.id, {});
      res.json({ ok: true, deleted_at: now });
    })
  );

  return r;
}
