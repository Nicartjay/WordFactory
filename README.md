# Arcane Word Factory

A real-time multiplayer word battle in a 3D tray of lettered dice. Swipe words, draw spell cards, and cast them on whoever is winning.

![Lobby](docs/screenshots/lobby.jpg)

## How it plays

- A 5x5 tray of cubes. Swipe a path of touching cubes to spell a word.
- Every word you forge draws a spell card, and it casts itself the moment you get it, so matches turn chaotic fast.
- 200 cards: spells, curses, quick-plays, traps and table-wide relics. Some freeze, ink or seal your cubes (No Vowel Start locks every vowel); others flip, mirror or spin the tray. The last 100 are chaos relics that never touch a score: they shuffle, rotate, sort or rewrite every tray (one spells the caster's name over the whole board), grow it to 10x10 or shrink it to 2x2, and bend the picture itself with filters, wobbles and dancing cubes.
- Three game modes: Magic (every spell), Board Chaos (only spells that warp the board, so no spell can add, steal, drain or multiply a point) and Classic (no spells).
- Duel two AI wizards, practise alone, or host a room for up to 8 players.

![A match](docs/screenshots/match.jpg)

## The Grimoire

All 200 cards live in a leather spellbook you can open from the lobby: hardbound cover, turnable pages, paper index tabs and card search. Opening it runs its own page-storm transition.

| Spellbook | Page storm |
| --- | --- |
| ![Spellbook](docs/screenshots/spellbook.jpg) | ![Page storm](docs/screenshots/page-storm.jpg) |

## Run it

Needs Node 20.19 or newer (22.12+ also works).

```bash
npm install
npm run dev      # server on :3001, client on http://localhost:5173
```

Production build, served by the Node server on `http://localhost:3001`:

```bash
npm run build
npm run start
npm run test     # shared + server unit tests
```

## Deploy (Cloudflare, free plan)

Live at https://wordfactory.nicart.space once deployed.

The game server keeps its rooms in memory, so on Cloudflare it runs inside one Durable Object, which the Workers Free plan allows (no Containers needed).

- `client/dist` is served from Cloudflare's edge as static assets.
- `/ws` (the game WebSocket) and `/api/*` go to `worker/index.js`, which hands them to a single fixed Durable Object. One object keeps every player in the same rooms.
- The same game code runs on Node and in the Worker: `server/src/hub.ts` has no network code, and `server/src/index.ts` (Node, `ws`) and `worker/index.js` (Durable Object) each plug into it.
- The word list ships as a prebuilt 4 MB binary trie (`npm run build` writes `worker/dictionary.bin`).
- `wrangler.jsonc` holds the config. The Worker name `wordfactory` must match the one in the dashboard.

Workers Builds settings: build command `npm run build`, deploy command `npx wrangler deploy`, root directory `/`.

Free plan limits to know about (from Cloudflare's docs, check the dashboard for your real usage):
- 100,000 requests a day. Each WebSocket connection counts as one, and incoming messages count 20 to 1, so about 2 million messages. A word or a card cast is one message.
- 13,000 GB-s of duration a day, billed on the object's wall-clock time at 128 MB. All players share one object, so even a full day of open sockets is 10,800 GB-s.
- A Worker isolate has 128 MB. The word list is a 4 MB typed array trie (the old Map based trie needed about 157 MB in Node), and game state is small. This was not measured inside Cloudflare's runtime.
- Rooms are in memory and are lost when the object is evicted or redeployed.

## Project layout

| Folder | What it holds |
| --- | --- |
| `shared/` | Card catalog, dice, scoring and pathfinding used by both sides |
| `server/` | Game engine, card effect engine, bots, WebSocket hub (Node and Workers) |
| `client/` | React 19, Vite, Tailwind, three.js (react-three-fiber), framer-motion |
| `worker/` | Cloudflare Worker and Durable Object that host the game server |
| `scripts/` | Asset generators for art, textures, cursors and audio |

## Art and audio

The game art, textures, cursors and music were generated with Google's Gemini models (Nano Banana, Lyria). Running the game needs no key. The scripts in `scripts/generate-gemini-*.mjs` read `GEMINI_API_KEY` from your environment or a root `.env` file, which is gitignored.

See [`AGENTS.md`](AGENTS.md) for the project's rule on generating images and video.
