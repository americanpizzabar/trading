import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const API = process.env.ATLAS_API ?? 'http://127.0.0.1:8787';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/v1': API,
      // パスワード制のサーバー（ATLAS_PASSWORD）につなぐ場合のログイン画面
      '/login': API,
      '/logout': API,
      '/ws': { target: API.replace(/^http/, 'ws'), ws: true },
    },
  },
  build: {
    chunkSizeWarningLimit: 1500,
  },
});
