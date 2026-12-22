/**
 * Amélioration 6 — tests navigateur automatisés sur les parcours critiques.
 *
 * Les 3 défauts historiques (routeur /api/v1 jamais monté, catalogue /claims/packs
 * derrière le garde de session, identifiant b_299546526 rejeté par le regex)
 * n'étaient détectables qu'au navigateur : cette suite sécurise les parcours
 * de bout en bout, au-dessus des tests d'API :
 *
 *   J1 — Connexion OTP (évolution 4)
 *   J2 — Publication d'un avis avec aspects (évolutions 6 + améliorations 2)
 *   J3 — Tunnel de revendication jusqu'au paiement sandbox (évolution 8)
 *   J4 — Service worker : contrôle de la page + rechargement hors-ligne
 *        (évolution 15 + améliorations 3/4)
 *
 * Les parcours s'exécutent sur le bundle de production réel (npm run build)
 * servi avec NODE_ENV=test : le service worker s'enregistre (import.meta.env.PROD
 * au build) tandis que le serveur garde les facilités de test (écho du code
 * OTP en mode mock, paiement sandbox).
 *
 * Usage : npm run test:ui   (nécessite agent-browser installé)
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const AB = 'agent-browser';
const SESSION = 'ddm-e2e';
const PORT = 4311;

const results = [];
function pass(name) {
  results.push({ name, ok: true });
  console.log(`  ✔ ${name}`);
}
function fail(name, err) {
  results.push({ name, ok: false, err: String(err).slice(0, 400) });
  console.error(`  ✖ ${name}\n    ${String(err).slice(0, 400)}`);
}

async function ab(args, opts = {}) {
  const cliArgs = ['--session', SESSION, ...args];
  if (opts.abTimeout) cliArgs.push('--timeout', String(opts.abTimeout));
  const { stdout } = await exec(AB, cliArgs, {
    timeout: (opts.abTimeout ?? 60_000) + 10_000,
    maxBuffer: 20 * 1024 * 1024,
  });
  return stdout.trim();
}

async function tryStep(name, fn) {
  try {
    await fn();
    pass(name);
  } catch (err) {
    fail(name, err);
  }
}

async function waitFor(fn, { timeoutMs = 90_000, everyMs = 1500, label = '' } = {}) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeoutMs) {
    try {
      const out = await fn();
      if (out) return out;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, everyMs));
  }
  throw new Error(`Timeout ${label || 'attente'} (${timeoutMs} ms) ${lastErr ? ': ' + lastErr : ''}`);
}

async function waitServer(port) {
  await waitFor(
    async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      return res.ok;
    },
    { timeoutMs: 60_000, label: `serveur :${port}` }
  );
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ddm-e2e-'));

  console.log('▶ Parcours critiques au navigateur (amélioration 6)');

  await tryStep('prépare le bundle de production', async () => {
    await exec('npm', ['run', 'build'], {
      cwd: ROOT,
      timeout: 300_000,
      maxBuffer: 20 * 1024 * 1024,
    });
  });

  // Serveur statique du build, env de test (écho OTP mock + sandbox paiement).
  const server = execFile('node', ['dist-server/server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'test',
      SERVE_STATIC: '1',
      DATABASE_URL: `file:${path.join(tmpDir, 'e2e.db')}`,
      SMS_PROVIDER: 'mock',
      SESSION_SECRET: 'browser-test-session-secret-0123456789',
      OTP_SECRET: 'browser-test-otp-secret-0123456789abcdef',
      PAYMENT_WEBHOOK_SECRET: 'browser-test-webhook-0123456789',
    },
    maxBuffer: 20 * 1024 * 1024,
  });

  try {
    await waitServer(PORT);

    await tryStep('ouvre l’app et attend la scène interactive', async () => {
      await ab(['set', 'viewport', '1440', '900']);
      await ab(['open', `http://127.0.0.1:${PORT}`]);
      // Amélioration 3 : premier rendu dès le noyau + premier quartier.
      await ab(['wait', '--text', 'Lieux ('], { abTimeout: 120_000 });
    });

    // J1 — Connexion OTP
    await tryStep('J1 · connexion OTP jusqu’au profil citoyen', async () => {
      await ab(['find', 'role', 'button', 'click', '--name', 'Se connecter'], {
        abTimeout: 30_000,
      });
      await ab(['wait', '--text', 'Recevoir mon code'], { abTimeout: 30_000 });
      await ab(['find', 'placeholder', '6 XX XX XX XX', 'fill', '690001001']);
      await ab(['find', 'role', 'button', 'click', '--name', 'Recevoir mon code']);
      // Mode démo : le code s'affiche dans la modale (écho mock hors prod).
      await ab(['wait', '--text', 'Mode démo'], { abTimeout: 30_000 });
      const codeText = await ab([
        'eval',
        'document.body.innerText.match(/code reçu : (\\d{6})/)?.[1] ?? ""',
      ]);
      const code = codeText.replace(/["'\s]/g, '').match(/\d{6}/)?.[0];
      if (!code) throw new Error('code OTP introuvable dans la modale');
      await ab(['find', 'placeholder', '••••••', 'fill', code]);
      await ab(['find', 'role', 'button', 'click', '--name', 'Me connecter']);
      // Le bouton profil connecté affiche « Niv. X ».
      await ab(['wait', '--text', 'Niv.'], { abTimeout: 30_000 });
    });

    // J2 — Avis avec aspects
    await tryStep('J2 · publication d’un avis noté par aspects', async () => {
      // Robustesse : refermer toute modale restée ouverte.
      await ab(['press', 'Escape']).catch(() => {});
      await ab(['find', 'text', 'Lieux (', 'click'], { abTimeout: 30_000 });
      await ab(['wait', '--text', 'Favoris ('], { abTimeout: 30_000 });
      // Premier lieu de l'annuaire → PlaceDrawer
      await ab(['find', 'first', 'li button', 'click']);
      await ab(['wait', '--text', 'Avis des citoyens'], { abTimeout: 30_000 });
      await ab(['find', 'text', 'Laisser un avis', 'click']);
      await ab(['find', 'role', 'radio', 'click', '--name', '4 étoiles']);
      // Amélioration 2 : aspects collectés dans le formulaire
      await ab(['find', 'text', 'Noter par aspect (facultatif)', 'click']);
      await ab(['find', 'role', 'radio', 'click', '--name', '5 étoiles']);
      await ab(['find', 'role', 'button', 'click', '--name', 'Publier (+10 XP)']);
      await ab(['wait', '--text', 'Votre avis'], { abTimeout: 30_000 });
    });

    // J3 — Tunnel de revendication complet (4 étapes + paiement sandbox)
    await tryStep('J3 · tunnel de revendication jusqu’au paiement', async () => {
      // Le libellé dépend du type de lieu (fiche recensée / emplacement).
      const clicked = await ab(['find', 'text', 'Réclamer cette fiche', 'click'])
        .then(() => true)
        .catch(() =>
          ab(['find', 'text', 'Réclamer cet emplacement', 'click']).then(() => true)
        );
      if (!clicked) throw new Error('bouton de réclamation introuvable');
      await ab(['wait', '--text', 'Étape 1 sur 4'], { abTimeout: 30_000 });
      await ab(['find', 'label', 'Nom du commerce', 'fill', 'Maison Kora Café']);
      await ab(['find', 'label', 'Votre nom', 'fill', 'Nadine Mbarga']);
      await ab(['find', 'label', 'Téléphone Mobile Money / WhatsApp', 'fill', '690001001']);
      await ab(['find', 'role', 'button', 'click', '--name', 'Continuer']);
      await ab(['wait', '--text', 'Étape 2 sur 4'], { abTimeout: 30_000 });
      await ab(['find', 'role', 'button', 'click', '--name', 'Continuer']);
      await ab(['wait', '--text', 'Étape 3 sur 4'], { abTimeout: 30_000 });
      // Pack Standard (payant) pour traverser l'étape paiement Mobile Money.
      await ab(['find', 'text', 'Standard', 'click']);
      await ab(['find', 'role', 'button', 'click', '--name', 'Procéder au paiement']);
      await ab(['wait', '--text', 'Étape 4 sur 4'], { abTimeout: 30_000 });
      await ab(['find', 'text', 'MTN MoMo', 'click']);
      await ab(['find', 'role', 'button', 'click', '--name', "J'ai payé (MTN MoMo)"]);
      await ab(['wait', '--text', 'Voir ma vitrine sur la carte'], { abTimeout: 30_000 });
      await ab(['find', 'role', 'button', 'click', '--name', 'Voir ma vitrine sur la carte']);
    });

    // J4 — Service worker (bundle de production)
    await tryStep('J4 · service worker contrôle la page', async () => {
      await waitFor(
        async () => {
          const state = await ab([
            'eval',
            'String(navigator.serviceWorker.controller?.state ?? "none")',
          ]);
          return state.includes('activated');
        },
        { label: 'SW activé' }
      );
    });

    await tryStep('J4 · rechargement hors-ligne servi par le SW', async () => {
      await ab(['set', 'offline', 'on']);
      try {
        await ab(['reload']);
        // L'app doit se charger depuis le cache (app-shell + chunks IR).
        await ab(['wait', '--text', 'Lieux ('], { abTimeout: 60_000 });
      } finally {
        await ab(['set', 'offline', 'off']);
      }
    });
  } finally {
    server.kill('SIGTERM');
    await ab(['close']).catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // ---- Bilan ----
  const failed = results.filter((r) => !r.ok);
  console.log(`\nParcours: ${results.length - failed.length}/${results.length} réussis`);
  for (const f of failed) console.error(`ÉCHEC — ${f.name}: ${f.err}`);
  process.exit(failed.length > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Erreur fatale de la suite navigateur:', err);
  process.exit(1);
});
