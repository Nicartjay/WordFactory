import {
  decodeServerMessage,
  encodeMessage,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from "@wordfactory/shared";

/**
 * A small typed WebSocket client for the game server (see shared/src/protocol.ts).
 *
 * - Messages sent before the connection is open are held and sent when it opens.
 * - Answers (acks) that are still pending when the connection drops are settled with a failure,
 *   so a screen waiting on one never hangs.
 * - A lost connection is retried with a growing delay, up to `maxReconnects` times.
 */

type AnyHandler = (data: unknown) => void;

export interface GameSocketOptions {
  url: string;
  maxReconnects?: number;
}

const PING_EVERY_MS = 25_000;
const CONNECTION_LOST = "Connection lost.";

export class GameSocket {
  private ws: WebSocket | null = null;
  private opened = false;
  private closedByUser = false;
  private attempts = 0;
  private nextAck = 1;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private readonly queue: string[] = [];
  private readonly acks = new Map<number, (result: unknown) => void>();
  private readonly handlers = new Map<string, AnyHandler[]>();
  private readonly openHandlers: Array<() => void> = [];
  private readonly closeHandlers: Array<() => void> = [];

  constructor(private readonly options: GameSocketOptions) {
    this.connect();
  }

  get connected(): boolean {
    return this.opened;
  }

  /** Listens for a server event. */
  on<K extends keyof ServerToClientEvents>(event: K, handler: ServerToClientEvents[K]): void {
    const list = this.handlers.get(event) ?? [];
    list.push(handler as AnyHandler);
    this.handlers.set(event, list);
  }

  onOpen(handler: () => void): void {
    this.openHandlers.push(handler);
  }

  onClose(handler: () => void): void {
    this.closeHandlers.push(handler);
  }

  /** Sends an event. When the last argument is a function it receives the server's answer. */
  emit<K extends keyof ClientToServerEvents>(event: K, ...args: Parameters<ClientToServerEvents[K]>): void {
    const list = args as unknown[];
    const last = list[list.length - 1];
    const ack = typeof last === "function" ? (last as (result: unknown) => void) : undefined;
    const payload = list.length > 0 && typeof list[0] !== "function" ? list[0] : undefined;

    let id: number | undefined;
    if (ack) {
      id = this.nextAck++;
      this.acks.set(id, ack);
    }
    this.sendFrame(encodeMessage({ e: event, d: payload, i: id }));
  }

  /** Closes for good, with no reconnect. */
  close(): void {
    this.closedByUser = true;
    this.clearTimers();
    this.ws?.close(1000);
  }

  private sendFrame(frame: string): void {
    if (this.ws && this.opened && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(frame);
    } else {
      this.queue.push(frame);
    }
  }

  private connect(): void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.options.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.opened = true;
      this.attempts = 0;
      for (const frame of this.queue.splice(0)) ws.send(frame);
      this.pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(encodeMessage({ e: "ping" }));
      }, PING_EVERY_MS);
      for (const h of this.openHandlers) h();
    };

    ws.onmessage = (event) => {
      const message = decodeServerMessage(event.data);
      if (!message) return;
      if ("a" in message) {
        const ack = this.acks.get(message.a);
        if (ack) {
          this.acks.delete(message.a);
          ack(message.d);
        }
        return;
      }
      const list = this.handlers.get(message.e);
      if (list) for (const h of list) h(message.d);
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      const wasOpen = this.opened;
      this.opened = false;
      this.ws = null;
      this.clearTimers();
      this.failPendingAcks();
      // Messages queued for a connection that never opened are dropped with it.
      if (!wasOpen) this.queue.length = 0;
      if (wasOpen) for (const h of this.closeHandlers) h();
      if (!this.closedByUser) this.scheduleReconnect();
    };

    // onerror is always followed by onclose, which does the work.
    ws.onerror = () => {};
  }

  private failPendingAcks(): void {
    const pending = Array.from(this.acks.values());
    this.acks.clear();
    for (const ack of pending) {
      ack({ ok: false, error: CONNECTION_LOST, reason: CONNECTION_LOST });
    }
  }

  private scheduleReconnect(): void {
    const max = this.options.maxReconnects ?? 10;
    if (this.attempts >= max) return;
    const delay = Math.min(500 * 2 ** this.attempts, 5000);
    this.attempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedByUser) this.connect();
    }, delay);
  }

  private clearTimers(): void {
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.pingTimer = null;
    this.reconnectTimer = null;
  }
}

/** The WebSocket address for the page's own origin, e.g. wss://wordfactory.nicart.space/ws. */
export function gameSocketUrl(): string {
  const scheme = window.location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${window.location.host}/ws`;
}
