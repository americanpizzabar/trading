import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AssistantCitation, AssistantMessage, AssistantResponse } from '@atlas/shared';
import { api } from '../lib/api';
import { loadJson, saveJson } from '../lib/user';
import { useMarket } from '../state/market';
import { useUi } from '../state/ui';
import { useWorkspace } from '../state/workspace';
import { openPanel } from '../workspace/controller';
import type { PanelHandle } from '../workspace/types';

// AI アシスタント（仕様書 4.10）— 回答には必ず出典を付ける

interface ChatItem {
  role: 'user' | 'assistant';
  content: string;
  citations?: AssistantCitation[];
  engine?: AssistantResponse['engine'];
  error?: boolean;
}

const SUGGESTIONS = [
  '今日の日経平均の動きを要約して',
  '半導体株が動いた理由は？',
  '今週の重要な経済指標は？',
  'ドル円に影響しそうなニュースは？',
  'トヨタ（7203）の最新ニュースと株価は？',
];

const STORE_KEY = 'atlas.chat.v1';

function openCitation(c: AssistantCitation) {
  if (c.kind === 'news') useUi.getState().openArticle(c.id);
  else if (c.kind === 'quote') openPanel('chart', { symbol: c.id });
  else openPanel('economic');
}

/** **太字** と [n] 出典記号を React ノードに変換 */
function inline(text: string, citations: AssistantCitation[]): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|\[(\d{1,2})\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] != null) out.push(<strong key={k++}>{m[1]}</strong>);
    else {
      const n = Number(m[2]);
      const c = citations[n - 1];
      out.push(
        c ? (
          <sup key={k++} className="cite" onClick={() => openCitation(c)} title={c.label}>
            [{n}]
          </sup>
        ) : (
          `[${n}]`
        ),
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** 簡易 Markdown（見出し・箇条書き・段落） */
function RichText({ text, citations }: { text: string; citations: AssistantCitation[] }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) {
      const items = list;
      blocks.push(
        <ul key={blocks.length}>
          {items.map((l, i) => (
            <li key={i}>{inline(l, citations)}</li>
          ))}
        </ul>,
      );
      list = [];
    }
  };
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    const bullet = /^\s*(?:[-*・•]|\d+\.)\s+(.*)$/.exec(line);
    if (bullet) {
      list.push(bullet[1] ?? '');
      continue;
    }
    flush();
    if (!line.trim()) continue;
    const h = /^#{1,4}\s+(.*)$/.exec(line);
    if (h) blocks.push(<h4 key={blocks.length}>{inline(h[1] ?? '', citations)}</h4>);
    else blocks.push(<p key={blocks.length}>{inline(line, citations)}</p>);
  }
  flush();
  return <>{blocks}</>;
}

export function AssistantPanel(_props: { panel: PanelHandle }) {
  const [items, setItems] = useState<ChatItem[]>(() => loadJson<ChatItem[]>(STORE_KEY, []));
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const llm = useMarket((s) => s.llm);
  const pending = useWorkspace((s) => s.pendingQuestion);
  const bodyRef = useRef<HTMLDivElement>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => {
    saveJson(STORE_KEY, items.slice(-30));
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight, behavior: 'smooth' });
  }, [items, busy]);

  const send = async (question: string) => {
    const q = question.trim();
    if (!q || busy) return;
    const history: ChatItem[] = [...itemsRef.current.filter((i) => !i.error), { role: 'user', content: q }];
    setItems((prev) => [...prev, { role: 'user', content: q }]);
    setInput('');
    setBusy(true);
    try {
      const messages: AssistantMessage[] = history.slice(-12).map((i) => ({ role: i.role, content: i.content }));
      const res = await api.chat(messages);
      setItems((prev) => [...prev, { role: 'assistant', content: res.answer, citations: res.citations, engine: res.engine }]);
    } catch (e) {
      setItems((prev) => [...prev, { role: 'assistant', content: (e as Error).message, error: true }]);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!pending) return;
    useWorkspace.getState().consumeQuestion(pending.id);
    void send(pending.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  return (
    <div className="panel">
      <div className="panel-toolbar">
        <span className="title">AI アシスタント</span>
        <span className={`badge ${llm ? 'ai' : ''}`} title={llm ? 'Claude API に接続しています' : '決まった規則で、市場データとニュースを要約して回答します'}>
          {llm ? 'Claude 接続中' : '簡易モード'}
        </span>
        <span className="spacer" />
        {items.length > 0 && (
          <button className="btn" onClick={() => setItems([])}>
            会話をクリア
          </button>
        )}
      </div>
      <div className="panel-body" ref={bodyRef}>
        <div className="chat">
          {items.length === 0 && (
            <div className="dim" style={{ lineHeight: 1.7 }}>
              市場データ・ニュース・経済指標を参照して回答します。回答の根拠となったニュースは [1] のような番号で示され、クリックで原文を開けます。
            </div>
          )}
          {items.map((m, i) => (
            <div key={i} className={`msg ${m.role}`} style={m.error ? { borderColor: 'var(--down)', color: 'var(--down)' } : undefined}>
              {m.role === 'user' ? (
                m.content
              ) : (
                <>
                  <RichText text={m.content} citations={m.citations ?? []} />
                  {m.citations && m.citations.length > 0 && (
                    <div className="citations">
                      <div className="dim" style={{ fontSize: 10, marginBottom: 2 }}>
                        出典
                      </div>
                      {m.citations.map((c, j) => (
                        <div key={c.id + j} onClick={() => openCitation(c)}>
                          [{j + 1}] {c.label}
                        </div>
                      ))}
                    </div>
                  )}
                  {m.engine && (
                    <div className="dim" style={{ fontSize: 10, marginTop: 6 }}>
                      {m.engine === 'llm' ? '生成: Claude' : '生成: ルールベース（簡易モード）'}
                    </div>
                  )}
                </>
              )}
            </div>
          ))}
          {busy && (
            <div className="msg assistant typing" aria-label="回答を生成中">
              <span />
              <span />
              <span />
            </div>
          )}
        </div>
      </div>
      <div className="chat-suggest">
        {SUGGESTIONS.map((s) => (
          <button key={s} className="chip" style={{ fontFamily: 'var(--font-ui)' }} onClick={() => void send(s)} disabled={busy}>
            {s}
          </button>
        ))}
      </div>
      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="例: 今日の半導体株の下落要因は？（Enter で送信 / Shift+Enter で改行）"
          rows={2}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(input);
            }
          }}
          aria-label="質問を入力"
        />
        <button className="btn primary" type="submit" disabled={busy || !input.trim()}>
          送信
        </button>
      </form>
      <div className="dim" style={{ fontSize: 10, padding: '0 8px 6px' }}>
        AI の回答は情報提供のみを目的とし、投資助言ではありません。
      </div>
    </div>
  );
}


