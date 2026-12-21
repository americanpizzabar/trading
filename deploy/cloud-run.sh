#!/usr/bin/env bash
# ATLAS Terminal を Cloud Run に無料枠向けの設定でデプロイする。
# 手順の全体は docs/deploy-cloud-run.md を参照。Cloud Shell での実行を想定:
#
#   PROJECT_ID=あなたのプロジェクトID ./deploy/cloud-run.sh
#
# 変更できる値（環境変数）:
#   REGION          既定: asia-northeast1（東京）
#   SERVICE         既定: atlas-terminal
#   ATLAS_REAL_DATA 既定: on（off にするとすべてシミュレーション）
set -euo pipefail

PROJECT_ID="${PROJECT_ID:?PROJECT_ID を指定してください（例: PROJECT_ID=my-project ./deploy/cloud-run.sh）}"
REGION="${REGION:-asia-northeast1}"
SERVICE="${SERVICE:-atlas-terminal}"
REAL_DATA="${ATLAS_REAL_DATA:-on}"

cd "$(dirname "$0")/.."
gcloud config set project "$PROJECT_ID" >/dev/null
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
RUNTIME_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"

# Secret Manager に登録済みの API キーだけを渡す（未登録のものは無効のまま）
secrets=()
for pair in JQUANTS_API_KEY=jquants-api-key FRED_API_KEY=fred-api-key EDINET_API_KEY=edinet-api-key; do
  env_name="${pair%%=*}"
  secret_name="${pair#*=}"
  if gcloud secrets describe "$secret_name" >/dev/null 2>&1; then
    gcloud secrets add-iam-policy-binding "$secret_name" \
      --member "serviceAccount:${RUNTIME_SA}" --role roles/secretmanager.secretAccessor >/dev/null
    secrets+=("${env_name}=${secret_name}:latest")
    echo "API キーを設定: ${env_name}（シークレット ${secret_name}）"
  else
    echo "API キーなし: ${env_name}（シークレット ${secret_name} が未登録のため、この提供元は無効）"
  fi
done
secret_flags=()
if [ "${#secrets[@]}" -gt 0 ]; then
  secret_flags=(--set-secrets "$(IFS=,; echo "${secrets[*]}")")
fi

# 無料枠向けの設定:
# - 最小 0 台（使っていない間は止まり、課金されない）・最大 1 台（価格などをメモリに持つため 1 台に固定）
# - リクエスト単位の課金（既定）。画面を開いている間（WebSocket 接続中）だけ課金対象になる
# - WebSocket は最長 60 分で切れる（画面側が自動で再接続する）
gcloud run deploy "$SERVICE" \
  --source . \
  --region "$REGION" \
  --allow-unauthenticated \
  --min-instances 0 \
  --max-instances 1 \
  --cpu 1 \
  --memory 512Mi \
  --concurrency 80 \
  --timeout 3600 \
  --set-env-vars "ATLAS_REAL_DATA=${REAL_DATA}" \
  "${secret_flags[@]}"

URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')"
echo
echo "デプロイしました: ${URL}"
echo "動作確認: curl ${URL}/v1/health"
