import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';

/**
 * Tests d'intégration /api/v1 — Évolutions 14 & 4.
 * Boot d'une app Express minimale (routeur v1 seul) sur une base SQLite
 * temporaire, servie par un serveur HTTP éphémère.
 * Exécution : npm run test:api
 */

process.env.NODE_ENV = process.env.NODE_ENV ?? 'test';
process.env.SMS_PROVIDER = 'mock';
process.env.SESSION_SECRET = 'test-session-secret-0123456789';
process.env.OTP_SECRET = 'test-otp-secret-0123456789abcdef';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ddm-test-'));
process.env.DATABASE_URL = `file:${path.join(tmpDir, 'test.db')}`;

const { createApiV1Router } = await import('../server/routes/v1');
const { getDb, migrate, closeDb } = await import('../server/db');

const app = express();
let httpServer: http.Server;
let baseUrl: string;

before(async () => {
  migrate(getDb());
  // Amélioration 5 — le rate limiter lit req.ip (résolu via trust proxy) :
  // on honore X-Forwarded-For dans l'app de test pour les IP simulées.
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/v1', createApiV1Router());
  await new Promise<void>((resolve) => {
    httpServer = http.createServer(app);
    httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = httpServer.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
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
): Promise<{ status: number; json: any; setCookie?: string }> {
  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
      // IP simulée : chaque test a son quota de rate-limiter.
      ...(ip ? { 'X-Forwarded-For': ip } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    /* corps vide */
  }
  const setCookie = res.headers.get('set-cookie') ?? undefined;
  return { status: res.status, json, setCookie };
}

const PHONE = '699 12 34 56';

describe('GET /api/v1/health', () => {
  it('répond ok avec les tables SQLite', async () => {
    const { status, json } = await request('GET', '/api/v1/health');
    assert.equal(status, 200);
    assert.equal(json.status, 'ok');
    assert.equal(json.api, 'v1');
    assert.ok(json.db.tables >= 8);
  });
});

describe('Authentification OTP (évolution 4)', () => {
  it('refuse un numéro non camerounais', async () => {
    const { status, json } = await request(
      'POST',
      '/api/v1/auth/otp/request',
      { phone: '+33612345678' },
      undefined,
      '10.1.0.1'
    );
    assert.equal(status, 400);
    assert.equal(json.code, 'invalid_phone');
  });

  it('émet un code et le renvoie en mode mock (dev_code)', async () => {
    const { status, json } = await request(
      'POST',
      '/api/v1/auth/otp/request',
      { phone: PHONE },
      undefined,
      '10.1.0.2'
    );
    assert.equal(status, 200);
    assert.ok(json.dev_code, 'dev_code attendu en mode mock');
    assert.equal(json.expires_in, 300);
    assert.ok(String(json.phone_masked).includes('•'));
  });

  it('refuse un renvoi immédiat (60 s)', async () => {
    const { status } = await request(
      'POST',
      '/api/v1/auth/otp/request',
      { phone: PHONE },
      undefined,
      '10.1.0.3'
    );
    assert.equal(status, 429);
  });

  it('rejette un code erroné et décompte les essais', async () => {
    const { status, json } = await request(
      'POST',
      '/api/v1/auth/otp/verify',
      { phone: PHONE, code: '000000' }
    );
    assert.equal(status, 401);
    assert.equal(json.code, 'bad_code');
    assert.ok(/essai/.test(json.error));
  });

  it('vérifie le bon code, crée le compte et pose le cookie HttpOnly', async () => {
    const req = await request(
      'POST',
      '/api/v1/auth/otp/request',
      { phone: '677 00 00 00' },
      undefined,
      '10.1.0.4'
    );
    const code = req.json.dev_code as string;
    const { status, json, setCookie } = await request(
      'POST',
      '/api/v1/auth/otp/verify',
      { phone: '677 00 00 00', code }
    );
    assert.equal(status, 200);
    assert.equal(json.new_account, true);
    assert.ok(json.user.badges.includes('early_adopter'));
    assert.ok(setCookie!.includes('ddm_session='));
    assert.ok(setCookie!.includes('HttpOnly'));
    assert.ok(setCookie!.includes('SameSite=Lax'));
  });

  it('reconnexion : new_account=false, session reconnue', async () => {
    const req = await request(
      'POST',
      '/api/v1/auth/otp/request',
      { phone: '677 00 00 00' },
      undefined,
      '10.1.0.5'
    );
    const { json, setCookie } = await request('POST', '/api/v1/auth/otp/verify', {
      phone: '677 00 00 00',
      code: req.json.dev_code,
    });
    assert.equal(json.new_account, false);
    const cookie = setCookie!.split(';')[0];
    const me = await request('GET', '/api/v1/me', undefined, cookie);
    assert.equal(me.status, 200);
    assert.ok(me.json.user.phone_masked.includes('•'));
  });

  it('révoque la session au logout', async () => {
    const req = await request(
      'POST',
      '/api/v1/auth/otp/request',
      { phone: '677 00 00 00' },
      undefined,
      '10.1.0.6'
    );
    const { setCookie } = await request('POST', '/api/v1/auth/otp/verify', {
      phone: '677 00 00 00',
      code: req.json.dev_code,
    });
    const cookie = setCookie!.split(';')[0];
    const out = await request('POST', '/api/v1/auth/logout', undefined, cookie);
    assert.equal(out.status, 200);
    const me = await request('GET', '/api/v1/me', undefined, cookie);
    assert.equal(me.status, 401);
  });
});

describe('Profil, favoris & RGPD (évolution 4)', () => {
  async function freshSession(phone: string, ip: string): Promise<string> {
    const req = await request(
      'POST',
      '/api/v1/auth/otp/request',
      { phone },
      undefined,
      ip
    );
    const { setCookie } = await request('POST', '/api/v1/auth/otp/verify', {
      phone,
      code: req.json.dev_code,
    });
    return setCookie!.split(';')[0];
  }

  it('met à jour le profil (nom + quartiers, filtre les quartiers inconnus)', async () => {
    const cookie = await freshSession('655112233', '10.2.0.1');
    const { status, json } = await request(
      'PUT',
      '/api/v1/me',
      {
        display_name: 'Njo Douala',
        adopted_districts: ['akwa', 'bonanjo', 'yaounde'],
      },
      cookie
    );
    assert.equal(status, 200);
    assert.equal(json.user.display_name, 'Njo Douala');
    assert.deepEqual(json.user.adopted_districts, ['akwa', 'bonanjo']);
  });

  it('gère les favoris (+2 XP, idempotent) puis les retire', async () => {
    const cookie = await freshSession('655112244', '10.2.0.2');
    const put = await request(
      'PUT',
      '/api/v1/me/favorites/w48292735',
      undefined,
      cookie
    );
    assert.equal(put.status, 200);
    assert.equal(put.json.xp_gained, 2);
    const list = await request('GET', '/api/v1/me/favorites', undefined, cookie);
    assert.equal(list.json.favorites.length, 1);
    assert.equal(list.json.favorites[0].osm_id, 'w48292735');
    const put2 = await request(
      'PUT',
      '/api/v1/me/favorites/w48292735',
      undefined,
      cookie
    );
    assert.equal(put2.json.already, true);
    const me = await request('GET', '/api/v1/me', undefined, cookie);
    assert.equal(me.json.user.xp, 2, 'XP moteur alimentée par le favori');
    const del = await request(
      'DELETE',
      '/api/v1/me/favorites/w48292735',
      undefined,
      cookie
    );
    assert.equal(del.json.removed, true);
  });

  it('exporte puis supprime le compte (RGPD)', async () => {
    const cookie = await freshSession('655112255', '10.2.0.3');
    await request('PUT', '/api/v1/me/favorites/w111', undefined, cookie);
    const exp = await request('GET', '/api/v1/me/export', undefined, cookie);
    assert.equal(exp.status, 200);
    assert.equal(exp.json.favorites.length, 1);
    assert.ok(exp.json.profile.phone_masked.includes('•'));
    const del = await request('DELETE', '/api/v1/me', undefined, cookie);
    assert.equal(del.status, 200);
    const me = await request('GET', '/api/v1/me', undefined, cookie);
    assert.equal(me.status, 401);
  });
});
