import { Router } from 'express';
import { getDb, migrate } from '../db';
import { apiErrorHandler } from '../http';
import { attachUser } from '../sessions';
import { createAuthOtpRouter } from './auth';
import { createMeRouter } from './me';
import { createFavoritesRouter } from './favorites';
import { createClaimsRouter } from './claims';
import { createPlacesRouter } from './places';
import { createMerchantRouter } from './merchant';
import { createAdminRouter } from './admin';

/**
 * Routeur API versionnée — Évolution 14.
 * Monté sur /api/v1 dans server.ts. Les endpoints historiques /api/* ne
 * bougent pas : toute nouvelle surface est versionnée dès le premier jour.
 */

export function createApiV1Router(): Router {
  const router = Router();

  // Cookie de session résolu sur chaque requête v1 (req.user si valide).
  router.use(attachUser);

  // Cookie Secure si l'app est servie en HTTPS (APP_URL https ou flag).
  // Correctif revue : précédence — les deux conditions sont combinées
  // (l'ancien `??` court-circuitait FORCE_SECURE_COOKIE quand APP_URL était défini).
  const isSecure =
    process.env.APP_URL?.startsWith('https://') === true ||
    process.env.FORCE_SECURE_COOKIE === '1';

  router.get('/health', (_req, res) => {
    const db = getDb();
    migrate(db);
    // Amélioration 7 — sonde active : une écriture + lecture + suppression
    // réelles prouvent que la base accepte des transactions, pas seulement
    // qu'elle contient des tables.
    let writeOk = false;
    try {
      db.exec(
        'CREATE TABLE IF NOT EXISTS _health_probe (id INTEGER PRIMARY KEY, at TEXT NOT NULL)'
      );
      const probe = db.prepare('INSERT INTO _health_probe (at) VALUES (?)');
      probe.run(new Date().toISOString());
      const read = db
        .prepare('SELECT COUNT(*) AS n FROM _health_probe')
        .get() as { n: number };
      db.prepare('DELETE FROM _health_probe').run();
      writeOk = read.n >= 1;
    } catch {
      writeOk = false;
    }
    const tables = (
      db
        .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'")
        .get() as { n: number }
    ).n;
    res.json({
      status: writeOk ? 'ok' : 'degraded',
      api: 'v1',
      db: { engine: 'sqlite', tables, write_probe: writeOk ? 'pass' : 'fail' },
      time: new Date().toISOString(),
    });
  });

  // Évolution 4 — authentification OTP + sessions.
  router.use('/auth', createAuthOtpRouter(Boolean(isSecure)));

  // Évolution 4 — profil, export, suppression.
  router.use('/me', createMeRouter());
  router.use('/me/favorites', createFavoritesRouter());

  // Évolution 8 — tunnel de revendication + Mobile Money (sandbox).
  router.use('/claims', createClaimsRouter());
  // Évolution 6 — avis et notes par lieu.
  router.use('/places', createPlacesRouter());
  // Évolution 9 — tableau de bord marchand.
  router.use('/merchant', createMerchantRouter());
  // Amélioration 7 — métriques d'exploitation (rôle admin).
  router.use('/admin', createAdminRouter());

  // Gestion d'erreurs centralisée pour tout /api/v1.
  router.use(apiErrorHandler);
  return router;
}
