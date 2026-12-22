import { getDb } from './db';
import { audit, maskPhone } from './audit';
import type { SessionUser } from './sessions';

/**
 * Évolution 4 — utilisateurs citoyens/marchands.
 * Un seul objet `users` ; le rôle passe à `merchant` à la première
 * revendication validée (P2). XP/niveaux : level = ⌊√(xp/50)⌋+1.
 */

export function levelFromXp(xp: number): number {
  return Math.floor(Math.sqrt(Math.max(0, xp) / 50)) + 1;
}

/** Inscription (première fois) ou connexion (numéro déjà connu). */
export function upsertUserByPhone(phone: string): {
  user: SessionUser;
  isNew: boolean;
} {
  const db = getDb();
  const now = new Date().toISOString();
  let user = db
    .prepare(
      `SELECT id, phone, role, display_name, level, xp, reputation,
              adopted_districts, badges, created_at
       FROM users WHERE phone = ? AND deleted_at IS NULL`
    )
    .get(phone) as SessionUser | undefined;

  if (!user) {
    const info = db
      .prepare(
        `INSERT INTO users (phone, role, display_name, level, xp, reputation,
                            adopted_districts, badges, created_at, last_login_at)
         VALUES (?, 'citizen', NULL, 1, 0, 0, '[]', ?, ?, ?)`
      )
      .run(phone, JSON.stringify(['early_adopter']), now, now);
    user = db
      .prepare(
        `SELECT id, phone, role, display_name, level, xp, reputation,
                adopted_districts, badges, created_at
         FROM users WHERE id = ?`
      )
      .get(info.lastInsertRowid) as SessionUser;
    audit('user.created', user.id, { phone: maskPhone(phone) });
    return { user, isNew: true };
  }

  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(
    now,
    user.id
  );
  return { user, isNew: false };
}

/** Vue publique d'un utilisateur : le numéro complet n'est jamais renvoyé. */
export function publicUser(u: SessionUser): Record<string, unknown> {
  return {
    id: u.id,
    phone_masked: maskPhone(u.phone),
    role: u.role,
    display_name: u.display_name,
    level: u.level,
    xp: u.xp,
    xp_next_level: xpForNextLevel(u.level),
    reputation: u.reputation,
    adopted_districts: JSON.parse(u.adopted_districts) as string[],
    badges: JSON.parse(u.badges) as string[],
    created_at: u.created_at,
  };
}

/** XP nécessaire pour atteindre le niveau suivant. */
export function xpForNextLevel(level: number): number {
  // level = ⌊√(xp/50)⌋+1  ⇒  xp(level+1) = 50·level²
  return 50 * level * level;
}

/**
 * Moteur XP/badges — posé en P1, alimenté par P2 (avis, revendications)
 * et P3 (quêtes, contributions). Journalisé dans audit_log.
 */
export function awardXp(
  userId: number,
  amount: number,
  reason: string
): { xp: number; level: number; leveledUp: boolean } {
  const db = getDb();
  const row = db
    .prepare('SELECT xp, level FROM users WHERE id = ? AND deleted_at IS NULL')
    .get(userId) as { xp: number; level: number } | undefined;
  if (!row) throw new Error('Utilisateur introuvable.');
  const xp = row.xp + amount;
  const level = levelFromXp(xp);
  const leveledUp = level > row.level;
  db.prepare('UPDATE users SET xp = ?, level = ? WHERE id = ?').run(
    xp,
    level,
    userId
  );
  audit('user.xp', userId, { amount, reason, leveled_up: leveledUp });
  return { xp, level, leveledUp };
}
