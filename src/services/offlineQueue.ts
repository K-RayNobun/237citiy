/**
 * Amélioration 4 — file d'attente hors-ligne pour les actions citoyennes.
 *
 * Le service worker rendait la ville consultable hors-ligne, mais toute
 * action (avis, favori) échouait silencieusement sans connexion. Ce module
 * fournit `queueableFetch` : l'action est tentée immédiatement, et si le
 * réseau est absent elle est persistée en IndexedDB puis rejouée :
 *  - à l'événement `online` du navigateur,
 *  - au réveil du Background Sync (`sync` du service worker),
 *  - au démarrage suivant si une connexion est disponible.
 *
 * Résolution des conflits : un 409 (bâtiment réclamé entre-temps, avis
 * déjà existant sous un autre format) retire l'action de la file et notifie
 * l'utilisateur plutôt que de boucler indéfiniment.
 */

const DB_NAME = 'ddm-offline';
const STORE = 'actions';

export interface QueuedAction {
  id?: number;
  url: string;
  method: string;
  body: string;
  label: string;
  createdAt: string;
}

export type QueueEventDetail =
  | { type: 'queued'; label: string }
  | { type: 'synced'; label: string }
  | { type: 'conflict'; label: string; status: number }
  | { type: 'rejected'; label: string; status: number }
  | { type: 'flushed'; ok: number; conflicts: number };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    t.oncomplete = () => db.close();
  });
}

function notify(detail: QueueEventDetail): void {
  window.dispatchEvent(new CustomEvent('ddm-queue', { detail }));
}

async function enqueue(action: Omit<QueuedAction, 'id'>): Promise<void> {
  await tx('readwrite', (store) => store.add(action) as IDBRequest<IDBValidKey>);
  notify({ type: 'queued', label: action.label });
  // Demander un réveil Background Sync si disponible.
  try {
    const reg = (await navigator.serviceWorker?.ready) as
      | (ServiceWorkerRegistration & { sync?: { register: (tag: string) => Promise<void> } })
      | undefined;
    await reg?.sync?.register('ddm-flush-queue');
  } catch {
    // Background Sync indisponible : le fallback 'online' suffit.
  }
}

export async function pendingCount(): Promise<number> {
  try {
    const count = await tx('readonly', (store) => store.count());
    return count;
  } catch {
    return 0;
  }
}

export interface QueueableResult {
  /** Action réellement exécutée (réponse HTTP reçue). */
  executed: boolean;
  status: number;
  data: (Record<string, unknown> & { error?: string }) | null;
  /** Action mise en file pour rejouement ultérieur. */
  queued: boolean;
}

/**
 * Fetch avec file d'attente : tente la requête, la persiste si le réseau
 * est absent, et propage la réponse sinon.
 */
export async function queueableFetch(
  url: string,
  init: { method: string; body?: unknown; label: string }
): Promise<QueueableResult> {
  const bodyStr = init.body === undefined ? undefined : JSON.stringify(init.body);
  const doFetch = () =>
    fetch(url, {
      method: init.method,
      headers: bodyStr ? { 'Content-Type': 'application/json' } : undefined,
      body: bodyStr,
      credentials: 'same-origin',
    });

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    await enqueue({
      url,
      method: init.method,
      body: bodyStr ?? '',
      label: init.label,
      createdAt: new Date().toISOString(),
    });
    return { executed: false, status: 0, data: null, queued: true };
  }

  try {
    const res = await doFetch();
    const data = (await res.json().catch(() => null)) as QueueableResult['data'];
    return { executed: true, status: res.status, data, queued: false };
  } catch {
    // TypeError réseau : hors-ligne malgré navigator.onLine.
    await enqueue({
      url,
      method: init.method,
      body: bodyStr ?? '',
      label: init.label,
      createdAt: new Date().toISOString(),
    });
    return { executed: false, status: 0, data: null, queued: true };
  }
}

/** Rejoue la file dans l'ordre ; s'arrête au premier échec réseau. */
export async function flushQueue(): Promise<{ ok: number; conflicts: number }> {
  let ok = 0;
  let conflicts = 0;
  let items: QueuedAction[];
  try {
    items = (await tx('readonly', (store) => store.getAll() as IDBRequest<QueuedAction[]>)) ?? [];
  } catch {
    return { ok, conflicts };
  }
  items.sort((a, b) => (a.id ?? 0) - (b.id ?? 0));

  for (const item of items) {
    if (!item.id) continue;
    try {
      const res = await fetch(item.url, {
        method: item.method,
        headers: item.body ? { 'Content-Type': 'application/json' } : undefined,
        body: item.body || undefined,
        credentials: 'same-origin',
      });
      if (res.ok) {
        await tx('readwrite', (store) => store.delete(item.id!) as unknown as IDBRequest<undefined>);
        ok += 1;
        notify({ type: 'synced', label: item.label });
        continue;
      }
      if (res.status === 409 || res.status === 410) {
        // Conflit définitif (déjà réclamé / déjà noté autrement) : on retire.
        await tx('readwrite', (store) => store.delete(item.id!) as unknown as IDBRequest<undefined>);
        conflicts += 1;
        notify({ type: 'conflict', label: item.label, status: res.status });
        continue;
      }
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        // Requête invalide ou session expirée : retirer et informer.
        await tx('readwrite', (store) => store.delete(item.id!) as unknown as IDBRequest<undefined>);
        notify({ type: 'rejected', label: item.label, status: res.status });
        continue;
      }
      // 5xx : réessayer plus tard, on stoppe ici.
      break;
    } catch {
      // Réseau encore absent : on stoppe, la file reste intacte.
      break;
    }
  }

  if (ok > 0 || conflicts > 0) {
    notify({ type: 'flushed', ok, conflicts });
  }
  return { ok, conflicts };
}

/** À appeler une seule fois au boot : branche les réveils de la file. */
export function initOfflineQueue(): void {
  window.addEventListener('online', () => {
    void flushQueue();
  });
  navigator.serviceWorker?.addEventListener('message', (event) => {
    if ((event as MessageEvent).data?.type === 'DDM_FLUSH_QUEUE') {
      void flushQueue();
    }
  });
  if (navigator.onLine) {
    // Rejouer ce qui a été mis en file lors de la session précédente.
    void pendingCount().then((n) => {
      if (n > 0) void flushQueue();
    });
  }
}
