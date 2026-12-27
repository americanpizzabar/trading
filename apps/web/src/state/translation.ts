import { create } from 'zustand';
import type { NewsArticle } from '@atlas/shared';
import { OnDeviceTranslator, translatorApi, type TranslationSnapshot } from '../lib/translator';
import { loadJson, saveJson } from '../lib/user';
import { useNews } from './news';
import { useNotifications } from './notifications';

// 英語ニュースの日本語訳（端末内翻訳）の状態

const KEY = 'atlas.translate.v1';

export const useTranslation = create<TranslationSnapshot>()(() => ({ status: 'off', progress: null, texts: {} }));

/** 日本語の見出しがまだ付いていない英語の記事 */
export const needsTranslation = (a: NewsArticle) => a.language === 'en' && a.headlineJa == null;

const translator = new OnDeviceTranslator({
  api: translatorApi,
  // 見出しを先に、概要を後に訳す
  wanted: () => {
    const articles = useNews.getState().articles.filter(needsTranslation);
    return [...articles.map((a) => a.headline), ...articles.map((a) => a.body)].filter((t) => t.trim() !== '');
  },
  onChange: (patch) => useTranslation.setState(patch),
  notify: (message) => useNotifications.getState().push({ kind: 'info', title: '日本語訳', message }),
  remember: (on) => saveJson(KEY, on),
});

useNews.subscribe(() => void translator.pump());
if (loadJson(KEY, false)) void translator.resume();

export const toggleTranslation = () => translator.toggle();

/** 記事の端末内翻訳。なければ null（原文を表示する） */
export function useLocalTranslation(a: NewsArticle | null | undefined): { headline: string | null; body: string | null } {
  const source = a && needsTranslation(a) ? a : null;
  const headline = useTranslation((s) => (source && s.status === 'on' ? s.texts[source.headline] : undefined));
  const body = useTranslation((s) => (source && s.status === 'on' ? s.texts[source.body] : undefined));
  return { headline: headline || null, body: body || null };
}
