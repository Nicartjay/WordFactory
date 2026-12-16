// Cloudflare Worker entry for Arcane Word Factory.
//
// Static files come from the assets binding (see wrangler.jsonc). This Worker
// only receives /socket.io/* and /api/*, and forwards them, WebSocket upgrades
// included, to the Node game server running in a container.
//
// Rooms live in the server's memory, so every player must reach the same
// container. One fixed Durable Object name guarantees that.

import { DurableObject } from "cloudflare:workers";

const PORT = 8080;
// How long the container stays up after the last connection closes. A page
// refresh or a short network drop must not wipe the rooms.
const INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000;
// "basic" has 1 GiB. The server measured about 320 MiB right after boot (the
// dictionary trie), which would not fit the 256 MiB of "lite".
const INSTANCE_TYPE = "basic";

export class GameServer extends DurableObject {
  starting;

  constructor(ctx, env) {
    super(ctx, env);
    const container = ctx.container;
    if (container.running) {
      void ctx.blockConcurrencyWhile(() =>
        container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS),
      );
    }
  }

  async fetch(request) {
    // Concurrent requests share one startup and readiness check.
    this.starting ??= this.startAndWaitForPort().finally(() => {
      this.starting = undefined;
    });
    await this.starting;

    const url = new URL(request.url);
    url.protocol = "http:";
    url.host = "container";
    const forwarded = new Request(url, request);
    forwarded.headers.delete("host");
    // Return the container response as is so the WebSocket upgrade survives.
    return this.ctx.container.getTcpPort(PORT).fetch(forwarded);
  }

  async startAndWaitForPort() {
    const container = this.ctx.container;
    if (!container.running) {
      container.start({
        image: container.images.base,
        instance: INSTANCE_TYPE,
        enableInternet: false,
      });
    }
    await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);

    const port = container.getTcpPort(PORT);
    let lastError;
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        const response = await port.fetch("http://container/api/health", {
          signal: AbortSignal.timeout(1000),
        });
        await response.body?.cancel();
        if (!response.ok) {
          throw new Error(`Health check returned ${response.status}`);
        }
        return;
      } catch (error) {
        lastError = error;
        await scheduler.wait(200);
      }
    }
    throw new Error(`Container did not become ready on port ${PORT}`, {
      cause: lastError,
    });
  }
}

export default {
  fetch(request, env) {
    return env.GAME_SERVER.getByName("main").fetch(request);
  },
};
