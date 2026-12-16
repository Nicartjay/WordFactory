# Arcane Word Factory

A real-time multiplayer word battle in a 3D tray of lettered dice. Swipe words, draw spell cards, and cast them on whoever is winning.

![Lobby](docs/screenshots/lobby.jpg)

## How it plays

- A 5x5 tray of cubes. Swipe a path of touching cubes to spell a word.
- Every word you forge draws a spell card, and it casts itself the moment you get it, so matches turn chaotic fast.
- 100 cards: spells, curses, quick-plays, traps and table-wide relics. Some freeze, ink or seal your cubes (No Vowel Start locks every vowel); others flip, mirror or spin the tray.
- Duel two AI wizards, practise alone, or host a room for up to 8 players.

![A match](docs/screenshots/match.jpg)

## The Grimoire

All 100 cards live in a leather spellbook you can open from the lobby: hardbound cover, turnable pages, paper index tabs and card search. Opening it runs its own page-storm transition.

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

## Deploy (Cloudflare)

Live at https://wordfactory.nicart.space once deployed.

The game keeps its rooms in server memory and talks over Socket.IO, so it runs as a Node server in a [Cloudflare Container](https://developers.cloudflare.com/containers/) rather than as a plain Worker.

- `client/dist` is served from Cloudflare's edge as static assets.
- `/socket.io/*` and `/api/*` go to `worker/index.js`, which forwards them (WebSocket upgrades included) to one container built from the `Dockerfile`. A single fixed instance keeps every player in the same rooms.
- `wrangler.jsonc` holds the config. The Worker name `wordfactory` must match the one in the dashboard.

Workers Builds settings: build command `npm run build`, deploy command `npx wrangler deploy`, root directory `/`.

Containers need the Workers Paid plan. Rooms are in memory, so they reset when the container restarts or has been idle for 10 minutes with no connections.

## Project layout

| Folder | What it holds |
| --- | --- |
| `shared/` | Card catalog, dice, scoring and pathfinding used by both sides |
| `server/` | Express + Socket.IO game engine, card effect engine, bots |
| `client/` | React 19, Vite, Tailwind, three.js (react-three-fiber), framer-motion |
| `worker/` | Cloudflare Worker that proxies realtime traffic to the container |
| `scripts/` | Asset generators for art, textures, cursors and audio |

## Art and audio

The game art, textures, cursors and music were generated with Google's Gemini models (Nano Banana, Lyria). Running the game needs no key. The scripts in `scripts/generate-gemini-*.mjs` read `GEMINI_API_KEY` from your environment or a root `.env` file, which is gitignored.

See [`AGENTS.md`](AGENTS.md) for the project's rule on generating images and video.
