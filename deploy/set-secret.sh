#!/usr/bin/env bash
# パスワードや API キーを Secret Manager に登録する（Cloud Shell での実行を想定）。
# 入力した値は、画面にもコマンド履歴にも残らない。登録済みの場合は新しい値で置き換える。
#
#   ./deploy/set-secret.sh atlas-password    # 自分専用にするためのパスワード（12 文字以上）
#   ./deploy/set-secret.sh jquants-api-key   # J-Quants
#   ./deploy/set-secret.sh fred-api-key      # FRED
#   ./deploy/set-secret.sh edinet-api-key    # EDINET
set -euo pipefail
export LC_ALL=C.UTF-8 # 日本語のパスワードも、バイト数ではなく文字数で数える

NAME="${1:-}"
case "$NAME" in
  atlas-password) LABEL="パスワード（12 文字以上）" ;;
  jquants-api-key) LABEL="J-Quants の API キー" ;;
  fred-api-key) LABEL="FRED の API キー" ;;
  edinet-api-key) LABEL="EDINET の API キー" ;;
  *)
    echo "使い方: $0 atlas-password | jquants-api-key | fred-api-key | edinet-api-key" >&2
    exit 2
    ;;
esac

fail() {
  echo "$1" >&2
  exit 1
}

# read は前後の空白を取り除く
read -rsp "${LABEL}を入力して Enter（画面には表示されません）: " VALUE || true
echo
[ -n "$VALUE" ] || fail "何も入力されなかったため、登録していません。"
if [ "$NAME" = atlas-password ]; then
  [ "${#VALUE}" -ge 12 ] || fail "短すぎます。12 文字以上にしてください（登録していません）。"
  read -rsp "確認のため、もう一度入力して Enter: " AGAIN || true
  echo
  [ "$VALUE" = "$AGAIN" ] || fail "2 回の入力が一致しません（登録していません）。"
fi

if gcloud secrets describe "$NAME" >/dev/null 2>&1; then
  printf '%s' "$VALUE" | gcloud secrets versions add "$NAME" --data-file=-
else
  printf '%s' "$VALUE" | gcloud secrets create "$NAME" --replication-policy=automatic --data-file=-
fi
echo "登録しました: ${NAME}。反映するには ./deploy/cloud-run.sh をもう一度実行してください。"
