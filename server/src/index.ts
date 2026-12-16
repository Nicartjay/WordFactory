import express from "express";
import cors from "cors";
import http from "http";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { Server } from "socket.io";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from "@wordfactory/shared";
import { getDictionary } from "./dictionary.js";
import { startRoomBots, stopRoomBots } from "./botEngine.js";
import {
  castCard,
  startMatch,
  submitWord,
  toPrivatePlayer,
  toPublicRoom,
  type EngineCallbacks,
} from "./gameEngine.js";
import { RoomManager } from "./roomManager.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createWordFactoryServer() {
  const app = express();
  app.use(cors());
  app.use(express.json());

  // Warm dictionary once at boot
  const dict = getDictionary();

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      dictionarySize: dict.wordSet.size,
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
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"],
    },
  });

  const roomManager = new RoomManager();

  const callbacks: EngineCallbacks = {
    broadcastRoom(room) {
      io.to(room.code).emit("room:state", toPublicRoom(room));
    },
    sendPrivate(_room, player) {
      if (player.socketId) {
        io.to(player.socketId).emit("player:private", toPrivatePlayer(player));
      }
    },
    broadcastAllPrivates(room) {
      for (const p of room.players.values()) {
        if (p.socketId) {
          io.to(p.socketId).emit("player:private", toPrivatePlayer(p));
        }
      }
    },
    emitEvent(room, event) {
      io.to(room.code).emit("game:event", event);
    },
    notifyClearInput(room, playerId, reason) {
      const target = room.players.get(playerId);
      if (target?.socketId) {
        io.to(target.socketId).emit("game:clearInput", { reason });
      }
    },
    emitResults(room, results) {
      io.to(room.code).emit("match:results", results);
    },
    startBots(room) {
      startRoomBots(room, callbacks);
    },
    stopBots(room) {
      stopRoomBots(room);
    },
  };

  io.on("connection", (socket) => {
    socket.on("room:create", (payload, ack) => {
      // Leave any existing room first
      const prev = roomManager.leaveSocket(socket.id, callbacks);
      if (prev) {
        socket.leave(prev.code);
        callbacks.broadcastRoom(prev);
      }

      const { room, player } = roomManager.createRoom({
        socketId: socket.id,
        playerName: payload.playerName,
        avatar: payload.avatar,
        mode: payload.mode,
        botCount: payload.botCount,
        botDifficulty: payload.botDifficulty,
        config: payload.config,
      });

      socket.join(room.code);
      ack({ ok: true, roomCode: room.code, playerId: player.id });
      callbacks.broadcastRoom(room);
      callbacks.sendPrivate(room, player);

      // For Solo Arcade or Solo vs Bots, auto-launch straight into the match if requested?
      // Actually stay in Lobby for Multiplayer, or let client trigger room:start cleanly!
    });

    socket.on("room:join", (payload, ack) => {
      const prev = roomManager.leaveSocket(socket.id, callbacks);
      if (prev) {
        socket.leave(prev.code);
        callbacks.broadcastRoom(prev);
      }

      const result = roomManager.joinRoom({
        roomCode: payload.roomCode,
        socketId: socket.id,
        playerName: payload.playerName,
        avatar: payload.avatar,
      });

      if (!result.ok) {
        ack({ ok: false, error: result.error });
        return;
      }

      socket.join(result.room.code);
      ack({
        ok: true,
        roomCode: result.room.code,
        playerId: result.player.id,
      });
      callbacks.broadcastRoom(result.room);
      callbacks.sendPrivate(result.room, result.player);
    });

    socket.on("room:updateConfig", (patch) => {
      const ctx = roomManager.getPlayerContext(socket.id);
      if (!ctx || !ctx.player.isHost || ctx.room.phase !== "LOBBY") return;
      ctx.room.config = { ...ctx.room.config, ...patch };
      callbacks.broadcastRoom(ctx.room);
    });

    socket.on("room:addBot", ({ difficulty }) => {
      const ctx = roomManager.getPlayerContext(socket.id);
      if (!ctx || !ctx.player.isHost || ctx.room.phase !== "LOBBY") return;
      roomManager.addBot(ctx.room, difficulty);
      callbacks.broadcastRoom(ctx.room);
    });

    socket.on("room:removeBot", ({ botId }) => {
      const ctx = roomManager.getPlayerContext(socket.id);
      if (!ctx || !ctx.player.isHost || ctx.room.phase !== "LOBBY") return;
      roomManager.removeBot(ctx.room, botId);
      callbacks.broadcastRoom(ctx.room);
    });

    socket.on("room:start", () => {
      const ctx = roomManager.getPlayerContext(socket.id);
      if (!ctx || !ctx.player.isHost) return;
      if (ctx.room.phase !== "LOBBY" && ctx.room.phase !== "FINISHED") return;
      startMatch(ctx.room, callbacks);
    });

    socket.on("room:rematch", () => {
      const ctx = roomManager.getPlayerContext(socket.id);
      if (!ctx || !ctx.player.isHost) return;
      startMatch(ctx.room, callbacks);
    });

    socket.on("room:leave", () => {
      const room = roomManager.leaveSocket(socket.id, callbacks);
      if (room) {
        socket.leave(room.code);
        callbacks.broadcastRoom(room);
      }
    });

    socket.on("game:submitWord", (payload, ack) => {
      const ctx = roomManager.getPlayerContext(socket.id);
      if (!ctx) {
        ack({ ok: false, reason: "NOT_PLAYING" });
        return;
      }
      const res = submitWord(
        ctx.room,
        ctx.player.id,
        payload.word,
        payload.explicitPath,
        callbacks
      );
      ack(res);
    });

    socket.on("game:castCard", (payload, ack) => {
      const ctx = roomManager.getPlayerContext(socket.id);
      if (!ctx) {
        ack({ ok: false, reason: "Not in a room." });
        return;
      }
      const res = castCard(
        ctx.room,
        ctx.player.id,
        payload.instanceId,
        payload.targetPlayerId,
        callbacks
      );
      ack(res);
    });

    socket.on("disconnect", () => {
      const room = roomManager.leaveSocket(socket.id, callbacks);
      if (room) {
        callbacks.broadcastRoom(room);
      }
    });
  });

  return { app, httpServer, io, roomManager, callbacks };
}

// Start standalone if invoked directly
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const port = Number(process.env.PORT ?? 3001);
  // HOST is set to 0.0.0.0 in the container image so the platform can reach it.
  // Unset, Node listens on all interfaces as before.
  const host = process.env.HOST;
  const { httpServer } = createWordFactoryServer();
  const onListening = () => {
    const dict = getDictionary();
    console.log(
      `[Arcane Word Factory] Server listening on ${host ?? "localhost"}:${port} (${dict.wordSet.size.toLocaleString()} verified English words loaded)`
    );
  };
  if (host) httpServer.listen(port, host, onListening);
  else httpServer.listen(port, onListening);
}
