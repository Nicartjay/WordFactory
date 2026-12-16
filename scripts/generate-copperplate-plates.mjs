import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { CARD_CATALOG } from "../shared/dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, "../client/public/cards");
const PAINTED_MANIFEST = path.resolve(
  __dirname,
  "../client/src/components/cards/paintedCardIds.ts"
);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PALETTES = {
  SPELL: {
    deep: "#0B241E",
    mid: "#174B3E",
    wash: "#276B58",
    accent: "#E7BA5A",
    highlight: "#FDF3D2",
    ink: "#14100C",
    secondary: "#5CB89E",
  },
  CURSE: {
    deep: "#1B0B11",
    mid: "#4A1522",
    wash: "#6F2131",
    accent: "#D96A5B",
    highlight: "#F4E5D3",
    ink: "#120A0C",
    secondary: "#9A4A63",
  },
  QUICK_PLAY: {
    deep: "#0A1B2E",
    mid: "#144266",
    wash: "#1E668E",
    accent: "#88DBFA",
    highlight: "#F2FBFF",
    ink: "#0B121A",
    secondary: "#E2BA64",
  },
  TRAP: {
    deep: "#1E0924",
    mid: "#521459",
    wash: "#801F78",
    accent: "#F0A6DF",
    highlight: "#FDF0FA",
    ink: "#130717",
    secondary: "#D9B96E",
  },
  RELIC: {
    deep: "#221409",
    mid: "#5E3912",
    wash: "#945B1A",
    accent: "#F7C95C",
    highlight: "#FFF7DB",
    ink: "#170F08",
    secondary: "#D96B38",
  },
};

