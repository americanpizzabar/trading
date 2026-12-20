// 匿名ユーザー ID（MVP では認証なし。アラートの所有者識別に使う）

const KEY = 'atlas.user.v1';

function randomId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return 'u-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

let cached: string | null = null;

export function getUserId(): string {
  if (cached) return cached;
  let id: string | null = null;
  try {
    id = localStorage.getItem(KEY);
  } catch {
    // ストレージが使えない環境ではセッション限りの ID を使う
  }
  if (!id || !/^[\w-]{8,64}$/.test(id)) {
    id = randomId();
    try {
      localStorage.setItem(KEY, id);
    } catch {
      /* noop */
    }
  }
  cached = id;
  return id;
}

/** localStorage の安全な読み書き */
export function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function saveJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* noop */
  }
}

export function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* noop */
  }
}
