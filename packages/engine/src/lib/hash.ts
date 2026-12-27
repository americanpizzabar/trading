/** 文字列の 32 ビットハッシュ（FNV-1a）。乱数の種や ID に使う。暗号用途には使わない */
export function hash32(s: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 96 ビット分の ID 用ハッシュ（16 進 24 文字） */
export const hashId = (s: string): string => [2166136261, 84696351, 3735928559].map((seed) => hash32(`${s.length}:${s}`, seed).toString(16).padStart(8, '0')).join('');