// Detailed hand-crafted copperplate woodblock illustrations (ZERO emoji, ZERO UI icons!)
function drawSubjectIllustration(glyph, pal, rng) {
  const gold = pal.accent;
  const ivory = pal.highlight;
  const ink = pal.ink;
  const sec = pal.secondary;

  switch (glyph) {
    case "crown":
      return `
        <g transform="translate(256 262)">
          <ellipse cx="0" cy="76" rx="145" ry="26" fill="${ink}" opacity="0.55"/>
          <path d="M-128,48 L-148,-58 L-68,0 L0,-108 L68,0 L148,-58 L128,48 Z" fill="url(#goldGrad)" stroke="${ink}" stroke-width="5" stroke-linejoin="round"/>
          <path d="M-122,48 Q0,74 122,48 L128,16 Q0,38 -128,16 Z" fill="${pal.mid}" stroke="${ink}" stroke-width="4"/>
          <path d="M-110,32 Q0,52 110,32" fill="none" stroke="${ivory}" stroke-width="3" stroke-dasharray="10 6"/>
          <polygon points="0,-78 15,-52 0,-26 -15,-52" fill="${sec}" stroke="${ink}" stroke-width="3.5"/>
          <circle cx="-72" cy="18" r="11" fill="${ivory}" stroke="${ink}" stroke-width="3"/>
          <circle cx="0" cy="24" r="14" fill="${sec}" stroke="${ink}" stroke-width="3.5"/>
          <circle cx="72" cy="18" r="11" fill="${ivory}" stroke="${ink}" stroke-width="3"/>
          <circle cx="-148" cy="-64" r="10" fill="${ivory}" stroke="${ink}" stroke-width="3"/>
          <circle cx="0" cy="-116" r="13" fill="${ivory}" stroke="${ink}" stroke-width="3.5"/>
          <circle cx="148" cy="-64" r="10" fill="${ivory}" stroke="${ink}" stroke-width="3"/>
        </g>`;

    case "book":
    case "scroll":
      return `
        <g transform="translate(256 266)">
          <ellipse cx="0" cy="96" rx="160" ry="24" fill="${ink}" opacity="0.5"/>
          <path d="M-158,64 Q-78,28 0,58 Q78,28 158,64 L138,-68 Q68,-98 0,-64 Q-68,-98 -138,-68 Z" fill="${ivory}" stroke="${ink}" stroke-width="5" stroke-linejoin="round"/>
          <path d="M-148,54 Q-72,22 0,52 L0,-64 Q-66,-90 -132,-62 Z" fill="#EFE2C4" stroke="${ink}" stroke-width="3"/>
          <path d="M0,-64 L0,62" stroke="${ink}" stroke-width="4.5"/>
          <path d="M-108,-38 Q-58,-54 -18,-36 M-112,-14 Q-58,-30 -18,-12 M-116,10 Q-58,-6 -18,12" stroke="${pal.mid}" stroke-width="3" fill="none" opacity="0.65"/>
          <path d="M18,-36 Q58,-54 108,-38 M18,-12 Q58,-30 112,-14 M18,12 Q58,-6 116,10" stroke="${pal.mid}" stroke-width="3" fill="none" opacity="0.65"/>
          <path d="M0,-80 C-18,-145 28,-165 4,-208 M-36,-70 C-58,-128 -18,-148 -42,-182 M36,-70 C62,-126 24,-146 48,-180" fill="none" stroke="${gold}" stroke-width="5" stroke-linecap="round" opacity="0.88"/>
          <circle cx="0" cy="-126" r="24" fill="none" stroke="${gold}" stroke-width="3.5"/>
          <polygon points="0,-148 10,-126 0,-104 -10,-126" fill="${gold}" stroke="${ink}" stroke-width="2.5"/>
        </g>`;

    case "quill":
    case "feather":
      return `
        <g transform="translate(256 256) rotate(-18)">
          <path d="M-135,128 Q-12,24 128,-132" stroke="${ink}" stroke-width="11" stroke-linecap="round" fill="none"/>
          <path d="M-135,128 Q-12,24 128,-132" stroke="${gold}" stroke-width="5" stroke-linecap="round" fill="none"/>
          <path d="M-74,78 C-118,-2 -60,-108 128,-132 C86,-22 22,52 -74,78 Z" fill="url(#goldGrad)" stroke="${ink}" stroke-width="4.5" stroke-linejoin="round"/>
          <path d="M-40,36 L-64,-12 M-10,6 L-36,-44 M24,-24 L-4,-74 M58,-54 L36,-96 M-20,38 L36,22 M12,10 L66,-8" stroke="${ink}" stroke-width="2.5" opacity="0.65"/>
          <path d="M-135,128 C-78,162 42,158 134,88" fill="none" stroke="${ivory}" stroke-width="6" stroke-linecap="round" opacity="0.85"/>
          <path d="M-135,128 C-78,162 42,158 134,88" fill="none" stroke="${gold}" stroke-width="2.5" stroke-dasharray="12 6"/>
        </g>`;

    case "flask":
    case "chalice":
      return `
        <g transform="translate(256 266)">
          <ellipse cx="0" cy="112" rx="110" ry="20" fill="${ink}" opacity="0.55"/>
          <path d="M-36,-124 L36,-124 L26,-44 C94,-16 118,52 82,98 C44,122 -44,122 -82,98 C-118,52 -94,-16 -26,-44 Z" fill="${pal.mid}" stroke="${ink}" stroke-width="5" stroke-linejoin="round"/>
          <path d="M-78,44 C-28,22 28,62 78,40 C86,78 58,104 0,106 C-58,104 -86,78 -78,44 Z" fill="url(#goldGrad)" stroke="${ink}" stroke-width="3.5"/>
          <rect x="-44" y="-140" width="88" height="22" rx="8" fill="url(#goldGrad)" stroke="${ink}" stroke-width="4.5"/>
          <circle cx="-24" cy="64" r="10" fill="${ivory}" opacity="0.8"/>
          <circle cx="22" cy="76" r="7" fill="${ivory}" opacity="0.75"/>
          <circle cx="4" cy="48" r="5" fill="${ivory}" opacity="0.85"/>
          <path d="M-16,-146 C-42,-182 14,-196 -12,-226 M16,-146 C44,-186 -4,-204 22,-230" fill="none" stroke="${ivory}" stroke-width="4.5" stroke-linecap="round" opacity="0.75"/>
        </g>`;

    case "prism":
    case "gem":
    case "crystal":
      return `
        <g transform="translate(256 260)">
          <polygon points="-220,44 -16,-12 -16,12 -220,66" fill="${ivory}" opacity="0.22"/>
          <polygon points="18,-22 230,-94 230,-48 18,-2" fill="${gold}" opacity="0.45"/>
          <polygon points="18,-2 230,-44 230,8 18,16" fill="${sec}" opacity="0.45"/>
          <polygon points="18,16 230,14 230,68 18,34" fill="#E15B64" opacity="0.42"/>
          <polygon points="0,-148 118,22 0,136 -118,22" fill="url(#goldGrad)" stroke="${ink}" stroke-width="5.5" stroke-linejoin="round"/>
          <polygon points="0,-148 54,18 0,136 -54,18" fill="${ivory}" opacity="0.42" stroke="${ink}" stroke-width="3"/>
          <line x1="-118" y1="22" x2="118" y2="22" stroke="${ink}" stroke-width="3.5"/>
          <polygon points="0,-148 0,136 118,22" fill="${ink}" opacity="0.2"/>
        </g>`;

    case "snowflake":
      return `
        <g transform="translate(256 256)">
          <polygon points="-64,122 -96,-48 -42,-136 -18,-36" fill="${ivory}" stroke="${ink}" stroke-width="4.5" opacity="0.88"/>
          <polygon points="64,122 96,-48 42,-136 18,-36" fill="${sec}" stroke="${ink}" stroke-width="4.5" opacity="0.9"/>
          <polygon points="0,142 -42,-88 0,-168 42,-88" fill="url(#goldGrad)" stroke="${ink}" stroke-width="5"/>
          <rect x="-56" y="-20" width="112" height="112" rx="14" fill="${ivory}" stroke="${ink}" stroke-width="5"/>
          <path d="M-56,14 L56,54 M-30,-20 L48,92 M-56,74 L32,-20" stroke="${sec}" stroke-width="4.5" opacity="0.75"/>
          <path d="M-126,120 L126,120" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>
        </g>`;

    case "bolt":
      return `
        <g transform="translate(256 256)">
          <circle cx="0" cy="0" r="142" fill="none" stroke="${gold}" stroke-width="3" stroke-dasharray="14 8" opacity="0.6"/>
          <polygon points="28,-168 -96,14 -8,14 -48,168 102,-24 12,-24" fill="url(#goldGrad)" stroke="${ink}" stroke-width="6" stroke-linejoin="round"/>
          <polygon points="18,-132 -66,4 -4,4 -28,120 68,-12 8,-12" fill="${ivory}" opacity="0.45"/>
          <path d="M-150,-64 L-94,-32 M148,54 L88,24 M-132,96 L-78,66 M134,-94 L82,-64" stroke="${ivory}" stroke-width="4" stroke-linecap="round"/>
        </g>`;

    case "shield":
      return `
        <g transform="translate(256 258)">
          <path d="M0,-148 L128,-96 L114,22 C104,92 54,132 0,156 C-54,132 -104,92 -114,22 L-128,-96 Z" fill="url(#goldGrad)" stroke="${ink}" stroke-width="6" stroke-linejoin="round"/>
          <path d="M0,-122 L102,-78 L90,18 C82,74 42,108 0,128 C-42,108 -82,74 -90,18 L-102,-78 Z" fill="${pal.mid}" stroke="${ink}" stroke-width="4"/>
          <path d="M0,-122 L0,128 M-96,-14 L96,-14" stroke="${gold}" stroke-width="5"/>
          <polygon points="0,-54 34,-14 0,34 -34,-14" fill="${ivory}" stroke="${ink}" stroke-width="4"/>
        </g>`;

    case "portal":
    case "vortex":
    case "cyclone":
      return `
        <g transform="translate(256 256)">
          ${[156, 128, 100, 72, 44].map((r, i) => `
            <circle cx="0" cy="0" r="${r}" fill="none" stroke="${i % 2 === 0 ? gold : ivory}" stroke-width="${6 - i * 0.7}" stroke-dasharray="${28 - i * 3} ${12 + i * 2}" transform="rotate(${i * 34})" opacity="${0.85 - i * 0.08}"/>
          `).join("")}
          <circle cx="0" cy="0" r="38" fill="${ink}" stroke="${gold}" stroke-width="5"/>
          <path d="M-136,-72 C-58,-154 78,-146 136,-48 M136,72 C58,154 -78,146 -136,48" fill="none" stroke="${sec}" stroke-width="7" stroke-linecap="round"/>
        </g>`;

    case "dragon":
    case "meteor":
    case "flame":
      return `
        <g transform="translate(256 256)">
          <path d="M-160,-152 L28,28" stroke="${gold}" stroke-width="46" stroke-linecap="round" opacity="0.3"/>
          <path d="M-150,-142 C-70,-124 -12,-66 36,12 C-24,4 -88,-32 -150,-142 Z" fill="url(#goldGrad)" stroke="${ink}" stroke-width="4.5"/>
          <circle cx="48" cy="48" r="74" fill="${pal.mid}" stroke="${ink}" stroke-width="6"/>
          <path d="M6,10 C32,-12 88,8 96,52 C74,98 22,108 -6,78 C-16,46 -12,26 6,10 Z" fill="url(#goldGrad)" stroke="${ink}" stroke-width="4"/>
          <path d="M-126,128 Q0,74 144,128" fill="none" stroke="${ivory}" stroke-width="5" stroke-dasharray="14 8"/>
          <circle cx="-78" cy="96" r="18" fill="${gold}" stroke="${ink}" stroke-width="4"/>
          <circle cx="132" cy="-76" r="24" fill="${sec}" stroke="${ink}" stroke-width="4"/>
        </g>`;

    case "moon":
    case "sun":
    case "supernova":
      return `
        <g transform="translate(256 256)">
          ${Array.from({ length: 16 }, (_, i) => {
            const ang = (i * 360) / 16;
            const len = i % 2 === 0 ? 180 : 124;
            return `<line x1="0" y1="0" x2="0" y2="${-len}" stroke="${i % 2 === 0 ? gold : ivory}" stroke-width="${i % 2 === 0 ? 6 : 3}" transform="rotate(${ang})" opacity="0.82"/>`;
          }).join("")}
          <circle cx="0" cy="0" r="88" fill="url(#goldGrad)" stroke="${ink}" stroke-width="6"/>
          ${glyph === "moon" ? `<circle cx="34" cy="-16" r="68" fill="${pal.deep}"/>` : `<circle cx="0" cy="0" r="46" fill="${ivory}" stroke="${ink}" stroke-width="4"/>`}
          <circle cx="0" cy="0" r="134" fill="none" stroke="${gold}" stroke-width="3.5" stroke-dasharray="10 6"/>
        </g>`;

    case "skull":
    case "hex":
    case "ban":
    case "droplet":
      return `
        <g transform="translate(256 256)">
          <polygon points="0,-152 132,76 -132,76" fill="none" stroke="${gold}" stroke-width="4.5" opacity="0.78"/>
          <polygon points="0,152 132,-76 -132,-76" fill="none" stroke="${gold}" stroke-width="4.5" opacity="0.78"/>
          <path d="M-82,-24 C-82,-104 82,-104 82,-24 C82,22 52,44 48,88 L-48,88 C-52,44 -82,22 -82,-24 Z" fill="${ivory}" stroke="${ink}" stroke-width="5.5" stroke-linejoin="round"/>
          <ellipse cx="-32" cy="-14" rx="20" ry="24" fill="${ink}"/>
          <ellipse cx="32" cy="-14" rx="20" ry="24" fill="${ink}"/>
          <polygon points="0,16 14,44 -14,44" fill="${ink}"/>
          <line x1="-26" y1="64" x2="-26" y2="88" stroke="${ink}" stroke-width="4"/>
          <line x1="0" y1="64" x2="0" y2="88" stroke="${ink}" stroke-width="4"/>
          <line x1="26" y1="64" x2="26" y2="88" stroke="${ink}" stroke-width="4"/>
        </g>`;

    case "scale":
    case "gear":
    case "hourglass":
      return `
        <g transform="translate(256 256)">
          <line x1="0" y1="-132" x2="0" y2="124" stroke="${gold}" stroke-width="10" stroke-linecap="round"/>
          <rect x="-78" y="114" width="156" height="22" rx="8" fill="url(#goldGrad)" stroke="${ink}" stroke-width="4.5"/>
          <line x1="-134" y1="-64" x2="134" y2="-98" stroke="${gold}" stroke-width="9" stroke-linecap="round"/>
          <path d="M-134,-64 L-168,38 L-100,38 Z" fill="none" stroke="${ivory}" stroke-width="3.5"/>
          <path d="M-176,38 Q-134,82 -92,38 Z" fill="url(#goldGrad)" stroke="${ink}" stroke-width="4.5"/>
          <path d="M134,-98 L100,-2 L168,-2 Z" fill="none" stroke="${ivory}" stroke-width="3.5"/>
          <path d="M92,-2 Q134,42 176,-2 Z" fill="url(#goldGrad)" stroke="${ink}" stroke-width="4.5"/>
          <circle cx="0" cy="-82" r="18" fill="${ivory}" stroke="${ink}" stroke-width="4.5"/>
        </g>`;

    default: {
      // Ornate Alchemical Astrolabe / Eye / Relic Medallion tailored uniquely by rng
      const pts = 5 + Math.floor(rng() * 4);
      const rot = Math.floor(rng() * 45);
      const spokes = Array.from({ length: pts }, (_, i) => {
        const a = ((i * 360) / pts + rot) * (Math.PI / 180);
        return `<line x1="0" y1="0" x2="${(Math.cos(a) * 145).toFixed(1)}" y2="${(Math.sin(a) * 145).toFixed(1)}" stroke="${gold}" stroke-width="4"/>`;
      }).join("");
      return `
        <g transform="translate(256 256)">
          ${spokes}
          <circle cx="0" cy="0" r="138" fill="none" stroke="${gold}" stroke-width="8"/>
          <circle cx="0" cy="0" r="118" fill="none" stroke="${ivory}" stroke-width="2.5" stroke-dasharray="12 6"/>
          <rect x="-72" y="-72" width="144" height="144" rx="16" fill="url(#goldGrad)" stroke="${ink}" stroke-width="5.5" transform="rotate(${45 + rot})"/>
          <circle cx="0" cy="0" r="52" fill="${pal.mid}" stroke="${ink}" stroke-width="5"/>
          <polygon points="0,-38 28,0 0,38 -28,0" fill="${ivory}" stroke="${ink}" stroke-width="4"/>
        </g>`;
    }
  }
}

