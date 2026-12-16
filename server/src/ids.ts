/**
 * Random ids without importing from "crypto", so the same game code runs in Node and in a
 * Cloudflare Worker. `globalThis.crypto` exists in Node 20+, browsers and workerd.
 */
export function randomUUID(): string {
  return globalThis.crypto.randomUUID();
}
