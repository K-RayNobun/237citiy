import { getDb } from './db';

/**
 * Journal d'audit — toute action sensible (auth, compte, paiement) y est
 * tracée avec son contexte. Jamais de données personnelles en clair dans
 * metadata (le téléphone y est masqué).
 */

export function audit(
  action: string,
  userId: number | null,
  metadata: Record<string, unknown> = {}
): void {
  try {
    getDb()
      .prepare(
        'INSERT INTO audit_log (user_id, action, metadata, created_at) VALUES (?, ?, ?, ?)'
      )
      .run(userId, action, JSON.stringify(metadata), new Date().toISOString());
  } catch (err) {
    // L'audit ne doit jamais casser la requête métier.
    console.error('[audit] échec d’écriture:', err);
  }
}

/** Masque un numéro E.164 pour affichage public : +237 6•• ••• X34. */
export function maskPhone(phone: string): string {
  if (phone.length < 6) return '•••';
  const head = phone.slice(0, 8); // "+237 6XX" → garde indicatif + 2 chiffres
  const tail = phone.slice(-3);
  return `${head}•• ••• ${tail}`;
}
