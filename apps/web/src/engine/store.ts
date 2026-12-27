// ブラウザーに小さなデータを保存する（IndexedDB）。使えない環境では、その場限りのメモリーに置く

const DB_NAME = 'atlas-engine';
const TABLE = 'kv';

function wait<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class KeyValueStore {
  private readonly memory = new Map<string, unknown>();
  private db: Promise<IDBDatabase | null> | null = null;

  private open(): Promise<IDBDatabase | null> {
    this.db ??= (async () => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(TABLE);
        return await wait(req);
      } catch {
        // プライベートブラウズなど
        return null;
      }
    })();
    return this.db;
  }

  async get<T>(key: string): Promise<T | null> {
    const db = await this.open();
    if (!db) return (this.memory.get(key) as T | undefined) ?? null;
    return ((await wait(db.transaction(TABLE).objectStore(TABLE).get(key))) as T | undefined) ?? null;
  }

  async set(key: string, value: unknown): Promise<void> {
    const db = await this.open();
    if (!db) this.memory.set(key, value);
    else await wait(db.transaction(TABLE, 'readwrite').objectStore(TABLE).put(value, key));
  }
}
