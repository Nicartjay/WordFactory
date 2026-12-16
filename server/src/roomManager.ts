import { randomUUID } from "./ids.js";
import {
  defaultNameForAvatar,
  generateBoard,
  type BotDifficulty,
  type GameMode,
  type RoomConfig,
} from "@wordfactory/shared";
import { stopRoomTimers, type EngineCallbacks } from "./gameEngine.js";
import {
  createEmptyStats,
  type ServerPlayer,
  type ServerRoom,
} from "./stateTypes.js";

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const BOT_NAMES = [
  "Merlin.exe",
  "Nyx the Hex",
  "Zephyr",
  "Vexara",
  "Kaelen",
  "RuneBot",
  "Solstice",
];
const BOT_AVATARS = [
  "dragonlord",
  "shadow",
  "chrono",
  "mirage",
  "phoenix",
  "sovereign",
  "alchemist",
];

export class RoomManager {
  private rooms = new Map<string, ServerRoom>();
  private socketToRoom = new Map<string, { roomCode: string; playerId: string }>();

  generateRoomCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = "";
      for (let i = 0; i < 4; i++) {
        code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return randomUUID().slice(0, 4).toUpperCase();
  }

  getRoom(code: string): ServerRoom | undefined {
    return this.rooms.get(code.trim().toUpperCase());
  }

  getPlayerContext(
    socketId: string
  ): { room: ServerRoom; player: ServerPlayer } | undefined {
    const link = this.socketToRoom.get(socketId);
    if (!link) return undefined;
    const room = this.rooms.get(link.roomCode);
    if (!room) return undefined;
    const player = room.players.get(link.playerId);
    if (!player) return undefined;
    return { room, player };
  }

  createRoom(params: {
    socketId: string;
    playerName: string;
    avatar: string;
    mode: GameMode;
    botCount?: number;
    botDifficulty?: BotDifficulty;
    config?: Partial<RoomConfig>;
  }): { room: ServerRoom; player: ServerPlayer } {
    const code = this.generateRoomCode();
    const config: RoomConfig = {
      durationSeconds: params.config?.durationSeconds ?? 120,
      minWordLength: params.config?.minWordLength ?? 3,
      chaosLevel: params.config?.chaosLevel ?? "ARCANE",
      ruleset: params.config?.ruleset ?? "MAGIC",
      mode: params.mode,
    };

    const seed = Math.floor(Math.random() * 2_000_000_000);
    const initialBoard = generateBoard(seed, config.chaosLevel, config.ruleset);

    const hostAvatar = params.avatar || "arcanist";
    const host: ServerPlayer = {
      id: randomUUID().slice(0, 10),
      socketId: params.socketId,
      name: params.playerName.trim().slice(0, 18) || defaultNameForAvatar(hostAvatar),
      avatar: hostAvatar,
      isBot: false,
      isHost: true,
      connected: true,
      viewingResults: false,
      score: 0,
      combo: 0,
      comboExpiresAt: 0,
      surgeMeter: 0,
      board: initialBoard,
      shuffleSeq: 0,
      hand: [],
      armedTrap: null,
      foundWords: [],
      foundWordSet: new Set(),
      activeEffects: [],
      oracleHintPath: null,
      oracleHintWord: null,
      hintWords: [],
      stats: createEmptyStats(),
    };

    const room: ServerRoom = {
      code,
      phase: "LOBBY",
      config,
      players: new Map([[host.id, host]]),
      playerOrder: [host.id],
      initialBoard,
      seed,
      countdownEndsAt: null,
      matchEndsAt: null,
      tickInterval: null,
      botTimers: new Map(),
      lastResults: null,
      chatMessages: [],
      createdAt: Date.now(),
    };

    this.rooms.set(code, room);
    this.socketToRoom.set(params.socketId, { roomCode: code, playerId: host.id });

    if (params.mode === "SOLO_BOTS") {
      const botTotal = Math.max(1, Math.min(3, params.botCount ?? 2));
      const diff = params.botDifficulty ?? "ARCHMAGE";
      for (let i = 0; i < botTotal; i++) {
        this.addBot(room, diff);
      }
    }

    return { room, player: host };
  }

