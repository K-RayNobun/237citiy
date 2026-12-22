import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';

/**
 * Amélioration 5 — tests du durcissement transport :
 * webhook de paiement signé HMAC (rejet, activation, idempotence, échec)
 * et en-têtes de sécurité.
 */

process.env.NODE_ENV = process.env.NODE_ENV ?? 'test';
process.env.SMS_PROVIDER = 'mock';
process.env.SESSION_SECRET = 'test-session-secret-0123456789';
process.env.OTP_SECRET = 'test-otp-secret-0123456789abcdef';
process.env.PAYMENT_WEBHOOK_SECRET = 'test-webhook-secret-0123456789';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ddm-sec-'));
process.env.DATABASE_URL = `file:${path.join(tmpDir, 'test.db')}`;

const { createApiV1Router } = await import('../server/routes/v1');
const { getDb, migrate, closeDb } = await import('../server/db');
const { securityHeaders } = await import('../server/security');

const app = express();
let httpServer: http.Server;
let baseUrl: string;

before(async () => {
  migrate(getDb());
  app.set('trust proxy', true);
  app.use(securityHeaders());
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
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

function sign(rawBody: string, secret = process.env.PAYMENT_WEBHOOK_SECRET!): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

async function postWebhook(
  rawBody: string,
  signature?: string,
  ip = '10.0.0.7'
): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}/api/v1/claims/webhooks/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': ip,
      ...(signature !== undefined ? { 'x-ddm-signature': signature } : {}),
    },
    body: rawBody,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

async function freshSession(phone: string, ip: string): Promise<string> {
  const req = await fetch(`${baseUrl}/api/v1/auth/otp/request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ phone }),
  });
  const data = (await req.json()) as { dev_code: string };
  const res = await fetch(`${baseUrl}/api/v1/auth/otp/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, code: data.dev_code }),
  });
  const setCookie = res.headers.get('set-cookie')!;
  return setCookie.split(';')[0];
}

/** Crée une revendication payante (pending_payment) et renvoie sa référence. */
async function createPaidClaim(cookie: string, osmId: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/v1/claims`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      osm_id: osmId,
      pack: 'standard',
      business_name: 'Bar Test',
      contact_name: 'Marie Test',
      phone: '+237690000001',
    }),
  });
  assert.equal(res.status, 201);
  const json = (await res.json()) as { claim: { payment_ref: string } };
  assert.ok(json.claim.payment_ref, 'une référence MOMO doit être émise');
  return json.claim.payment_ref;
}

describe('Amélioration 5 — durcissement transport', () => {
  it('pose les en-têtes de sécurité (CSP, nosniff, anti-clickjacking)', async () => {
    const res = await fetch(`${baseUrl}/api/v1/claims/packs`);
    const csp = res.headers.get('content-security-policy') ?? '';
    assert.ok(csp.includes("default-src 'self'"), 'CSP default-src self');
    assert.ok(csp.includes('maps.googleapis.com'), 'CSP autorise Google Maps');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.ok((res.headers.get('referrer-policy') ?? '').length > 0);
  });

  it('rejette un webhook sans signature, mal formée ou au mauvais secret', async () => {
    const body = JSON.stringify({ ref: 'MOMO-ABC123', status: 'success' });
    assert.equal((await postWebhook(body)).status, 401);
    assert.equal((await postWebhook(body, 'pas-une-signature')).status, 401);
    assert.equal(
      (await postWebhook(body, sign(body, 'mauvais-secret'))).status,
      401
    );
  });

  it('active la vitrine via un webhook signé et reste idempotent au rejeu', async () => {
    const cookie = await freshSession('+237695555001', '10.0.0.11');
    const ref = await createPaidClaim(cookie, 'w111000001');

    const body = JSON.stringify({ ref, status: 'success' });
    const first = await postWebhook(body, sign(body));
    assert.equal(first.status, 200);
    assert.equal(first.json.claim_status, 'active');
    assert.equal(first.json.promoted_to_merchant, true, 'citoyen promu marchand');

    // Rejeu du même webhook : 200 idempotent, aucun effet de bord.
    const replay = await postWebhook(body, sign(body));
    assert.equal(replay.status, 200);
    assert.equal(replay.json.idempotent, true);

    // Le profil reflète le rôle marchand.
    const me = await fetch(`${baseUrl}/api/v1/me`, { headers: { Cookie: cookie } });
    const meJson = (await me.json()) as { user: { role: string } };
    assert.equal(meJson.user.role, 'merchant');
  });

  it('annule la revendication sur un webhook d’échec signé', async () => {
    const cookie = await freshSession('+237695555002', '10.0.0.12');
    const ref = await createPaidClaim(cookie, 'w111000002');

    const body = JSON.stringify({ ref, status: 'failed' });
    const res = await postWebhook(body, sign(body));
    assert.equal(res.status, 200);
    assert.equal(res.json.cancelled, true);

    // La place est de nouveau réclamable (statut cancelled non bloquant).
    const retry = await fetch(`${baseUrl}/api/v1/claims`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        osm_id: 'w111000002',
        pack: 'trial',
        business_name: 'Bar Test 2',
        contact_name: 'Marie Test',
        phone: '+237690000002',
      }),
    });
    assert.equal(retry.status, 201);
  });
});

describe('Amélioration 7 — observabilité', () => {
  it('health-check actif : sonde d’écriture en base', async () => {
    const res = await fetch(`${baseUrl}/api/v1/health`);
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      status: string;
      db: { write_probe: string };
    };
    assert.equal(json.status, 'ok');
    assert.equal(json.db.write_probe, 'pass', 'INSERT/SELECT/DELETE réels');
  });

  it('refuse /admin/metrics sans rôle admin', async () => {
    const anon = await fetch(`${baseUrl}/api/v1/admin/metrics`);
    assert.equal(anon.status, 401);

    const citizenCookie = await freshSession('+237695555003', '10.0.0.13');
    const citizen = await fetch(`${baseUrl}/api/v1/admin/metrics`, {
      headers: { Cookie: citizenCookie },
    });
    assert.equal(citizen.status, 403);
  });

  it('expose les métriques d’exploitation au rôle admin', async () => {
    // Promouvoir un compte en admin directement en base (procédure ops).
    const { getDb } = await import('../server/db');
    getDb().prepare('UPDATE users SET role = ? WHERE phone = ?').run(
      'admin',
      '+237695555003'
    );

    const cookie = await freshSession('+237695555003', '10.0.0.14');
    const res = await fetch(`${baseUrl}/api/v1/admin/metrics`, {
      headers: { Cookie: cookie },
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      signups_per_day: { day: string; n: number }[];
      abandoned_payment_tunnels: { count: number };
      gamification: { xp_distributed: number; xp_by_reason: Record<string, number> };
      counters: { users: number; merchants: number; reviews: number; audit_entries: number };
    };
    assert.ok(Array.isArray(json.signups_per_day));
    assert.ok(json.signups_per_day.length >= 1, 'au moins le jour courant');
    assert.ok(typeof json.abandoned_payment_tunnels.count === 'number');
    assert.ok(json.gamification.xp_distributed > 0, 'XP tracés via audit_log');
    assert.ok(json.gamification.xp_by_reason['claim.active'] > 0);
    assert.ok(json.counters.merchants >= 1, 'le webhook a promu un marchand');
    assert.ok(json.counters.audit_entries > 0);
  });
});
