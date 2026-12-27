# ATLAS Terminal: API サーバーとビルド済みの Web を 1 つのコンテナで配信する（Cloud Run 用）
# 手順: docs/deploy-cloud-run.md

# ---- Web をビルドする ----
FROM node:22-bookworm-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/engine/package.json packages/engine/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/engine packages/engine
COPY apps/web apps/web
# Web と API は同じオリジンで配信するため、API の URL は指定しない
RUN npm run build -w @atlas/web

# ---- 実行用（サーバーの本番依存だけを入れる） ----
FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    ATLAS_STATIC_DIR=/app/apps/web/dist
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/engine/package.json packages/engine/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --no-audit --no-fund -w @atlas/server && npm cache clean --force
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/engine packages/engine
COPY apps/server apps/server
COPY --from=web /app/apps/web/dist apps/web/dist

USER node
WORKDIR /app/apps/server
EXPOSE 8080
# npm を介さずに起動し、Cloud Run の停止シグナル（SIGTERM）を直接受け取る
CMD ["node", "--import", "tsx", "src/index.ts"]
