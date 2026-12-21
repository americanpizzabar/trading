# Cloud Run へのデプロイ（無料枠向け）

API サーバーとビルド済みの Web を 1 つのコンテナにして Google Cloud Run で動かす手順です。
Cloud Run の URL を開けば画面も API もそのまま使えます。Vercel の Web から使う場合は最後の「Vercel から使う」を参照してください。

## 無料枠に収めるための設定と注意

`deploy/cloud-run.sh` は次の設定でデプロイします。

| 設定 | 値 | 理由 |
|---|---|---|
| 最小インスタンス数 | 0 | 誰も見ていない間は停止し、課金されない |
| 最大インスタンス数 | 1 | 価格・ニュース・アラートをメモリに持つため、1 台に固定する |
| 課金方式 | リクエスト単位（既定） | 画面を開いている間（WebSocket 接続中）だけが課金対象 |
| CPU / メモリ | 1 vCPU / 512 MiB | 実測のメモリ使用量は約 110 MiB |
| リクエストのタイムアウト | 3600 秒 | WebSocket の上限（60 分）。切れても画面が自動で再接続する |

Cloud Run の無料枠（リクエスト単位の課金、請求先アカウントごと・毎月）は 18 万 vCPU 秒・36 万 GiB 秒・200 万リクエストです（[料金ページ](https://cloud.google.com/run/pricing)）。

- **目安: 画面を開いている時間が月 50 時間まで**なら無料枠に収まります（1 vCPU × 50 時間 = 18 万 vCPU 秒）。複数の人・タブが同時に開いていても、サーバーは 1 台なので時間は重複して数えません。
- 超えた分は 1 時間あたり約 0.09 米ドル（CPU と メモリ、米国リージョンの単価）です。1 か月ずっと開きっぱなしにすると約 65 米ドルになるので、**予算アラートを必ず設定**してください（手順 6）。
- 使っていない間はサーバーが止まるため:
  - 最初に開いたときは起動に数秒かかり、実データは提供元ごとに順に読み込まれます（J-Quants は全銘柄で 30 秒ほど）。
  - **アラート・ニュースの履歴は、停止すると消えます**（今はデータを保存していないため）。画面を閉じている間はアラートの判定も止まります。
- ビルド（Cloud Build、無料枠 月 2,500 分）とコンテナイメージの保存（Artifact Registry、無料枠 0.5 GB）も使います。古いイメージがたまらないよう、手順 5 で自動削除を設定します。

## 1. Google Cloud の準備（初回のみ）

1. [Google Cloud コンソール](https://console.cloud.google.com/) でプロジェクトを作成し、**プロジェクト ID** を控えます。
2. 請求先アカウント（クレジットカード）をプロジェクトに設定します。無料枠の範囲でも設定が必要です。
3. 画面右上の「Cloud Shell をアクティブにする」（`>_` アイコン）を押します。以降のコマンドは Cloud Shell で実行します（gcloud と git が入っていて、無料で使えます）。

```bash
gcloud config set project あなたのプロジェクトID
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
```

## 2. コードを取得する

```bash
git clone -b claude/gemini-share-link-jcemi3 https://github.com/americanpizzabar/trading.git
cd trading
```

## 3. API キーを登録する（持っているものだけ）

API キーは Secret Manager に保存し、Cloud Run には参照だけを渡します。コマンドを実行すると入力待ちになるので、キーを貼り付けて Enter、続けて `Ctrl+D` を押します（画面とコマンド履歴にキーが残りません）。

```bash
gcloud secrets create jquants-api-key --data-file=-   # J-Quants
gcloud secrets create fred-api-key --data-file=-      # FRED
gcloud secrets create edinet-api-key --data-file=-    # EDINET
```

- キーがない提供元は飛ばして構いません（その銘柄はシミュレーションのまま。Coinbase の暗号資産はキー不要）。
- 後からキーを追加・変更した場合は、手順 4 をもう一度実行します。変更は `gcloud secrets versions add jquants-api-key --data-file=-` です。
- Secret Manager の無料枠は有効なシークレットのバージョン 6 個・アクセス月 1 万回です。

## 4. デプロイする

```bash
PROJECT_ID=あなたのプロジェクトID ./deploy/cloud-run.sh
```

- 初回は「Artifact Registry のリポジトリを作成しますか」と聞かれるので `Y` を押します。
- 東京以外のリージョンにする場合は `REGION=us-central1` のように指定します。
- 完了すると URL（`https://atlas-terminal-xxxxx.a.run.app`）が表示されます。

動作確認:

```bash
curl https://atlas-terminal-xxxxx.a.run.app/v1/health
curl https://atlas-terminal-xxxxx.a.run.app/v1/sources
```

URL をブラウザで開き、右上のバッジ（`実データ＋DEMO`）を押すと、提供元ごとの状態を確認できます。

## 5. 古いイメージの自動削除（初回のみ）

デプロイのたびにイメージが増えるため、最新 2 個だけ残すようにします。

```bash
gcloud artifacts repositories set-cleanup-policies cloud-run-source-deploy \
  --location=asia-northeast1 --policy=deploy/artifact-cleanup-policy.json --no-dry-run
```

## 6. 予算アラート（初回のみ・強く推奨）

コンソールの「お支払い」→「予算とアラート」→「予算を作成」で、たとえば月 100 円の予算を作り、50%・90%・100% で通知するようにします。
予算アラートは通知だけで、自動では止まりません。想定外の課金に気づいたら、Cloud Run のサービスを削除するか、最大インスタンス数を 0 にしてください。

## 7. 更新する

コードを更新したら、Cloud Shell で次を実行します。

```bash
cd ~/trading && git pull && PROJECT_ID=あなたのプロジェクトID ./deploy/cloud-run.sh
```

## Vercel から使う

Cloud Run の URL だけで画面も使えますが、Vercel の Web から使う場合は、Vercel のプロジェクト設定（Settings → Environment Variables）に次を追加して再デプロイします。

| 名前 | 値 |
|---|---|
| `VITE_ATLAS_API_URL` | Cloud Run の URL（例: `https://atlas-terminal-xxxxx.a.run.app`、末尾の `/` なし） |

Web はビルド時にこの値を埋め込むため、設定後に再デプロイが必要です。

## うまくいかないとき

- **ログを見る**: `gcloud run services logs read atlas-terminal --region asia-northeast1 --limit 50`
- **実データの提供元が「エラー」**: データソース画面のメッセージを確認します。「API キーが無効」ならシークレットの値を確認し、手順 4 をやり直します。
- **画面は出るが価格が動かない**: ブラウザの開発者ツールで `/ws` への接続を確認します。社内ネットワークなどで WebSocket が遮断されている場合があります。
