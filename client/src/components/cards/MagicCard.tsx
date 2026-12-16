import {
  CARD_CATALOG,
  type CardAttribute,
  type CardCategory,
  type CardDefinition,
  type CardTargetScope,
} from "@wordfactory/shared";
import type { CSSProperties } from "react";
import { CardArtworkSvg } from "./CardArtworkSvg";
import {
  EDGE_BY_RARITY,
  FOIL_TINT,
  FRAME_URL,
  FitText,
  FoilLayers,
  PARCHMENT_URL,
  SPARKLE_URL,
  useCardTilt,
} from "./cardFinish";

const CATEGORY_THEME: Record<
  CardCategory,
  { label: string; badgeBg: string; plate: string; ink: string }
> = {
  SPELL: { label: "SPELL", badgeBg: "#0f8a67", plate: "rgba(4,38,29,0.82)", ink: "#c9fbe9" },
  CURSE: { label: "CURSE", badgeBg: "#c42742", plate: "rgba(52,6,16,0.84)", ink: "#ffd6dc" },
  QUICK_PLAY: { label: "QUICK-PLAY", badgeBg: "#1479b3", plate: "rgba(6,32,54,0.84)", ink: "#d3efff" },
  TRAP: { label: "TRAP", badgeBg: "#a21cae", plate: "rgba(44,6,40,0.84)", ink: "#fbd9ff" },
  RELIC: { label: "AOE RELIC", badgeBg: "#c97a0a", plate: "rgba(58,34,4,0.84)", ink: "#ffeab8" },
};

const TARGET_LABEL: Record<CardTargetScope, string> = {
  SELF: "SELF",
  SINGLE_ENEMY: "1 FOE",
  ALL_ENEMIES: "ALL FOES",
  GLOBAL_ALL: "GLOBAL AOE",
  TRAP: "FACE-DOWN",
};

const ATTR_IMAGE: Record<CardAttribute, string> = {
  LIGHT: "/attributes/light.png",
  FIRE: "/attributes/fire.png",
  FROST: "/attributes/frost.png",
  STORM: "/attributes/storm.png",
  SHADOW: "/attributes/shadow.png",
  CHRONO: "/attributes/chrono.png",
  VOID: "/attributes/void.png",
  GOLD: "/attributes/gold.png",
};

export interface MagicCardProps {
  card: CardDefinition;
  size?: "grid" | "full";
  onClick?: () => void;
  /** Seconds the card spends crossing the screen. Turns on the self-running holo sweep. */
  flightSec?: number;
}

/** CSS variables shared by every size: foil tint, sparkle sprite, enamel stock. */
function cardVars(card: CardDefinition): CSSProperties {
  const [c1, c2] = FOIL_TINT[card.category];
  return {
    "--c1": c1,
    "--c2": c2,
    "--sparkle": SPARKLE_URL,
  } as CSSProperties;
}

function enamel(card: CardDefinition): CSSProperties {
  return { backgroundImage: `url(${FRAME_URL[card.category]})` };
}

/**
 * One collectible card in four sizes. Every size shares the same anatomy: a
 * brass edge (bronze for common, bright gold for mythic) around painted enamel
 * stock, a title plate, the untouched 1:1 artwork in a gilt frame and a
 * parchment text box. Rare cards add foil layers that follow the pointer.
 */
