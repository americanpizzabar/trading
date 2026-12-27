# Google Cloud Run で動かす（無料枠向け）

外出先やスマートフォンから見るために、アプリを Google Cloud Run に置く手順です。
自分のパソコンだけで使う場合は不要です（[README](../README.md) の手順だけで動きます）。

Cloud Run の URL を開くと、画面も API もそのまま使えます。

## 先に知っておくこと

- **自分専用にします。** 無料データは個人利用が条件のため、手順 3 でパスワードを登録します。登録しないと、誰でも見られる代わりに、架空の値だけが表示されます。
- **Bloomberg のニュースは、Cloud Run から取れるか確かめていません。** 断られた場合は、データソース画面に理由が出ます。そのときは、自分のパソコンで動かしてください。
- **クレジットカードの登録が必要です。** 無料枠の中で使う場合も同じです。

### 無料枠の目安

| 設定 | 値 | 理由 |
|---|---|---|
| 最小インスタンス数 | 0 | 誰も見ていない間は止まり、料金がかからない |
| 最大インスタンス数 | 1 | 価格・ニュース・アラートをメモリに持つため、1 台に固定する |
| 課金方式 | リクエスト単位（既定） | 画面を開いている間だけが対象になる |
| CPU / メモリ | 1 vCPU / 512 MiB | |
| タイムアウト | 3600 秒 | WebSocket は最長 60 分で切れる。画面が自動でつなぎ直す |

無料枠は、請求先アカウントごとに毎月 18 万 vCPU 秒・36 万 GiB 秒・200 万リクエストです（[料金ページ](https://cloud.google.com/run/pricing)）。

- **画面を開いている時間が月 50 時間までなら、無料枠に収まります。** 複数の端末で同時に開いても、サーバーは 1 台なので時間は重なりません。
- 超えた分は 1 時間あたり約 0.09 米ドルです。1 か月開いたままにすると約 60 米ドルになるため、**予算アラートを必ず設定** してください（手順 6）。
- 使わないときは、画面（タブ）を閉じてください。閉じている間はサーバーが止まり、次のようになります。
  - 次に開いたときは、起動に数秒かかります。日本株の読み込みには、毎回約 7 分かかります（J-Quants の無料プランが 1 分 5 回までのため）。
  - アラートは消えます（保存する機能がまだないため）。止まっている間は判定もされません。
- ビルド（月 2,500 分まで無料）と、コンテナの保存（0.5 GB まで無料）も使います。手順 5 で、古いものを自動で消すようにします。

## 1. Google Cloud の準備（初回だけ）

1. [Google Cloud コンソール](https://console.cloud.google.com/) でプロジェクトを作り、**プロジェクト ID** を控えます。プロジェクト ID は、プロジェクトを見分けるための世界で 1 つの名前です（例: `my-atlas-123456`）。
2. 請求先アカウント（クレジットカード）をプロジェクトに設定します。
3. 画面右上の「Cloud Shell をアクティブにする」（`>_`）を押します。この先のコマンドは Cloud Shell に貼り付けて実行します。

```bash
gcloud config set project あなたのプロジェクトID
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
```

## 2. コードを取得する

```bash
git clone https://github.com/americanpizzabar/trading.git
cd trading
```

## 3. パスワードと API キーを登録する

次のコマンドを実行すると、入力を求められます。入力した文字は、画面にもコマンドの履歴にも残りません。

```bash
./deploy/set-secret.sh atlas-password     # 必須: 自分専用にするパスワード（12 文字以上。確認のため 2 回入力）
./deploy/set-secret.sh fred-api-key       # 持っている場合: FRED
./deploy/set-secret.sh jquants-api-key    # 持っている場合: J-Quants
./deploy/set-secret.sh edinet-api-key     # 持っている場合: EDINET
```

- キーがない提供元は飛ばして構いません。Bloomberg と Coinbase にはキーが要りません。
- 値を変えるときは、同じコマンドをもう一度実行し、手順 4 をやり直します。
- 値は Google の Secret Manager に保存されます。無料枠は有効なバージョン 6 個までで、超えると 1 個あたり月 0.06 米ドルかかります。何度も変えた場合は、古いバージョンを破棄してください。

```bash
gcloud secrets versions list atlas-password              # 番号を確かめる
gcloud secrets versions destroy 1 --secret=atlas-password  # 使っていない古い番号を破棄する
```

## 4. デプロイする

```bash
PROJECT_ID=あなたのプロジェクトID ./deploy/cloud-run.sh
```

- 初回は、保存場所（Artifact Registry のリポジトリ）を作るか聞かれるので `Y` を押します。
- 東京以外に置く場合は、先頭に `REGION=us-central1` のように付けます。東京でも料金は同じです。
- 終わると URL（`https://atlas-terminal-….run.app`）が表示されます。ブラウザーで開き、手順 3 のパスワードでログインしてください。

右上のバッジ（`実データ＋DEMO`）を押すと、提供元ごとの状態を確認できます。

## 5. 古いコンテナの自動削除（初回だけ）

デプロイのたびに増えるため、最新の 2 個だけを残すようにします。東京以外に置いた場合は、`--location` をその場所に変えてください。

```bash
gcloud artifacts repositories set-cleanup-policies cloud-run-source-deploy \
  --location=asia-northeast1 --policy=deploy/artifact-cleanup-policy.json --no-dry-run
```

## 6. 予算アラート（初回だけ・必ず設定）

コンソールの「お支払い」→「予算とアラート」→「予算を作成」で、たとえば月 100 円の予算を作り、50%・90%・100% で通知するようにします。

予算アラートは知らせるだけで、自動では止まりません。止めるときは、サービスを削除します（手順 4 をもう一度実行すれば、元に戻せます）。

```bash
gcloud run services delete atlas-terminal --region asia-northeast1
```

## 7. 新しい版に更新する

```bash
cd ~/trading && git pull && PROJECT_ID=あなたのプロジェクトID ./deploy/cloud-run.sh
```

## Vercel に置いた画面から使う場合

**パスワードを登録したサーバーには、Vercel の画面からは接続できません。** 別のサイトからの接続を断るためです。Cloud Run の URL を直接開いてください。

パスワードのない公開サーバー（架空の値だけ）に限り、Vercel の環境変数 `VITE_ATLAS_API_URL` に Cloud Run の URL（末尾の `/` なし）を設定して再デプロイすると、Vercel の画面から使えます。

## うまくいかないとき

- **ログを見る**: `gcloud run services logs read atlas-terminal --region asia-northeast1 --limit 50`
- **架空の値しか出ない**: パスワードが登録されていないと、実データは止まります。手順 3 の `atlas-password` を登録し、手順 4 をやり直します。
- **Bloomberg が「アクセスを断られました」**: 数時間後に自動で試し直します。続く場合は、自分のパソコンで動かしてください。
- **ほかの提供元が「エラー」**: データソース画面のメッセージを確認します。「API キーが無効」なら、手順 3 と 4 をやり直します。
- **日本株がなかなか実データにならない**: 1 分 5 回の上限があるため、30 銘柄で約 7 分かかります。ウォッチリストの銘柄から順に切り替わります。
- **ログインできない**: 続けて間違えると、10 分ほど受け付けなくなります。
- **価格が動かない**: 会社のネットワークなどで、WebSocket（`/ws`）が止められている場合があります。
