import express from "express";
import cors from "cors";
import http from "http";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { WebSocketServer } from "ws";
import { MAX_WIRE_CHARS } from "@wordfactory/shared";
import { getDictionary } from "./dictionary.js";
import { loadNodeDictionary } from "./dictionaryNode.js";
import { createGameHub } from "./hub.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** The path the game client opens its WebSocket on. */
export const GAME_SOCKET_PATH = "/ws";

export function createWordFactoryServer() {
  const dict = loadNodeDictionary();
  const hub = createGameHub();

  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      dictionarySize: dict.size,
      connections: hub.connectionCount,
      timestamp: Date.now(),
    });
  });

  // Serve built client in production if present
  const clientDist = path.resolve(__dirname, "../../client/dist");
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get("/{*splat}", (_req, res) => {
      res.sendFile(path.join(clientDist, "index.html"));
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WIRE_CHARS * 2 });

  httpServer.on("upgrade", (request, socket, head) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    if (pathname !== GAME_SOCKET_PATH) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => wss.emit("connection", ws, request));
  });

  wss.on("connection", (ws) => {
    const id = hub.open({
      send: (text) => {
        if (ws.readyState === ws.OPEN) ws.send(text);
      },
      close: (code, reason) => ws.close(code, reason),
    });
    if (id === null) return;
    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      hub.message(id, data.toString());
    });
    ws.on("close", () => hub.close(id));
    ws.on("error", () => hub.close(id));
  });

  /** Stops accepting sockets and drops the ones that are open. */
  const closeSockets = () =>
    new Promise<void>((resolve) => {
      for (const client of wss.clients) client.terminate();
      wss.close(() => resolve());
    });

  return {
    app,
    httpServer,
    hub,
    roomManager: hub.roomManager,
    callbacks: hub.callbacks,
    closeSockets,
  };
}

// Start standalone if invoked directly
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const port = Number(process.env.PORT ?? 3001);
  // Optional: HOST picks the interface to bind (for example 127.0.0.1). Unset, Node listens on all.
  const host = process.env.HOST;
  const { httpServer } = createWordFactoryServer();
  const onListening = () => {
    const dict = getDictionary();
    console.log(
      `[Arcane Word Factory] Server listening on ${host ?? "localhost"}:${port} (${dict.size.toLocaleString()} verified English words loaded)`
    );
  };
  if (host) httpServer.listen(port, host, onListening);
  else httpServer.listen(port, onListening);
}
