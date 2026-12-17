import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  AnimatePresence,
  animate,
  motion,
  motionValue,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
  type AnimationPlaybackControls,
  type MotionValue,
} from "framer-motion";
import { ArrowLeft, ChevronLeft, ChevronRight, Play, Search } from "lucide-react";
import { CARD_CATALOG, CARD_MAP, type CardCategory, type CardDefinition } from "@wordfactory/shared";
import { MagicCard } from "./MagicCard";
import { GRIMOIRE_BOTTOM, GRIMOIRE_TOP, grimoireBox } from "./grimoireLayout";
import { pageTransition } from "../transition/pageTransition";
import { useGameStore } from "../../store/gameStore";
import { wizardDisplayName } from "../hud/WizardAvatar";

// The board film pulls in the 3D scene, so it is fetched only when someone asks to see a card on the board.
const CardBoardPreview = lazy(() => import("./CardBoardPreview"));

/**
 * The Arcane Grimoire: every duel card (200 of them) in a real-feeling leather spellbook.
 *
 * It follows the Google AI Studio "Wrapped" passport: a closed cover on a dappled
 * desk that opens on click, paper leaves hinged at the spine that swing through
 * 3D perspective with shading and a cast shadow, and a page edge you can grab and
 * drag. Each leaf has a front and a back face; the cover is leaf 0.
 *   wide screens: two pages side by side (a leaf carries two pages)
 *   phones:       one page at a time (a leaf carries one page, its back is blank)
 */

interface CardGrimoireModalProps {
  open: boolean;
  onClose: () => void;
}

const SECTIONS: { id: CardCategory; label: string; blurb: string }[] = [
  { id: "SPELL", label: "Spells", blurb: "Boons for your own tray" },
  { id: "CURSE", label: "Curses", blurb: "Hexes for one rival" },
  { id: "QUICK_PLAY", label: "Quick-play", blurb: "Instant, light, fast" },
  { id: "TRAP", label: "Traps", blurb: "Set face-down, spring on a curse" },
  { id: "RELIC", label: "AOE relics", blurb: "They hit the whole table" },
];
const PER_PAGE = 6;

type BookPage =
  | { kind: "toc" }
  | { kind: "cards"; section: CardCategory; cards: CardDefinition[]; part: number; parts: number }
  | { kind: "colophon" }
  | { kind: "blank" };

function buildPages(): BookPage[] {
  const pages: BookPage[] = [{ kind: "toc" }];
  for (const sec of SECTIONS) {
    const cards = CARD_CATALOG.filter((c) => c.category === sec.id);
    const parts = Math.ceil(cards.length / PER_PAGE);
    for (let part = 0; part < parts; part++) {
      pages.push({ kind: "cards", section: sec.id, cards: cards.slice(part * PER_PAGE, (part + 1) * PER_PAGE), part, parts });
    }
  }
  pages.push({ kind: "colophon" });
  return pages;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** The book state (leaves turned) that shows page `pi`: on a spread a page on the left needs one more leaf turned. */
const stateForPage = (pi: number, single: boolean) =>
  single ? pi + 1 : pi % 2 === 0 ? Math.floor(pi / 2) + 1 : Math.floor(pi / 2) + 2;
const EASE_TURN = [0.645, 0.045, 0.355, 1] as const;

function useViewport() {
  const [vp, setVp] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return vp;
}

// ----------------------------------------------------------------------------
// One page of paper
// ----------------------------------------------------------------------------
function PageSurface({
  page,
  number,
  gutter,
  single,
  highlightId,
  live,
  onPick,
  onJump,
}: {
  page: BookPage;
  number: number;
  /** which edge of this face is the spine */
  gutter: "left" | "right";
  single: boolean;
  highlightId: string | null;
  live: boolean;
  onPick: (c: CardDefinition) => void;
  onJump: (pageIndex: number) => void;
}) {
  return (
    <div className="awf-bookpaper absolute inset-0">
      <div
        className="pointer-events-none absolute inset-0 z-10"
        style={{
          background: `linear-gradient(to ${gutter === "left" ? "right" : "left"}, rgba(70,42,12,0.42), rgba(70,42,12,0.14) 5%, transparent 16%)`,
        }}
      />
      {page.kind === "cards" && (
        <CardsPage page={page} number={number} single={single} highlightId={highlightId} live={live} onPick={onPick} />
      )}
      {page.kind === "toc" && <TocPage number={number} onJump={onJump} />}
      {page.kind === "colophon" && <ColophonPage number={number} />}
    </div>
  );
}

function sectionLabel(id: CardCategory) {
  return SECTIONS.find((s) => s.id === id)?.label ?? id;
}

function CardsPage({
  page,
  number,
  single,
  highlightId,
  live,
  onPick,
}: {
  page: Extract<BookPage, { kind: "cards" }>;
  number: number;
  single: boolean;
  highlightId: string | null;
  /** This face is the one showing: its cards can be picked */
  live: boolean;
  /** keyboard route (Enter / Space); the pointer route is handled by the book */
  onPick: (c: CardDefinition) => void;
}) {
  const first = page.cards[0];
  const last = page.cards[page.cards.length - 1];
  return (
    <div className="relative flex h-full w-full flex-col px-[34px] pb-3 pt-4 text-[#2a1b12]">
      <header className="flex items-baseline justify-between border-b border-[#b8964f]/70 pb-1">
        <h3 className="font-display text-[13px] font-extrabold uppercase tracking-[0.18em] text-[#4a2f14]">
          {sectionLabel(page.section)}
          {page.parts > 1 && <span className="ml-2 text-[10px] font-bold text-[#8a6a3a]">{page.part + 1}/{page.parts}</span>}
        </h3>
        <span className="font-mono-num text-[10px] font-bold text-[#8a6a3a]">
          #{first.id} - #{last.id}
        </span>
      </header>
      <div
        className={`awf-bookcards mt-3 grid min-h-0 flex-1 gap-x-3 gap-y-3 ${
          single ? "grid-cols-2 content-start overflow-y-auto pr-1" : "grid-cols-3 grid-rows-2 items-center"
        }`}
      >
        {page.cards.map((c) => (
          // The book root finds the card under the pointer by its on-screen box (see Book), so picking works the
          // same on both pages and in every browser, whatever its 3D hit-testing does with stacked faces.
          <div
            key={c.id}
            data-card-id={c.id}
            data-live={live ? "true" : "false"}
            role="button"
            tabIndex={live ? 0 : -1}
            aria-label={`${c.name}, card ${c.id}`}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onPick(c);
              }
            }}
            className={`cursor-pointer rounded-[13px] ${highlightId === c.id ? "ring-2 ring-[#c4841d] ring-offset-2 ring-offset-[#f6eedd]" : ""}`}
          >
            <MagicCard card={c} size="grid" />
          </div>
        ))}
      </div>
      <footer className="mt-2 flex items-center justify-between font-display text-[10px] font-bold tracking-widest text-[#8a6a3a]">
        <span>{number}</span>
        <span className="uppercase">Arcane Grimoire</span>
      </footer>
    </div>
  );
}

