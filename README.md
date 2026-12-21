# ATLAS Terminal（仮称）

世界中の金融ニュース・市場データを一覧でき、プロ向けの分析機能とビジュアルで投資判断を支援するアプリ。

- 仕様書: [docs/SPECIFICATION.md](docs/SPECIFICATION.md)
- MVP のアーキテクチャ判断: [docs/adr/0001-mvp-architecture.md](docs/adr/0001-mvp-architecture.md)
- 実データ対応の判断: [docs/adr/0002-real-data-providers.md](docs/adr/0002-real-data-providers.md)

> **デモモード（既定）**: 既定では価格・ニュース・経済指標・決算はすべてシミュレーションで、画面に `DEMO` と表示します。
> `ATLAS_REAL_DATA=on` で起動すると、一部の銘柄・開示情報を公開 API の実データに切り替えます（下記「実データを使う」）。その場合もシミュレーションの銘柄・記事には `SIM` / `DEMO` を表示します。投資判断には使用しないでください。

## MVP の機能（仕様書フェーズ 1）

| 領域 | 内容 |
|---|---|
| ニュース | 世界のニュースを 1 本のフィードに集約。地域・重要度・キーワードで絞り込み、FLASH / 速報バッジ、英語記事の翻訳・要約、銘柄タグ、センチメント表示。一時停止中は新着件数を表示 |
| 価格 | 日本株 30・米国株 29・指数 16・為替 8・暗号資産 4・商品 6・金利 4 銘柄のリアルタイム（シミュレーション）価格。ティッカーテープ、ウォッチリスト（スパークライン付き）、値動きのフラッシュ表示 |
| チャート | 1 分〜週足、ローソク / 平均足 / バー / ライン / エリア。テクニカル指標 33 種（SMA、EMA、ボリンジャー、一目均衡表、MACD、RSI、ストキャスティクス、ATR、VWAP など）とパラメータ編集、最大 3 銘柄の比較（%表示）、水平線、クリックでの価格アラート作成、ニュースマーカー |
| 可視化 | セクター別ヒートマップ（米国・日本、ズーム可能）、世界市場マップ（取引中の市場が脈動）、マーケットセンチメント（ゲージ・騰落・上昇/下落上位） |
| カレンダー | 経済指標（国・重要度フィルター、発表までのカウントダウン、発表時の結果表示）、決算（予定・直近・地域別） |
| スクリーナー | プリセットと条件式（例: `PER<15 RSI<30`）、自動更新、並べ替え |
| アラート | 価格・騰落率・ニュースのアラート。発火時にトースト・音・デスクトップ通知、通知センターに履歴 |
| 操作 | Bloomberg 風コマンドバー（`Ctrl/⌘+K` または `/`）、ドッキング式ワークスペース（パネルの移動・分割・タブ化、レイアウト保存）、パネル間の銘柄リンク（色グループ） |
| AI アシスタント | 価格・ニュース・指標・決算をツールで参照し、出典 `[n]` 付きで回答。認証情報がない場合はルールベースで回答 |
| 表示設定 | ダーク / ライト、配色（欧米式: 上昇=緑、アジア式: 上昇=赤、色覚配慮）、文字サイズ、アニメーション軽減、モバイル用レイアウト |

## 動かし方

必要なもの: Node.js 20 以上（22 推奨）

```bash
npm install

# 開発モード（Web: http://localhost:5173 、API: http://127.0.0.1:8787）
npm run dev

# 本番ビルドして 1 プロセスで配信（http://127.0.0.1:8787）
npm run build
npm start
```

### Claude（AI 機能）を有効にする

AI アシスタントとニュースの翻訳・要約・センチメント判定は Claude API を使います。認証情報がなければ、ルールベース・辞書ベースの処理に自動で切り替わります。

```bash
ant auth login   # または ANTHROPIC_API_KEY を設定
```

- `ant auth login`（ブラウザでのサインイン）を使う場合は `ATLAS_LLM=on` を付けて起動してください（例: `ATLAS_LLM=on npm run dev`）。環境変数の API キーがあれば自動で有効になります。
- 既定モデルは `claude-opus-5-5`。安全分類器による拒否時は、サーバー側フォールバック（`fallbacks: "default"`）で代替モデルに切り替わります。
- 有効かどうかは画面下部のステータスバー（`AI: Claude 接続` / `AI: 簡易モード`）で確認できます。

### 実データを使う

