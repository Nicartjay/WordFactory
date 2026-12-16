import { getLetterValue, type SpecialTileType } from "@wordfactory/shared";

// Canvas drawing for the cube faces. No three.js in here, so the Help screen can paint the same cubes cheaply.
export const SIZE = 256;

export interface CubeFaceStyle {
  bg: [string, string];
  ink: string;
  rim?: string;
  badgeText?: string;
  badgeBg?: string;
  symbol?: "EMBER" | "FROST" | "VOLT" | "RUNE" | "PORTAL" | "CURSED";
}

export const STYLES: Record<SpecialTileType, CubeFaceStyle> = {
  none: { bg: ["#fbf6ea", "#eadfc6"], ink: "#2a211a" },
  "2L": {
    bg: ["#eef5ff", "#cfe0fa"],
    ink: "#14284d",
    rim: "#2f6fe0",
    badgeText: "2L",
    badgeBg: "#2f6fe0",
  },
  "3L": {
    bg: ["#f6efff", "#dccbf6"],
    ink: "#2f1a55",
    rim: "#8a4be0",
    badgeText: "3L",
    badgeBg: "#8a4be0",
  },
  "2W": {
    bg: ["#fff6d8", "#f1d588"],
    ink: "#4a3200",
    rim: "#c99a2e",
    badgeText: "2W",
    badgeBg: "#c99a2e",
  },
  WILD: { bg: ["#ffe6f7", "#d6f1ff"], ink: "#40206b", rim: "#b86bff" },
  EMBER: {
    bg: ["#ffe9d8", "#ffb98a"],
    ink: "#4a1604",
    rim: "#ff5a1f",
    badgeBg: "#d9460f",
    symbol: "EMBER",
  },
  FROST: {
    bg: ["#e9fbff", "#b6ecfa"],
    ink: "#073a4a",
    rim: "#27c3e6",
    badgeBg: "#0e8aa8",
    symbol: "FROST",
  },
  VOLT: {
    bg: ["#fffbd6", "#bfe2ff"],
    ink: "#1b2750",
    rim: "#f2c200",
    badgeBg: "#b88a00",
    symbol: "VOLT",
  },
  RUNE: {
    bg: ["#fff0f3", "#f4d2de"],
    ink: "#5a1634",
    rim: "#e0407a",
    badgeText: "+1C",
    badgeBg: "#c42b64",
  },
  PORTAL: {
    bg: ["#efe6ff", "#c9b5f5"],
    ink: "#2b1260",
    rim: "#7c4dff",
    badgeBg: "#6a3de0",
    symbol: "PORTAL",
  },
  CURSED: {
    bg: ["#5b1a22", "#2a0b10"],
    ink: "#ffd9d9",
    rim: "#ff3c4a",
    badgeBg: "#c21f2d",
    symbol: "CURSED",
  },
};

export const UNDERLINE_LETTERS = new Set(["M", "W", "N", "Z"]);

export function roundRect(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export function drawBadgeSymbol(
  g: CanvasRenderingContext2D,
  kind: NonNullable<CubeFaceStyle["symbol"]>,
  cx: number,
  cy: number
): void {
  g.save();
  g.fillStyle = "#ffffff";
  g.strokeStyle = "#ffffff";
  g.lineWidth = 3.6;
  g.lineCap = "round";
  g.lineJoin = "round";

  switch (kind) {
    case "EMBER":
      g.beginPath();
      g.moveTo(cx, cy - 14);
      g.bezierCurveTo(cx + 13, cy - 2, cx + 12, cy + 13, cx, cy + 13);
      g.bezierCurveTo(cx - 12, cy + 13, cx - 13, cy - 2, cx, cy - 14);
      g.fill();
      break;
    case "FROST":
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI) / 3;
        g.beginPath();
        g.moveTo(cx - Math.cos(a) * 13, cy - Math.sin(a) * 13);
        g.lineTo(cx + Math.cos(a) * 13, cy + Math.sin(a) * 13);
        g.stroke();
      }
      g.beginPath();
      g.arc(cx, cy, 3.8, 0, Math.PI * 2);
      g.fill();
      break;
    case "VOLT":
      g.beginPath();
      g.moveTo(cx + 3, cy - 14);
      g.lineTo(cx - 9, cy + 1);
      g.lineTo(cx, cy + 1);
      g.lineTo(cx - 3, cy + 14);
      g.lineTo(cx + 9, cy - 1);
      g.lineTo(cx, cy - 1);
      g.closePath();
      g.fill();
      break;
    case "PORTAL":
      g.beginPath();
      g.arc(cx, cy, 12, 0, Math.PI * 1.55);
      g.stroke();
      g.beginPath();
      g.arc(cx, cy, 6, Math.PI * 0.4, Math.PI * 1.9);
      g.stroke();
      break;
    case "CURSED":
      g.beginPath();
      g.moveTo(cx, cy - 13);
      g.lineTo(cx + 12, cy);
      g.lineTo(cx, cy + 13);
      g.lineTo(cx - 12, cy);
      g.closePath();
      g.stroke();
      g.beginPath();
      g.moveTo(cx - 5, cy - 5);
      g.lineTo(cx + 5, cy + 5);
      g.moveTo(cx + 5, cy - 5);
      g.lineTo(cx - 5, cy + 5);
      g.stroke();
      break;
  }
  g.restore();
}