function TocPage({ number, onJump }: { number: number; onJump: (pageIndex: number) => void }) {
  const rows = useMemo(() => {
    const pages = buildPages();
    return SECTIONS.map((s) => {
      const idx = pages.findIndex((p) => p.kind === "cards" && p.section === s.id);
      const count = CARD_CATALOG.filter((c) => c.category === s.id).length;
      return { ...s, idx, count };
    });
  }, []);
  return (
    <div className="relative flex h-full w-full flex-col px-[34px] pb-3 pt-6 text-[#2a1b12]">
      <h3 className="text-center font-display text-[22px] font-extrabold uppercase tracking-[0.2em] text-[#4a2f14]">Contents</h3>
      <div className="mx-auto mt-1 h-px w-24 bg-[#b8964f]" />
      <p className="mt-3 text-center text-[12px] italic text-[#6a5238]">One hundred cards, bound in five chapters.</p>
      <ul className="mt-4 space-y-2">
        {rows.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              onClick={() => onJump(r.idx)}
              className="flex w-full items-baseline gap-2 rounded-md px-2 py-2 text-left transition-colors hover:bg-[#b8964f]/20"
            >
              <span className="font-display text-[15px] font-bold text-[#3a2410]">{r.label}</span>
              <span className="min-w-4 flex-1 translate-y-[-3px] border-b border-dotted border-[#8a6a3a]/70" />
              <span className="font-mono-num text-[11px] font-bold text-[#8a6a3a]">{r.count} cards</span>
              <span className="w-6 text-right font-display text-[13px] font-bold text-[#4a2f14]">{r.idx + 1}</span>
            </button>
            <p className="px-2 text-[11px] text-[#7a6446]">{r.blurb}</p>
          </li>
        ))}
      </ul>
      <div className="mt-auto flex items-end justify-between gap-3 pb-5">
        <p className="max-w-[9.5rem] text-[11px] leading-snug text-[#7a6446]">Drag the edge of a page to turn it, or use the arrows.</p>
        <div className="w-[34%] min-w-[92px] max-w-[150px]" style={{ transform: "rotate(-5deg)" }}>
          <NameSticker />
        </div>
      </div>
      <footer className="flex items-center justify-between font-display text-[10px] font-bold tracking-widest text-[#8a6a3a]">
        <span>{number}</span>
        <span className="uppercase">Arcane Grimoire</span>
      </footer>
    </div>
  );
}

/** The maker's page at the back of the book. */
function ColophonPage({ number }: { number: number }) {
  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center px-[34px] pb-3 pt-6 text-center text-[#2a1b12]">
      <div className="h-px w-16 bg-[#b8964f]" />
      <p className="mt-5 font-display text-[11px] font-bold uppercase tracking-[0.34em] text-[#8a6a3a]">Bound and made by</p>
      <p className="mt-2 font-display text-[clamp(18px,2.8vw,28px)] font-extrabold uppercase tracking-[0.16em] text-[#4a2f14]">Nicart Jay David</p>
      <p className="mt-1 text-[14px] tracking-[0.3em] text-[#8a6a3a]" style={{ fontFamily: '"Hiragino Sans","Yu Gothic","Noto Sans JP",sans-serif' }}>ニカート</p>
      <div className="mt-5 h-px w-16 bg-[#b8964f]" />
      <p className="mt-5 max-w-[16rem] text-[12px] italic leading-relaxed text-[#6a5238]">
        {CARD_CATALOG.length} duel cards for the Arcane Word Factory. Every spell, curse, trap and relic in this book can turn a match, and the last hundred bend the board itself.
      </p>
      <p className="mt-6 font-display text-[10px] font-bold uppercase tracking-[0.3em] text-[#8a6a3a]">Arcane Word Factory</p>
      <footer className="absolute inset-x-[34px] bottom-3 flex items-center justify-between font-display text-[10px] font-bold tracking-widest text-[#8a6a3a]">
        <span>{number}</span>
        <span className="uppercase">Arcane Grimoire</span>
      </footer>
    </div>
  );
}

// ----------------------------------------------------------------------------
// A leaf: two faces hinged at the spine
// ----------------------------------------------------------------------------
interface LeafProps {
  i: number;
  p: MotionValue<number>;
  turned: boolean;
  /** Only the faces that are actually showing may take clicks; stacked pages underneath must not. */
  frontLive: boolean;
  backLive: boolean;
  /** Leaves outside the pages around the reader are not painted once they stop moving. */
  show: boolean;
  glow: Glow;
  total: number;
  pw: number;
  ph: number;
  single: boolean;
  cover?: boolean;
  /** Board thickness in px for the hardbound cover (ignored for paper leaves). */
  thick?: number;
  front: ReactNode;
  back: ReactNode;
  lastMove: { current: { from: number; to: number } };
  reg: (i: number, c: AnimationPlaybackControls | null) => void;
}

/**
 * Light on a page. --px/--py (0..1 across the open spread) live on the book root and follow the pointer.
 * Paper takes a faint soft glow where the light lands: one oversized radial gradient that is MOVED with a
 * transform, so following the pointer never repaints the page (no blend modes, no gradient re-rasterising).
 * LEATHER takes none: it is matte, so the cover only has a fixed dark dappled shadow like the reference.
 */
type FaceSide = "left" | "right" | "only";
/** Glow position for each kind of face, as motion values so a moving pointer only touches one transform. */
interface Glow {
  right: MotionValue<string>;
  left: MotionValue<string>;
  only: MotionValue<string>;
  y: MotionValue<string>;
}

function Sheen({ leather, side, glow }: { leather?: boolean; side: FaceSide; glow: Glow }) {
  if (leather) {
    return (
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-[19]"
        style={{
          background:
            "radial-gradient(ellipse 60% 34% at 18% 30%, rgba(20,8,0,0.2), rgba(20,8,0,0) 72%), radial-gradient(ellipse 44% 26% at 78% 66%, rgba(20,8,0,0.17), rgba(20,8,0,0) 70%), linear-gradient(118deg, rgba(0,0,0,0) 38%, rgba(20,8,0,0.15) 52%, rgba(0,0,0,0) 66%)",
        }}
      />
    );
  }
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-[19] overflow-hidden">
      <motion.div
        className="absolute"
        style={{
          left: "-50%",
          top: "-50%",
          width: "200%",
          height: "200%",
          background: "radial-gradient(circle at 50% 50%, rgba(255,246,222,0.2), rgba(255,246,222,0) 36%)",
          x: glow[side],
          y: glow.y,
        }}
      />
    </div>
  );
}

const SCOPE_TEXT: Record<CardDefinition["targetScope"], string> = {
  SELF: "Yourself",
  SINGLE_ENEMY: "One rival (the leader)",
  ALL_ENEMIES: "Every rival",
  GLOBAL_ALL: "Everyone at the table, you included",
  TRAP: "Set face-down, springs when a rival casts a curse",
};
const CATEGORY_TEXT: Record<CardCategory, string> = {
  SPELL: "Spell",
  CURSE: "Curse",
  QUICK_PLAY: "Quick-play",
  TRAP: "Trap",
  RELIC: "AOE relic",
};
const PARAM_LABEL: Record<string, string> = {
  durationMs: "Lasts",
  count: "Amount",
  charges: "Charges",
  bonusScore: "Bonus points",
  disableCount: "Cubes hit",
  freezeCount: "Cubes frozen",
  volatileCount: "Cubes primed",
  blastCount: "Cubes blasted",
  glitchCount: "Cubes glitched",
  drain: "Drain",
  amount: "Amount",
  comboAdd: "Combo added",
  extraMs: "Extra time",
  minLength: "Minimum length",
};
function formatParam(key: string, v: number | string | boolean): string {
  if (typeof v === "number" && (key === "durationMs" || key === "extraMs")) return `${+(v / 1000).toFixed(1)} s`;
  return String(v);
}

