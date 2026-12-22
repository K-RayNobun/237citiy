import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

/**
 * Évolution 14 — Backend persistant.
 * Connexion SQLite unique (WAL) + moteur de migrations versionnées.
 *
 * Résolution du chemin :
 *   1. DATABASE_URL au format file:/chemin/vers/base.sqlite
 *   2. défaut : var/ddm.sqlite (relatif au répertoire du serveur)
 */

export interface Migration {
  name: string;
  sql: string;
}

/** Chemin du fichier SQLite (créé à la première ouverture). */
export function resolveDbPath(): string {
  const raw = process.env.DATABASE_URL?.trim();
  if (raw && raw.startsWith('file:')) {
    return raw.slice('file:'.length);
  }
  return path.resolve(process.cwd(), 'var/ddm.sqlite');
}

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (db) return db;
  const dbPath = resolveDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
}

/** Fermeture propre (tests). */
export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}

/**
 * Migrations v1 — schéma complet P1 (+ tables P2 réservées claims/reviews).
 * Chaque entrée est appliquée une seule fois, tracée dans _migrations.
 */
export const MIGRATIONS: Migration[] = [
  {
    name: '001_core',
    sql: `
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      phone TEXT UNIQUE NOT NULL,
      role TEXT NOT NULL DEFAULT 'citizen',
      display_name TEXT,
      level INTEGER NOT NULL DEFAULT 1,
      xp INTEGER NOT NULL DEFAULT 0,
      reputation INTEGER NOT NULL DEFAULT 0,
      adopted_districts TEXT NOT NULL DEFAULT '[]',
      badges TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      last_login_at TEXT,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      token_hash TEXT UNIQUE NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS otp_codes (
      id INTEGER PRIMARY KEY,
      phone TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      consumed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_codes(phone, created_at);

    CREATE TABLE IF NOT EXISTS favorites (
      user_id INTEGER NOT NULL REFERENCES users(id),
      osm_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, osm_id)
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY,
      user_id INTEGER,
      action TEXT NOT NULL,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user_id);
    `,
  },
  {
    name: '002_claims_reviews',
    sql: `
    CREATE TABLE IF NOT EXISTS claims (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      osm_id TEXT NOT NULL UNIQUE,
      pack TEXT NOT NULL,
      status TEXT NOT NULL,
      monthly_xaf INTEGER,
      payment_ref TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_claims_user ON claims(user_id);

    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY,
      osm_id TEXT NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id),
      rating_overall INTEGER NOT NULL,
      rating_detail TEXT NOT NULL DEFAULT '{}',
      comment TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (osm_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_reviews_place ON reviews(osm_id);
    `,
  },
  {
    // Correctif revue stricte — l'ancien `osm_id TEXT UNIQUE` rendait un
    // bâtiment à jamais irrécupérable après l'annulation de sa revendication
    // (INSERT rejeté par la contrainte alors que le code autorise le
    // statut cancelled à libérer la place). Rebuild de table : l'unicité
    // passe sur un index partiel ne couvrant que les statuts bloquants.
    name: '003_claims_reusable_osm',
    sql: `
    CREATE TABLE claims_new (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      osm_id TEXT NOT NULL,
      pack TEXT NOT NULL,
      status TEXT NOT NULL,
      monthly_xaf INTEGER,
      payment_ref TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO claims_new (id, user_id, osm_id, pack, status, monthly_xaf, payment_ref, created_at, updated_at)
      SELECT id, user_id, osm_id, pack, status, monthly_xaf, payment_ref, created_at, updated_at FROM claims;
    DROP TABLE claims;
    ALTER TABLE claims_new RENAME TO claims;
    CREATE INDEX IF NOT EXISTS idx_claims_user ON claims(user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_claims_osm_active
      ON claims(osm_id) WHERE status IN ('pending_payment','active','suspended');
    `,
  },
];

/** Applique les migrations manquantes (idempotent). */
export function migrate(database: Database.Database = getDb()): string[] {
  database.exec(
    `CREATE TABLE IF NOT EXISTS _migrations (
       id INTEGER PRIMARY KEY,
       name TEXT UNIQUE NOT NULL,
       applied_at TEXT NOT NULL
     );`
  );
  const applied = new Set(
    (
      database.prepare('SELECT name FROM _migrations').all() as {
        name: string;
      }[]
    ).map((r) => r.name)
  );
  const done: string[] = [];
  const insert = database.prepare(
    'INSERT INTO _migrations (name, applied_at) VALUES (?, ?)'
  );
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.name)) continue;
    const tx = database.transaction(() => {
      database.exec(migration.sql);
      insert.run(migration.name, new Date().toISOString());
    });
    tx();
    done.push(migration.name);
  }
  return done;
}

/** Purge opportuniste : sessions expirées > 90 j, OTP > 24 h, audit > 90 j. */
export function pruneExpired(database: Database.Database = getDb()): void {
  const cutoffSessions = new Date(
    Date.now() - 90 * 24 * 3600 * 1000
  ).toISOString();
  const cutoffOtp = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  database
    .prepare('DELETE FROM sessions WHERE expires_at < ? AND revoked_at IS NULL')
    .run(cutoffSessions);
  database.prepare('DELETE FROM otp_codes WHERE expires_at < ?').run(cutoffOtp);
  // Amélioration 7 — l'audit_log grossit indéfiniment sans purge : au-delà
  // de 90 jours les entrées perdent leur valeur opérationnelle et relèvent
  // d'une archival externe si besoin. Purge horaire comme le reste.
  database.prepare('DELETE FROM audit_log WHERE created_at < ?').run(cutoffSessions);
}
