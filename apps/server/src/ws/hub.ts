import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMessage, Quote, ServerMessage } from '@atlas/shared';

// WebSocket 配信ハブ（仕様書 8.3）
// - 1 本の接続でチャネルを多重購読
// - 価格はクライアントごとにコンフレーション（最新値のみを一定間隔で送信）
// - 送信バッファが詰まったクライアントには価格を送らずスキップ（バックプレッシャー）

interface Client {
  socket: WebSocket;
  userId: string | null;
  subs: Set<string>;
  pendingQuotes: Map<string, Quote>;
  alive: boolean;
}

export interface HubOptions {
  conflationMs?: number;
  maxBufferedBytes?: number;
  maxSubscriptions?: number;
  welcome: () => ServerMessage;
  snapshot: (id: string) => Quote | undefined;
  allQuoteIds: () => string[];
  /** 画面が接続されたとき */
  onConnect?: () => void;
}

const ALL_QUOTES = 'quote:*';

export class WsHub {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  private readonly clients = new Set<Client>();
  private readonly flushTimer: NodeJS.Timeout;
  private readonly pingTimer: NodeJS.Timeout;
  private readonly maxBuffered: number;
  private readonly maxSubs: number;

  constructor(private readonly opts: HubOptions) {
    this.maxBuffered = opts.maxBufferedBytes ?? 1_000_000;
    this.maxSubs = opts.maxSubscriptions ?? 1_000;
    this.flushTimer = setInterval(() => this.flush(), opts.conflationMs ?? 250);
    this.pingTimer = setInterval(() => this.heartbeat(), 30_000);
    this.flushTimer.unref?.();
    this.pingTimer.unref?.();
    this.wss.on('connection', (socket: WebSocket) => this.onConnection(socket));
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit('connection', ws, req));
  }

  get connectionCount(): number {
    return this.clients.size;
  }

  private onConnection(socket: WebSocket): void {
    const client: Client = { socket, userId: null, subs: new Set(), pendingQuotes: new Map(), alive: true };
    this.clients.add(client);
    socket.on('pong', () => {
      client.alive = true;
    });
    socket.on('message', (data) => this.onMessage(client, data.toString()));
    socket.on('close', () => this.clients.delete(client));
    socket.on('error', () => this.clients.delete(client));
    this.send(client, this.opts.welcome());
    this.opts.onConnect?.();
  }

  private onMessage(client: Client, raw: string): void {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw) as ClientMessage;
    } catch {
      this.send(client, { type: 'error', message: 'invalid JSON' });
      return;
    }
    switch (msg.op) {
      case 'hello':
        if (typeof msg.userId === 'string' && msg.userId.length <= 64) client.userId = msg.userId;
        break;
      case 'subscribe': {
        if (!Array.isArray(msg.channels)) return;
        const snapshot: Quote[] = [];
        for (const ch of msg.channels) {
          if (typeof ch !== 'string' || client.subs.size >= this.maxSubs) continue;
          client.subs.add(ch);
          if (ch === ALL_QUOTES) {
            for (const id of this.opts.allQuoteIds()) {
              const q = this.opts.snapshot(id);
              if (q) snapshot.push(q);
            }
          } else if (ch.startsWith('quote:')) {
            const q = this.opts.snapshot(ch.slice(6));
            if (q) snapshot.push(q);
          }
        }
        if (snapshot.length) this.send(client, { type: 'quotes', data: snapshot });
        break;
      }
      case 'unsubscribe':
        if (Array.isArray(msg.channels)) for (const ch of msg.channels) client.subs.delete(ch);
        break;
      case 'ping':
        this.send(client, { type: 'pong', t: msg.t });
        break;
      default:
        this.send(client, { type: 'error', message: 'unknown op' });
    }
  }

  /** 価格更新を受け取り、購読しているクライアントの保留キューに入れる */
  publishQuotes(quotes: Quote[]): void {
    for (const c of this.clients) {
      const all = c.subs.has(ALL_QUOTES);
      for (const q of quotes) if (all || c.subs.has(`quote:${q.id}`)) c.pendingQuotes.set(q.id, q);
    }
  }

  /** チャネル購読者へ即時配信（ニュース・カレンダー） */
  broadcast(channel: string, msg: ServerMessage): void {
    const payload = JSON.stringify(msg);
    for (const c of this.clients) if (c.subs.has(channel)) this.sendRaw(c, payload);
  }

  sendToUser(userId: string, msg: ServerMessage): void {
    const payload = JSON.stringify(msg);
    for (const c of this.clients) if (c.userId === userId) this.sendRaw(c, payload);
  }

  private flush(): void {
    for (const c of this.clients) {
      if (c.pendingQuotes.size === 0) continue;
      if (c.socket.bufferedAmount > this.maxBuffered) continue; // 詰まっている間は最新値だけ保持
      this.send(c, { type: 'quotes', data: [...c.pendingQuotes.values()] });
      c.pendingQuotes.clear();
    }
  }

  private heartbeat(): void {
    for (const c of this.clients) {
      if (!c.alive) {
        c.socket.terminate();
        this.clients.delete(c);
        continue;
      }
      c.alive = false;
      c.socket.ping();
    }
  }

  private send(c: Client, msg: ServerMessage): void {
    this.sendRaw(c, JSON.stringify(msg));
  }

  private sendRaw(c: Client, payload: string): void {
    if (c.socket.readyState === c.socket.OPEN) c.socket.send(payload);
  }

  close(): void {
    clearInterval(this.flushTimer);
    clearInterval(this.pingTimer);
    for (const c of this.clients) c.socket.terminate();
    this.wss.close();
  }
}
