import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRelay } from './relay';

// Vercel の関数の入口。`npm run build:vercel` で 1 つのファイルにまとめ、apps/web/api/server.js から読み込む

const relay = createRelay(process.env);

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const app = await relay;
  await app.ready();
  app.server.emit('request', req, res);
}
