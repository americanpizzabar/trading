import type { ServerMessage } from '@atlas/shared';
import type { EngineOptions, FromEngine, ToEngine } from './protocol';

// 画面側から、ブラウザーの中のエンジンを使う

export interface EngineHandlers {
  onMessage: (msg: ServerMessage) => void;
  onReady: () => void;
  onSignedOut: () => void;
  /** エンジンを起動できない */
  onBroken: () => void;
}

interface Channel {
  post: (msg: ToEngine) => void;
  close: () => void;
}

/** 計算が重くて画面が固まらないよう、別スレッドで動かす */
function openWorker(receive: (msg: FromEngine) => void, onError: () => void): Channel {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'atlas-engine' });
  worker.onmessage = (ev: MessageEvent<FromEngine>) => receive(ev.data);
  worker.onerror = onError;
  return { post: (msg) => worker.postMessage(msg), close: () => worker.terminate() };
}

/** Web Worker が使えない環境では、画面と同じスレッドで動かす */
function openInline(receive: (msg: FromEngine) => void, onError: () => void): Channel {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = (ev: MessageEvent<FromEngine>) => receive(ev.data);
  const host = import('./host').then(({ hostEngine }) => hostEngine(port2));
  host.catch(onError);
  return {
    post: (msg) => port1.postMessage(msg),
    close: () => {
      void host.then((h) => h.stop()).catch(() => undefined);
      port1.close();
    },
  };
}

export class EngineClient {
  private channel: Channel | null = null;
  private inline = false;
  private ready = false;
  private closed = false;
  /** 動き出すまでに送ったもの（起動し直すときに、もう一度送る） */
  private sent: ToEngine[] = [];
  private readonly waiting = new Map<number, (r: { status: number; body: unknown }) => void>();
  private nextId = 0;

  constructor(
    options: EngineOptions,
    private readonly handlers: EngineHandlers,
  ) {
    this.sent.push({ type: 'start', options });
    try {
      this.channel = openWorker(this.receive, this.failed);
      this.channel.post({ type: 'start', options });
    } catch {
      this.openInline();
    }
  }

  private openInline(): void {
    this.inline = true;
    this.channel = openInline(this.receive, this.failed);
    for (const msg of this.sent) this.channel.post(msg);
  }

  /** 起動できなかった。別スレッドで動かせないだけなら、画面と同じスレッドで動かす */
  private readonly failed = (): void => {
    // 動き出したあとのエラーでは作り直さない
    if (this.ready || this.closed) return;
    this.channel?.close();
    this.channel = null;
    if (this.inline) this.handlers.onBroken();
    else this.openInline();
  };

  private post(msg: ToEngine): void {
    if (!this.ready) this.sent.push(msg);
    this.channel?.post(msg);
  }

  private readonly receive = (msg: FromEngine): void => {
    if (this.closed) return;
    switch (msg.type) {
      case 'ready':
        this.ready = true;
        this.sent = [];
        this.handlers.onReady();
        break;
      case 'failed':
        this.failed();
        break;
      case 'message':
        this.handlers.onMessage(msg.msg);
        break;
      case 'signed-out':
        this.handlers.onSignedOut();
        break;
      case 'response':
        this.waiting.get(msg.id)?.(msg);
        this.waiting.delete(msg.id);
        break;
    }
  };

  request(method: string, url: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    const id = ++this.nextId;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.post({ type: 'request', id, method, url, body });
    });
  }

  setVisible(visible: boolean): void {
    this.post({ type: 'visible', visible });
  }

  close(): void {
    this.closed = true;
    this.channel?.close();
    this.waiting.clear();
  }
}
