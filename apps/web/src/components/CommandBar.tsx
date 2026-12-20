import { useEffect, useMemo, useRef, useState } from 'react';
import { FUNCTIONS, displayTicker, getInstrument, parseCommand, resolveSecurity, searchInstruments, tokenize, type ParsedCommand } from '@atlas/shared';
import { api } from '../lib/api';
import { fmtPrice } from '../lib/format';
import { loadJson, saveJson } from '../lib/user';
import { useNotifications } from '../state/notifications';
import { useSettings } from '../state/settings';
import { useWorkspace } from '../state/workspace';
import { openPanel } from '../workspace/controller';


// コマンドバー（仕様書 4.11）

interface Suggestion {
  key: string;
  code: string;
  label: string;
  hint?: string;
  /** 選択時に入力欄へ入れる文字列（末尾スペースで続けて入力） */
  fill?: string;
  /** 選択時に即実行するコマンド */
  run?: string;
}

const HISTORY_KEY = 'atlas.cmdhistory.v1';
const SECURITY_FUNCS = ['CHART', 'NEWS', 'DES', 'ALERT', 'WATCH'];

export function executeCommand(cmd: ParsedCommand): string | null {
  const notify = useNotifications.getState().push;
  switch (cmd.kind) {
    case 'open': {
      const config: Record<string, unknown> = {};
      if (cmd.panel === 'heatmap' && (cmd.arg === 'US' || cmd.arg === 'JP')) Object.assign(config, { region: cmd.arg, sector: null });
      if (cmd.panel === 'economic' && cmd.arg) Object.assign(config, { country: cmd.arg });
      openPanel(cmd.panel, { symbol: cmd.instrumentId, interval: cmd.interval, config: Object.keys(config).length ? config : undefined });
      return null;
    }
    case 'ask':
      useWorkspace.getState().ask(cmd.question);
      openPanel('assistant');
      return null;
    case 'screen':
      useWorkspace.getState().screen(cmd.expression);
      openPanel('screener');
      return null;
    case 'watch': {
      useSettings.getState().addToWatchlist(cmd.instrumentId);
      const inst = getInstrument(cmd.instrumentId);
      notify({ kind: 'info', title: 'ウォッチリスト', message: `${inst ? displayTicker(inst) : cmd.instrumentId} を追加しました` });
      return null;
    }
    case 'alert': {
      const inst = getInstrument(cmd.instrumentId);
      api
        .createAlert({ kind: 'price', instrumentId: cmd.instrumentId, op: cmd.op, value: cmd.value })
        .then(() => {
          notify({ kind: 'info', title: 'アラートを設定しました', message: `${inst ? displayTicker(inst) : cmd.instrumentId} が ${fmtPrice(cmd.value, inst?.decimals ?? 2)} ${cmd.op === 'above' ? '以上' : '以下'}` });
          void useNotifications.getState().loadAlerts();
        })
        .catch((e: Error) => notify({ kind: 'error', title: 'アラート設定に失敗', message: e.message }));
      return null;
    }
    case 'help':
      openPanel('help');
      return null;
    case 'error':
      return cmd.message;
  }
}

