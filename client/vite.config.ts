import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const PUBLIC_DIR = fileURLToPath(new URL("./public", import.meta.url));
const MEDIA_FILE = /\.(webp|png|jpe?g|gif|svg|avif|cur|mp4|webm)$/i;

/**
 * `virtual:public-media`: every picture and film in public/ as [url, bytes], read at build time. The opening
 * preload screen walks this list, so a new card painting or wizard film is picked up without touching code.
 */
function publicMedia(): Plugin {
  const id = "virtual:public-media";
  const resolved = "\0" + id;
  return {
    name: "awf-public-media",
    resolveId: (source) => (source === id ? resolved : null),
    load(source) {
      if (source !== resolved) return null;
      const files: [string, number][] = [];
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (MEDIA_FILE.test(entry.name)) {
            const url = "/" + path.relative(PUBLIC_DIR, full).split(path.sep).map(encodeURIComponent).join("/");
            files.push([url, fs.statSync(full).size]);
          }
        }
      };
      walk(PUBLIC_DIR);
      return `export default ${JSON.stringify(files)};`;
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), publicMedia()],
  server: {
    port: 5173,
    host: true,
    proxy: {
      "/ws": {
        target: "http://localhost:3001",
        ws: true,
        changeOrigin: true,
      },
      "/api": {
        target: "http://localhost:3001",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
