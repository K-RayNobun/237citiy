import { Router } from 'express';
import { getDb, migrate } from '../db';
import { apiErrorHandler } from '../http';

/**
 * Routeur API versionnée — Évolution 14.
 * Monté sur /api/v1 dans server.ts. Les endpoints historiques /api/* ne
 * bougent pas : toute nouvelle surface est versionnée dès le premier jour.
 */

export function createApiV1Router(): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    const db = getDb();
    migrate(db);
    const tables = (
      db
        .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'")
        .get() as { n: number }
    ).n;
    res.json({
      status: 'ok',
      api: 'v1',
      db: { engine: 'sqlite', tables },
      time: new Date().toISOString(),
    });
  });

  // Gestion d'erreurs centralisée pour tout /api/v1.
  router.use(apiErrorHandler);
  return router;
}
