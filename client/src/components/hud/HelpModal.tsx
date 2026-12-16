import { useEffect, useRef, useState } from "react";
import {
  CARD_CATALOG,
  getBaseLengthScore,
  getComboMultiplier,
  getLetterValue,
  type SpecialTileType,
} from "@wordfactory/shared";
import {
  BookOpen,
  Boxes,
  Gauge,
  Keyboard,
  Layers,
  Swords,
  Target,
  Timer,
  X,
} from "lucide-react";
import { drawFace } from "../scene/cubeFaceDraw";

type SectionId = "basics" | "cubes" | "scoring" | "cards" | "chaos" | "status" | "controls";

const SECTIONS: { id: SectionId; label: string; icon: typeof Target }[] = [
  { id: "basics", label: "The basics", icon: Target },
  { id: "cubes", label: "Cube types", icon: Boxes },
  { id: "scoring", label: "Scoring", icon: Gauge },
  { id: "cards", label: "Spell cards", icon: BookOpen },
  { id: "chaos", label: "Chaos rules", icon: Swords },
  { id: "status", label: "Cube hazards", icon: Layers },
  { id: "controls", label: "Controls", icon: Keyboard },
];

/** Paints the same canvas face the 3D cubes use, so the key matches the board exactly. */
function CubeFace({ letter, special }: { letter: string; special: SpecialTileType }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    c.width = c.height = 256;
    drawFace(g, letter, special);
  }, [letter, special]);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="h-14 w-14 shrink-0 rounded-md shadow-[0_2px_0_rgba(0,0,0,0.35)] ring-1 ring-black/30"
    />
  );
}

const CUBE_TYPES: { special: SpecialTileType; letter: string; name: string; text: string }[] = [
  { special: "none", letter: "A", name: "Plain cube", text: "Scores its letter value. Most of the tray is plain." },
  { special: "2L", letter: "E", name: "Double Letter (2L)", text: "Adds triple the letter's value to the word." },
  { special: "3L", letter: "R", name: "Triple Letter (3L)", text: "Adds five times the letter's value to the word." },
  { special: "2W", letter: "S", name: "Double Word (2W)", text: "Doubles the whole word. Several 2W cubes in one word stack." },
  { special: "WILD", letter: "?", name: "Wild (?)", text: "Counts as any letter, but only once. After a word uses it, the cube is swapped for a fresh letter that drops in from the sky." },
  { special: "EMBER", letter: "T", name: "Ember", text: "+10 points. The cube explodes when used, and the word also arms two explosive cubes on the leading rival's tray." },
  { special: "FROST", letter: "N", name: "Frost", text: "+10 points, and freezes one cube on the leading rival's tray for 3.5 seconds." },
  { special: "VOLT", letter: "L", name: "Volt", text: "+8 points, +25 surge, and the card you draw is guaranteed to be at least uncommon." },
  { special: "RUNE", letter: "D", name: "Rune (+1C)", text: "The word draws one extra spell card." },
  { special: "PORTAL", letter: "O", name: "Portal", text: "+8 points. Portals come in linked pairs: a word can jump between the two even when they are far apart." },
  { special: "CURSED", letter: "G", name: "Cursed", text: "Words of 5+ letters get x1.5. A word of 3 or fewer letters makes the tray tremble and re-shake. Cursed cubes made by a card fade back to normal after 15 seconds." },
];

const HAZARDS: { name: string; text: string; blocks: boolean }[] = [
  { name: "Frozen / Petrified", text: "The cube is locked: it cannot be swiped or typed until the timer runs out.", blocks: true },
  { name: "Disabled", text: "A glowing red seal sinks the cube. Locked until the seal expires.", blocks: true },
  { name: "Blasted", text: "A smoking crater for exactly 5 seconds, then a brand new letter drops in from the sky.", blocks: true },
  { name: "Volatile", text: "The cube trembles with a fiery ring. It is still playable, but using it in a word detonates it into a crater.", blocks: false },
  { name: "Glitched", text: "The face flickers. The cube is still playable and counts as its real letter.", blocks: false },
  { name: "Decoy", text: "The cube shows a steady wrong letter. It is still playable, and the real letter is the one that scores.", blocks: false },
  { name: "Static", text: "The face crackles with static noise. It is still playable and counts as its real letter.", blocks: false },
  { name: "Inked", text: "Obsidian ink covers the cube's top face so it is harder to read. Still playable.", blocks: false },
];

