import { describe, expect, it } from 'vitest';
import { buildProviders, DisabledProvider, type ProviderDeps } from '@atlas/engine';
import { loadConfig } from './config';

describe('real data settings', () => {
  const config = (env: NodeJS.ProcessEnv) => loadConfig({ ATLAS_REAL_DATA: 'on', ...env }).realData;
  const deps: ProviderDeps = { news: { tag: (a) => a, publish: () => true, replace: () => undefined, remove: () => undefined } };
  const messages = (r: ReturnType<typeof buildProviders>) => Object.fromEntries(r.statusOnly.map((p) => [p.id, p.status().message]));

  it('needs no key for Bloomberg and Coinbase, and lists the rest with setup hints', () => {
    const r = buildProviders(config({ FRED_API_KEY: 'k' }), deps);
    expect(r.market.map((p) => p.id)).toEqual(['coinbase', 'fred']);
    expect(r.bloomberg).not.toBeNull();
    expect(r.edinet).toBeNull();
    expect(r.statusOnly.map((p) => [p.id, p.status().state])).toEqual([
      ['bloomberg', 'starting'],
      ['jquants', 'disabled'],
      ['edinet', 'disabled'],
    ]);
    expect(messages(r).jquants).toContain('JQUANTS_API_KEY');
    // S&P 500 などの第三者系列は個人利用として既定で使い、止めることもできる
    expect(r.market[1]?.candidates().has('SPX')).toBe(true);
    expect(buildProviders(config({ FRED_API_KEY: 'k', ATLAS_FRED_PERSONAL_SERIES: 'off' }), deps).market[1]?.candidates().has('SPX')).toBe(false);
  });

  it('can switch keyless sources off', () => {
    const r = buildProviders(config({ ATLAS_COINBASE: 'off', ATLAS_BLOOMBERG_RSS: 'off' }), deps);
    expect(r.market).toEqual([]);
    expect(r.bloomberg).toBeNull();
    expect(messages(r)).toMatchObject({ bloomberg: 'ATLAS_BLOOMBERG_RSS=off のため無効', coinbase: 'ATLAS_COINBASE=off のため無効' });
  });

  it('keeps everything simulated unless real data is switched on for a private server', () => {
    const keys = { JQUANTS_API_KEY: 'k', FRED_API_KEY: 'k', EDINET_API_KEY: 'k' };
    for (const [env, hint] of [
      [{ ...keys, ATLAS_REAL_DATA: 'off' }, 'ATLAS_REAL_DATA=on'],
      [{ ...keys, HOST: '0.0.0.0' }, 'ATLAS_PASSWORD'],
    ] as const) {
      const r = buildProviders(config(env), deps);
      expect(r.market).toEqual([]);
      expect([r.bloomberg, r.edinet]).toEqual([null, null]);
      expect(r.statusOnly.every((p) => p instanceof DisabledProvider)).toBe(true);
      for (const m of Object.values(messages(r))) expect(m).toContain(hint);
    }
  });
});
