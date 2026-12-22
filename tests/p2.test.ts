import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';

/**
 * Tests d'intégration P2 — revendications (év. 8), avis (év. 6),
 * tableau de bord marchand (év. 9). Base SQLite temporaire.
 */

process.env.NODE_ENV = process.env.NODE_ENV ?? 'test';
process.env.SMS_PROVIDER = 'mock';
process.env.SESSION_SECRET = 'test-session-secret-0123456789';
process.env.OTP_SECRET = 'test-otp-secret-0123456789abcdef';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ddm-p2-'));
process.env.DATABASE_URL = `file:${path.join(tmpDir, 'test.db')}`;

const { createApiV1Router } = await import('../server/routes/v1');
const { getDb, migrate, closeDb } = await import('../server/db');

const app = express();
let httpServer: http.Server;
let baseUrl: string;

before(async () => {
  migrate(getDb());
  // Amélioration 5 — le rate limiter lit désormais req.ip (résolu via
  // trust proxy) : on honore X-Forwarded-For dans l'app de test pour
  // garder la simulation d'IP distinctes entre scénarios.
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/v1', createApiV1Router());
  await new Promise<void>((resolve) => {
    httpServer = http.createServer(app);
    httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(httpServer.address() as { port: number }).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function request(
  method: string,
  url: string,
  body?: unknown,
  cookie?: string,
  ip?: string
): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
      ...(ip ? { 'X-Forwarded-For': ip } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

async function freshSession(phone: string, ip: string): Promise<string> {
  const req = await request('POST', '/api/v1/auth/otp/request', { phone }, undefined, ip);
  const { headers } = await fetch(`${baseUrl}/api/v1/auth/otp/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, code: req.json.dev_code }),
  });
  const setCookie = headers.get('set-cookie')!;
  return setCookie.split(';')[0];
}

const OSIM = 'w48292735';

// Session du futur marchand, créée une fois puis réutilisée (le re-login du
// même numéro < 60 s est bloqué par la règle de renvoi — comportement voulu).
let merchantCookie = '';

describe('Tunnel de revendication (évolution 8)', () => {
  it('exige une session', async () => {
    const { status } = await request('POST', '/api/v1/claims', {
      osm_id: OSIM,
      pack: 'standard',
      business_name: 'Boutique Test',
      contact_name: 'Marie',
      phone: '690112233',
    });
    assert.equal(status, 401);
  });

  it('publie les packs', async () => {
    const { status, json } = await request('GET', '/api/v1/claims/packs');
    assert.equal(status, 200);
    assert.equal(json.packs.premium.monthlyXaf, 15000);
  });

  it('crée une revendication pending_payment avec référence MOMO', async () => {
    merchantCookie = await freshSession('692112233', '10.3.0.1');
    const { status, json } = await request(
      'POST',
      '/api/v1/claims',
      {
        osm_id: OSIM,
        pack: 'standard',
        business_name: 'Chez Njo',
        contact_name: 'Njo',
        phone: '692112233',
      },
      merchantCookie
    );
    assert.equal(status, 201);
    assert.equal(json.claim.status, 'pending_payment');
    assert.match(json.payment.ref, /^MOMO-/);
    assert.equal(json.payment.amount_xaf, 5000);
  });

  it('refuse un bâtiment déjà réservé (409)', async () => {
    const cookie = await freshSession('692112244', '10.3.0.2');
    const { status, json } = await request(
      'POST',
      '/api/v1/claims',
      {
        osm_id: OSIM,
        pack: 'trial',
        business_name: 'Concurrent',
        contact_name: 'Paul',
        phone: '692112244',
      },
      cookie
    );
    assert.equal(status, 409);
    assert.equal(json.code, 'already_claimed');
  });

  it('confirme le paiement: active + promotion marchand + XP', async () => {
    const cookie = merchantCookie;
    const mine = await request('GET', '/api/v1/claims/mine', undefined, cookie);
    const claimId = mine.json.claims[0].id;
    const { status, json } = await request(
      'POST',
      `/api/v1/claims/${claimId}/confirm-payment`,
      undefined,
      cookie
    );
    assert.equal(status, 200);
    assert.equal(json.claim.status, 'active');
    assert.equal(json.promoted_to_merchant, true);
    const me = await request('GET', '/api/v1/me', undefined, cookie);
    assert.equal(me.json.user.role, 'merchant');
    assert.equal(me.json.user.xp, 25);
  });
});

describe('Avis et notes (évolution 6)', () => {
  it('publie, met à jour (sans double avis) et agrège', async () => {
    const c1 = await freshSession('693112233', '10.4.0.1');
    const c2 = await freshSession('693112244', '10.4.0.2');
    const place = 'w999000111';

    const p1 = await request(
      'POST',
      `/api/v1/places/${place}/reviews`,
      { rating_overall: 4, rating_detail: { accueil: 5, prix: 3 }, comment: 'Bien accueilli.' },
      c1
    );
    assert.equal(p1.status, 201);
    assert.equal(p1.json.xp_gained, 10);

    // Mise à jour de son propre avis → updated, pas de second avis.
    const p1b = await request(
      'POST',
      `/api/v1/places/${place}/reviews`,
      { rating_overall: 5, rating_detail: { accueil: 5 }, comment: 'Excellent.' },
      c1
    );
    assert.equal(p1b.json.updated, true);

    const p2 = await request(
      'POST',
      `/api/v1/places/${place}/reviews`,
      { rating_overall: 2, rating_detail: { prix: 1 }, comment: 'Cher.' },
      c2
    );
    assert.equal(p2.status, 201, `avis c2: ${JSON.stringify(p2.json)}`);

    const list = await request('GET', `/api/v1/places/${place}/reviews`);
    assert.equal(list.json.reviews.length, 2);
    assert.equal(list.json.summary.count, 2);
    // (5 + 2) / 2 = 3.5
    assert.equal(list.json.summary.average, 3.5);
    assert.equal(list.json.summary.aspects.accueil.average, 5);
    // La mise à jour de c1 a remplacé son détail: seul c2 note le prix.
    assert.equal(list.json.summary.aspects.prix.count, 1);
    assert.equal(list.json.summary.aspects.prix.average, 1);
    assert.equal(list.json.summary.distribution['5'], 1);

    // my own review flag
    const mine = list.json.reviews.find((r: any) => r.mine === true);
    assert.ok(!mine, 'anonyme: aucun avis marqué mine sans session');
  });

  it('rejette une note hors bornes', async () => {
    const c = await freshSession('693112255', '10.4.0.3');
    const { status } = await request(
      'POST',
      '/api/v1/places/w999000112/reviews',
      { rating_overall: 9 },
      c
    );
    assert.equal(status, 400);
  });

  it('amélioration 2 — la réputation augmente et pondère la moyenne', async () => {
    const place = 'w999000113';
    // Auteur régulier : 3 avis publiés ailleurs → réputation 3.
    const regular = await freshSession('693112266', '10.4.0.4');
    for (const other of ['w888000001', 'w888000002', 'w888000003']) {
      const res = await request(
        'POST',
        `/api/v1/places/${other}/reviews`,
        { rating_overall: 4 },
        regular
      );
      assert.equal(res.status, 201);
    }
    // Nouveau contributeur : réputation 0.
    const fresh = await freshSession('693112277', '10.4.0.5');

    // Le régulier note 5, le nouveau note 1 : brute 3.0.
    assert.equal(
      (await request('POST', `/api/v1/places/${place}/reviews`, { rating_overall: 5 }, regular))
        .status,
      201
    );
    assert.equal(
      (await request('POST', `/api/v1/places/${place}/reviews`, { rating_overall: 1 }, fresh))
        .status,
      201
    );

    const me = await request('GET', '/api/v1/me', undefined, regular);
    assert.equal(me.json.user.reputation, 4, '+1 de réputation par avis publié');

    const list = await request('GET', `/api/v1/places/${place}/reviews`);
    assert.equal(list.json.summary.average, 3);
    // Poids : régulier rep 4 → 1.4 ; nouveau rep 1 → 1.1
    // (5×1.4 + 1×1.1) / 2.5 = 3.24 → 3.2
    assert.equal(list.json.summary.weighted_average, 3.2);
  });
});

describe('Tableau de bord marchand (évolution 9)', () => {
  it('liste les revendications, stats et facturation', async () => {
    const cookie = merchantCookie; // marchand du 1er jeu de tests
    const { status, json } = await request('GET', '/api/v1/merchant/overview', undefined, cookie);
    assert.equal(status, 200);
    assert.equal(json.merchant.role, 'merchant');
    assert.equal(json.totals.active_claims, 1);
    assert.equal(json.billing.monthly_total_xaf, 5000);
    const claim = json.claims[0];
    assert.ok(claim.stats.impressions > 0);
    assert.equal(claim.reviews.count, 0);
  });

  it('exige une session', async () => {
    const { status } = await request('GET', '/api/v1/merchant/overview');
    assert.equal(status, 401);
  });
});
