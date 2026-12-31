// Scoped IndexedDB outbox for offline test answer recovery (T-22)
// Cleared cleanly on logout so shared school computers never leak another learner's draft answers.

const DB_NAME = 'ai_offline_outbox_v1';
const STORE_NAME = 'pending_responses';

export interface OutboxEntry {
  key: string; // `${userId}::${attemptId}::${itemId}`
  userId: string;
  attemptId: string;
  itemId: string;
  answer: Record<string, unknown>;
  answeredAt: string;
  timeSpentS: number;
  flagged: boolean;
  deviceToken?: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueOfflineResponse(entry: OutboxEntry): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful fallback if IndexedDB unavailable in private browser mode
  }
}

export async function listOfflineResponses(userId: string, attemptId: string): Promise<OutboxEntry[]> {
  try {
    const db = await openDb();
    return await new Promise<OutboxEntry[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const all = (req.result ?? []) as OutboxEntry[];
        resolve(all.filter((e) => e.userId === userId && e.attemptId === attemptId));
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function removeOfflineResponse(key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

export async function clearAllOfflineData(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}
