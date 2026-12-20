import { ErrorBoundary } from '../components/ErrorBoundary';
import { AlertsPanel } from '../panels/AlertsPanel';
import { AssistantPanel } from '../panels/AssistantPanel';
import { ChartPanel } from '../panels/ChartPanel';
import { DetailPanel } from '../panels/DetailPanel';
import { EarningsPanel } from '../panels/EarningsPanel';
import { EconomicPanel } from '../panels/EconomicPanel';
import { HeatmapPanel } from '../panels/HeatmapPanel';
import { HelpPanel } from '../panels/HelpPanel';
import { NewsPanel } from '../panels/NewsPanel';
import { ScreenerPanel } from '../panels/ScreenerPanel';
import { SentimentPanel } from '../panels/SentimentPanel';
import { SettingsPanel } from '../panels/SettingsPanel';
import { WatchlistPanel } from '../panels/WatchlistPanel';
import { WorldPanel } from '../panels/WorldPanel';
import { PANEL_TITLES, type AppPanelKind, type PanelHandle } from './types';

const COMPONENTS: Record<AppPanelKind, (p: { panel: PanelHandle }) => React.ReactNode> = {
  chart: ChartPanel,
  news: NewsPanel,
  detail: DetailPanel,
  heatmap: HeatmapPanel,
  world: WorldPanel,
  economic: EconomicPanel,
  earnings: EarningsPanel,
  screener: ScreenerPanel,
  alerts: AlertsPanel,
  assistant: AssistantPanel,
  watchlist: WatchlistPanel,
  sentiment: SentimentPanel,
  settings: SettingsPanel,
  help: HelpPanel,
};

export function PanelView({ panel }: { panel: PanelHandle }) {
  const Comp = COMPONENTS[panel.kind];
  if (!Comp) return <div className="empty">不明なパネル: {String(panel.kind)}</div>;
  return (
    <ErrorBoundary label={PANEL_TITLES[panel.kind]}>
      <Comp panel={panel} />
    </ErrorBoundary>
  );
}
