# ATLAS Terminal（仮称）

世界の金融ニュースと市場データを 1 つの画面に集め、トレーダーが使う分析の道具を、**無料のデータだけで** 自分のパソコンに再現するアプリです。

- ニュースは **Bloomberg** の公開 RSS から取り込みます（見出しと概要。英語。ブラウザー内蔵の翻訳で日本語にできます）
- プロ仕様の有料 API は使いません。必要なものはすべて 0 円です
- **自分 1 人で使うためのもの** です。無料データの多くは個人利用が条件のため、他の人に公開・販売する使い方はできません

| 文書 | 内容 |
|---|---|
| [docs/SPECIFICATION.md](docs/SPECIFICATION.md) | 仕様書（v0.2）。何ができて、何が無料では手に入らないか |
| [docs/deploy-cloud-run.md](docs/deploy-cloud-run.md) | 外出先やスマートフォンから見るために、Google Cloud の無料枠で動かす手順 |
| [docs/adr/](docs/adr/) | 設計の判断と理由 |

## 始め方（0 円）

必要なもの: [Node.js](https://nodejs.org/) 22.12 以上

```bash
git clone https://github.com/americanpizzabar/trading.git
cd trading
npm install
cp .env.example .env     # Windows のコマンドプロンプトでは copy .env.example .env
npm run build
npm start                # http://127.0.0.1:8787 をブラウザーで開く
```

これだけで、Bloomberg のニュースと暗号資産 4 銘柄が実データになります。残りの銘柄は、架空の値を `SIM` と表示して動かします。
終了するときは、`npm start` を実行した画面で `Ctrl + C` を押します。

### 実データを増やす

無料のキーを登録し、`.env` に書いて起動し直すと、実データの銘柄が増えます。右上のバッジ（`実データ＋DEMO`）を押すと、提供元ごとの状態・対象・出典を確認できます。

| 提供元 | 実データになるもの | キー | 補足 |
|---|---|---|---|
| [Bloomberg の RSS](https://www.bloomberg.com/feeds/markets/news.rss) | ニュース 6 分野（市場・経済・テクノロジー・産業・政治・暗号資産） | 不要 | 画面を開いている間、5 分ごとに取得。本文は Bloomberg のサイトで読む |
| [Coinbase Exchange](https://docs.cdp.coinbase.com/exchange/) | BTC・ETH・SOL・XRP（対ドル） | 不要 | リアルタイム。前日比は 24 時間前との比較 |
| [FRED](https://fred.stlouisfed.org/docs/api/api_key.html)（セントルイス連銀） | 為替 7、米国金利 2、原油・天然ガス 3、日経平均・S&P 500・NY ダウ・ナスダック 100 | `FRED_API_KEY` | 日次の終値。公表が数日〜1 週間ほど遅れる系列がある |
| [J-Quants](https://jpx-jquants.com/)（JPX 総研） | 日本株 30 銘柄 | `JQUANTS_API_KEY` | 日足だけ。**無料プランは約 12 週間遅れ**。1 分 5 回の上限があり、最初の読み込みに約 7 分かかる。TOPIX は有料プラン（Light 以上）だけ |
| [EDINET](https://disclosure2.edinet-fsa.go.jp/)（金融庁） | 日本株 30 銘柄の開示書類 | `EDINET_API_KEY` | 10 分ごとに取得し、ニュース欄に「開示」として表示 |

キーをすべて登録すると、97 銘柄のうち 50 銘柄が実データになります。米国株、海外指数、金・銀・銅、日独の金利、人民元、経済指標と決算の予定、財務は、まだ架空の値です（仕様書のフェーズ 2 で、無料データに置き換えます）。

### Bloomberg のニュースについて

Bloomberg の[利用規約](https://www.bloomberg.com/notices/tos/)は、本人の非営利の利用に限ることと、書面の同意なしに自動の手段で取得しないことを定めています。RSS については触れていません。
このアプリは、公開されている RSS を 1 人で読む範囲に合わせて作っていますが、規約に沿うことを保証するものではありません。

- 表示するのは、見出し、RSS にある短い概要、時刻、著作権表示、記事へのリンクだけです
- メモリの中だけに置き、ファイルやデータベースに保存しません。外部の AI にも送りません
- 取得を断られたら、回避せずに数時間休みます
- 使わない場合は、`.env` に `ATLAS_BLOOMBERG_RSS=off` と書きます

### 見出しを日本語にする

ニュース欄の **「日本語訳」** を押すと、ブラウザーに内蔵された翻訳で日本語になります。パソコンの Chrome か Edge の最新版が必要です。
初回だけ翻訳データのダウンロードがあります。翻訳は端末の中で行われ、見出しは外に送られません。

ニュースのアラートやスクリーナーは原文を見るため、**キーワードは英語で** 入れてください（ニュース欄の検索は日本語訳でも探せます）。

### 他の端末から使う

`.env` に次の 2 行を書くと、同じネットワークのスマートフォンなどから `http://パソコンのIPアドレス:8787` で開けます。

```
HOST=0.0.0.0
ATLAS_PASSWORD=12文字以上のパスワード
```

- パスワードがないまま外から開けるようにすると、実データは自動で止まり、架空の値だけになります
- この接続は暗号化されません。自宅など、信頼できるネットワークだけで使ってください。外出先から使う場合は [Cloud Run](docs/deploy-cloud-run.md) を使ってください
- 自分のパソコンの前に中継サーバー（リバースプロキシ）を置く場合も、必ず `ATLAS_PASSWORD` を設定してください。中継すると、サーバーからは自分のパソコンの中からの接続に見えるためです

### AI アシスタント（任意・有料）

何も設定しなければ、アシスタントは規則にもとづいて 0 円で答えます。Claude に答えさせたい場合だけ、次のどちらかで有効にします（使った分だけ料金がかかります）。

```bash
ant auth login                # サインインして、.env に ATLAS_LLM=on と書く
# または .env に ANTHROPIC_API_KEY=... と書く
```

有効にすると、質問・表示中の価格・開示の見出しが Anthropic の API に送られます。Bloomberg の記事は送りません。

## できること

| 領域 | 内容 |
|---|---|
| ニュース | Bloomberg と開示を 1 つの一覧に。地域・重要度・キーワード・銘柄で絞り込み。関連銘柄、センチメント、重要度を自動で付ける |
| 価格 | ウォッチリスト、ティッカーテープ、値動きのフラッシュ。銘柄ごとに `LIVE` / `終値` / `SIM` を表示 |
| チャート | 1 分〜週足、5 種類の表示、テクニカル指標 33 種、最大 3 銘柄の比較、水平線、ニュースの印 |
| 可視化 | 業種別ヒートマップ、世界市場マップ、センチメントゲージ |
| カレンダー | 経済指標と決算（今は架空の値） |
| スクリーナー | 8 種のプリセットと条件式（例: `PER<15 RSI<30`） |
| アラート | 価格・騰落率・ニュース。画面内の通知、音、デスクトップ通知 |
| 操作 | コマンドバー（`Ctrl/⌘ + K` または `/`）、パネルの自由な配置、色による銘柄の連動 |
| 表示 | ダーク / ライト、配色 3 種（アジア式・色覚配慮を含む）、文字の大きさ、動きの軽減、スマートフォン用の表示 |

### コマンドバーの例

| 入力 | 動作 |
|---|---|
| `7203 JP CHART 1D` | トヨタの日足チャート |
| `NVDA US DES` | NVIDIA の銘柄詳細 |
| `AAPL US NEWS` | Apple のニュース |
| `USDJPY ALERT >155` | ドル円が 155 以上になったら通知 |
| `6758 JP WATCH` | ソニーをウォッチリストに追加 |
| `HEAT US` / `WORLD` / `SENT` | ヒートマップ / 世界市場マップ / センチメント |
| `ECO JP` / `EARN` | 日本の経済指標 / 決算カレンダー |
| `SCREEN "PER<15 RSI<30"` | 条件でスクリーニング |
| `ASK 今日のドル円は？` | アシスタントに質問 |
| `HELP` | 操作ヘルプ |

## 設定

`.env`（リポジトリ直下）か環境変数に書きます。両方にある場合は、環境変数を優先します。`.env` は Git に登録されません。

| 変数 | 既定値 | 説明 |
|---|---|---|
| `ATLAS_REAL_DATA` | `off`（`.env.example` では `on`） | 実データを使う |
| `ATLAS_BLOOMBERG_RSS` | `on` | `off` で Bloomberg のニュースを使わない |
| `ATLAS_BLOOMBERG_FEEDS` | 6 分野すべて | 取得する分野。例: `markets,economics`（ほかに `technology` `industries` `politics` `crypto`） |
| `ATLAS_COINBASE` | `on` | `off` で Coinbase を使わない |
| `JQUANTS_API_KEY` / `FRED_API_KEY` / `EDINET_API_KEY` | なし | 各提供元のキー |
| `JQUANTS_REQUESTS_PER_MINUTE` | `5` | J-Quants の 1 分あたりの回数。有料プランではプランの上限に合わせる |
| `ATLAS_FRED_PERSONAL_SERIES` | `on` | `off` で、個人利用に限られる系列（日経平均・S&P 500・NY ダウ・ナスダック 100）を使わない |
| `ATLAS_DEMO_NEWS` | Bloomberg を使うときは `off`、それ以外は `on` | 架空の記事を流す |
| `ATLAS_PASSWORD` | なし | ログイン用のパスワード（12 文字以上）。変えると、すべての端末がログアウトする |
| `HOST` | `127.0.0.1` | 待ち受けるアドレス。既定ではこのパソコンからだけ開ける |
| `PORT` | `8787` | ポート |
| `ATLAS_LLM` | 自動 | `on` = Claude を使う、`off` = 使わない、なし = API キーがあれば使う |
| `ATLAS_ASSISTANT_MODEL` / `ATLAS_ENRICH_MODEL` | `claude-opus-5-5` | アシスタント / 架空の記事の翻訳・要約に使うモデル |
| `ATLAS_SEED` / `ATLAS_SIM_SPEED` | 自動 / `10` | 架空の相場の種 / 速さ |
| `ATLAS_RESPECT_MARKET_HOURS` | `false` | `true` で、架空の相場も取引時間外は動かさない |
| `ATLAS_NEWS_MIN_MS` / `ATLAS_NEWS_MAX_MS` | `6000` / `14000` | 架空の記事の間隔（ミリ秒） |
| `ATLAS_STATIC_DIR` | `apps/web/dist` | 配信する画面の場所 |

HTTP プロキシを通して外部に出る環境では、`NODE_USE_ENV_PROXY=1` も付けて起動してください（`.env` ではなく環境変数で指定します）。

## 開発

```bash
npm run dev         # 画面: http://localhost:5173 、API: http://127.0.0.1:8787
npm test            # テスト（外部には接続しない）
npm run typecheck   # 型チェック
```

```
packages/shared/   サーバーと画面で共有する型、銘柄、指標の計算、コマンドと条件式の解釈
apps/server/       Fastify の REST API（/v1/*）と WebSocket（/ws）
  src/access.ts    使える人の範囲とログイン
  src/providers/   無料データの提供元（Bloomberg・Coinbase・J-Quants・FRED・EDINET）
  src/market/      シミュレーター、実データとの切り替え、足の集計、分析
  src/news/        ニュースの保持、銘柄・話題・センチメントの付与
  src/calendar/    経済指標・決算カレンダー
  src/alerts/      アラートの判定
  src/assistant/   アシスタント
  src/ws/          WebSocket の配信
apps/web/          React の画面
  src/panels/      各パネル
  src/workspace/   パネルの配置、銘柄の連動、スマートフォン用の表示
  src/state/       画面の状態
deploy/            Cloud Run 用のスクリプト
docs/              仕様書、手順書、設計の記録
```

### 画面だけを別の場所に置く

画面（`apps/web`）だけを Vercel などに置く場合は、ビルド時に API サーバーの URL を指定します。

```bash
VITE_ATLAS_API_URL=https://atlas-api.example.com npm run build --workspace @atlas/web
```

この形で使えるのは、**パスワードのない公開サーバー（架空の値だけ）** です。パスワードを設定したサーバーは別のサイトからの接続を断るため、サーバーの URL を直接開いてください（画面も同じ URL で配信しています）。

## まだないもの

- 米国株などの実データ、経済指標・決算・財務の実データ（仕様書のフェーズ 2）
- アラートの保存。今はサーバーを止めると消えます
- トレンドラインなどの描画ツール、名前を付けた配置の保存
- ポートフォリオ、バックテスト、3D のグラフ（仕様書のフェーズ 3）

## 免責

開発中のソフトウェアです。実データには遅れ・欠け・誤りがあり、`SIM` と表示された値は架空です。関連銘柄・センチメント・日本語訳は機械的に付けたもので、間違いがあります。投資助言を目的としたものではありません。売買の前に、証券会社などの正式な情報を確認してください。
