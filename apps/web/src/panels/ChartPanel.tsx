import { useEffect, useMemo, useRef, useState } from 'react';
import { PROVIDER_LABEL, sourceOf, useProvider, useSource, useSources } from '../state/sources';
import { SourceTag } from '../components/SourceTag';
import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  TickMarkType,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type MouseEventParams,
  type SeriesMarker,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  BAR_INTERVAL_SECONDS,
  INDICATORS,
  defaultParams,
  displayTicker,
  getIndicator,
  getInstrument,
  heikinAshi,
  type Bar,
  type BarInterval,
  type Series,
} from '@atlas/shared';
import { api } from '../lib/api';
import { chartView, isDaily, type ChartStyle } from '../lib/chartView';
import { fmtPct, fmtPrice, fmtVolume, dirClass } from '../lib/format';
import { useMarket } from '../state/market';
import { useNews } from '../state/news';
import { useNotifications } from '../state/notifications';
import { useSettings } from '../state/settings';
import { useUi } from '../state/ui';
import { LinkPicker } from '../components/LinkPicker';
import { SymbolPicker } from '../components/SymbolPicker';
import { usePanelConfig, useLinkedSymbol } from '../workspace/controller';
import type { PanelConfig, PanelHandle } from '../workspace/types';

// チャートパネル（仕様書 4.3）

interface IndicatorInst {
  uid: string;
  id: string;
  params: Record<string, number>;
}
interface ChartConfig extends PanelConfig {
  interval: BarInterval;
  style: ChartStyle;
  indicators: IndicatorInst[];
  compare: string[];
  volume: boolean;
  newsMarkers: boolean;
  lines: Record<string, number[]>;
}

const DEFAULTS: ChartConfig = {
  link: 'red',
  interval: '5m',
  style: 'candle',
  indicators: [
    { uid: 'i1', id: 'sma', params: { period: 25 } },
    { uid: 'i2', id: 'sma', params: { period: 75 } },
    { uid: 'i3', id: 'rsi', params: { period: 14 } },
  ],
  compare: [],
  volume: true,
  newsMarkers: true,
  lines: {},
};

const INTERVALS: Array<[BarInterval, string]> = [
  ['1m', '1分'],
  ['5m', '5分'],
  ['15m', '15分'],
  ['1h', '1時間'],
  ['1d', '日足'],
  ['1w', '週足'],
];
const STYLES: Array<[ChartStyle, string]> = [
  ['candle', 'ローソク足'],
  ['heikin', '平均足'],
  ['bar', 'バー'],
  ['line', 'ライン'],
  ['area', 'エリア'],
];
const LIMITS: Record<BarInterval, number> = { '1m': 900, '5m': 700, '15m': 500, '1h': 500, '1d': 400, '1w': 260 };
const PALETTE = ['#4ea1ff', '#ffd166', '#c77dff', '#3ddc84', '#ff7eb6', '#5ce1e6', '#f4a261', '#a0aec0'];
const COMPARE_COLORS = ['#4ea1ff', '#ffd166', '#c77dff'];
const JST = 9 * 3600;

const toTime = (t: number) => (t + JST) as UTCTimestamp;

function bucketOf(tsMs: number, interval: BarInterval): number {
  const t = Math.floor(tsMs / 1000);
  if (interval === '1w') {
    const day = Math.floor(t / 86400) * 86400;
    const dow = (new Date(day * 1000).getUTCDay() + 6) % 7;
    return day - dow * 86400;
  }
  const sec = BAR_INTERVAL_SECONDS[interval];
  return Math.floor(t / sec) * sec;
}

function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string) => cs.getPropertyValue(n).trim() || '#888';
  return {
    bg: v('--bg-panel'),
    text: v('--text-secondary'),
    grid: v('--border'),
    border: v('--border-strong'),
    up: v('--up'),
    down: v('--down'),
    accent: v('--accent'),
    muted: v('--text-muted'),
    info: v('--info'),
  };
}

function withAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  return `#${m[1]}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, '0')}`;
}

function pad(n: number) {
  return String(n).padStart(2, '0');
}

interface IndSeries {
  uid: string;
  key: string;
  series: ISeriesApi<SeriesType>;
  hist: boolean;
  color: string;
}

interface Runtime {
  chart: IChartApi;
  main: ISeriesApi<SeriesType>;
  volume: ISeriesApi<'Histogram'> | null;
  ind: IndSeries[];
  indOut: Record<string, Record<string, Series>>;
  markers: ISeriesMarkersPluginApi<Time> | null;
  priceLines: IPriceLine[];
  bars: Bar[];
  lastVol: number | null;
  hovering: boolean;
}

interface LegendState {
  bar: Bar | null;
  prevClose: number | null;
  idx: number;
}

export function ChartPanel({ panel }: { panel: PanelHandle }) {
  const [cfg, update] = usePanelConfig<ChartConfig>(panel, DEFAULTS);
  const { symbol, link, setSymbol, setLink } = useLinkedSymbol(cfg, update, '7203.T');
  const inst = getInstrument(symbol);
  const decimals = inst?.decimals ?? 2;
  const source = useSource(symbol);
  const provider = useProvider(source.provider);
  const { interval, style } = chartView(source, cfg, cfg.compare.length > 0);
  const theme = useSettings((s) => s.theme);
  const scheme = useSettings((s) => s.scheme);

  const containerRef = useRef<HTMLDivElement>(null);
  const rtRef = useRef<Runtime | null>(null);
  const rangeRef = useRef<{ key: string; range: { from: number; to: number } | null }>({ key: '', range: null });
  const [rtVersion, setRtVersion] = useState(0);
  const [data, setData] = useState<{ key: string; bars: Bar[] } | null>(null);
  const [compareData, setCompareData] = useState<Record<string, Bar[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [tool, setTool] = useState<'none' | 'hline' | 'alert'>('none');
  const [legend, setLegend] = useState<LegendState>({ bar: null, prevClose: null, idx: -1 });
  const [editing, setEditing] = useState<string | null>(null);

  const dataKey = `${symbol}:${interval}`;
  const indicatorsKey = JSON.stringify(cfg.indicators);
  const compareKey = cfg.compare.join(',');

  // ---- データ取得 ----
  useEffect(() => {
    let cancelled = false;
    setError(null);
    api
      .bars(symbol, interval, LIMITS[interval])
      .then((bars) => {
        if (!cancelled) setData({ key: `${symbol}:${interval}`, bars });
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [symbol, interval, reload]);

  // 提供元の読み込みを待っていた銘柄は、最初の価格が届いたら足を取り直す
  const waiting = data?.key === dataKey && data.bars.length === 0;
  const hasQuote = useMarket((s) => s.quotes[symbol] != null);
  useEffect(() => {
    if (waiting && hasQuote) setReload((n) => n + 1);
  }, [waiting, hasQuote]);

  useEffect(() => {
    let cancelled = false;
    if (!compareKey) {
      setCompareData({});
      return;
    }
    Promise.all(cfg.compare.map((id) => api.bars(id, interval, LIMITS[interval]).then((b) => [id, b] as const)))
      .then((entries) => {
        if (!cancelled) setCompareData(Object.fromEntries(entries));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compareKey, interval]);

  // ---- チャート構築 ----
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !data || data.key !== dataKey) return;
    const c = themeColors();
    const intraday = !isDaily(interval);
    const comparing = cfg.compare.length > 0;

    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: c.bg },
        textColor: c.text,
        fontFamily: "'JetBrains Mono', ui-monospace, monospace",
        fontSize: 11,
        attributionLogo: false,
        panes: { separatorColor: c.grid, separatorHoverColor: c.border },
      },
      grid: { vertLines: { color: withAlpha(c.grid, 0.6) }, horzLines: { color: withAlpha(c.grid, 0.6) } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: c.grid, mode: comparing ? PriceScaleMode.Percentage : PriceScaleMode.Normal },
      timeScale: {
        borderColor: c.grid,
        timeVisible: intraday,
        secondsVisible: false,
        rightOffset: 6,
        tickMarkFormatter: (time: Time, type: TickMarkType) => {
          const d = new Date((time as number) * 1000);
          switch (type) {
            case TickMarkType.Year:
              return String(d.getUTCFullYear());
            case TickMarkType.Month:
              return `${d.getUTCMonth() + 1}月`;
            case TickMarkType.DayOfMonth:
              return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
            default:
              return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
          }
        },
      },
      localization: {
        locale: 'ja-JP',
        timeFormatter: (time: Time) => {
          const d = new Date((time as number) * 1000);
          const date = `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}`;
          return intraday ? `${date} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : date;
        },
        priceFormatter: (p: number) => (comparing ? `${p.toFixed(2)}%` : p.toLocaleString('ja-JP', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })),
      },
    });

    const bars = data.bars.map((b) => ({ ...b }));
    const priceFormat = { type: 'price' as const, precision: decimals, minMove: 1 / 10 ** decimals };

    // メイン系列
    let main: ISeriesApi<SeriesType>;
    if (style === 'candle' || style === 'heikin') {
      main = chart.addSeries(CandlestickSeries, {
        upColor: c.up,
        downColor: c.down,
        borderUpColor: c.up,
        borderDownColor: c.down,
        wickUpColor: c.up,
        wickDownColor: c.down,
        priceFormat,
      });
      const src = style === 'heikin' ? heikinAshi(bars) : bars;
      main.setData(src.map((b) => ({ time: toTime(b.time), open: b.open, high: b.high, low: b.low, close: b.close })));
    } else if (style === 'bar') {
      main = chart.addSeries(BarSeries, { upColor: c.up, downColor: c.down, priceFormat });
      main.setData(bars.map((b) => ({ time: toTime(b.time), open: b.open, high: b.high, low: b.low, close: b.close })));
    } else if (style === 'area') {
      main = chart.addSeries(AreaSeries, {
        lineColor: c.accent,
        topColor: withAlpha(c.accent, 0.35),
        bottomColor: withAlpha(c.accent, 0.02),
        lineWidth: 2,
        priceFormat,
      });
      main.setData(bars.map((b) => ({ time: toTime(b.time), value: b.close })));
    } else {
      main = chart.addSeries(LineSeries, { color: c.accent, lineWidth: 2, priceFormat });
      main.setData(bars.map((b) => ({ time: toTime(b.time), value: b.close })));
    }

    // 出来高（メインペインの下部にオーバーレイ）
    let volume: ISeriesApi<'Histogram'> | null = null;
    if (cfg.volume && !comparing && inst?.assetClass !== 'fx' && inst?.assetClass !== 'rate') {
      volume = chart.addSeries(HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
      chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      volume.setData(bars.map((b) => ({ time: toTime(b.time), value: b.volume, color: withAlpha(b.close >= b.open ? c.up : c.down, 0.45) })));
    }

    // 比較銘柄
    cfg.compare.forEach((id, i) => {
      const cb = compareData[id];
      if (!cb) return;
      const s = chart.addSeries(LineSeries, { color: COMPARE_COLORS[i % COMPARE_COLORS.length], lineWidth: 2, title: getInstrument(id)?.symbol ?? id });
      s.setData(cb.map((b) => ({ time: toTime(b.time), value: b.close })));
    });

    // テクニカル指標
    const ind: IndSeries[] = [];
    const indOut: Record<string, Record<string, Series>> = {};
    let paneIndex = 0;
    let colorIdx = 0;
    for (const it of cfg.indicators) {
      const def = getIndicator(it.id);
      if (!def) continue;
      const out = def.compute(bars, { ...defaultParams(def), ...it.params });
      indOut[it.uid] = out;
      const pane = def.placement === 'pane' ? ++paneIndex : 0;
      let first: ISeriesApi<SeriesType> | null = null;
      for (const [key, values] of Object.entries(out)) {
        const hist = key === 'histogram' || key === 'volume';
        const color = PALETTE[colorIdx++ % PALETTE.length] as string;
        const common = { lastValueVisible: def.placement === 'pane', priceLineVisible: false, title: '' };
        const s: ISeriesApi<SeriesType> = hist
          ? chart.addSeries(HistogramSeries, { ...common, color: withAlpha(color, 0.6) }, pane)
          : chart.addSeries(
              LineSeries,
              {
                ...common,
                color,
                lineWidth: 1,
                ...(it.id === 'psar' ? { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 1.5 } : {}),
                ...(key === 'chikou' ? { lineStyle: LineStyle.Dotted } : {}),
              },
              pane,
            );
        const points = [];
        for (let i = 0; i < bars.length; i++) {
          const v = values[i];
          if (v == null || !Number.isFinite(v)) continue;
          const t = toTime((bars[i] as Bar).time);
          points.push(hist ? { time: t, value: v, color: withAlpha(key === 'histogram' ? (v >= 0 ? c.up : c.down) : color, 0.55) } : { time: t, value: v });
        }
        s.setData(points);
        ind.push({ uid: it.uid, key, series: s, hist, color });
        first ??= s;
      }
      if (first && def.levels) {
        for (const lv of def.levels) {
          first.createPriceLine({ price: lv, color: c.muted, lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: '' });
        }
      }
    }
    const panes = chart.panes();
    if (panes.length > 1) {
      panes[0]?.setStretchFactor(3);
      for (let i = 1; i < panes.length; i++) panes[i]?.setStretchFactor(1);
    }

    // 表示範囲の復元
    if (rangeRef.current.key === dataKey && rangeRef.current.range) {
      chart.timeScale().setVisibleLogicalRange(rangeRef.current.range);
    } else {
      const n = bars.length;
      const show = intraday ? 180 : 160;
      if (n > show) chart.timeScale().setVisibleLogicalRange({ from: n - show, to: n + 6 });
      else chart.timeScale().fitContent();
    }
    rangeRef.current.key = dataKey;
    const onRange = () => {
      const r = chart.timeScale().getVisibleLogicalRange();
      rangeRef.current.range = r ? { from: r.from, to: r.to } : null;
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);

    const rt: Runtime = {
      chart,
      main,
      volume,
      ind,
      indOut,
      markers: null,
      priceLines: [],
      bars,
      lastVol: useMarket.getState().quotes[symbol]?.volume ?? null,
      hovering: false,
    };
    rtRef.current = rt;

    // 凡例（クロスヘア追従）
    let raf = 0;
    const onMove = (param: MouseEventParams<Time>) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (param.time == null || param.logical == null) {
          rt.hovering = false;
          const last = rt.bars.length - 1;
          setLegend({ bar: rt.bars[last] ?? null, prevClose: rt.bars[last - 1]?.close ?? null, idx: last });
          return;
        }
        rt.hovering = true;
        const idx = Math.max(0, Math.min(rt.bars.length - 1, Math.round(param.logical)));
        setLegend({ bar: rt.bars[idx] ?? null, prevClose: rt.bars[idx - 1]?.close ?? null, idx });
      });
    };
    chart.subscribeCrosshairMove(onMove);
    const last = bars.length - 1;
    setLegend({ bar: bars[last] ?? null, prevClose: bars[last - 1]?.close ?? null, idx: last });
    setRtVersion((v) => v + 1);

    return () => {
      cancelAnimationFrame(raf);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
      chart.unsubscribeCrosshairMove(onMove);
      rtRef.current = null;
      chart.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, dataKey, compareData, style, indicatorsKey, cfg.volume, theme, scheme]);

  // ---- 水平線・アラート線 ----
  const lines = cfg.lines[symbol] ?? [];
  const alerts = useNotifications((s) => s.alerts);
  const alertLevels = useMemo(
    () =>
      alerts
        .filter((a) => a.status === 'active' && a.condition.kind === 'price' && a.condition.instrumentId === symbol)
        .map((a) => (a.condition.kind === 'price' ? a.condition.value : 0)),
    [alerts, symbol],
  );
  useEffect(() => {
    const rt = rtRef.current;
    if (!rt || cfg.compare.length > 0) return;
    const c = themeColors();
    for (const pl of rt.priceLines) rt.main.removePriceLine(pl);
    rt.priceLines = [
      ...lines.map((p) => rt.main.createPriceLine({ price: p, color: c.info, lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: '' })),
      ...alertLevels.map((p) => rt.main.createPriceLine({ price: p, color: c.accent, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '🔔' })),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rtVersion, JSON.stringify(lines), alertLevels.join(',')]);

  // ---- ニュースマーカー ----
  const articles = useNews((s) => s.articles);
  const related = useMemo(() => articles.filter((a) => a.tickers.includes(symbol)).slice(0, 60), [articles, symbol]);
  useEffect(() => {
    const rt = rtRef.current;
    if (!rt) return;
    const c = themeColors();
    const times = new Set(rt.bars.map((b) => b.time));
    const markers: SeriesMarker<Time>[] = [];
    if (cfg.newsMarkers && cfg.compare.length === 0) {
      const seen = new Set<number>();
      for (const a of related) {
        const b = bucketOf(a.publishedAt, interval);
        if (!times.has(b) || seen.has(b)) continue;
        seen.add(b);
        const s = a.sentiment ?? 0;
        markers.push({
          id: `news:${a.id}`,
          time: toTime(b),
          position: s >= 0 ? 'aboveBar' : 'belowBar',
          shape: 'circle',
          color: s > 0.15 ? c.up : s < -0.15 ? c.down : c.info,
          size: a.urgency === 'NORMAL' ? 0.8 : 1.4,
          text: a.urgency === 'FLASH' ? 'F' : 'N',
        });
      }
    }
    markers.sort((x, y) => (x.time as number) - (y.time as number));
    if (!rt.markers) rt.markers = createSeriesMarkers(rt.main, markers);
    else rt.markers.setMarkers(markers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rtVersion, related, cfg.newsMarkers, interval]);

  // ---- クリック操作（ニュース・水平線・アラート） ----
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  useEffect(() => {
    const rt = rtRef.current;
    if (!rt) return;
    const onClick = (param: MouseEventParams<Time>) => {
      const hovered = param.hoveredObjectId;
      if (typeof hovered === 'string' && hovered.startsWith('news:')) {
        useUi.getState().openArticle(hovered.slice(5));
        return;
      }
      if (!param.point || toolRef.current === 'none' || (param.paneIndex ?? 0) !== 0) return;
      const price = rt.main.coordinateToPrice(param.point.y);
      if (price == null) return;
      const rounded = Number(price.toFixed(decimals));
      if (toolRef.current === 'hline') {
        const cur = cfgRef.current;
        update({ lines: { ...cur.lines, [symbol]: [...(cur.lines[symbol] ?? []), rounded] } });
      } else if (toolRef.current === 'alert') {
        const lastPx = useMarket.getState().quotes[symbol]?.last ?? rt.bars[rt.bars.length - 1]?.close ?? rounded;
        const op = rounded >= lastPx ? 'above' : 'below';
        api
          .createAlert({ kind: 'price', instrumentId: symbol, op, value: rounded })
          .then(() => {
            useNotifications.getState().push({
              kind: 'info',
              title: 'アラートを設定しました',
              message: `${inst ? displayTicker(inst) : symbol} が ${fmtPrice(rounded, decimals)} ${op === 'above' ? '以上' : '以下'}`,
            });
            void useNotifications.getState().loadAlerts();
          })
          .catch((e: Error) => useNotifications.getState().push({ kind: 'error', title: 'アラート設定に失敗', message: e.message }));
      }
      setTool('none');
    };
    rt.chart.subscribeClick(onClick);
    return () => rt.chart.unsubscribeClick(onClick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rtVersion, symbol, decimals]);

  // ---- リアルタイム更新 ----
  useEffect(() => {
    const rt = rtRef.current;
    if (!rt) return;
    const colors = themeColors();
    const params = cfg.indicators.map((it) => ({ it, def: getIndicator(it.id) }));
    return useMarket.subscribe((s, prev) => {
      const q = s.quotes[symbol];
      if (!q || q === prev.quotes[symbol]) return;
      const bars = rt.bars;
      const last = bars[bars.length - 1];
      if (!last) return;
      const b = bucketOf(q.ts, interval);
      // 実データの出来高は 24 時間累計や日次値のため、差分を足の出来高として積み上げない
      const simulated = sourceOf(useSources.getState().info, symbol).kind === 'sim';
      let delta = rt.lastVol == null || !simulated ? 0 : q.volume - rt.lastVol;
      if (delta < 0) delta = 0;
      rt.lastVol = q.volume;
      if (b < last.time) return;
      let bar: Bar;
      if (b === last.time) {
        last.high = Math.max(last.high, q.last);
        last.low = Math.min(last.low, q.last);
        last.close = q.last;
        last.volume = interval === '1d' && simulated ? q.volume : last.volume + delta;
        bar = last;
      } else {
        bar = { time: b, open: q.last, high: q.last, low: q.last, close: q.last, volume: delta };
        bars.push(bar);
      }
      const t = toTime(bar.time);
      try {
        if (style === 'candle' || style === 'bar') {
          rt.main.update({ time: t, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
        } else if (style === 'heikin') {
          const ha = heikinAshi(bars.slice(-2 - 50));
          const h = ha[ha.length - 1] as Bar;
          rt.main.update({ time: t, open: h.open, high: h.high, low: h.low, close: h.close });
        } else {
          rt.main.update({ time: t, value: bar.close });
        }
        rt.volume?.update({ time: t, value: bar.volume, color: withAlpha(bar.close >= bar.open ? colors.up : colors.down, 0.45) });
        for (const { it, def } of params) {
          if (!def) continue;
          const out = def.compute(bars, { ...defaultParams(def), ...it.params });
          rt.indOut[it.uid] = out;
          for (const s2 of rt.ind) {
            if (s2.uid !== it.uid) continue;
            const v = out[s2.key]?.[bars.length - 1];
            if (v == null || !Number.isFinite(v)) continue;
            s2.series.update(
              s2.hist
                ? { time: t, value: v, color: withAlpha(s2.key === 'histogram' ? (v >= 0 ? colors.up : colors.down) : s2.color, 0.55) }
                : { time: t, value: v },
            );
          }
        }
      } catch {
        // 時刻が前後した場合などは次のティックで回復する
      }
      if (!rt.hovering) {
        const i = bars.length - 1;
        setLegend({ bar: { ...bar }, prevClose: bars[i - 1]?.close ?? null, idx: i });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rtVersion]);

  useEffect(() => {
    if (tool === 'none') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTool('none');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tool]);

  // ---- 操作 ----
  const addIndicator = (id: string) => {
    const def = getIndicator(id);
    if (!def) return;
    update({ indicators: [...cfg.indicators, { uid: `i${Date.now().toString(36)}`, id, params: defaultParams(def) }] });
  };
  const removeIndicator = (uid: string) => update({ indicators: cfg.indicators.filter((x) => x.uid !== uid) });
  const setParam = (uid: string, key: string, value: number) =>
    update({ indicators: cfg.indicators.map((x) => (x.uid === uid ? { ...x, params: { ...x.params, [key]: value } } : x)) });

  const lb = legend.bar;
  const chg = lb && legend.prevClose != null ? lb.close - legend.prevClose : null;
  const chgPct = chg != null && legend.prevClose ? (chg / legend.prevClose) * 100 : null;
  const rt = rtRef.current;
  let colorIdx = 0;

  return (
    <div className="panel">
      <div className="panel-toolbar">
        <LinkPicker value={link} onChange={setLink} />
        <SymbolPicker value={symbol} onChange={setSymbol} />
        <div className="seg" role="group" aria-label="時間足">
          {INTERVALS.map(([iv, label]) => (
            <button
              key={iv}
              className={interval === iv ? 'on' : ''}
              onClick={() => update({ interval: iv })}
              disabled={source.dailyOnly && !isDaily(iv)}
              title={source.dailyOnly && !isDaily(iv) ? `${PROVIDER_LABEL[source.provider] ?? source.provider} のデータは 1 日 1 本のため、日足と週足だけです` : undefined}
            >
              {label}
            </button>
          ))}
        </div>
        <select className="select" value={source.closeOnly ? style : cfg.style} onChange={(e) => update({ style: e.target.value as ChartStyle })} aria-label="チャート種別">
          {STYLES.map(([s, label]) => (
            <option key={s} value={s} disabled={source.closeOnly && s !== 'line' && s !== 'area'}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="select"
          value=""
          onChange={(e) => {
            if (e.target.value) addIndicator(e.target.value);
          }}
          aria-label="テクニカル指標を追加"
        >
          <option value="">＋ 指標（{INDICATORS.length}種）</option>
          <optgroup label="オーバーレイ">
            {INDICATORS.filter((d) => d.placement === 'overlay').map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="オシレーター（別ペイン）">
            {INDICATORS.filter((d) => d.placement === 'pane').map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </optgroup>
        </select>
        {cfg.compare.length < 3 && (
          <SymbolPicker
            buttonLabel="＋ 比較"
            onChange={(id) => {
              if (id !== symbol && !cfg.compare.includes(id)) update({ compare: [...cfg.compare, id] });
            }}
          />
        )}
        <span className="spacer" />
        <button className={`btn ${tool === 'hline' ? 'active' : ''}`} onClick={() => setTool(tool === 'hline' ? 'none' : 'hline')} title="クリックした価格に水平線を引く">
          ─ 水平線
        </button>
        <button className={`btn ${tool === 'alert' ? 'active' : ''}`} onClick={() => setTool(tool === 'alert' ? 'none' : 'alert')} title="クリックした価格に価格アラートを設定">
          🔔 アラート
        </button>
        {lines.length > 0 && (
          <button className="btn" onClick={() => update({ lines: { ...cfg.lines, [symbol]: [] } })} title="この銘柄の水平線をすべて消去">
            線を消去
          </button>
        )}
        <button className={`btn hide-sm ${cfg.volume ? 'active' : ''}`} onClick={() => update({ volume: !cfg.volume })}>
          出来高
        </button>
        <button className={`btn hide-sm ${cfg.newsMarkers ? 'active' : ''}`} onClick={() => update({ newsMarkers: !cfg.newsMarkers })} title="チャート上にニュースを表示">
          ニュース
        </button>
        <button className="btn hide-sm" onClick={() => rt?.chart.timeScale().fitContent()} title="全期間を表示">
          ⤢
        </button>
      </div>
      <div className="panel-body" style={{ overflow: 'hidden', cursor: tool !== 'none' ? 'crosshair' : undefined }}>
        <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />
        <div className="chart-legend">
          <div className="lg-row">
            <span className="num" style={{ fontWeight: 600 }}>
              {inst ? displayTicker(inst) : symbol}
            </span>
            <span className="muted">{inst?.nameJa}</span>
            <SourceTag id={symbol} />
            <span className="dim">
              · {INTERVALS.find(([iv]) => iv === interval)?.[1]}
              {source.closeOnly ? '（終値のみ）' : ''}
            </span>
            {lb && (
              <span className="num">
                <span className="dim">始</span> {fmtPrice(lb.open, decimals)} <span className="dim">高</span> {fmtPrice(lb.high, decimals)} <span className="dim">安</span>{' '}
                {fmtPrice(lb.low, decimals)} <span className="dim">終</span> <span className={dirClass(chg)}>{fmtPrice(lb.close, decimals)}</span>{' '}
                <span className={dirClass(chg)}>{fmtPct(chgPct)}</span>
                {lb.volume > 0 && (
                  <>
                    {' '}
                    <span className="dim">出来高</span> {fmtVolume(lb.volume)}
                  </>
                )}
              </span>
            )}
          </div>
          {cfg.compare.length > 0 && (
            <div className="lg-row">
              <span className="lg-chip" style={{ color: 'var(--accent)' }}>
                ● {inst?.symbol}
              </span>
              {cfg.compare.map((id, i) => (
                <span key={id} className="lg-chip" style={{ color: COMPARE_COLORS[i % COMPARE_COLORS.length] }}>
                  ● {getInstrument(id)?.symbol ?? id}
                  <button onClick={() => update({ compare: cfg.compare.filter((x) => x !== id) })} aria-label="比較を外す">
                    ×
                  </button>
                </span>
              ))}
              <span className="dim">騰落率（%）で比較中</span>
            </div>
          )}
          <div className="lg-row">
            {cfg.indicators.map((it) => {
              const def = getIndicator(it.id);
              if (!def) return null;
              const out = rt?.indOut[it.uid];
              const keys = out ? Object.keys(out) : [];
              const startColor = colorIdx;
              colorIdx += keys.length;
              const params = def.params.map((p) => it.params[p.key] ?? p.default).join(', ');
              return (
                <span key={it.uid} className="lg-chip">
                  <button className="lg-name" onClick={() => setEditing(editing === it.uid ? null : it.uid)} title="パラメータを編集">
                    {def.name.replace(/（.*?）|\(.*?\)/g, '').trim()}
                    {params && <span className="dim"> ({params})</span>}
                  </button>
                  {keys.slice(0, 3).map((k, i) => {
                    const v = out?.[k]?.[legend.idx];
                    return (
                      <span key={k} className="num" style={{ color: PALETTE[(startColor + i) % PALETTE.length] }}>
                        {v == null ? '—' : Math.abs(v) >= 1e6 ? fmtVolume(v) : v.toFixed(Math.abs(v) < 10 ? 2 : decimals)}
                      </span>
                    );
                  })}
                  <button onClick={() => removeIndicator(it.uid)} aria-label="指標を削除">
                    ×
                  </button>
                  {editing === it.uid && def.params.length > 0 && (
                    <span className="lg-edit">
                      {def.params.map((p) => (
                        <label key={p.key}>
                          {p.label}
                          <input
                            className="input num"
                            type="number"
                            step="any"
                            defaultValue={it.params[p.key] ?? p.default}
                            onBlur={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v) && v > 0) setParam(it.uid, p.key, v);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                            }}
                          />
                        </label>
                      ))}
                    </span>
                  )}
                </span>
              );
            })}
          </div>
        </div>
        {tool !== 'none' && <div className="chart-hint">{tool === 'hline' ? 'チャートをクリックして水平線を引く（Esc で解除）' : 'クリックした価格でアラートを設定'}</div>}
        {waiting && !error && (
          <div className="chart-notice">
            <div>{source.kind === 'sim' ? '表示できる価格がありません' : `${PROVIDER_LABEL[source.provider] ?? source.provider} から価格を読み込んでいます。届くと自動で表示します`}</div>
            {source.kind !== 'sim' && provider?.message && <div className="dim">{provider.message}</div>}
          </div>
        )}
        {error && <div className="empty">チャートを読み込めませんでした: {error}</div>}
        {!data && !error && <div className="empty">読み込み中…</div>}
      </div>
    </div>
  );
}
