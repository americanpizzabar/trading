import { useEffect, useRef, useState } from 'react';
import { displayTicker, getInstrument, searchInstruments } from '@atlas/shared';

/** パネル内の銘柄切替（オートコンプリート付き） */
export function SymbolPicker({ value, onChange, buttonLabel }: { value?: string; onChange: (id: string) => void; buttonLabel?: string }) {
  const inst = value ? getInstrument(value) : undefined;
  const [editing, setEditing] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const hits = q ? searchInstruments(q, 8) : [];

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const choose = (id: string) => {
    onChange(id);
    setEditing(false);
    setQ('');
  };

  if (!editing && buttonLabel) {
    return (
      <button className="btn" onClick={() => setEditing(true)}>
        {buttonLabel}
      </button>
    );
  }
  if (!editing) {
    return (
      <button className="btn" onClick={() => setEditing(true)} title="銘柄を変更">
        <span className="num" style={{ color: 'var(--accent)', fontWeight: 600 }}>
          {inst ? displayTicker(inst) : value}
        </span>
        <span className="muted hide-sm" style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {inst?.nameJa}
        </span>
      </button>
    );
  }
  return (
    <div style={{ position: 'relative' }}>
      <input
        ref={inputRef}
        className="input num"
        style={{ width: 170 }}
        placeholder="銘柄コード・名称"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onBlur={() => setTimeout(() => setEditing(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setEditing(false);
          if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, hits.length - 1));
          if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
          if (e.key === 'Enter' && hits[active]) choose(hits[active].instrument.id);
        }}
      />
      {hits.length > 0 && (
        <div className="cmd-menu" style={{ top: 28, width: 300 }}>
          {hits.map((h, i) => (
            <div
              key={h.instrument.id}
              className={`cmd-item ${i === active ? 'active' : ''}`}
              style={{ gridTemplateColumns: '90px 1fr' }}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(h.instrument.id);
              }}
            >
              <span className="code">{displayTicker(h.instrument)}</span>
              <span>{h.instrument.nameJa}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
