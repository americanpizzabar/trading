import { childOf, childrenOf, decodeEntities, parseXml, textOfChild, XmlError } from '../lib/xml';

export interface RssItem {
  title: string;
  description: string;
  link: string;
  /** 項目の識別子。なければ link */
  guid: string;
  /** 公開日時（UNIX ミリ秒）。読み取れなければ null */
  publishedAt: number | null;
}

export interface RssFeed {
  title: string;
  copyright: string | null;
  items: RssItem[];
}

/** 本文などに含まれる HTML タグと文字参照を取り除き、1 行のテキストにする */
export function plainText(s: string): string {
  return decodeEntities(s.replace(/<\/?[a-z][^>]*>/gi, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/** RSS 2.0 を読む。RSS でない文書（HTML のエラーページなど）は XmlError */
export function parseRss(xml: string): RssFeed {
  const root = parseXml(xml.replace(/^\uFEFF/, ''));
  const channel = root.name === 'rss' ? childOf(root, 'channel') : undefined;
  if (!channel) throw new XmlError('RSS ではありません');
  const items: RssItem[] = [];
  for (const el of childrenOf(channel, 'item')) {
    const title = plainText(textOfChild(el, 'title'));
    const link = textOfChild(el, 'link');
    const guid = textOfChild(el, 'guid') || link;
    if (!title || !guid) continue;
    const at = Date.parse(textOfChild(el, 'pubDate'));
    items.push({ title, description: plainText(textOfChild(el, 'description')), link, guid, publishedAt: Number.isFinite(at) ? at : null });
  }
  return { title: plainText(textOfChild(channel, 'title')), copyright: plainText(textOfChild(channel, 'copyright')) || null, items };
}
