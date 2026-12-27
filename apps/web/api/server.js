// Vercel の関数（実データの中継サーバー）。中身は apps/server/src/relay で、`npm run build:vercel` が 1 つのファイルにまとめる
export { default } from '../.server/index.js';
