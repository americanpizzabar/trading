// RSS などの小さな XML を読むための最小限のパーサー。
// 外部から届く文書を読むため、実体の定義（DOCTYPE）は受け付けず、大きさと深さに上限を設ける。

export interface XmlElement {
  /** 名前空間の接頭辞を含む要素名（例: dc:creator） */
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  /** 直下のテキスト（CDATA を含む。子要素のテキストは含まない） */
  text: string;
}

export class XmlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XmlError';
  }
}

const MAX_LENGTH = 5_000_000;
const MAX_DEPTH = 64;

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** 文字参照（&amp; &#39; &#x27; など）を文字に戻す。知らない名前はそのまま残す */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (whole, ref: string) => {
    if (ref[0] !== '#') return NAMED[ref.toLowerCase()] ?? whole;
    const code = ref[1] === 'x' || ref[1] === 'X' ? Number.parseInt(ref.slice(2), 16) : Number(ref.slice(1));
    const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return valid ? String.fromCodePoint(code) : whole;
  });
}

/** タグの終わり（>）の位置。引用符の中の > は無視する */
function tagEnd(src: string, from: number): number {
  let quote = '';
  for (let i = from; i < src.length; i++) {
    const c = src[i] as string;
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i;
  }
  throw new XmlError('タグが閉じられていません');
}

function until(src: string, end: string, from: number): number {
  const i = src.indexOf(end, from);
  if (i < 0) throw new XmlError(`${end} が見つかりません`);
  return i;
}

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1] as string] = decodeEntities(m[2] ?? m[3] ?? '');
  return out;
}

/** XML 文書を読み、最上位の要素を返す。壊れた文書・HTML は XmlError */
export function parseXml(src: string): XmlElement {
  if (src.length > MAX_LENGTH) throw new XmlError('文書が大きすぎます');
  const doc: XmlElement = { name: '', attrs: {}, children: [], text: '' };
  const stack: XmlElement[] = [doc];
  const top = () => stack[stack.length - 1] as XmlElement;
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      top().text += decodeEntities(src.slice(i));
      break;
    }
    if (lt > i) top().text += decodeEntities(src.slice(i, lt));
    if (src.startsWith('<![CDATA[', lt)) {
      const end = until(src, ']]>', lt + 9);
      top().text += src.slice(lt + 9, end);
      i = end + 3;
    } else if (src.startsWith('<!--', lt)) {
      i = until(src, '-->', lt + 4) + 3;
    } else if (src.startsWith('<?', lt)) {
      i = until(src, '?>', lt + 2) + 2;
    } else if (src.startsWith('<!', lt)) {
      throw new XmlError('DOCTYPE を含む文書は受け付けません');
    } else if (src.startsWith('</', lt)) {
      const end = tagEnd(src, lt + 2);
      const name = src.slice(lt + 2, end).trim();
      if (stack.length < 2 || top().name !== name) throw new XmlError(`終了タグが対応していません: ${name.slice(0, 40)}`);
      stack.pop();
      i = end + 1;
    } else {
      const end = tagEnd(src, lt + 1);
      const selfClosing = src[end - 1] === '/';
      const inner = src.slice(lt + 1, selfClosing ? end - 1 : end);
      const name = /^[^\s/]+/.exec(inner)?.[0];
      if (!name) throw new XmlError('要素名がありません');
      const el: XmlElement = { name, attrs: parseAttrs(inner.slice(name.length)), children: [], text: '' };
      top().children.push(el);
      if (!selfClosing) {
        if (stack.length >= MAX_DEPTH) throw new XmlError('入れ子が深すぎます');
        stack.push(el);
      }
      i = end + 1;
    }
  }
  if (stack.length !== 1) throw new XmlError(`要素が閉じられていません: ${top().name.slice(0, 40)}`);
  const root = doc.children[0];
  if (!root) throw new XmlError('要素がありません');
  return root;
}

export const childOf = (el: XmlElement, name: string): XmlElement | undefined => el.children.find((c) => c.name === name);
export const childrenOf = (el: XmlElement, name: string): XmlElement[] => el.children.filter((c) => c.name === name);
export const textOfChild = (el: XmlElement, name: string): string => childOf(el, name)?.text.trim() ?? '';