`ATLAS_REAL_DATA=on` で起動すると、次の公開 API から実データを取得します。キーがない提供元は無効のままで、その銘柄はシミュレーションを続けます。画面右上のバッジ（`実データ＋DEMO`）を押すと、提供元ごとの状態・対象銘柄・出典を確認できます。

| 提供元 | 対象 | 必要な設定 | 備考 |
|---|---|---|---|
| [Coinbase Exchange](https://docs.cdp.coinbase.com/exchange/) | BTC・ETH・SOL・XRP（対ドル） | 不要 | リアルタイム（WebSocket。つながらない場合は 5 秒ごとの REST 取得）。前日比は 24 時間前比 |
| [J-Quants](https://jpx-jquants.com/)（JPX 総研） | 日本株 30 銘柄・TOPIX | `JQUANTS_API_KEY` | 日足のみ。無料プランは約 12 週間遅れ。プラン外の銘柄はシミュレーションに戻す |
| [FRED](https://fred.stlouisfed.org/docs/api/fred/)（セントルイス連銀） | ドル円・ユーロドル・ポンドドル・豪ドル、クロス円 3 種、米 10 年・2 年金利、WTI・ブレント・天然ガス | `FRED_API_KEY` | 日次・終値のみ。公表まで数日遅れる系列がある |
| [EDINET](https://disclosure2.edinet-fsa.go.jp/)（金融庁） | 日本株 30 銘柄の法定開示（有報・臨時報告書・大量保有・TOB など） | `EDINET_API_KEY` | 10 分ごとに取得し、ニュース欄に「開示」として表示。書類 PDF はサーバー経由で開く（キーはブラウザに渡さない） |

```bash
ATLAS_REAL_DATA=on JQUANTS_API_KEY=... FRED_API_KEY=... EDINET_API_KEY=... npm run start
```

- API キーはサーバーの環境変数だけに置きます。リポジトリや `.env` をコミットしないでください（`.env` は `.gitignore` 済み）。
- HTTP プロキシ経由で外部に出る環境では、Node.js の `fetch` にプロキシを使わせるため `NODE_USE_ENV_PROXY=1` を付けてください。
- 日経平均・S&P 500 などの指数、米国株、欧州・アジア指数、金・銀・銅、日本・ドイツ金利、USDCNH、ニュース記事（開示以外）、経済・決算カレンダー、財務指標は引き続きシミュレーションです。
- **利用条件**: 各 API の利用規約に従ってください。特に J-Quants は契約プランの範囲での利用、FRED は第三者が権利を持つ系列（S&P 500・日経平均など）を権利者の許諾なしに個人利用以外で使えません（このため既定では使わず、`ATLAS_FRED_PERSONAL_SERIES=on` で個人利用として有効化）。FRED と EDINET は画面に出典表示が必要で、データソース画面と記事に表示しています。
- Bloomberg・日経電子版・Yahoo! ファイナンスなどの Web サイトからの取得（スクレイピング）は、利用規約・著作権の点で行いません。

### Google Cloud Run で公開する

`Dockerfile`（API サーバーとビルド済みの Web を 1 つのコンテナにまとめる）と、無料枠向けの設定でデプロイするスクリプト `deploy/cloud-run.sh` を用意しています。手順・無料枠の目安・注意点は [docs/deploy-cloud-run.md](docs/deploy-cloud-run.md) を参照してください。

### Web とサーバーを別の場所に置く（Vercel など）

Web（`apps/web`）だけを Vercel などに置く場合は、API サーバーを別に動かし、Web のビルド時に URL を指定します。

```bash
VITE_ATLAS_API_URL=https://atlas-api.example.com npm run build --workspace @atlas/web
```

WebSocket は同じホストの `wss://.../ws` に接続します。サーバーの CORS はすべてのオリジンを許可しています。

### 環境変数

| 変数 | 既定値 | 説明 |
|---|---|---|
| `PORT` | `8787` | API サーバーのポート |
| `HOST` | `127.0.0.1` | 待ち受けアドレス |
| `ATLAS_SEED` | 起動時刻から決定 | シミュレーションの乱数シード（固定すると毎回同じ相場になる） |
| `ATLAS_SIM_SPEED` | `10` | 値動きの速さ（実時間に対する倍率） |
| `ATLAS_RESPECT_MARKET_HOURS` | `false` | `true` で取引時間外の銘柄を動かさない |
| `ATLAS_NEWS_MIN_MS` / `ATLAS_NEWS_MAX_MS` | `6000` / `14000` | ニュースの発生間隔（ミリ秒） |
| `ATLAS_STATIC_DIR` | `apps/web/dist` | 配信する Web ビルドの場所 |
| `ATLAS_LLM` | 未設定 | `on` = 常に Claude を使う、`off` = 使わない、未設定 = API キーがあれば使う |
| `ATLAS_ASSISTANT_MODEL` | `claude-opus-5-5` | AI アシスタントのモデル |
| `ATLAS_ENRICH_MODEL` | `claude-opus-5-5` | ニュース付加処理のモデル |
| `ATLAS_API` | `http://127.0.0.1:8787` | 開発モードで Vite がプロキシする API の URL |
| `ATLAS_REAL_DATA` | `off` | `on` で実データの提供元を有効にする |
| `ATLAS_COINBASE` | `on` | `off` で Coinbase（暗号資産）を使わない |
| `JQUANTS_API_KEY` | 未設定 | J-Quants API v2 の API キー（日本株・TOPIX） |
| `FRED_API_KEY` | 未設定 | FRED API のキー（為替・米国債利回り・原油） |
| `EDINET_API_KEY` | 未設定 | EDINET API v2 のキー（開示書類） |
| `ATLAS_FRED_PERSONAL_SERIES` | `off` | `on` で FRED の第三者著作物の系列（S&P 500・NY ダウ・ナスダック 100・日経平均）も使う。**個人利用に限る** |
| `ATLAS_DEMO_NEWS` | `on` | `off` でシミュレーションのニュースを流さない（開示ニュースだけにする） |
| `VITE_ATLAS_API_URL` | 未設定 | Web のビルド時に指定する API サーバーの URL（未設定なら同じオリジン） |

## コマンドバーの例

| 入力 | 動作 |
|---|---|
| `7203 JP CHART 1D` | トヨタの日足チャート |
| `NVDA US DES` | NVIDIA の銘柄詳細 |
| `AAPL US NEWS` | Apple のニュース |
| `USDJPY ALERT >155` | ドル円が 155 を上回ったら通知 |
| `6758 JP WATCH` | ソニーをウォッチリストに追加 |
| `HEAT US` / `WORLD` / `SENT` | ヒートマップ / 世界市場マップ / センチメント |
| `ECO JP` / `EARN` | 日本の経済指標 / 決算カレンダー |
| `SCREEN "PER<15 RSI<30"` | 条件でスクリーニング |
| `ASK 今日の日経平均の下落要因は？` | AI アシスタントに質問 |
| `HELP` | 操作ヘルプ |

## ディレクトリ構成

```
packages/shared/   サーバーと Web で共有する型・銘柄マスタ・テクニカル指標・コマンド/スクリーナー式パーサー
apps/server/       Fastify の REST API（/v1/*）と WebSocket（/ws）
  src/market/      価格シミュレーター、実データとの切り替え（hybrid）、足の集計、分析（ヒートマップ・世界市場・センチメント・スクリーナー）
  src/providers/   実データの提供元（Coinbase・J-Quants・FRED・EDINET）
  src/news/        ニュース生成・保存・付加処理（Claude / 辞書）
  src/calendar/    経済指標・決算カレンダー
  src/alerts/      アラート判定
  src/assistant/   AI アシスタント（ツールループ / ルールベース）
  src/ws/          WebSocket のチャンネル配信
apps/web/          React + Vite の Web クライアント
  src/panels/      各パネル（チャート、ニュース、ヒートマップ…）
  src/workspace/   ドッキングレイアウト、パネル間リンク、モバイル表示
  src/state/       zustand のストア
docs/              仕様書・ADR
```

## テスト

```bash
npm test            # Vitest（指標計算・コマンドパーサー・シミュレーター・ニュース・アラート・API・実データの提供元）
npm run typecheck   # 全ワークスペースの型チェック
```

## まだ実装していないもの

- ログイン・課金、クラウドへの設定同期（現在はブラウザの localStorage に保存）
- 実データは一部のみ（上記）。ニュース記事・経済指標・決算・財務データの実データ化、データの永続化（現在はインメモリで、再起動で消える）
- トレンドライン・フィボナッチなどの描画ツール（現在は水平線とアラート線のみ）
- パネルの別ウィンドウ化、英語 UI
- フェーズ 2 以降の機能（板・歩み値、オプション分析、ポートフォリオ、バックテスト、発注など）

## 免責

本ソフトウェアは開発中のデモです。既定のデモモードで表示されるデータはすべて架空であり、実在の市場・企業の情報ではありません。実データを有効にした場合も、取得元の遅延・欠損・誤りがありえます。投資助言を目的としたものではありません。
