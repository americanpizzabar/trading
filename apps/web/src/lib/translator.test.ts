import { describe, expect, it, vi } from 'vitest';
import { OnDeviceTranslator, translatorApi, UNSUPPORTED, type TranslationSnapshot, type TranslatorApi, type TranslatorSession } from './translator';

const tick = () => new Promise((r) => setTimeout(r, 0));
const domError = (name: string) => new DOMException('test', name);

function setup(opts: { api?: Partial<TranslatorApi> | null; translate?: (t: string) => Promise<string>; stallMs?: number } = {}) {
  const state: TranslationSnapshot = { status: 'off', progress: null, texts: {} };
  const history: string[] = [];
  const notices: string[] = [];
  const remembered: boolean[] = [];
  const wanted: string[] = ['Yen Falls', 'Oil Climbs'];
  const session: TranslatorSession = { translate: vi.fn(opts.translate ?? (async (t: string) => ` 訳:${t} `)), destroy: vi.fn() };
  const api: TranslatorApi | null =
    opts.api === null ? null : { availability: vi.fn(async () => 'available' as const), create: vi.fn(async () => session), ...opts.api };
  const translator = new OnDeviceTranslator({
    api: () => api,
    wanted: () => wanted,
    onChange: (patch) => {
      Object.assign(state, patch);
      if (patch.status) history.push(patch.status);
    },
    notify: (m) => notices.push(m),
    remember: (on) => remembered.push(on),
    ...(opts.stallMs ? { stallMs: opts.stallMs } : {}),
  });
  return { translator, state, history, notices, remembered, wanted, session, api };
}

