'use client';

import {
  dehydrate,
  hydrate,
  type DehydratedState,
  type Query,
  type QueryClient,
} from '@tanstack/react-query';

const DB_NAME = 'nexus-ecm-query-cache';
const STORE_NAME = 'cache';
const RECORD_KEY = 'persisted-queries-v1';
const CACHE_BUSTER = 'v1';
export const QUERY_PERSIST_MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface PersistedEnvelope {
  buster: string;
  savedAt: number;
  userId: string;
  state: DehydratedState;
}

/**
 * Only persist high-value, non-sensitive summary queries for instant cold start
 * (attendance summary, eligible store locations, topbar notifications, current user, branding).
 */
export function shouldPersistQueryKey(queryKey: readonly unknown[]): boolean {
  const [first, second] = queryKey;
  if (
    first === 'attendance' &&
    (second === 'summary' || second === 'me-summary' || second === 'eligible-locations')
  ) {
    return true;
  }
  if (first === 'notifications' && (second === 'topbar' || second === 'unread')) {
    return true;
  }
  if (first === 'auth' && second === 'me') {
    return true;
  }
  if (first === 'settings' && second === 'branding') {
    return true;
  }
  return false;
}

function shouldDehydrateSelectiveQuery(query: Query): boolean {
  if (query.state.status !== 'success') return false;
  return shouldPersistQueryKey(query.queryKey);
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readEnvelope(): Promise<PersistedEnvelope | null> {
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
      req.onsuccess = () => resolve((req.result as PersistedEnvelope | undefined) ?? null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function writeEnvelope(envelope: PersistedEnvelope): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(envelope, RECORD_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function clearPersistedQueryCache(): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(RECORD_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function hydratePersistedQueryCache(
  queryClient: QueryClient,
  activeUserId: string | null,
): Promise<boolean> {
  if (!activeUserId) return false;
  const envelope = await readEnvelope();
  if (!envelope) return false;
  if (
    envelope.buster !== CACHE_BUSTER ||
    envelope.userId !== activeUserId ||
    Date.now() - envelope.savedAt > QUERY_PERSIST_MAX_AGE_MS
  ) {
    await clearPersistedQueryCache();
    return false;
  }
  hydrate(queryClient, envelope.state);
  return true;
}

export function subscribeQueryCachePersistence(
  queryClient: QueryClient,
  getActiveUserId: () => string | null,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const schedulePersist = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const userId = getActiveUserId();
      if (!userId) {
        void clearPersistedQueryCache();
        return;
      }
      const state = dehydrate(queryClient, {
        shouldDehydrateQuery: shouldDehydrateSelectiveQuery,
        shouldDehydrateMutation: () => false,
      });
      if (state.queries.length === 0) return;
      void writeEnvelope({
        buster: CACHE_BUSTER,
        savedAt: Date.now(),
        userId,
        state,
      });
    }, 600);
  };

  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' && event.type !== 'removed') return;
    if (event.query && !shouldPersistQueryKey(event.query.queryKey)) return;
    schedulePersist();
  });

  return () => {
    if (timer) clearTimeout(timer);
    unsubscribe();
  };
}