function Section({
  id,
  title,
  children,
}: {
  id: SectionId;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={`help-${id}`} className="scroll-mt-4 border-t border-[#e0d3b9] pt-5 first:border-t-0 first:pt-0">
      <h3 className="mb-3 font-display text-lg font-bold text-[#241e1a]">{title}</h3>
      <div className="space-y-3 text-[13.5px] leading-relaxed text-[#3d3228]">{children}</div>
    </section>
  );
}

export function HelpModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [active, setActive] = useState<SectionId>("basics");
  const bodyRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  // While a click on the sidebar is smooth-scrolling, the scroll spy stays quiet so the chosen tab does not flicker.
  const lockUntil = useRef(0);

  // Scroll spy: the highlighted sidebar entry follows the section that is under the top of the body,
  // so scrolling by hand (wheel, touch, scrollbar, keyboard) moves the sidebar too.
  useEffect(() => {
    if (!open) return;
    const body = bodyRef.current;
    if (!body) return;
    let raf = 0;
    const spy = () => {
      raf = 0;
      if (performance.now() < lockUntil.current) return;
      const top = body.getBoundingClientRect().top;
      let current: SectionId = SECTIONS[0].id;
      if (body.scrollTop + body.clientHeight >= body.scrollHeight - 4) {
        current = SECTIONS[SECTIONS.length - 1].id;
      } else {
        for (const { id } of SECTIONS) {
          const el = body.querySelector<HTMLElement>(`#help-${id}`);
          if (el && el.getBoundingClientRect().top - top <= body.clientHeight * 0.3) current = id;
        }
      }
      setActive((prev) => (prev === current ? prev : current));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(spy);
    };
    body.addEventListener("scroll", onScroll, { passive: true });
    spy();
    return () => {
      body.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [open]);

  // Keep the active tab in view when the sidebar is a horizontal strip (phones)
  useEffect(() => {
    const nav = document.querySelector<HTMLElement>('nav[aria-label="Help sections"]');
    const btn = nav?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!nav || !btn) return;
    if (nav.scrollWidth > nav.clientWidth + 2) {
      nav.scrollTo({ left: btn.offsetLeft - nav.clientWidth / 2 + btn.clientWidth / 2, behavior: "smooth" });
    }
  }, [active]);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const jump = (id: SectionId) => {
    setActive(id);
    lockUntil.current = performance.now() + 700;
    bodyRef.current
      ?.querySelector(`#help-${id}`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const counts = {
    spell: CARD_CATALOG.filter((c) => c.category === "SPELL").length,
    curse: CARD_CATALOG.filter((c) => c.category === "CURSE").length,
    quick: CARD_CATALOG.filter((c) => c.category === "QUICK_PLAY").length,
    trap: CARD_CATALOG.filter((c) => c.category === "TRAP").length,
    relic: CARD_CATALOG.filter((c) => c.category === "RELIC").length,
  };

  const lengthRows = [3, 4, 5, 6, 7, 8].map((n) => [n, getBaseLengthScore(n)] as const);
  const comboRows = [1, 2, 3, 4, 5, 6, 7].map((n) => [n, getComboMultiplier(n)] as const);
  const letterTiers: [string, string][] = [
    ["1", "A E I O U L N S T R"],
    ["2", "D G"],
    ["3", "B C M P"],
    ["4", "F H V W Y"],
    ["5", "K"],
    ["8", "J X"],
    ["10", "Q (QU) Z"],
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#140c07]/75 p-2 backdrop-blur-sm sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-title"
        onClick={(e) => e.stopPropagation()}
        className="awf-modal flex h-[min(92vh,760px)] w-full max-w-4xl flex-col"
      >
        <div className="awf-modal-in">
        <header className="awf-wood flex items-center justify-between gap-3 border-b border-[#c9a25a]/50 px-4 py-3">
          <div>
            <h2 id="help-title" className="font-display text-lg font-bold">
              How to play
            </h2>
            <p className="text-[12px] text-[#d9c9a6]">Everything the tray, the cubes and the cards can do.</p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close help"
            className="rounded-lg p-2 text-[#f4e9d2] transition-colors hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <nav
            aria-label="Help sections"
            className="awf-strip flex shrink-0 gap-1 overflow-x-auto border-b border-[#ded0b4] p-2 no-scrollbar sm:w-48 sm:flex-col sm:overflow-visible sm:border-b-0 sm:border-r"
          >
            {SECTIONS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => jump(id)}
                aria-current={active === id ? "true" : undefined}
                className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-semibold transition-colors ${
                  active === id
                    ? "bg-[#2a1b12] text-[#f4e9d2]"
                    : "text-[#4a3d30] hover:bg-[#e3d6b9]"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {label}
              </button>
            ))}
          </nav>

          <div ref={bodyRef} className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4 sm:p-6">
            <Section id="basics" title="The basics">
              <p>
                Every player gets the same tray of 25 letter cubes. Spell words by swiping a path
                through touching cubes (diagonals count), or by typing the word and pressing Forge.
                A cube can be used only once per word.
              </p>
              <ul className="list-disc space-y-1 pl-5">
                <li>Words need at least 3 letters (4 if the host chose 4+), and each word scores once per match.</li>
                <li>Matches last 90, 120 or 180 seconds, set by the host. The highest score wins.</li>
                <li>
                  Pick <strong>Magic</strong> mode for {CARD_CATALOG.length} auto-casting spell cards, special cubes and combo distractions, or <strong>Classic</strong> mode for a pure 5&times;5 word game with no spells.
                </li>
                <li>
                  <strong>Board Chaos</strong> keeps the spells but only the ones that warp the trays: no spell can add, steal, drain or multiply a single point, and a combo can never be broken or boosted by a card. Only words score.
                </li>
                <li>Words must be real English words. The input bar shows READY, NO PATH or USED as you type.</li>
                <li>In Magic mode, the surge bar under the tray fills as you score and hits the leader with a free distraction when full.</li>
              </ul>
            </Section>

            <Section id="cubes" title="Cube types">
              <p>
                Each cube shows its letter and its point value in the corner. Special cubes have a
                coloured face and badge, drawn exactly like this on the tray:
              </p>
              <ul className="grid gap-3 sm:grid-cols-2">
                {CUBE_TYPES.map((c) => (
                  <li key={c.special} className="flex gap-3 rounded-lg bg-[#fffaf0] p-2.5 ring-1 ring-[#e2d5ba]">
                    <CubeFace letter={c.letter} special={c.special} />
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-bold text-[#241e1a]">{c.name}</div>
                      <p className="text-[12.5px] leading-snug text-[#53473a]">{c.text}</p>
                    </div>
                  </li>
                ))}
              </ul>
              <p>
                The tray also contains a <strong>QU</strong> cube: one cube that spells both letters
                and is worth 10 points.
              </p>
            </Section>

            <Section id="scoring" title="Scoring">
              <p>
                A word scores its <strong>length points</strong> plus every cube&rsquo;s{" "}
                <strong>letter value</strong>, multiplied by your <strong>combo</strong>. Forge another
                word before the combo timer runs out to keep climbing.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg bg-[#fffaf0] p-3 ring-1 ring-[#e2d5ba]">
                  <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-[#7b6a55]">Word length</div>
                  <dl className="space-y-0.5 font-mono-num text-[12.5px]">
                    {lengthRows.map(([n, pts]) => (
                      <div key={n} className="flex justify-between">
                        <dt>{n === 8 ? "8 letters" : `${n} letters`}</dt>
                        <dd className="font-bold">{pts}</dd>
                      </div>
                    ))}
                    <div className="flex justify-between text-[#7b6a55]">
                      <dt>each extra</dt>
                      <dd>+28</dd>
                    </div>
                  </dl>
                </div>
                <div className="rounded-lg bg-[#fffaf0] p-3 ring-1 ring-[#e2d5ba]">
                  <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-[#7b6a55]">Letter value</div>
                  <dl className="space-y-0.5 font-mono-num text-[12.5px]">
                    {letterTiers.map(([v, ls]) => (
                      <div key={v} className="flex justify-between gap-3">
                        <dt className="text-[#53473a]">{ls}</dt>
                        <dd className="font-bold">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
                <div className="rounded-lg bg-[#fffaf0] p-3 ring-1 ring-[#e2d5ba]">
                  <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-[#7b6a55]">Combo</div>
                  <dl className="space-y-0.5 font-mono-num text-[12.5px]">
                    {comboRows.map(([n, m]) => (
                      <div key={n} className="flex justify-between">
                        <dt>{n === 7 ? "7 or more" : `${n} in a row`}</dt>
                        <dd className="font-bold">x{m}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>
              <p className="text-[12.5px] text-[#6a5b49]">
                Example: a plain Z cube adds{" "}
                <span className="font-mono-num font-bold">{getLetterValue("Z")}</span> points on its
                own. On a 2L cube it adds {getLetterValue("Z") * 3}.
              </p>
            </Section>

            <Section id="cards" title="Spell cards">
              <p>
                Every word draws one spell card (Rune cubes draw more). Longer words and bigger
                combos make rare cards more likely. There are {CARD_CATALOG.length} cards in five groups:
              </p>
              <ul className="grid gap-2 sm:grid-cols-2">
                {[
                  ["Spells", counts.spell, "Boost yourself: points, shields, cube upgrades, hints."],
                  ["Curses", counts.curse, "Hit one rival's tray: freeze, ink, glitch, disable, explode."],
                  ["Quick play", counts.quick, "Fast one-off effects."],
                  ["Traps", counts.trap, "Set face-down. Each one springs on its own when its trigger happens."],
                  ["AOE relics", counts.relic, "Hit every rival, or change the rules for everyone at once."],
                ].map(([name, n, text]) => (
                  <li key={name as string} className="rounded-lg bg-[#fffaf0] p-2.5 ring-1 ring-[#e2d5ba]">
                    <div className="text-[13px] font-bold text-[#241e1a]">
                      {name} <span className="font-mono-num text-[#8a5a12]">{n as number}</span>
                    </div>
                    <p className="text-[12.5px] text-[#53473a]">{text as string}</p>
                  </li>
                ))}
              </ul>
              <p>
                Rarer cards get a brighter gilt edge and more holo foil. Open the Spellbook from the title screen to read every
                card. Cards fire the moment you draw them, so there is no hand to manage. A trap
                is set face-down and springs when a rival casts a curse at you; you can have 1
                armed at a time.
              </p>
            </Section>

            <Section id="chaos" title="Chaos rules">
              <ul className="list-disc space-y-1.5 pl-5">
                <li>
                  <strong>Cards fire the moment you draw them.</strong> There is no saving a spell.
                  Attacks hit the highest-scoring rival. Draw spells chain, so one word can set off
                  several cards in a row.
                </li>
                <li>
                  <strong>Traps arm instead.</strong> A trap goes face-down on its own and shows as
                  &ldquo;Trap set&rdquo; in the top bar. It springs when a rival aims a curse at you. If
                  a trap is already set, the next one waits until the slot is free.
                </li>
                <li>
                  <strong>Silence holds your cards.</strong> While you are Silenced, drawn cards wait
                  and fire the moment the Silence ends.
                </li>
                <li>
                  <strong>Wild cubes are single-use.</strong> A ? works once, then a fresh cube falls
                  from the sky into its place.
                </li>
                <li>
                  <strong>Chaos relics bend the board, never the score.</strong> The last 100 relics
                  (#101 to #200) move or sort letters around, spell a name or a word over the whole tray,
                  grow the tray to 10&times;10 or shrink it to 2&times;2, make the cubes dance, or
                  wobble and recolour the whole picture. Everything goes back to normal when the effect ends, and your points never
                  change. If your tray changes size, the word you were typing is cleared.
                </li>
                <li>
                  <strong>Shield and Grace Ward.</strong> A shield absorbs one hostile spell. After a
                  tray lock lands, a brief Grace Ward stops another lock stacking right away.
                </li>
                <li>
                  <strong>Fair-play cap.</strong> No more than 6 cubes on a tray can be locked at once.
                </li>
              </ul>
              <p>The host picks the magic level for a room: Classic (4 special cubes), Arcane (6) or Mayhem (9).</p>
            </Section>

            <Section id="status" title="Cube hazards">
              <p>Rivals&rsquo; spells change how cubes on your tray look and behave:</p>
              <ul className="space-y-2">
                {HAZARDS.map((h) => (
                  <li key={h.name} className="flex gap-3 rounded-lg bg-[#fffaf0] p-2.5 ring-1 ring-[#e2d5ba]">
                    <span
                      className={`mt-0.5 h-fit shrink-0 rounded-md px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide ${
                        h.blocks ? "bg-[#7a1f26] text-[#ffe3e3]" : "bg-[#e9dcbc] text-[#5a431a]"
                      }`}
                    >
                      {h.blocks ? "Locked" : "Playable"}
                    </span>
                    <div>
                      <div className="text-[13.5px] font-bold text-[#241e1a]">{h.name}</div>
                      <p className="text-[12.5px] text-[#53473a]">{h.text}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </Section>

            <Section id="controls" title="Controls">
              <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[170px_1fr]">
                <dt className="font-bold">Swipe</dt>
                <dd>Press on a cube and drag through neighbours. Release to submit.</dd>
                <dt className="font-bold">Type</dt>
                <dd>Type letters on a keyboard, then Enter to forge. Backspace deletes.</dd>
                <dt className="font-bold">Rotate tray</dt>
                <dd>The rotate button turns the tray 90 degrees so awkward words are easier to see.</dd>
                <dt className="font-bold">Audio</dt>
                <dd>The top bar has separate music and sound buttons.</dd>
              </dl>
              <p className="flex items-center gap-2 text-[12.5px] text-[#6a5b49]">
                <Timer className="h-4 w-4" /> Press Escape to close this window.
              </p>
            </Section>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
