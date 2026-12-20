import { useEffect, useRef, useState, type ReactNode } from 'react';

/** 値が変化したときに背景を一瞬点灯させる（ANM-01） */
export function Flash({ value, children, className = '' }: { value: number | null | undefined; children: ReactNode; className?: string }) {
  const prev = useRef(value);
  const [state, setState] = useState<{ dir: 'up' | 'down' | null; n: number }>({ dir: null, n: 0 });
  useEffect(() => {
    const p = prev.current;
    prev.current = value;
    if (p == null || value == null || p === value) return;
    setState((s) => ({ dir: value > p ? 'up' : 'down', n: s.n + 1 }));
  }, [value]);
  return (
    <span key={state.n} className={`${className} ${state.dir ? `flash-${state.dir}` : ''}`}>
      {children}
    </span>
  );
}