describe('OnDeviceTranslator', () => {
  it('finds the API only in browsers that have it', () => {
    expect(translatorApi({})).toBeNull();
    const Translator = {} as TranslatorApi;
    expect(translatorApi({ Translator })).toBe(Translator);
  });

  it('explains what to do when the browser has no translator', () => {
    const { translator, state, notices, remembered } = setup({ api: null });
    translator.toggle();
    expect(notices).toEqual([UNSUPPORTED]);
    expect(state.status).toBe('off');
    expect(remembered).toEqual([]);
  });

  it('starts while the click is still being handled and translates in order', async () => {
    const { translator, state, history, remembered, session, api } = setup();
    translator.toggle();
    // ダウンロードにはユーザーの操作が必要なため、押された処理の中で create を呼ぶ
    expect(api?.create).toHaveBeenCalledWith(expect.objectContaining({ sourceLanguage: 'en', targetLanguage: 'ja' }));
    await tick();
    expect(history).toEqual(['preparing', 'on']);
    expect(state.texts).toEqual({ 'Yen Falls': '訳:Yen Falls', 'Oil Climbs': '訳:Oil Climbs' });
    expect(vi.mocked(session.translate).mock.calls.map(([t]) => t)).toEqual(['Yen Falls', 'Oil Climbs']);
    expect(remembered).toEqual([true]);
  });

  it('translates new stories only and forgets the ones that are gone', async () => {
    const { translator, state, wanted, session } = setup();
    translator.toggle();
    await tick();
    wanted.splice(0, 2, 'Gold Steady', 'Oil Climbs');
    await translator.pump();
    expect(state.texts).toEqual({ 'Oil Climbs': '訳:Oil Climbs', 'Gold Steady': '訳:Gold Steady' });
    expect(session.translate).toHaveBeenCalledTimes(3);
  });

  it('reports the download as a fraction', async () => {
    const monitor = new EventTarget();
    let finish = (_s: TranslatorSession) => {};
    const { translator, state, session } = setup({
      api: {
        create: (o) => {
          o.monitor?.(monitor);
          return new Promise((r) => (finish = r));
        },
      },
    });
    translator.toggle();
    const progress = (loaded: number, total: number) => monitor.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded, total }));
    progress(0.25, 1);
    expect(state).toMatchObject({ status: 'preparing', progress: 0.25 });
    progress(30, 40);
    expect(state.progress).toBe(0.75);
    finish(session);
    await tick();
    expect(state).toMatchObject({ status: 'on', progress: null });
  });

  it('cancels while preparing and throws away a session that arrives late', async () => {
    let signal: AbortSignal | undefined;
    let finish = (_s: TranslatorSession) => {};
    const { translator, state, notices, remembered, session } = setup({
      api: {
        create: (o) => {
          signal = o.signal;
          return new Promise((r) => (finish = r));
        },
      },
    });
    translator.toggle();
    translator.toggle();
    expect(signal?.aborted).toBe(true);
    finish(session);
    await tick();
    expect(session.destroy).toHaveBeenCalledOnce();
    expect(session.translate).not.toHaveBeenCalled();
    expect(state.status).toBe('off');
    expect(notices).toEqual([]);
    expect(remembered).toEqual([false]);
  });

  it('can be turned off and on again even if a translation never finishes', async () => {
    let hang = true;
    const { translator, state } = setup({ translate: (t) => (hang ? new Promise(() => {}) : Promise.resolve(`訳:${t}`)), api: {} });
    translator.toggle();
    await tick();
    expect(state).toMatchObject({ status: 'on', texts: {} });
    translator.toggle();
    hang = false;
    // 2 回目は別のセッションになる
    const fresh: TranslatorSession = { translate: async (t) => `訳:${t}`, destroy: () => {} };
    vi.mocked((translator as unknown as { deps: { api: () => TranslatorApi } }).deps.api().create).mockResolvedValueOnce(fresh);
    translator.toggle();
    await tick();
    expect(state.texts).toEqual({ 'Yen Falls': '訳:Yen Falls', 'Oil Climbs': '訳:Oil Climbs' });
  });

  it.each([
    ['NotAllowedError', 'ブラウザーに止められました'],
    ['NotSupportedError', 'この端末では翻訳を使えませんでした'],
    ['NetworkError', '（NetworkError）'],
  ])('explains %s and turns itself off', async (name, text) => {
    const { translator, state, notices, remembered } = setup({ api: { create: () => Promise.reject(domError(name)) } });
    translator.toggle();
    await tick();
    expect(state.status).toBe('off');
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain(text);
    expect(remembered).toEqual([]);
  });

  it('keeps the original for a story it cannot translate, and stops after repeated failures', async () => {
    const { translator, state, notices, wanted } = setup({
      translate: async (t) => {
        if (t.startsWith('Bad')) throw domError('UnknownError');
        return `訳:${t}`;
      },
    });
    wanted.splice(0, 2, 'Bad 1', 'Good', 'Bad 2', 'Bad 3', 'Bad 4', 'Never Reached');
    translator.toggle();
    await tick();
    expect(state.texts).toEqual({ 'Bad 1': '', Good: '訳:Good', 'Bad 2': '', 'Bad 3': '' });
    expect(state.status).toBe('off');
    expect(notices).toEqual([expect.stringContaining('続けて失敗')]);
  });

  it('resumes by itself only when nothing has to be downloaded', async () => {
    const ready = setup();
    await ready.translator.resume();
    await tick();
    expect(ready.state.status).toBe('on');

    const notReady = setup({ api: { availability: async () => 'downloadable' } });
    await notReady.translator.resume();
    expect(notReady.api?.create).not.toHaveBeenCalled();

    const refused = setup({ api: { create: () => Promise.reject(domError('NotAllowedError')) } });
    await refused.translator.resume();
    expect(refused.state.status).toBe('off');
    expect(refused.notices).toEqual([]);

    await setup({ api: null }).translator.resume();
  });

  it('says so when the preparation makes no progress', async () => {
    const { translator, notices, state } = setup({ api: { create: () => new Promise(() => {}) }, stallMs: 10 });
    translator.toggle();
    await vi.waitFor(() => expect(notices).toHaveLength(1));
    expect(notices[0]).toContain('時間がかかっています');
    expect(state.status).toBe('preparing');
    await new Promise((r) => setTimeout(r, 40));
    expect(notices).toHaveLength(1);
    translator.toggle();
    expect(state.status).toBe('off');
  });
});
