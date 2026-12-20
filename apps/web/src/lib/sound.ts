// アラート音（WebAudio で短いビープを合成。外部音源ファイルは使わない）

let ctx: AudioContext | null = null;

export function beep(kind: 'alert' | 'flash' = 'alert'): void {
  try {
    ctx ??= new AudioContext();
    const now = ctx.currentTime;
    const freqs = kind === 'flash' ? [880, 1320] : [660, 990];
    freqs.forEach((f, i) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      const t0 = now + i * 0.12;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.12, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(t0);
      osc.stop(t0 + 0.12);
    });
  } catch {
    /* 音声非対応環境では無視 */
  }
}