/** The enlarged card: the whole card at poster size, plus every detail the small face has to clip. */
function CardDetail({
  card,
  w,
  h,
  dir,
  onClose,
  onShowBoard,
  onStep,
  canPrev,
  canNext,
}: {
  card: CardDefinition;
  w: number;
  h: number;
  /** Which way the last step went (-1 back, 1 forward, 0 opened from the book): the new card slides in from that side. */
  dir: number;
  onClose: () => void;
  onShowBoard: () => void;
  onStep: (delta: number) => void;
  canPrev: boolean;
  canNext: boolean;
}) {
  const wide = w >= 820;
  const sc = wide
    ? Math.max(1, Math.min(1.9, (h - 120) / 372, ((w - 96) * 0.46) / 240))
    : Math.max(0.7, Math.min(1.25, (h * 0.5) / 372, (w - 40) / 240));
  const stats = Object.entries(card.params).filter(
    ([k, v]) => PARAM_LABEL[k] && (typeof v === "number" || typeof v === "string") && v !== ""
  );
  const category = CATEGORY_TEXT[card.category];

  return (
    <motion.div
      className="absolute inset-0 z-40 overflow-y-auto bg-black/80 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={onClose}
    >
      <div className={`flex min-h-full items-center justify-center gap-6 px-4 py-14 sm:gap-10 ${wide ? "flex-row" : "flex-col"}`}>
        <div className="flex shrink-0 flex-col items-center gap-3">
          <motion.div
            key={card.id}
            initial={{ scale: 0.82, opacity: 0, y: 18, x: dir * 70 }}
            animate={{ scale: 1, opacity: 1, y: 0, x: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 24 }}
            onClick={(e) => e.stopPropagation()}
            className="shrink-0"
            style={{ width: 240 * sc, height: 372 * sc, filter: "drop-shadow(0 26px 40px rgba(0,0,0,0.65))" }}
          >
            <div style={{ width: 240, height: 372, transform: `scale(${sc})`, transformOrigin: "0 0" }}>
              <MagicCard card={card} size="full" flightSec={6} />
            </div>
          </motion.div>

          {/* on a narrow screen the info panel sits below the fold, so the button is repeated right under the card */}
          {!wide && (
            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => onStep(-1)}
                disabled={!canPrev}
                aria-label="Previous card"
                className="flex h-8 w-9 items-center justify-center rounded-lg bg-[#241a12]/85 text-[#f4e9d2] shadow-md transition-colors hover:bg-[#241a12] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#e2b659] disabled:cursor-default disabled:opacity-30"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onShowBoard}
                className="flex items-center gap-1.5 rounded-lg bg-[#7a5422] px-4 py-1.5 text-xs font-bold text-[#fff8e6] shadow-md ring-1 ring-[#e2b659]/60 transition-colors hover:bg-[#8d6229] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#e2b659]"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Show on the board
              </button>
              <button
                type="button"
                onClick={() => onStep(1)}
                disabled={!canNext}
                aria-label="Next card"
                className="flex h-8 w-9 items-center justify-center rounded-lg bg-[#241a12]/85 text-[#f4e9d2] shadow-md transition-colors hover:bg-[#241a12] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#e2b659] disabled:cursor-default disabled:opacity-30"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>

        <motion.div
          key={`panel-${card.id}`}
          initial={{ opacity: 0, x: wide ? 26 + dir * 24 : 0, y: wide ? 0 : 16 }}
          animate={{ opacity: 1, x: 0, y: 0 }}
          transition={{ delay: 0.08, duration: 0.28 }}
          onClick={(e) => e.stopPropagation()}
          className="awf-modal relative w-full max-w-[430px] shrink-0 overflow-hidden rounded-lg"
          style={{ ["--awf-fw" as string]: "10px" }}
        >
          <div className="awf-modal-in">
            <div className="awf-wood px-5 py-3">
              <div className="flex items-center gap-2.5">
                <img src={`/attributes/${card.attribute.toLowerCase()}.png`} alt={card.attribute} className="h-8 w-8 object-contain" draggable={false} />
                <div className="min-w-0">
                  <h3 className="truncate font-display text-lg font-extrabold leading-tight">{card.name}</h3>
                  <div className="font-mono-num text-[11px] tracking-wider text-[#e9c875]">
                    CARD #{card.id} OF {CARD_CATALOG.length}
                  </div>
                </div>
              </div>
            </div>

            <div className="awf-paper space-y-3.5 px-5 py-4 text-[#2a1b12]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-[#2a1b12] px-2 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wider text-[#f4e9d2]">
                  {category}
                </span>
                <span className="rounded-md border border-[#2a1b12]/40 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wider">
                  {card.attribute}
                </span>
              </div>

              <section>
                <h4 className="mb-1 text-[10.5px] font-extrabold uppercase tracking-[0.18em] text-[#7a5422]">What it does</h4>
                <p className="text-[14px] font-semibold leading-snug">{card.description}</p>
              </section>

              <section>
                <h4 className="mb-1 text-[10.5px] font-extrabold uppercase tracking-[0.18em] text-[#7a5422]">Who it hits</h4>
                <p className="text-[13px] font-semibold leading-snug">{SCOPE_TEXT[card.targetScope]}</p>
              </section>

              {stats.length > 0 && (
                <section>
                  <h4 className="mb-1.5 text-[10.5px] font-extrabold uppercase tracking-[0.18em] text-[#7a5422]">By the numbers</h4>
                  <dl className="grid grid-cols-2 gap-1.5">
                    {stats.map(([k, v]) => (
                      <div key={k} className="rounded-md border border-[#b8964f]/60 bg-[#fff8e6]/60 px-2.5 py-1.5">
                        <dt className="text-[9.5px] font-bold uppercase tracking-wider text-[#7a5422]">{PARAM_LABEL[k]}</dt>
                        <dd className="font-mono-num text-[15px] font-bold leading-tight">{formatParam(k, v)}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}

              <section className="rounded-md border-l-4 border-[#b8964f] bg-[#fff8e6]/55 px-3 py-2">
                <p className="text-[13px] italic leading-snug text-[#5e4c35]">&ldquo;{card.flavor}&rdquo;</p>
              </section>

              <p className="text-[11px] leading-snug text-[#5e4c35]">
                Cards fire the moment you draw them. {card.targetScope === "TRAP" ? "A trap waits face-down until it is triggered." : "Curses go to whoever is leading."}
              </p>
            </div>

            <div className="awf-strip flex items-center justify-between gap-3 px-5 py-2.5">
              <button
                type="button"
                onClick={onShowBoard}
                aria-label={`Show ${card.name} on the board`}
                className="flex items-center gap-1.5 rounded-lg bg-[#7a5422] px-4 py-1.5 text-xs font-bold text-[#fff8e6] shadow-md ring-1 ring-[#e2b659]/60 transition-colors hover:bg-[#8d6229] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#e2b659]"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Show on the board
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-[#2a1b12] px-5 py-1.5 text-xs font-bold text-[#f4e9d2] shadow-md transition-colors hover:bg-[#3b281a]"
              >
                Close
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </motion.div>
  );
}

/**
 * The four cut edges of the hardbound cover board. The board is a real box in the leaf's 3D space: the front
 * and back faces stand T/2 either side of the leaf plane, so these flat strips close the box and the board
 * keeps its thickness while it is dragged or turned. Leather wrapped over the edge, a shade darker than the face.
 */
function BoardEdges({ w, h, T }: { w: number; h: number; T: number }) {
  const edge = {
    backgroundColor: "#3a2012",
    backgroundImage: "url(/ui/book-cover.webp)",
    backgroundSize: "260px 260px",
    boxShadow: "inset 0 0 0 99px rgba(14,6,0,0.46)",
    outline: "1px solid transparent",
  } as const;
  const r = 7; // the face corners are rounded, so the strips stop short of them
  return (
    <>
      {/* fore edge (outer), spine edge, top edge, bottom edge */}
      <div aria-hidden className="pointer-events-none absolute" style={{ ...edge, left: w - T / 2, top: r, width: T, height: h - r * 2, transform: "rotateY(90deg)" }} />
      <div aria-hidden className="pointer-events-none absolute" style={{ ...edge, left: -T / 2, top: 3, width: T, height: h - 6, transform: "rotateY(90deg)" }} />
      <div aria-hidden className="pointer-events-none absolute" style={{ ...edge, left: 4, top: -T / 2, width: w - 4 - r, height: T, transform: "rotateX(90deg)" }} />
      <div aria-hidden className="pointer-events-none absolute" style={{ ...edge, left: 4, top: h - T / 2, width: w - 4 - r, height: T, transform: "rotateX(90deg)" }} />
    </>
  );
}

function Leaf({ i, p, turned, frontLive, backLive, show, glow, total, pw, ph, single, cover, thick = 0, front, back, lastMove, reg }: LeafProps) {
  useEffect(() => {
    const m = lastMove.current;
    const order = turned ? i - m.from : m.from - 1 - i;
    const delay = clamp(order, 0, 8) * 0.07;
    const c = animate(p, turned ? 1 : 0, { duration: 0.95, delay, ease: EASE_TURN });
    reg(i, c);
    return () => c.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turned]);

  const rotateY = useTransform(p, (v) => -180 * v);
  const T = cover ? thick : 0;
  // The board is a rigid slab: its centre plane glides from above the whole stack (closed) to just under the left
  // page stack (open), so its endpaper face lies beneath the pages. Paper leaves hop between the two stacks.
  const z = useTransform(p, (v) => {
    const lift = Math.sin(Math.PI * v) * 38;
    if (cover) return (total + 2) * 0.3 + ((-T / 2 - 2) - (total + 2) * 0.3) * v + lift;
    return (v < 0.5 ? (total + 2 - i) * 0.3 : i * 0.3) + lift;
  });
  // paper bends a little as it turns; a hardbound board stays rigid
  const skewY = useTransform(p, (v) => (cover ? 0 : -Math.sin(Math.PI * v) * 1.8));
  // A leaf is painted while it moves or sits near the reader. Far-away leaves keep their content mounted
  // (so a jump never pops pictures in) but are not painted, so the compositor only holds a handful of textures.
  const visibility = useTransform(p, (v) => {
    if (single && v > 0.985) return "hidden";
    return show || (v > 0.002 && v < 0.998) ? "visible" : "hidden";
  });
  const frontShade = useTransform(p, [0, 0.5], [0, 0.62]);
  const backShade = useTransform(p, [0.5, 1], [0.62, 0]);
  const shadowRight = useTransform(p, (v) => (v < 0.5 ? Math.sin(Math.PI * v) * 0.55 : 0));
  const shadowLeft = useTransform(p, (v) => (v >= 0.5 ? Math.sin(Math.PI * v) * 0.55 : 0));

  const spineX = single ? 0 : pw;
  const w = cover ? pw + 8 : pw;
  const h = cover ? ph + 14 : ph;
  const top = cover ? -7 : 0;

  return (
    <>
      {/* shadow this leaf throws on the page beneath it while it swings */}
      <motion.div
        aria-hidden
        className="pointer-events-none absolute"
        style={{
          left: spineX,
          top: 0,
          width: pw,
          height: ph,
          opacity: shadowRight,
          transform: "translateZ(6px)",
          background: "linear-gradient(to left, rgba(20,10,0,0.55), rgba(20,10,0,0.18) 35%, transparent 80%)",
        }}
      />
      {!single && (
        <motion.div
          aria-hidden
          className="pointer-events-none absolute"
          style={{
            left: spineX - pw,
            top: 0,
            width: pw,
            height: ph,
            opacity: shadowLeft,
            transform: "translateZ(6px)",
            background: "linear-gradient(to right, rgba(20,10,0,0.55), rgba(20,10,0,0.18) 35%, transparent 80%)",
          }}
        />
      )}
      <motion.div
        className="absolute"
        style={{
          left: spineX,
          top,
          width: w,
          height: h,
          transformStyle: "preserve-3d",
          transformOrigin: "0% 50%",
          rotateY,
          skewY,
          z,
          visibility,
          willChange: "transform",
          outline: "1px solid transparent",
          // the empty leaf box must never catch clicks; only the face that is showing does
          pointerEvents: "none",
        }}
      >
        {T > 0 && <BoardEdges w={w} h={h} T={T} />}
        <div
          className="absolute inset-0 overflow-hidden"
          style={{
            backfaceVisibility: "hidden",
            WebkitBackfaceVisibility: "hidden",
            pointerEvents: frontLive ? "auto" : "none",
            transform: T ? `translateZ(${T / 2}px)` : undefined,
            borderRadius: cover ? "3px 9px 9px 3px" : "1px 6px 6px 1px",
            // a 1px soft hairline outside the edge hides the stair-stepping of a rotated layer
            boxShadow: cover
              ? "0 1px 0 rgba(255,220,160,0.15) inset, 0 0 1.2px 0.4px rgba(30,12,4,0.55)"
              : "inset -2px 0 4px rgba(60,35,10,0.12), 0 0 1.2px 0.4px rgba(60,40,18,0.45)",
          }}
        >
          {front}
          <Sheen leather={cover} side={single ? "only" : "right"} glow={glow} />
          <motion.div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-20"
            style={{ opacity: frontShade, background: "linear-gradient(to right, rgba(25,12,0,0.15), rgba(25,12,0,0.95))" }}
          />
        </div>
        <div
          className="absolute inset-0 overflow-hidden"
          style={{
            backfaceVisibility: "hidden",
            WebkitBackfaceVisibility: "hidden",
            transform: T ? `rotateY(180deg) translateZ(${T / 2}px)` : "rotateY(180deg)",
            pointerEvents: backLive ? "auto" : "none",
            borderRadius: cover ? "9px 3px 3px 9px" : "6px 1px 1px 6px",
            boxShadow: "inset 2px 0 4px rgba(60,35,10,0.12), 0 0 1.2px 0.4px rgba(60,40,18,0.45)",
          }}
        >
          {back}
          <Sheen side="left" glow={glow} />
          <motion.div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-20"
            style={{ opacity: backShade, background: "linear-gradient(to left, rgba(25,12,0,0.15), rgba(25,12,0,0.95))" }}
          />
        </div>
      </motion.div>
    </>
  );
}

function Cover({ onOpen, stretch }: { onOpen: () => void; stretch: boolean }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Open the Arcane Grimoire"
      className="absolute inset-0 block h-full w-full cursor-pointer"
      style={{ background: `url(/ui/book-cover.webp) ${stretch ? "0 0 / 100% 100%" : "left center / cover"} no-repeat` }}
    >
      <span className="absolute inset-x-0 top-[34%] flex justify-center">
        <span className="awf-plate flex-col px-7 py-4 text-center">
          <span className="font-display text-[15px] font-extrabold uppercase leading-none tracking-[0.22em] sm:text-[19px]">Arcane</span>
          <span className="font-display text-[19px] font-extrabold uppercase leading-tight tracking-[0.16em] sm:text-[25px]">Grimoire</span>
          <span className="mt-1 font-display text-[9px] font-bold uppercase tracking-[0.3em] sm:text-[10px]">100 duel cards</span>
        </span>
      </span>
      {/* gold-foil maker line, stamped into the leather */}
      <span className="absolute inset-x-0 bottom-[11%] text-center">
        <span className="block font-display text-[8px] font-bold uppercase tracking-[0.4em] text-[#e9c875]/80 sm:text-[10px]">Made by</span>
        <span
          className="block font-display text-[13px] font-extrabold uppercase tracking-[0.2em] text-[#e9c875] sm:text-[17px]"
          style={{ textShadow: "0 1px 0 rgba(0,0,0,0.7), 0 0 6px rgba(233,200,117,0.25)" }}
        >
          NICART JAY DAVID
        </span>
      </span>
      <span
        className="absolute inset-y-0 left-0 w-[7%]"
        style={{ background: "linear-gradient(to right, rgba(0,0,0,0.45), rgba(0,0,0,0.1) 60%, transparent)" }}
      />
    </button>
  );
}

const Endpaper = ({ children }: { children?: ReactNode }) => (
  <div className="absolute inset-0" style={{ background: "#6a3a2a url(/ui/book-endpaper.webp) center / cover" }}>
    {children}
  </div>
);

/** "HELLO my name is" label stuck on the first page, like the reference. Sizes itself from its own width. */
function NameSticker() {
  return (
    <div
      className="pointer-events-none w-full overflow-hidden rounded-lg shadow-[0_4px_8px_rgba(60,30,10,0.45)] ring-1 ring-black/10"
      style={{ containerType: "inline-size" }}
    >
      <div
        className="bg-[#e0605e] text-center font-display font-extrabold uppercase text-white"
        style={{ fontSize: "12cqw", letterSpacing: "0.2em", paddingTop: "4cqw", lineHeight: 1.1 }}
      >
        Hello
      </div>
      <div className="bg-[#e0605e] text-center italic text-white/90" style={{ fontSize: "7.5cqw", paddingBottom: "3cqw" }}>
        my name is
      </div>
      <div
        className="font-marker bg-[#f7f3ea] text-center leading-none text-[#1d1a17]"
        style={{ fontSize: "17cqw", padding: "7cqw 2cqw" }}
      >
        NICART
      </div>
      <div
        className="bg-[#e0605e] text-center font-display font-bold uppercase text-white/85"
        style={{ fontSize: "5.5cqw", letterSpacing: "0.22em", padding: "2cqw 0" }}
      >
        Builder
      </div>
    </div>
  );
}

/**
 * Index tabs are die-cut from the page itself: a paper tab (same parchment tone as the leaf, no seam where it joins)
 * with a bookcloth label inlaid in it. The cloth is a painted linen (`/ui/tab-cloth.webp`) blended into each chapter's
 * colour. Nothing moves in the texture, so it stays matte.
 */
const TAB_CLOTH = "url(/ui/tab-cloth.webp)";
const TAB_PAPER = (outer: "left" | "right") =>
  [
    `linear-gradient(${outer === "right" ? 90 : 270}deg, rgba(120,84,36,0) 0%, rgba(120,84,36,0.16) 100%)`,
    "url(/ui/book-paper.webp)",
  ].join(", ");

const TAB_COLOR: Record<CardCategory, string> = {
  SPELL: "#0f8a67",
  CURSE: "#b83348",
  QUICK_PLAY: "#2a7fb8",
  TRAP: "#9a35a8",
  RELIC: "#c4841d",
};
/** Even shorter, for the narrow tabs of the one-page phone book */
const TAB_TINY: Record<CardCategory, string> = {
  SPELL: "Spell",
  CURSE: "Curse",
  QUICK_PLAY: "Quick",
  TRAP: "Trap",
  RELIC: "Relic",
};
const TAB_SHORT: Record<CardCategory, string> = {
  SPELL: "Spells",
  CURSE: "Curses",
  QUICK_PLAY: "Quick",
  TRAP: "Traps",
  RELIC: "Relics",
};

// ----------------------------------------------------------------------------
// The book
// ----------------------------------------------------------------------------
interface BookProps {
  single: boolean;
  pw: number;
  ph: number;
  pages: BookPage[];
  s: number;
  go: (n: number) => void;
  lastMove: { current: { from: number; to: number } };
  highlightId: string | null;
  activeSection: CardCategory | null;
  onPick: (c: CardDefinition) => void;
  onJump: (pageIndex: number) => void;
  /** where the book wants to lean (degrees); the desk springs these into tiltX / tiltY */
  aimX: MotionValue<number>;
  aimY: MotionValue<number>;
  tiltX: MotionValue<number>;
  tiltY: MotionValue<number>;
  reduce: boolean;
}

function Book({ single, pw, ph, pages, s, go, lastMove, highlightId, activeSection, onPick, onJump, aimX, aimY, tiltX, tiltY, reduce }: BookProps) {
  const total = single ? pages.length : pages.length / 2; // page leaves
  const pmap = useMemo(() => Array.from({ length: total + 1 }, () => motionValue(0)), [total]);
  const ctl = useRef<(AnimationPlaybackControls | null)[]>([]);
  const reg = useCallback((i: number, c: AnimationPlaybackControls | null) => {
    ctl.current[i] = c;
  }, []);
  const rootRef = useRef<HTMLDivElement>(null);
  const bookW = single ? pw : pw * 2;
  // thickness of the hardbound boards, in px: it scales with the book so a phone book is not a brick
  const boardT = clamp(pw * 0.03, 7, 14);
  const bookX = useTransform(pmap[0], [0, 1], [single ? 0 : -pw / 2, 0]);
  // The light follows the pointer (spring-smoothed motion values, so moving the mouse never re-renders React).
  // The shadows lean away from that light.
  const lightX = useMotionValue(0.5);
  const lightY = useMotionValue(0.35);
  const sx = useSpring(lightX, { stiffness: 90, damping: 18, mass: 0.6 });
  const sy = useSpring(lightY, { stiffness: 90, damping: 18, mass: 0.6 });
  // The desk light is fixed, as in the reference: shadows fall the same way whatever the pointer does.
  const castX = 12;
  const castY = 20;
  // Where the soft paper glow sits on each kind of face (as % of its own 200%-wide box); one transform, no repaint.
  const glowRight = useTransform(sx, (v) => `${(v - 0.75) * 100}%`);
  const glowLeft = useTransform(sx, (v) => `${(v - 0.25) * 100}%`);
  const glowOnly = useTransform(sx, (v) => `${(v - 0.5) * 50}%`);
  const glowY = useTransform(sy, (v) => `${(v - 0.5) * 50}%`);
  const glow: Glow = { right: glowRight, left: glowLeft, only: glowOnly, y: glowY };
  useEffect(() => {
    if (reduce) return;
    const on = (e: PointerEvent) => {
      const el = rootRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const x0 = r.left + bookX.get();
      lightX.set(clamp((e.clientX - x0) / bookW, -0.5, 1.5));
      lightY.set(clamp((e.clientY - r.top) / r.height, -0.4, 1.4));

      // Like the reference: the corner under the pointer lifts toward you while the pointer is over (or just
      // beside) the book, and the book lies flat again when the pointer is away. The layout box of the host is
      // used (not the tilted element), so the aim never feeds back into itself.
      const host = el.closest("[data-book-host]") ?? el.parentElement;
      if (!host) return;
      const hr = host.getBoundingClientRect();
      const p0 = pmap[0].get();
      const left = hr.left + bookX.get() + (single ? 0 : pw) * (1 - p0);
      const width = pw + (bookW - pw) * p0;
      const nx = (e.clientX - (left + width / 2)) / (width / 2);
      const ny = (e.clientY - (hr.top + hr.height / 2)) / (hr.height / 2);
      const near = Math.min(
        clamp(1 - (Math.abs(nx) - 1) / 0.35, 0, 1),
        clamp(1 - (Math.abs(ny) - 1) / 0.35, 0, 1),
      );
      const k = near * (p0 > 0.5 ? 0.65 : 1);
      aimY.set(-clamp(nx, -1, 1) * 5 * k);
      aimX.set(clamp(ny, -1, 1) * 4 * k);
    };
    const flat = () => {
      aimX.set(0);
      aimY.set(0);
    };
    window.addEventListener("pointermove", on);
    document.documentElement.addEventListener("pointerleave", flat);
    return () => {
      window.removeEventListener("pointermove", on);
      document.documentElement.removeEventListener("pointerleave", flat);
    };
  }, [aimX, aimY, bookW, bookX, lightX, lightY, pmap, pw, reduce, single]);

  // while the cover is shut only its own footprint casts a shadow; opening it widens the shadow to the whole spread
  const shadowL = useTransform(pmap[0], [0, 0.7, 1], [single ? 0 : pw, single ? 0 : pw, 0]);
  const shadowW = useTransform(pmap[0], [0, 0.7, 1], [pw, pw, single ? pw : pw * 2]);
  // The left-hand board and the page stack under it only exist once the cover has finished turning over.
  const leftLanded = useTransform(pmap[0], [0.9, 1], [0, 1]);
  // The index tabs are glued to the page edge, so they only appear (and only take clicks) once the cover is down.
  const tabsIn = useTransform(pmap[0], [0.97, 1], [0, 1]);
  const drag = useRef<{ leaf: number; dir: 1 | -1; startX: number; moved: boolean } | null>(null);
  const down = useRef<{ x: number; y: number; id: number } | null>(null);
  // a press that turned a page (or started a drag) must not also pick the card under the pointer
  const swallow = useRef(false);
  const pickAt = (x: number, y: number) => {
    const root = rootRef.current;
    if (!root) return;
    for (const n of root.querySelectorAll<HTMLElement>('[data-card-id][data-live="true"]')) {
      const r = n.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        const c = CARD_MAP.get(n.dataset.cardId ?? "");
        if (c) onPick(c);
        return;
      }
    }
  };

  // the page lifts a little while the pointer is near its edge
  const peek = useCallback(
    (leaf: number, to: number) => {
      if (drag.current || leaf < 0 || leaf >= pmap.length) return;
      ctl.current[leaf]?.stop();
      ctl.current[leaf] = animate(pmap[leaf], to, { duration: 0.35, ease: "easeOut" });
    },
    [pmap],
  );

  const beginDrag = (pointerId: number, dir: 1 | -1, startX: number) => {
    const leaf = dir === 1 ? s : s - 1;
    if (leaf < 0 || leaf > total) return;
    swallow.current = true;
    rootRef.current?.setPointerCapture(pointerId);
    ctl.current[leaf]?.stop();
    drag.current = { leaf, dir, startX, moved: false };
  };
  const moveDrag = (clientX: number) => {
    const d = drag.current;
    if (!d) return;
    const dx = clientX - d.startX;
    if (Math.abs(dx) > 4) d.moved = true;
    const travel = single ? pw * 1.1 : pw * 1.7;
    pmap[d.leaf].set(d.dir === 1 ? clamp(-dx / travel, 0, 1) : clamp(1 - dx / travel, 0, 1));
  };
  const endDrag = () => {
    down.current = null;
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    const cur = pmap[d.leaf].get();
    const commit = !d.moved || (d.dir === 1 ? cur > 0.16 : cur < 0.84);
    if (commit) go(s + d.dir);
    else ctl.current[d.leaf] = animate(pmap[d.leaf], d.dir === 1 ? 0 : 1, { duration: 0.4, ease: "easeOut" });
  };

  // Every page stays mounted for the whole visit, so turning never mounts pictures mid-flip (that popped in and
  // flickered). Far-away leaves are simply not painted (see Leaf `show`).
  const pageNode = (idx: number, gutter: "left" | "right", leafIndex: number) => {
    const page = pages[idx] ?? { kind: "blank" as const };
    const live = gutter === "left" ? s === leafIndex : s === leafIndex + 1;
    return (
      <PageSurface
        page={page}
        number={idx + 1}
        gutter={gutter}
        single={single}
        highlightId={highlightId}
        live={live}
        onPick={onPick}
        onJump={onJump}
      />
    );
  };

  const leaves: ReactNode[] = [
    <Leaf
      key="cover"
      i={0}
      p={pmap[0]}
      turned={s > 0}
      frontLive={s === 0}
      backLive={false}
      show={s <= 1}
      glow={glow}
      total={total}
      pw={pw}
      ph={ph}
      single={single}
      cover
      thick={boardT}
      lastMove={lastMove}
      reg={reg}
      front={<Cover stretch={ph / pw > 1.12} onOpen={() => go(1)} />}
      back={<Endpaper />}
    />,
  ];
  for (let j = 1; j <= total; j++) {
    leaves.push(
      <Leaf
        key={j}
        i={j}
        p={pmap[j]}
        turned={s > j}
        frontLive={s === j}
        backLive={!single && s === j + 1}
        show={single ? j >= s - 1 && j <= s + 2 : j >= s - 2 && j <= s + 2}
        glow={glow}
        total={total}
        pw={pw}
        ph={ph}
        single={single}
        lastMove={lastMove}
        reg={reg}
        front={pageNode(single ? j - 1 : 2 * j - 2, "left", j)}
        back={single ? <div className="awf-bookpaper absolute inset-0" /> : pageNode(2 * j - 1, "right", j)}
      />,
    );
  }

  const spineX = single ? 0 : pw;
  const tabW = single ? 18 : clamp(pw * 0.05, 18, 26);
  // five tabs, stacked from y=26, must end above the bottom edge of the page
  const tabH = clamp((ph - 26 - 22) / SECTIONS.length - 8, 30, 92);
  const open = s >= 1;

  return (
    <motion.div
      className="relative"
      style={{ width: bookW, height: ph, perspective: 2600, perspectiveOrigin: "50% 45%", rotateX: tiltX, rotateY: tiltY, transformPerspective: 1800 }}
    >
      <div
        ref={rootRef}
        className={`relative h-full w-full select-none ${open ? "cursor-grab" : "cursor-default"}`}
        style={{ touchAction: "pan-y" }}
        onPointerDownCapture={() => {
          swallow.current = false;
        }}
        onPointerDown={(e) => {
          if (e.button === 0) down.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        }}
        onClick={(e) => {
          if (swallow.current || !open || (e.target as HTMLElement).closest("button")) return;
          pickAt(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (drag.current) return moveDrag(e.clientX);
          const d0 = down.current;
          if (!d0) return;
          const dx = e.clientX - d0.x;
          const dy = e.clientY - d0.y;
          if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
            beginDrag(d0.id, dx < 0 ? 1 : -1, d0.x);
            moveDrag(e.clientX);
          }
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {/* the book lies on the desk: a wide soft shadow thrown to the lower right, then a tight contact shadow */}
        <motion.div className="pointer-events-none absolute inset-0" style={{ x: bookX }}>
          <motion.div
            aria-hidden
            className="absolute"
            style={{ left: shadowL, width: shadowW, top: "8%", bottom: "-5%", background: "rgba(6,3,0,0.5)", filter: "blur(22px)", borderRadius: 24, x: castX, y: castY }}
          />
          <motion.div
            aria-hidden
            className="absolute"
            style={{
              left: shadowL,
              width: shadowW,
              top: "2%",
              bottom: -5,
              background: "rgba(6,3,0,0.6)",
              filter: "blur(6px)",
              borderRadius: 10,
              x: castX * 0.16,
              y: castY * 0.16,
            }}
          />
        </motion.div>
        <motion.div className="absolute inset-0" style={{ transformStyle: "preserve-3d", x: bookX }}>
          {/* back board with the stack of pages visible at the open edge */}
          <div
            aria-hidden
            className="absolute"
            style={{
              left: spineX,
              top: -7,
              width: pw + 8,
              height: ph + 14,
              borderRadius: "3px 9px 9px 3px",
              background: "#6a3a2a url(/ui/book-endpaper.webp) center / cover",
              transform: `translateZ(${-2 - boardT}px)`,
              // the rim of a hard board seen from above: stepped leather edge down and to the right
              boxShadow: `${boardT * 0.4}px ${boardT * 0.5}px 0 #4a2818, ${boardT * 0.8}px ${boardT}px 0 #2e170b, 0 0 1.2px 0.4px rgba(30,12,4,0.5)`,
              outline: "1px solid transparent",
            }}
          />
          {!single && (
            <motion.div
              aria-hidden
              className="absolute"
              style={{
                left: 0,
                top: -7,
                width: pw + 8,
                height: ph + 14,
                borderRadius: "9px 3px 3px 9px",
                background: "#6a3a2a url(/ui/book-endpaper.webp) center / cover",
                // inside the open cover's own board thickness, so it never z-fights the cover's endpaper face
                transform: `translateZ(${-2 - boardT / 2}px)`,
                boxShadow: `${-boardT * 0.4}px ${boardT * 0.5}px 0 #4a2818, ${-boardT * 0.8}px ${boardT}px 0 #2e170b, 0 0 1.2px 0.4px rgba(30,12,4,0.5)`,
                outline: "1px solid transparent",
                opacity: open ? leftLanded : 0,
              }}
            />
          )}
          {open && s <= total && (
            <div
              aria-hidden
              className="awf-bookpaper absolute"
              style={{
                left: spineX,
                top: 0,
                width: pw,
                height: ph,
                transform: "translateZ(-1px)",
                boxShadow: "3px 1px 0 #efe5cd, 5px 2px 0 #e2d6b6, 7px 3px 0 #cdbf9a, 8px 3px 1px rgba(30,12,4,0.35)",
                outline: "1px solid transparent",
              }}
            />
          )}
          {!single && s >= 2 && (
            <motion.div
              aria-hidden
              className="awf-bookpaper absolute"
              style={{
                left: 0,
                top: 0,
                width: pw,
                height: ph,
                transform: "translateZ(-1px)",
                boxShadow: "-3px 1px 0 #efe5cd, -5px 2px 0 #e2d6b6, -7px 3px 0 #cdbf9a, -8px 3px 1px rgba(30,12,4,0.35)",
                outline: "1px solid transparent",
                opacity: leftLanded,
              }}
            />
          )}
          {leaves}
        </motion.div>

        {/* Index tabs, die-cut from the paper. A chapter you have reached (or passed) sits on the LEFT page edge,
            one still ahead sits on the RIGHT edge; reaching a chapter folds its tab over to the left. */}
        <motion.div
          className="pointer-events-none absolute inset-0 z-40"
          style={{ x: bookX, opacity: tabsIn, pointerEvents: "none" }}
        >
          {open && (
            <AnimatePresence initial={false}>
              {SECTIONS.map((sec, i) => {
                const pi = pages.findIndex((p) => p.kind === "cards" && p.section === sec.id);
                const onLeft = s >= stateForPage(pi, single);
                const active = activeSection === sec.id;
                const reach = tabW + (active ? 5 : 0);
                const top = 26 + i * (tabH + 8);
                // page edge the tab grows from: the left page's outer edge, or the right page's outer edge
                const edgeX = onLeft ? (single ? 0 : 0) : spineX + pw;
                return (
                  <motion.button
                    key={`${sec.id}-${onLeft ? "L" : "R"}`}
                    type="button"
                    onClick={() => onJump(pi)}
                    aria-label={`Open the ${sec.label} chapter`}
                    aria-current={active ? "true" : undefined}
                    className={`absolute block overflow-visible font-display font-bold uppercase ${onLeft ? "rounded-l-md" : "rounded-r-md"}`}
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1, transition: { delay: 0.34, duration: 0.3, ease: [0.22, 1, 0.36, 1] } }}
                    exit={{ scaleX: 0, transition: { duration: 0.16, ease: "easeIn" } }}
                    style={{
                      left: onLeft ? edgeX - reach : edgeX - 2,
                      top,
                      width: reach + 2,
                      height: tabH,
                      transformOrigin: onLeft ? "100% 50%" : "0% 50%",
                      backgroundColor: "#eee0bf",
                      backgroundImage: TAB_PAPER(onLeft ? "left" : "right"),
                      backgroundSize: "auto, 300px 420px",
                      // a whisper of shadow on the free edge only: the tab is paper, not a sticker
                      boxShadow: onLeft
                        ? "-1px 1px 2px rgba(40,22,6,0.35), inset 0 1px 0 rgba(255,250,232,0.55)"
                        : "1px 1px 2px rgba(40,22,6,0.35), inset 0 1px 0 rgba(255,250,232,0.55)",
                      pointerEvents: "auto",
                      writingMode: "vertical-rl",
                      fontSize: single ? 8 : 10,
                      letterSpacing: single ? "0.05em" : "0.16em",
                      color: "#fff3d2",
                    }}
                  >
                    {/* the cloth label glued into the paper tab */}
                    <span
                      className="absolute overflow-hidden"
                      style={{
                        inset: onLeft ? "3px 5px 3px 3px" : "3px 3px 3px 5px",
                        borderRadius: onLeft ? "4px 1px 1px 4px" : "1px 4px 4px 1px",
                        backgroundColor: TAB_COLOR[sec.id],
                        backgroundImage: `linear-gradient(${onLeft ? 90 : 270}deg, rgba(0,0,0,0.3), transparent 45%), ${TAB_CLOTH}`,
                        backgroundSize: "auto, 96px 96px",
                        backgroundBlendMode: "normal, overlay",
                        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.22), inset 0 -1px 0 rgba(0,0,0,0.35)",
                        filter: active ? "brightness(1.12) saturate(1.1)" : undefined,
                      }}
                    >
                      <span
                        aria-hidden
                        className="pointer-events-none absolute inset-[2px] rounded-[2px] border border-dashed"
                        style={{ borderColor: "rgba(255,244,214,0.34)" }}
                      />
                      <span
                        className="absolute inset-0 flex items-center justify-center"
                        style={{ textShadow: "0 1px 0 rgba(0,0,0,0.65), 0 -1px 0 rgba(255,255,255,0.12)" }}
                      >
                        {single ? TAB_TINY[sec.id] : TAB_SHORT[sec.id]}
                      </span>
                    </span>
                  </motion.button>
                );
              })}
            </AnimatePresence>
          )}
        </motion.div>

        {/* page edges: hover lifts the page, press and drag (or just click) turns it */}
        {open && s <= total && (
          <div
            role="presentation"
            className="cursor-grab absolute right-0 top-0 z-30"
            style={{ width: 30, height: ph }}
            onPointerEnter={() => peek(s, 0.05)}
            onPointerLeave={() => peek(s, 0)}
            onPointerDown={(e) => beginDrag(e.pointerId, 1, e.clientX)}
          />
        )}
        {open && (
          <div
            role="presentation"
            className="cursor-grab absolute left-0 top-0 z-30"
            style={{ width: 30, height: ph }}
            onPointerEnter={() => peek(s - 1, 0.95)}
            onPointerLeave={() => peek(s - 1, 1)}
            onPointerDown={(e) => beginDrag(e.pointerId, -1, e.clientX)}
          />
        )}
      </div>
    </motion.div>
  );
}

// ----------------------------------------------------------------------------
// The desk
// ----------------------------------------------------------------------------
export function CardGrimoireModal({ open, onClose }: CardGrimoireModalProps) {
  if (!open) return null;
  return <Grimoire onClose={onClose} />;
}

function Grimoire({ onClose }: { onClose: () => void }) {
  const { w, h } = useViewport();
  const reduce = useReducedMotion();
  const { single, pw, ph } = grimoireBox(w, h);
  // opened from behind the page storm: the cover is already there, so the book does not slide in again
  const stormed = pageTransition.isActive() && pageTransition.getSnapshot().kind === "grimoire";
  const basePages = useMemo(buildPages, []);
  const pages = useMemo<BookPage[]>(
    () => (single || basePages.length % 2 === 0 ? basePages : [...basePages, { kind: "blank" }]),
    [single, basePages],
  );
  const total = single ? pages.length : pages.length / 2;

  const topH = GRIMOIRE_TOP;
  const botH = GRIMOIRE_BOTTOM;

  const [s, setS] = useState(0);
  const lastMove = useRef({ from: 0, to: 0 });
  const [focused, setFocused] = useState<CardDefinition | null>(null);
  // the card is hidden while its spell plays out on a tray; `focused` stays so the card comes back afterwards
  const [previewing, setPreviewing] = useState(false);
  // which way the card was last stepped, so the next one slides in from that side
  const [stepDir, setStepDir] = useState(0);
  const playerName = useGameStore((st) => st.playerName);
  const avatar = useGameStore((st) => st.avatar);
  const previewNames = useMemo(
    () => ({
      caster: wizardDisplayName(playerName, avatar),
      rival: "Rival",
      all: `${wizardDisplayName(playerName, avatar)}RivalOne RivalTwo`.replace(/\s/g, ""),
    }),
    [playerName, avatar]
  );
  const [query, setQuery] = useState("");
  const [highlightId, setHighlightId] = useState<string | null>(null);

  // The book leans toward the pointer while it is over the book (the Book sets the aim, see its pointer handler).
  const aimX = useMotionValue(0);
  const aimY = useMotionValue(0);
  const tiltX = useSpring(aimX, { stiffness: 110, damping: 16, mass: 0.7 });
  const tiltY = useSpring(aimY, { stiffness: 110, damping: 16, mass: 0.7 });

  // a different layout is a different book: start again from the cover
  const layoutKey = single ? "single" : "spread";
  useEffect(() => {
    setS(0);
    lastMove.current = { from: 0, to: 0 };
  }, [layoutKey]);

  const go = useCallback(
    (n: number) => {
      const next = clamp(n, 0, total + 1);
      if (next === s) return;
      lastMove.current = { from: s, to: next };
      setS(next);
    },
    [s, total],
  );

  const pageIndexToState = useCallback((pi: number) => stateForPage(pi, single), [single]);
  const jump = useCallback((pi: number) => go(pageIndexToState(pi)), [go, pageIndexToState]);

  // page index currently on the right-hand (or only) page
  const rightPage = s === 0 ? -1 : single ? s - 1 : 2 * (s - 1);
  const activeSection = useMemo(() => {
    const p = pages[Math.max(0, rightPage)];
    return p && p.kind === "cards" ? p.section : null;
  }, [pages, rightPage]);

  const find = (q: string) => {
    setQuery(q);
    const needle = q.trim().toLowerCase();
    if (!needle) {
      setHighlightId(null);
      return;
    }
    const hit = CARD_CATALOG.find((c) => c.name.toLowerCase().includes(needle) || c.id === needle);
    if (!hit) {
      setHighlightId(null);
      return;
    }
    setHighlightId(hit.id);
    const pi = pages.findIndex((p) => p.kind === "cards" && p.cards.some((c) => c.id === hit.id));
    if (pi >= 0) jump(pi);
  };

  // every card in the order the book shows them, so Next and Previous follow the pages
  const bookCards = useMemo(() => pages.flatMap((p) => (p.kind === "cards" ? p.cards : [])), [pages]);
  const focusedAt = focused ? bookCards.findIndex((c) => c.id === focused.id) : -1;
  const canPrev = focusedAt > 0;
  const canNext = focusedAt >= 0 && focusedAt < bookCards.length - 1;

  /** Opens the card `delta` places further on (or back) and turns the book behind it to that card's page. */
  const stepCard = useCallback(
    (delta: number) => {
      const next = bookCards[focusedAt + delta];
      if (focusedAt < 0 || !next) return;
      setStepDir(delta < 0 ? -1 : 1);
      setFocused(next);
      setHighlightId(next.id);
      const pi = pages.findIndex((p) => p.kind === "cards" && p.cards.some((c) => c.id === next.id));
      if (pi >= 0) jump(pi);
    },
    [bookCards, focusedAt, pages, jump],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (previewing) return; // the board film handles its own Escape and goes back to the card
      if (e.key === "Escape") {
        if (focused) setFocused(null);
        else onClose();
      } else if ((e.target as HTMLElement)?.tagName !== "INPUT") {
        if (e.key === "ArrowRight") {
          if (focused) stepCard(1);
          else go(s + 1);
        } else if (e.key === "ArrowLeft") {
          if (focused) stepCard(-1);
          else go(s - 1);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focused, previewing, go, onClose, s, stepCard]);

  return (
    <div role="dialog" aria-modal="true" aria-label="Arcane Grimoire" className="fixed inset-0 z-50 overflow-hidden">
      {/* the desk */}
      <div className="absolute inset-0" style={{ background: "#2a1a10 url(/ui/grimoire-desk.webp) center / cover" }} />
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse at 36% 28%, rgba(255,226,170,0.2), transparent 55%), radial-gradient(ellipse at 50% 50%, transparent 42%, rgba(8,4,0,0.6) 100%)",
        }}
      />

      {/* the book, lying on the desk */}
      <motion.div
        className="absolute inset-x-0 z-10 flex items-center justify-center"
        style={{ top: topH, bottom: botH }}
        initial={stormed ? false : { opacity: 0, y: -28, scale: 1.05 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
      >
        <div data-book-host style={{ transform: "rotate(-0.8deg)" }}>
          <Book
            key={layoutKey}
            single={single}
            pw={pw}
            ph={ph}
            pages={pages}
            s={s}
            go={go}
            lastMove={lastMove}
            highlightId={highlightId}
            activeSection={activeSection}
            onPick={(c) => {
              setStepDir(0);
              setFocused(c);
            }}
            onJump={jump}
            aimX={aimX}
            aimY={aimY}
            tiltX={tiltX}
            tiltY={tiltY}
            reduce={Boolean(reduce)}
          />
        </div>
      </motion.div>

      {/* dappled window shadows fall across the desk and the book */}
      <div className="awf-desk-shadow pointer-events-none absolute inset-0 z-[15] overflow-hidden" aria-hidden>
        <div className="awf-shadow-layer awf-shadow-a" />
        <div className="awf-shadow-layer awf-shadow-b" />
      </div>

      {s === 0 && (
        <p
          className="pointer-events-none absolute inset-x-0 z-20 text-center font-display text-[12px] font-bold uppercase tracking-[0.28em] text-[#f4e9d2]/85"
          style={{ bottom: 22 }}
        >
          Click the book to open it
        </p>
      )}

      {/* top bar: only a way out and a way to find a card */}
      <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 px-3 sm:px-5" style={{ height: topH }}>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close the grimoire"
          className="flex h-9 items-center gap-1.5 rounded-lg bg-[#241a12]/80 px-3 text-[12px] font-bold text-[#f4e9d2] shadow-lg backdrop-blur-sm transition-colors hover:bg-[#241a12]"
        >
          <ArrowLeft className="h-4 w-4" /> Close
        </button>
        <div className="relative w-44 sm:w-60">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8C7E6D]" />
          <input
            type="text"
            value={query}
            onChange={(e) => find(e.target.value)}
            placeholder="Find a card..."
            aria-label="Find a card"
            className="h-9 w-full rounded-lg border border-[#c9a25a]/60 bg-[#f6eedd] pl-8 pr-2 text-[12px] font-medium text-[#241E1A] shadow-lg focus:border-amber-600 focus:outline-none"
          />
        </div>
      </div>

      {/* arrows at the screen edges, as in the reference */}
      {!single && s >= 1 && (
        <button
          type="button"
          onClick={() => go(s - 1)}
          aria-label="Previous page"
          className="absolute left-5 top-1/2 z-20 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg bg-[#241a12]/80 text-[#f4e9d2] shadow-lg backdrop-blur-sm transition-colors hover:bg-[#241a12]"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
      )}
      {!single && s <= total && (
        <button
          type="button"
          onClick={() => go(s + 1)}
          aria-label="Next page"
          className="absolute right-5 top-1/2 z-20 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg bg-[#241a12]/80 text-[#f4e9d2] shadow-lg backdrop-blur-sm transition-colors hover:bg-[#241a12]"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      )}

      {/* enlarged card with every detail */}
      <AnimatePresence>
        {focused && !previewing && (
          <CardDetail
            key="detail"
            card={focused}
            w={w}
            h={h}
            dir={stepDir}
            onClose={() => setFocused(null)}
            onShowBoard={() => setPreviewing(true)}
            onStep={stepCard}
            canPrev={canPrev}
            canNext={canNext}
          />
        )}
        {focused && previewing && (
          <Suspense
            key={`film-${focused.id}`}
            fallback={
              <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/85 text-sm font-semibold text-[#e9dcc0]">
                Setting the tray
              </div>
            }
          >
            <CardBoardPreview card={focused} names={previewNames} onDone={() => setPreviewing(false)} />
          </Suspense>
        )}
      </AnimatePresence>

      {/* on a wide screen the card buttons sit at the screen edges; on a phone they sit under the card */}
      {focused && !previewing && w >= 820 && (
        <>
          <button
            type="button"
            onClick={() => stepCard(-1)}
            disabled={!canPrev}
            aria-label="Previous card"
            className="absolute left-5 top-1/2 z-[45] flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-lg bg-[#241a12]/85 text-[#f4e9d2] shadow-lg ring-1 ring-[#e2b659]/40 backdrop-blur-sm transition-colors hover:bg-[#241a12] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#e2b659] disabled:cursor-default disabled:opacity-30"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
          <button
            type="button"
            onClick={() => stepCard(1)}
            disabled={!canNext}
            aria-label="Next card"
            className="absolute right-5 top-1/2 z-[45] flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-lg bg-[#241a12]/85 text-[#f4e9d2] shadow-lg ring-1 ring-[#e2b659]/40 backdrop-blur-sm transition-colors hover:bg-[#241a12] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#e2b659] disabled:cursor-default disabled:opacity-30"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        </>
      )}
    </div>
  );
}
