import type { ClientMessage, ServerMessage } from '@atlas/shared';
import { API_BASE } from './base';
import { getUserId } from './user';

// WebSocket クライアント（仕様書 11.2）
// - 指数バックオフで自動再接続し、再接続時に購読チャネルを復元する
// - チャネルは参照カウントで管理し、最後の購読者が抜けたら unsubscribe する

export type WsStatus = 'connecting' | 'open' | 'closed';

type MessageListener = (msg: ServerMessage) => void;
type StatusListener = (status: WsStatus, latencyMs: number | null) => void;

export class WsClient {
  private socket: WebSocket | null = null;
  private readonly refs = new Map<string, number>();
  private readonly listeners = new Set<MessageListener>();
  private readonly statusListeners = new Set<StatusListener>();
  private retry = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  status: WsStatus = 'closed';
  latencyMs: number | null = null;

  constructor(private readonly url: string) {}

  connect(): void {
    this.stopped = false;
    this.open();
  }

  close(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.socket?.close();
    this.socket = null;
    this.setStatus('closed');
  }

  on(listener: MessageListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.status, this.latencyMs);
    return () => this.statusListeners.delete(listener);
  }

  subscribe(channels: string[]): () => void {
    const added: string[] = [];
    for (const ch of channels) {
      const n = this.refs.get(ch) ?? 0;
      this.refs.set(ch, n + 1);
      if (n === 0) added.push(ch);
    }
    if (added.length) this.send({ op: 'subscribe', channels: added });
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const removed: string[] = [];
      for (const ch of channels) {
        const n = (this.refs.get(ch) ?? 1) - 1;
        if (n <= 0) {
          this.refs.delete(ch);
          removed.push(ch);
        } else this.refs.set(ch, n);
      }
      if (removed.length) this.send({ op: 'unsubscribe', channels: removed });
    };
  }

  private open(): void {
    this.setStatus('connecting');
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      this.retry = 0;
      this.setStatus('open');
      this.send({ op: 'hello', userId: getUserId() });
      const channels = [...this.refs.keys()];
      if (channels.length) this.send({ op: 'subscribe', channels });
      this.ping();
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => this.ping(), 10_000);
    };
    socket.onmessage = (ev) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMessage;
      } catch {
        return;
      }
      if (msg.type === 'pong') {
        this.latencyMs = Math.max(0, Math.round(performance.now() - msg.t));
        this.emitStatus();
        return;
      }
      for (const l of this.listeners) l(msg);
    };
    socket.onclose = () => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.socket = null;
      if (!this.stopped) this.scheduleReconnect();
    };
    socket.onerror = () => socket.close();
  }

  private scheduleReconnect(): void {
    this.setStatus('connecting');
    const delay = Math.min(15_000, 500 * 2 ** this.retry) * (0.7 + Math.random() * 0.6);
    this.retry++;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.open(), delay);
  }

  private ping(): void {
    this.send({ op: 'ping', t: performance.now() });
  }

  private send(msg: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(msg));
  }

  private setStatus(status: WsStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.emitStatus();
  }

  private emitStatus(): void {
    for (const l of this.statusListeners) l(this.status, this.latencyMs);
  }
}

const wsUrl = (() => {
  // API サーバーが別の場所にある場合は、その URL の http(s) を ws(s) に置き換える
  if (API_BASE) return `${API_BASE.replace(/^http/, 'ws')}/ws`;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
})();

export const ws = new WsClient(wsUrl);
