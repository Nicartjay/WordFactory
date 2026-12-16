// Cloudflare Worker entry for Arcane Word Factory (runs on the Workers Free plan).
//
// Static files come from the assets binding (see wrangler.jsonc). This Worker only receives
// /ws (the game WebSocket) and /api/health, and hands both to one Durable Object. The game
// server (rooms, bots, scoring) runs inside that object, in memory, exactly as it does on Node.
//
// Rooms live in the object's memory, so every player must reach the same object. One fixed
// name guarantees that.

import { DurableObject } from "cloudflare:workers";
import { PrefixTrie } from "@wordfactory/shared";
import { createDictionary, setDictionary } from "../server/dist/dictionary.js";
import { createGameHub } from "../server/dist/hub.js";
// Built by scripts/build-dictionary.mjs (part of `npm run build`). Wrangler imports .bin as an ArrayBuffer.
import dictionaryBinary from "./dictionary.bin";

const GAME_OBJECT_NAME = "main";

// Players on a single object share one 128 MB isolate. A connection costs a few KB, but cap it anyway.
const MAX_CONNECTIONS = 200;

// workerd parses the file once per isolate. Nothing is copied: the trie reads straight from the buffer.
setDictionary(createDictionary(PrefixTrie.fromBinary(dictionaryBinary)));

export class GameRoom extends DurableObject {
  hub = createGameHub({ maxConnections: MAX_CONNECTIONS });

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return Response.json({
        ok: true,
        runtime: "cloudflare-durable-object",
        connections: this.hub.connectionCount,
        timestamp: Date.now(),
      });
    }

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket connection.", { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    const id = this.hub.open({
      send: (text) => server.send(text),
      close: (code, reason) => server.close(code, reason),
    });
    if (id !== null) {
      server.addEventListener("message", (event) => {
        if (typeof event.data === "string") this.hub.message(id, event.data);
      });
      server.addEventListener("close", () => this.hub.close(id));
      server.addEventListener("error", () => this.hub.close(id));
    }

    return new Response(null, { status: 101, webSocket: client });
  }
}

/** Refuses sockets opened from another website, so strangers cannot spend this site's free quota. */
function sameSite(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return true; // non-browser clients send none
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/ws" && !sameSite(request)) {
      return new Response("Forbidden", { status: 403 });
    }
    return env.GAME_ROOM.getByName(GAME_OBJECT_NAME).fetch(request);
  },
};
