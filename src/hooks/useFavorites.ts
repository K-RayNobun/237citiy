import { useCallback, useEffect, useState } from 'react';
import { queueableFetch } from '../services/offlineQueue';

/**
 * Amélioration 1 — UI des favoris (évolution 4 côté navigateur).
 *
 * L'API `/api/v1/me/favorites` existait (testée, +2 XP) mais aucun composant
 * ne l'appelait. Ce hook branche l'UI : chargement à la connexion, bascule
 * optimiste avec rollback réseau, exposé sous forme de `Set` d'ancres
 * `osm_id` directement interrogeable par les drawers.
 */
export function useFavorites(loggedIn: boolean) {
  const [ids, setIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!loggedIn) {
      setIds(new Set());
      return;
    }
    let alive = true;
    (async () => {
      try {
        const res = await fetch('/api/v1/me/favorites');
        if (!res.ok) return;
        const json = (await res.json()) as { favorites: { osm_id: string }[] };
        if (alive) setIds(new Set(json.favorites.map((f) => f.osm_id)));
      } catch {
        // Hors-ligne : la liste restera vide jusqu'à la reconnexion.
      }
    })();
    return () => {
      alive = false;
    };
  }, [loggedIn]);

  /** Bascule un favori (optimiste), renvoie le résultat effectif.
   *
   * Amélioration 4 — hors-ligne, l'action est mise en file IndexedDB et
   * rejouée à la reconnexion : l'état optimiste est conservé plutôt que
   * roulé en arrière.
   */
  const toggle = useCallback(
    async (osmId: string): Promise<{
      ok: boolean;
      added: boolean;
      queued?: boolean;
      xpGained?: number;
      error?: string;
    }> => {
      const wasFavorite = ids.has(osmId);
      setIds((prev) => {
        const next = new Set(prev);
        if (wasFavorite) next.delete(osmId);
        else next.add(osmId);
        return next;
      });
      const res = await queueableFetch(
        `/api/v1/me/favorites/${encodeURIComponent(osmId)}`,
        {
          method: wasFavorite ? 'DELETE' : 'PUT',
          label: wasFavorite ? `Favori retiré (${osmId})` : `Favori ajouté (${osmId})`,
        }
      );
      if (res.queued) {
        // Hors-ligne : conservé en file, synchronisé plus tard.
        return { ok: true, added: !wasFavorite, queued: true };
      }
      if (res.status >= 400) {
        // Rollback : le serveur a refusé.
        setIds((prev) => {
          const next = new Set(prev);
          if (wasFavorite) next.add(osmId);
          else next.delete(osmId);
          return next;
        });
        return {
          ok: false,
          added: wasFavorite,
          error: (res.data?.error as string) ?? 'Favori impossible.',
        };
      }
      return {
        ok: true,
        added: !wasFavorite,
        xpGained: (res.data as { xp_gained?: number } | null)?.xp_gained,
      };
    },
    [ids]
  );

  return { ids, toggle };
}