export function drawFace(
  g: CanvasRenderingContext2D,
  letter: string,
  special: SpecialTileType
): void {
  const st = STYLES[special] ?? STYLES.none;
  g.clearRect(0, 0, SIZE, SIZE);

  // Warm diagonal ceramic face gradient
  const grad = g.createLinearGradient(0, 0, SIZE, SIZE);
  grad.addColorStop(0, st.bg[0]);
  grad.addColorStop(1, st.bg[1]);
  g.fillStyle = grad;
  g.fillRect(0, 0, SIZE, SIZE);

  if (special === "WILD") {
    const rg = g.createLinearGradient(0, 0, SIZE, SIZE);
    ["#ffb3e6", "#b3d9ff", "#b8ffd9", "#fff3b0", "#ffb3e6"].forEach((c, i) =>
      rg.addColorStop(i / 4, c)
    );
    g.fillStyle = rg;
    g.globalAlpha = 0.85;
    g.fillRect(0, 0, SIZE, SIZE);
    g.globalAlpha = 1;
  }
  if (special === "PORTAL") {
    g.strokeStyle = "rgba(124,77,255,.35)";
    g.lineWidth = 10;
    for (let r = 30; r < 150; r += 28) {
      g.beginPath();
      g.arc(SIZE / 2, SIZE / 2, r, r * 0.05, r * 0.05 + Math.PI * 1.5);
      g.stroke();
    }
  }
  if (special === "CURSED") {
    g.fillStyle = "rgba(255,60,74,.14)";
    for (let i = 0; i < 6; i++) {
      g.beginPath();
      g.moveTo(SIZE / 2, SIZE / 2);
      g.lineTo(
        SIZE / 2 + Math.cos(i * 1.05) * 200,
        SIZE / 2 + Math.sin(i * 1.05) * 200
      );
      g.lineTo(
        SIZE / 2 + Math.cos(i * 1.05 + 0.3) * 200,
        SIZE / 2 + Math.sin(i * 1.05 + 0.3) * 200
      );
      g.fill();
    }
  }

  // Soft concave ceramic shading
  const shade = g.createRadialGradient(
    SIZE / 2,
    SIZE / 2,
    SIZE * 0.2,
    SIZE / 2,
    SIZE / 2,
    SIZE * 0.78
  );
  shade.addColorStop(0, "rgba(255,255,255,0.0)");
  shade.addColorStop(1, "rgba(60,40,10,0.16)");
  g.fillStyle = shade;
  g.fillRect(0, 0, SIZE, SIZE);

  // Modifier rim & carved corner rune triangles
  if (st.rim) {
    g.strokeStyle = st.rim;
    g.lineWidth = special === "2W" ? 14 : 10;
    roundRect(g, 9, 9, SIZE - 18, SIZE - 18, 26);
    g.stroke();
    g.fillStyle = st.rim;
    const c = 34;
    for (const [x, y, sx, sy] of [
      [14, 14, 1, 1],
      [SIZE - 14, 14, -1, 1],
      [14, SIZE - 14, 1, -1],
      [SIZE - 14, SIZE - 14, -1, -1],
    ] as const) {
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + c * sx, y);
      g.lineTo(x, y + c * sy);
      g.closePath();
      g.fill();
    }
  }

  // Embossed letter
  const isQu = letter === "QU";
  g.fillStyle = st.ink;
  g.textAlign = "center";
  g.textBaseline = "middle";
  if (special === "WILD" || letter === "?") {
    // Crisp 4-point prism star glyph (zero emoji)
    g.fillStyle = "#5b2bb0";
    g.shadowColor = "rgba(255,255,255,.7)";
    g.shadowOffsetY = 3;
    g.font = '800 166px "JetBrains Mono", ui-monospace, monospace';
    g.fillText("?", SIZE / 2, SIZE / 2 + 8);
    g.shadowColor = "transparent";
    g.shadowOffsetY = 0;
  } else {
    g.shadowColor =
      special === "CURSED"
        ? "rgba(0,0,0,.45)"
        : "rgba(255,255,255,.65)";
    g.shadowOffsetY = 3;
    g.shadowBlur = 0;
    g.font = `800 ${isQu ? 128 : 168}px "JetBrains Mono", ui-monospace, monospace`;
    g.fillText(isQu ? "Qu" : letter, SIZE / 2 - (isQu ? 4 : 0), SIZE / 2 + 8);
    g.shadowColor = "transparent";
    g.shadowOffsetY = 0;

    if (UNDERLINE_LETTERS.has(letter)) {
      g.fillRect(SIZE * 0.34, SIZE * 0.81, SIZE * 0.32, 9);
    }
  }

  // Corner point pip
  if (letter !== "?" && special !== "WILD") {
    const v = getLetterValue(letter);
    g.font = '800 38px "JetBrains Mono", monospace';
    g.textAlign = "right";
    g.fillStyle = special === "CURSED" ? "#ffb3b3" : "rgba(36,30,26,.62)";
    g.fillText(String(v), SIZE - 24, SIZE - 30);
  }

  // Zero-emoji modifier badge (crisp text pill or engraved geometric rune)
  if (st.badgeBg && (st.badgeText || st.symbol)) {
    g.fillStyle = st.badgeBg;
    if (st.badgeText) {
      roundRect(g, 14, 14, 74, 48, 12);
      g.fill();
      g.fillStyle = "#ffffff";
      g.font = '800 32px "JetBrains Mono", monospace';
      g.textAlign = "center";
      g.fillText(st.badgeText, 51, 40);
    } else if (st.symbol) {
      roundRect(g, 14, 14, 52, 48, 12);
      g.fill();
      drawBadgeSymbol(g, st.symbol, 40, 38);
    }
  }
}