export function CommandBar() {
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [histIdx, setHistIdx] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const suggestions = useMemo<Suggestion[]>(() => {
    const raw = value.trimStart();
    if (!raw) {
      return FUNCTIONS.filter((f) => !f.needsSecurity).map((f) => ({ key: f.code, code: f.code, label: f.label, hint: f.example, run: f.code === 'ASK' ? undefined : f.code, fill: f.code === 'ASK' ? 'ASK ' : undefined }));
    }
    const tokens = tokenize(raw);
    const sec = resolveSecurity(tokens);
    const out: Suggestion[] = [];
    if (sec) {
      const base = tokens.slice(0, sec.consumed).join(' ');
      const rest = tokens.slice(sec.consumed);
      const partial = (rest[0] ?? '').toUpperCase();
      if (rest.length <= 1) {
        for (const code of SECURITY_FUNCS) {
          if (partial && !code.startsWith(partial)) continue;
          const f = FUNCTIONS.find((x) => x.code === code);
          out.push({
            key: `sf-${code}`,
            code: `${displayTicker(sec.instrument)} ${code}`,
            label: `${sec.instrument.nameJa} — ${f?.label ?? code}`,
            run: code === 'ALERT' ? undefined : `${base} ${code}`,
            fill: code === 'ALERT' ? `${base} ALERT >` : undefined,
          });
        }
        if (!partial || 'CHART'.startsWith(partial)) {
          for (const iv of ['1D', '1W', '5M']) out.push({ key: `iv-${iv}`, code: `${displayTicker(sec.instrument)} CHART ${iv}`, label: `${sec.instrument.nameJa} — チャート（${iv}）`, run: `${base} CHART ${iv}` });
        }
      }
    }
    const head = (tokens[0] ?? '').toUpperCase();
    if (tokens.length === 1) {
      for (const f of FUNCTIONS) {
        if (!f.needsSecurity && f.code.startsWith(head)) out.push({ key: `f-${f.code}`, code: f.code, label: f.label, hint: f.example, run: f.code === 'ASK' ? undefined : f.code, fill: f.code === 'ASK' ? 'ASK ' : undefined });
      }
    }
    if (!sec || tokens.length === 1) {
      for (const h of searchInstruments(raw, 7)) {
        if (sec && h.instrument.id === sec.instrument.id) continue;
        out.push({ key: `i-${h.instrument.id}`, code: displayTicker(h.instrument), label: h.instrument.nameJa, hint: h.instrument.nameEn, fill: `${displayTicker(h.instrument)} ` });
      }
    }
    return out.slice(0, 12);
  }, [value]);

  const submit = (text: string) => {
    const t = text.trim();
    if (!t) return;
    const err = executeCommand(parseCommand(t));
    setError(err);
    if (!err) {
      const hist = loadJson<string[]>(HISTORY_KEY, []);
      saveJson(HISTORY_KEY, [t, ...hist.filter((h) => h !== t)].slice(0, 30));
      setValue('');
      setOpen(false);
      setHistIdx(-1);
      inputRef.current?.blur();
    }
  };

  const choose = (s: Suggestion) => {
    if (s.run) submit(s.run);
    else if (s.fill) {
      setValue(s.fill);
      setActive(0);
      inputRef.current?.focus();
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, suggestions.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!value || histIdx >= 0) {
        const hist = loadJson<string[]>(HISTORY_KEY, []);
        const next = Math.min(histIdx + 1, hist.length - 1);
        if (hist[next]) {
          setHistIdx(next);
          setValue(hist[next]);
        }
        return;
      }
      setActive((a) => Math.max(a - 1, -1));
    } else if (e.key === 'Tab' && open && suggestions[active]) {
      e.preventDefault();
      const s = suggestions[active];
      setValue(s.fill ?? `${s.run ?? s.code} `);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // 入力がそのまま実行可能ならそれを優先
      const parsed = parseCommand(value);
      if (parsed.kind !== 'error' || active < 0 || !open || !suggestions[active]) submit(value);
      else choose(suggestions[active] as Suggestion);
    } else if (e.key === 'Escape') {
      setOpen(false);
      inputRef.current?.blur();
    }
  };

  return (
    <div className="cmd">
      <div className="cmd-input">
        <span className="prompt">&gt;</span>
        <input
          ref={inputRef}
          value={value}
          placeholder="銘柄・機能を入力（例: 7203 JP CHART 1D ／ AAPL US NEWS ／ HEAT JP ／ 半導体が下がった理由は？）"
          onChange={(e) => {
            setValue(e.target.value);
            setOpen(true);
            setActive(0);
            setError(null);
            setHistIdx(-1);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKeyDown}
          aria-label="コマンド"
          aria-autocomplete="list"
          spellCheck={false}
          autoComplete="off"
        />
        <kbd className="hide-sm">Ctrl K</kbd>
      </div>
      {open && (suggestions.length > 0 || error) && (
        <div className="cmd-menu" role="listbox">
          {error && <div className="cmd-error">{error}</div>}
          {suggestions.map((s, i) => (
            <div
              key={s.key}
              role="option"
              aria-selected={i === active}
              className={`cmd-item ${i === active ? 'active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(s);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="code">{s.code}</span>
              <span>{s.label}</span>
              <span className="dim num" style={{ fontSize: 10.5 }}>
                {s.hint}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