  joinRoom(params: {
    roomCode: string;
    socketId: string;
    playerName: string;
    avatar: string;
  }): { ok: true; room: ServerRoom; player: ServerPlayer } | { ok: false; error: string } {
    const room = this.getRoom(params.roomCode);
    if (!room) {
      return { ok: false, error: `Room "${params.roomCode.toUpperCase()}" not found.` };
    }
    if (room.phase !== "LOBBY") {
      return {
        ok: false,
        error:
          room.phase === "FINISHED"
            ? "That match just finished — wait for players to return to the room."
            : "That match is already in progress.",
      };
    }
    if (room.players.size >= 8) {
      return { ok: false, error: "Room is full (max 8 players)." };
    }

    const joinAvatar = params.avatar || "chrono";
    const player: ServerPlayer = {
      id: randomUUID().slice(0, 10),
      socketId: params.socketId,
      name: params.playerName.trim().slice(0, 18) || defaultNameForAvatar(joinAvatar),
      avatar: joinAvatar,
      isBot: false,
      isHost: false,
      connected: true,
      viewingResults: false,
      score: 0,
      combo: 0,
      comboExpiresAt: 0,
      surgeMeter: 0,
      board: room.initialBoard,
      shuffleSeq: 0,
      hand: [],
      armedTrap: null,
      foundWords: [],
      foundWordSet: new Set(),
      activeEffects: [],
      oracleHintPath: null,
      oracleHintWord: null,
      hintWords: [],
      stats: createEmptyStats(),
    };

    room.players.set(player.id, player);
    room.playerOrder.push(player.id);
    this.socketToRoom.set(params.socketId, {
      roomCode: room.code,
      playerId: player.id,
    });

    return { ok: true, room, player };
  }

  addBot(room: ServerRoom, difficulty: BotDifficulty): ServerPlayer | null {
    if (room.players.size >= 8) return null;
    const usedNames = new Set(Array.from(room.players.values()).map((p) => p.name));
    const availableName =
      BOT_NAMES.find((n) => !usedNames.has(n)) ??
      `Bot-${Math.floor(Math.random() * 99)}`;
    const avatar =
      BOT_AVATARS[room.players.size % BOT_AVATARS.length];

    const bot: ServerPlayer = {
      id: `bot_${randomUUID().slice(0, 6)}`,
      socketId: null,
      name: availableName,
      avatar,
      isBot: true,
      botDifficulty: difficulty,
      isHost: false,
      connected: true,
      viewingResults: false,
      score: 0,
      combo: 0,
      comboExpiresAt: 0,
      surgeMeter: 0,
      board: room.initialBoard,
      shuffleSeq: 0,
      hand: [],
      armedTrap: null,
      foundWords: [],
      foundWordSet: new Set(),
      activeEffects: [],
      oracleHintPath: null,
      oracleHintWord: null,
      hintWords: [],
      stats: createEmptyStats(),
    };

    room.players.set(bot.id, bot);
    room.playerOrder.push(bot.id);
    return bot;
  }

  removeBot(room: ServerRoom, botId: string): boolean {
    const bot = room.players.get(botId);
    if (!bot || !bot.isBot) return false;
    room.players.delete(botId);
    room.playerOrder = room.playerOrder.filter((id) => id !== botId);
    return true;
  }

  leaveSocket(
    socketId: string,
    callbacks: Pick<EngineCallbacks, "stopBots">
  ): ServerRoom | null {
    const link = this.socketToRoom.get(socketId);
    if (!link) return null;
    this.socketToRoom.delete(socketId);

    const room = this.rooms.get(link.roomCode);
    if (!room) return null;

    const player = room.players.get(link.playerId);
    if (!player) return null;

    if (room.phase === "LOBBY" || room.phase === "FINISHED") {
      room.players.delete(player.id);
      room.playerOrder = room.playerOrder.filter((id) => id !== player.id);
    } else {
      player.connected = false;
      player.socketId = null;
    }

    // Check if any connected human players remain
    const humansLeft = Array.from(room.players.values()).filter(
      (p) => !p.isBot && p.connected
    );

    if (humansLeft.length === 0) {
      stopRoomTimers(room, callbacks);
      this.rooms.delete(room.code);
      return null;
    }

    // Migrate host if needed
    if (player.isHost) {
      player.isHost = false;
      humansLeft[0].isHost = true;
    }

    return room;
  }
}
