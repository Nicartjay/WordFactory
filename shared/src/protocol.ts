/**
 * The wire format between the game client and the game server: one JSON object per WebSocket text
 * frame. It replaces Socket.IO so the same server code runs in Node and in a Cloudflare Worker.
 *
 *   client -> server   { e: "room:join", d: { ... }, i: 7 }   event, payload, optional ack id
 *   server -> client   { e: "room:state", d: { ... } }        event with payload
 *   server -> client   { a: 7, d: { ok: true } }              answer to the request with id 7
 *
 * "ping" (client) and "pong" (server) keep an idle connection alive.
 */

/** Largest frame either side accepts, in UTF-16 units. A full room state is far below this. */
export const MAX_WIRE_CHARS = 64 * 1024;

export interface WireRequest {
  e: string;
  d?: unknown;
  i?: number;
}

export interface WireEvent {
  e: string;
  d?: unknown;
}

export interface WireAck {
  a: number;
  d?: unknown;
}

export type WireServerMessage = WireEvent | WireAck;

export function encodeMessage(message: WireRequest | WireServerMessage): string {
  return JSON.stringify(message);
}

function parseObject(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_WIRE_CHARS) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function isAckId(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < 2 ** 31;
}

/** Parses a frame sent by a client, or returns null when it is not a well formed request. */
export function decodeRequest(raw: unknown): WireRequest | null {
  const o = parseObject(raw);
  if (!o) return null;
  if (typeof o.e !== "string" || o.e.length === 0 || o.e.length > 40) return null;
  if (o.i !== undefined && !isAckId(o.i)) return null;
  return { e: o.e, d: o.d, i: o.i };
}

/** Parses a frame sent by the server, or returns null when it is not a well formed message. */
export function decodeServerMessage(raw: unknown): WireServerMessage | null {
  const o = parseObject(raw);
  if (!o) return null;
  if (isAckId(o.a)) return { a: o.a, d: o.d };
  if (typeof o.e === "string" && o.e.length > 0 && o.e.length <= 40) return { e: o.e, d: o.d };
  return null;
}
