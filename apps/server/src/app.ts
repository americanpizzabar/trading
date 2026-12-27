import { existsSync } from 'node:fs';
import path from 'node:path';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { WebSocket } from 'ws';
import { ApiError, apiRoutes, createEngine, startEngine, stopEngine, type Engine, type EngineDeps, type SocketLike } from '@atlas/engine';
import { INSTRUMENTS } from '@atlas/shared';
import { installAccessControl, isLoopbackOrigin } from './access';
import { createClaudeClient } from './ai/claude';
import { Assistant } from './assistant/assistant';
import type { Config } from './config';
import { ClaudeEnricher } from './news/llm-enricher';
import { WsHub } from './ws/hub';

/** 計算部分（エンジン）と、画面へ配信する WebSocket */
export interface Services extends Engine {
  hub: WsHub;
  llmEnabled: boolean;
}

/** 差し替え（テスト用） */
export type ServiceOverrides = Pick<EngineDeps, 'fetch' | 'marketProviders'>;

export function createServices(config: Config, now: () => number = Date.now, overrides: ServiceOverrides = {}): Services {
  const claude = createClaudeClient(config.llm);
  const hub: WsHub = new WsHub({
    welcome: () => ({ type: 'welcome', serverTime: now(), demo: !engine.market.dataSources().realData, llm: claude !== null }),
    snapshot: (id) => engine.market.getQuote(id),
    allQuoteIds: () => INSTRUMENTS.map((i) => i.id),
    onConnect: () => engine.bloomberg?.wake(),
  });
  const engine: Engine = createEngine(config, {
    output: hub,
    access: config.access.mode,
    now,
    hasViewers: () => hub.connectionCount > 0,
    openSocket: (url) => new WebSocket(url) as SocketLike,
    llm: claude ? new ClaudeEnricher(claude, config.llm.enrichModel, INSTRUMENTS) : null,
    assistant: (ctx, heuristic) => new Assistant(ctx, heuristic, claude, config.llm.assistantModel),
    ...overrides,
  });
  return { ...engine, hub, llmEnabled: claude !== null };
}

export const startServices = (s: Services): void => startEngine(s);

export function stopServices(s: Services): void {
  stopEngine(s);
  s.hub.close();
}

// ---------------------------------------------------------------------------

const USER_RE = /^[\w-]{8,64}$/;

function userIdOf(req: FastifyRequest): string | null {
  const h = req.headers['x-atlas-user'];
  const v = Array.isArray(h) ? h[0] : h;
  return v && USER_RE.test(v) ? v : null;
}

const notFound = (reply: FastifyReply, message = 'not found') => reply.code(404).send({ error: message });

export async function buildApp(config: Config, s: Services): Promise<FastifyInstance> {
  const app = Fastify({
    logger: process.env.NODE_ENV === 'test' ? false : { level: 'info' },
    // ログイン失敗の回数制限に使う接続元を、同じ機械のプロキシと Cloud Run の入口（リンクローカルアドレス）からだけ受け取る
    trustProxy: config.access.mode === 'password' ? 'loopback, linklocal' : false,
  });
  const access = installAccessControl(app, config.access);
  // パスワード制では他サイトからの利用を認めない。loopback ではこのパソコンのページ（Vite の開発サーバーなど）だけ
  if (access.mode === 'public') await app.register(cors, { origin: true });
  if (access.mode === 'loopback') await app.register(cors, { origin: (origin, cb) => cb(null, !origin || isLoopbackOrigin(origin)) });

  app.server.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith('/ws')) return socket.destroy();
    if (!access.allowUpgrade(req)) return socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    s.hub.handleUpgrade(req, socket, head);
  });

  app.get('/v1/health', async () => ({
    ok: true,
    demo: !s.market.dataSources().realData,
    llm: s.llmEnabled,
    connections: s.hub.connectionCount,
    uptimeSec: Math.round((Date.now() - s.startedAt) / 1000),
  }));

  // ---- 画面が使う API（中身は @atlas/engine の api.ts） ----
  for (const route of apiRoutes(s)) {
    app.route({
      method: route.method,
      url: route.path,
      handler: async (req, reply) => {
        const userId = userIdOf(req);
        try {
          const body = await route.handler({
            params: req.params as Record<string, string>,
            query: req.query as Record<string, string | undefined>,
            body: req.body,
            userId,
            client: userId ?? req.ip,
          });
          return await reply.code(route.status ?? 200).send(body);
        } catch (err) {
          if (!(err instanceof ApiError)) throw err;
          if (err.cause) req.log.error({ err: err.cause }, err.message);
          return reply.code(err.status).send({ error: err.message });
        }
      },
    });
  }

  // ---- 開示書類（EDINET）: API キーをサーバー内に留めて PDF を中継する ----
  app.get('/v1/disclosures/:docID/pdf', async (req, reply) => {
    const { docID } = req.params as { docID: string };
    if (!s.edinet) return notFound(reply, '開示書類の取得は無効です');
    try {
      const res = await s.edinet.fetchPdf(docID);
      if (!res) return notFound(reply, `書類が見つかりません: ${docID}`);
      const body = Buffer.from(await res.arrayBuffer());
      return reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', `inline; filename="${docID}.pdf"`)
        .header('cache-control', 'private, max-age=86400')
        .send(body);
    } catch (err) {
      req.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'edinet pdf failed');
      return reply.code(502).send({ error: '書類の取得に失敗しました' });
    }
  });

  // ---- フロントエンド配信（ビルド済みの場合） ----
  const staticDir = config.staticDir ?? path.resolve(process.cwd(), '../web/dist');
  if (existsSync(path.join(staticDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: staticDir });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/v1/')) return reply.sendFile('index.html');
      return notFound(reply);
    });
  }

  return app;
}
