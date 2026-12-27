import { Emitter } from '../lib/emitter';
import { getInstrument, type Alert, type AlertCondition, type AlertTrigger, type NewsArticle, type Quote } from '@atlas/shared';
import { newId } from '../lib/rng';

// アラートエンジン（仕様書 4.9）
// 条件が「偽 → 真」に変わった瞬間に発火する。repeat=true の場合は条件が偽に戻ると再アームされる。

export interface AlertFire {
  userId: string;
  trigger: AlertTrigger;
}

const MAX_ALERTS_PER_USER = 100;

export class AlertValidationError extends Error {}

export function validateCondition(c: unknown): AlertCondition {
  if (!c || typeof c !== 'object') throw new AlertValidationError('condition が必要です');
  const o = c as Record<string, unknown>;
  if (o.kind === 'price' || o.kind === 'changePct') {
    if (typeof o.instrumentId !== 'string' || !getInstrument(o.instrumentId)) throw new AlertValidationError('instrumentId が不正です');
    if (o.op !== 'above' && o.op !== 'below') throw new AlertValidationError('op は above / below です');
    if (typeof o.value !== 'number' || !Number.isFinite(o.value)) throw new AlertValidationError('value は数値です');
    return { kind: o.kind, instrumentId: o.instrumentId, op: o.op, value: o.value };
  }
  if (o.kind === 'news') {
    const instrumentId = typeof o.instrumentId === 'string' && o.instrumentId ? o.instrumentId : undefined;
    if (instrumentId && !getInstrument(instrumentId)) throw new AlertValidationError('instrumentId が不正です');
    const keyword = typeof o.keyword === 'string' && o.keyword.trim() ? o.keyword.trim() : undefined;
    const minImpact = typeof o.minImpact === 'number' ? o.minImpact : undefined;
    if (!instrumentId && !keyword && minImpact === undefined) throw new AlertValidationError('ニュースアラートには銘柄・キーワード・最低インパクトのいずれかが必要です');
    return { kind: 'news', instrumentId, keyword, minImpact };
  }
  throw new AlertValidationError('kind は price / changePct / news です');
}

export class AlertEngine extends Emitter {
  private readonly alerts = new Map<string, Alert>();
  /** repeat アラートの「条件が真だった」状態 */
  private readonly latched = new Set<string>();

  constructor(private readonly now: () => number = Date.now) {
    super();
  }

  /** 保存用に、すべてのアラートを取り出す（変わったときに 'change' を出す） */
  all(): Alert[] {
    return [...this.alerts.values()];
  }

  /** 保存しておいたアラートを読み込む。銘柄がなくなったものなど、使えないものは捨てる */
  restore(saved: Alert[]): void {
    for (const a of saved.slice(0, MAX_ALERTS_PER_USER)) {
      try {
        this.alerts.set(a.id, { ...a, condition: validateCondition(a.condition) });
      } catch {
        // 使えないアラート
      }
    }
  }

  create(userId: string, condition: AlertCondition, opts: { repeat?: boolean; note?: string } = {}): Alert {
    if (this.list(userId).length >= MAX_ALERTS_PER_USER) throw new AlertValidationError(`アラートは最大 ${MAX_ALERTS_PER_USER} 件です`);
    const alert: Alert = {
      id: newId('al'),
      userId,
      condition,
      createdAt: this.now(),
      status: 'active',
      triggeredAt: null,
      repeat: opts.repeat ?? condition.kind === 'news',
      note: opts.note,
    };
    this.alerts.set(alert.id, alert);
    this.emit('change');
    return alert;
  }

  list(userId: string): Alert[] {
    return [...this.alerts.values()].filter((a) => a.userId === userId).sort((a, b) => b.createdAt - a.createdAt);
  }

  delete(userId: string, id: string): boolean {
    const a = this.alerts.get(id);
    if (!a || a.userId !== userId) return false;
    this.alerts.delete(id);
    this.latched.delete(id);
    this.emit('change');
    return true;
  }

  onQuotes(quotes: Quote[]): void {
    if (this.alerts.size === 0) return;
    const byId = new Map(quotes.map((q) => [q.id, q]));
    for (const a of this.alerts.values()) {
      const c = a.condition;
      if (a.status !== 'active' || c.kind === 'news') continue;
      const q = byId.get(c.instrumentId);
      if (!q) continue;
      const v = c.kind === 'price' ? q.last : q.changePct;
      const hit = c.op === 'above' ? v >= c.value : v <= c.value;
      if (!hit) {
        this.latched.delete(a.id);
        continue;
      }
      if (this.latched.has(a.id)) continue;
      const name = getInstrument(c.instrumentId)?.nameJa ?? c.instrumentId;
      const what = c.kind === 'price' ? `価格 ${q.last}` : `騰落率 ${q.changePct.toFixed(2)}%`;
      const dir = c.op === 'above' ? '以上' : '以下';
      this.fire(a, `${name}: ${what}（条件 ${c.value}${c.kind === 'changePct' ? '%' : ''}${dir}）`, { instrumentId: c.instrumentId });
    }
  }

  onNews(article: NewsArticle): void {
    for (const a of this.alerts.values()) {
      const c = a.condition;
      if (a.status !== 'active' || c.kind !== 'news') continue;
      if (c.instrumentId && !article.tickers.includes(c.instrumentId)) continue;
      if (c.minImpact !== undefined && (article.impact ?? 0) < c.minImpact) continue;
      if (c.keyword) {
        const hay = `${article.headline} ${article.headlineJa ?? ''} ${article.body}`.toLowerCase();
        if (!hay.includes(c.keyword.toLowerCase())) continue;
      }
      this.fire(a, `ニュース: ${article.headlineJa ?? article.headline}`, { articleId: article.id, instrumentId: c.instrumentId });
    }
  }

  private fire(a: Alert, message: string, extra: { instrumentId?: string; articleId?: string }): void {
    const ts = this.now();
    a.triggeredAt = ts;
    if (a.repeat) {
      if (a.condition.kind !== 'news') this.latched.add(a.id);
    } else {
      a.status = 'triggered';
    }
    const fire: AlertFire = { userId: a.userId, trigger: { alertId: a.id, message, ts, ...extra } };
    this.emit('fire', fire);
    this.emit('change');
  }
}