export function MagicCard({
  card,
  size = "grid",
  onClick,
  flightSec,
}: MagicCardProps) {
  const theme = CATEGORY_THEME[card.category];
  const attrImg = ATTR_IMAGE[card.attribute];
  const edge = EDGE_BY_RARITY[card.rarity] ?? EDGE_BY_RARITY[1];
  const tilt = useCardTilt(size === "full" ? 16 : 12);
  const vars = cardVars(card);

  if (size === "grid") {
    const inner = (
      <div className="tcard-face flex flex-col rounded-[8px] p-[5px]" style={enamel(card)}>
        <FoilLayers rarity={card.rarity} />
        <div
          className="tcard-text flex items-center justify-between rounded-[4px] border border-white/15 px-1.5 py-[3px]"
          style={{ background: theme.plate }}
        >
          <FitText
            className="whitespace-nowrap font-display font-bold leading-none"
            style={{ color: theme.ink, ["--len" as string]: card.name.length, ["--base" as string]: "10px", ["--chrome" as string]: "40px" }}
          >
            {card.name}
          </FitText>
          <img src={attrImg} alt="" draggable={false} className="ml-1 h-4 w-4 shrink-0 object-contain" />
        </div>
        <div
          className="tcard-text mt-1 flex items-center justify-between rounded-[3px] px-1 py-[1px]"
          style={{ background: theme.plate }}
        >
          <span className="text-[7.5px] font-extrabold uppercase tracking-wider" style={{ color: theme.ink }}>
            {TARGET_LABEL[card.targetScope]}
          </span>
        </div>
        <div className="tcard-text my-1 aspect-square w-full overflow-hidden rounded-[4px] border-2 border-[#e0bd6a] shadow-[0_0_0_1px_rgba(0,0,0,0.5)]">
          <CardArtworkSvg cardId={card.id} cardName={card.name} attribute={card.attribute} compact />
        </div>
        <div
          className="tcard-text flex items-center justify-between gap-1 rounded-[4px] border border-[#b8964f] px-1.5 py-1"
          style={{ backgroundImage: `url(${PARCHMENT_URL})`, backgroundSize: "cover" }}
        >
          <FitText
            className="min-w-0 whitespace-nowrap font-extrabold leading-tight text-[#2b2016]"
            style={{ ["--len" as string]: card.shortTag.length, ["--base" as string]: "9px", ["--chrome" as string]: "44px" }}
          >
            {card.shortTag}
          </FitText>
          <span className="shrink-0 font-mono-num text-[8px] font-bold text-[#7a5a2c]">#{card.id}</span>
        </div>
      </div>
    );
    const cls = "tcard block w-full rounded-[11px] p-[4px] text-left";
    const sty = { ...vars, background: edge, containerType: "inline-size" } as CSSProperties;
    // Inside the spellbook the card is a plain box: the page wrapper owns the click, so nothing moves under the
    // pointer between press and release (a card that grows on hover would send the click to its parent).
    return onClick ? (
      <button
        type="button"
        onClick={onClick}
        aria-label={`${card.name}, ${theme.label.toLowerCase()} card`}
        className={`${cls} hover:-translate-y-1 active:scale-95`}
        style={sty}
        {...tilt}
      >
        {inner}
      </button>
    ) : (
      <div className={cls} style={sty} {...tilt}>
        {inner}
      </div>
    );
  }

  // FULL collectible card (inspector, grimoire lightbox, activation flight)
  const descPx = card.description.length <= 56 ? 10.5 : card.description.length <= 82 ? 9.8 : 9;
  return (
    <div
      onClick={onClick}
      className={`tcard h-[372px] w-[240px] select-none rounded-[14px] p-[5px] ${flightSec ? "tcard-flight" : ""}`}
      style={{ ...vars, background: edge, containerType: "inline-size", ...(flightSec ? ({ "--flight": `${flightSec}s` } as CSSProperties) : {}) }}
      {...tilt}
    >
      <div className="tcard-face flex flex-col rounded-[10px] p-[8px]" style={enamel(card)}>
        <FoilLayers rarity={card.rarity} all={Boolean(flightSec)} />

        <div
          className="tcard-text flex items-center justify-between rounded-[5px] border border-[#e0bd6a]/50 px-2 py-1.5 shadow-inner"
          style={{ background: theme.plate }}
        >
          <FitText
            className="whitespace-nowrap font-display font-extrabold tracking-wide"
            style={{ color: theme.ink, ["--len" as string]: card.name.length, ["--base" as string]: "13px", ["--chrome" as string]: "74px" }}
          >
            {card.name}
          </FitText>
          <img
            src={attrImg}
            alt={card.attribute}
            title={card.attribute}
            draggable={false}
            className="ml-1.5 h-6 w-6 shrink-0 object-contain drop-shadow"
          />
        </div>

        <div className="tcard-text mt-1.5 flex items-center justify-between px-0.5">
          <span
            className="rounded-[3px] px-1.5 py-[1px] text-[9px] font-extrabold uppercase tracking-wider text-white shadow-sm"
            style={{ backgroundColor: theme.badgeBg }}
          >
            {theme.label}
          </span>
        </div>

        <div className="tcard-text relative mx-auto my-1.5 h-[178px] w-[178px] shrink-0 overflow-hidden rounded-[5px] border-[2.5px] border-[#e0bd6a] shadow-[0_0_0_1px_rgba(0,0,0,0.55),0_4px_10px_rgba(0,0,0,0.5)]">
          <CardArtworkSvg cardId={card.id} cardName={card.name} attribute={card.attribute} />
          <span className="absolute bottom-1 right-1 rounded-[3px] bg-black/70 px-1.5 py-0.5 text-[8px] font-extrabold uppercase tracking-wider text-amber-200">
            {TARGET_LABEL[card.targetScope]}
          </span>
        </div>

        <div
          className="tcard-text flex min-h-0 flex-1 flex-col justify-between overflow-hidden rounded-[5px] border-2 border-[#b8964f] px-2 py-1.5 text-[#231a12] shadow-inner"
          style={{ backgroundImage: `url(${PARCHMENT_URL})`, backgroundSize: "cover" }}
        >
          <div className="min-h-0">
            <div className="mb-0.5 border-b border-[#b8964f]/60 pb-0.5 text-[8px] font-extrabold uppercase tracking-wider text-[#7a5422]">
              [{card.category.replace("_", "-")} / {TARGET_LABEL[card.targetScope]}]
            </div>
            <p className="font-semibold leading-[1.22]" style={{ fontSize: descPx }}>{card.description}</p>
          </div>
          <div className="flex items-end justify-between gap-2 border-t border-[#b8964f]/50 pt-0.5">
            <FitText
              className="min-w-0 whitespace-nowrap italic leading-tight text-[#5e4c35]"
              style={{ ["--len" as string]: card.flavor.length + 2, ["--base" as string]: "8.5px", ["--chrome" as string]: "74px" }}
            >
              &ldquo;{card.flavor}&rdquo;
            </FitText>
            <span className="shrink-0 font-mono-num text-[8px] font-bold text-[#7a5a2c]">#{card.id}/{CARD_CATALOG.length}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