function buildPlateSvg(card) {
  const num = parseInt(card.id, 10);
  const rng = mulberry32(num * 9973 + 17);
  const pal = PALETTES[card.category] ?? PALETTES.SPELL;

  const cx = Math.round(190 + rng() * 132);
  const cy = Math.round(170 + rng() * 140);
  const ringRot = Math.round(rng() * 180);

  // Subtle scattered antique gold-leaf flecks (organic, never neon sparkles)
  const flecks = Array.from({ length: 24 }, () => {
    const fx = Math.round(28 + rng() * 456);
    const fy = Math.round(28 + rng() * 456);
    const fr = (1.5 + rng() * 3.8).toFixed(1);
    const op = (0.28 + rng() * 0.5).toFixed(2);
    return `<circle cx="${fx}" cy="${fy}" r="${fr}" fill="${pal.accent}" opacity="${op}"/>`;
  }).join("");

  // Fine copperplate background cross-hatching arc
  const rays = Array.from({ length: 24 }, (_, i) => {
    const ang = i * 15 + (ringRot % 15);
    return `<line x1="256" y1="256" x2="256" y2="18" stroke="${pal.highlight}" stroke-width="1.2" opacity="0.14" transform="rotate(${ang} 256 256)"/>`;
  }).join("");

  const subject = drawSubjectIllustration(card.iconGlyph, pal, rng);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <radialGradient id="washBg" cx="${(cx / 512).toFixed(2)}" cy="${(cy / 512).toFixed(2)}" r="0.72">
      <stop offset="0%" stop-color="${pal.wash}"/>
      <stop offset="56%" stop-color="${pal.mid}"/>
      <stop offset="100%" stop-color="${pal.deep}"/>
    </radialGradient>
    <linearGradient id="goldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${pal.highlight}"/>
      <stop offset="48%" stop-color="${pal.accent}"/>
      <stop offset="100%" stop-color="${pal.mid}"/>
    </linearGradient>
    <filter id="paperGrain">
      <feTurbulence type="fractalNoise" baseFrequency="0.65" numOctaves="3" stitchTiles="stitch" result="noise"/>
      <feColorMatrix type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0.085 0"/>
      <feComposite in2="SourceGraphic" operator="in"/>
    </filter>
    <radialGradient id="vignette" cx="50%" cy="50%" r="72%">
      <stop offset="58%" stop-color="#000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000" stop-opacity="0.62"/>
    </radialGradient>
  </defs>

  <!-- Cold-press watercolor base wash -->
  <rect width="512" height="512" fill="url(#washBg)"/>

  <!-- Atmospheric watercolor clouds -->
  <circle cx="${Math.round(80 + rng() * 140)}" cy="${Math.round(90 + rng() * 140)}" r="175" fill="${pal.secondary}" opacity="0.16"/>
  <circle cx="${Math.round(300 + rng() * 140)}" cy="${Math.round(310 + rng() * 140)}" r="190" fill="${pal.ink}" opacity="0.3"/>

  <!-- Fine copperplate engraving sunburst & arcane ring -->
  <g>${rays}</g>
  <g transform="rotate(${ringRot} 256 256)" opacity="0.32">
    <circle cx="256" cy="256" r="206" fill="none" stroke="${pal.accent}" stroke-width="2.5" stroke-dasharray="10 7"/>
    <circle cx="256" cy="256" r="186" fill="none" stroke="${pal.highlight}" stroke-width="1.5"/>
  </g>

  <!-- Bespoke card copperplate subject -->
  ${subject}

  <!-- Antique gold-leaf flecks -->
  <g>${flecks}</g>

  <!-- Chiaroscuro edge vignette & cold-press paper grain -->
  <rect width="512" height="512" fill="url(#vignette)"/>
  <rect width="512" height="512" fill="#FFFDF5" filter="url(#paperGrain)"/>
</svg>`;
}

fs.mkdirSync(OUT_DIR, { recursive: true });

const paintedIds = [];
let svgGenerated = 0;

for (const card of CARD_CATALOG) {
  // A card counts as painted once it has a full painting (.webp today, .jpg in older checkouts)
  const painted = ["webp", "jpg"].some((ext) =>
    fs.existsSync(path.join(OUT_DIR, `${card.id}.${ext}`))
  );
  const svgPath = path.join(OUT_DIR, `${card.id}.svg`);
  if (painted) {
    paintedIds.push(card.id);
    if (fs.existsSync(svgPath)) fs.unlinkSync(svgPath);
  } else {
    fs.writeFileSync(svgPath, buildPlateSvg(card), "utf8");
    svgGenerated++;
  }
}

const manifestSource = `// Auto-generated manifest of cards with full Nano Banana gouache paintings (.webp).
// All other cards render bespoke cold-press copperplate engraving plates (.svg) until painted.
export const PAINTED_CARD_IDS = new Set<string>(${JSON.stringify(paintedIds)});

export function getCardArtUrl(cardId: string): string {
  return PAINTED_CARD_IDS.has(cardId)
    ? \`/cards/\${cardId}.webp\`
    : \`/cards/\${cardId}.svg\`;
}

/** 256px copy for the small cards in the spellbook, so a whole page decodes instantly. */
export function getCardThumbUrl(cardId: string): string {
  return PAINTED_CARD_IDS.has(cardId)
    ? \`/cards/thumb/\${cardId}.webp\`
    : \`/cards/\${cardId}.svg\`;
}
`;

fs.writeFileSync(PAINTED_MANIFEST, manifestSource, "utf8");
console.log(
  `Artwork manifest updated: ${paintedIds.length} paintings (.webp) + ${svgGenerated} bespoke copperplate plates (.svg) = ${paintedIds.length + svgGenerated}/${CARD_CATALOG.length} total.`
);
