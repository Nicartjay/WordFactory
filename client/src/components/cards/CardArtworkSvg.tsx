import { useState } from "react";
import type { CardAttribute } from "@wordfactory/shared";
import { getCardArtUrl, getCardThumbUrl } from "./paintedCardIds";

const ATTR_FALLBACK_BG: Record<CardAttribute, string> = {
  LIGHT: "#4A3516",
  FIRE: "#4A1D12",
  FROST: "#103242",
  STORM: "#1B2848",
  SHADOW: "#28143B",
  CHRONO: "#103634",
  VOID: "#311240",
  GOLD: "#45300F",
};

interface CardArtworkSvgProps {
  cardId: string;
  cardName: string;
  attribute: CardAttribute;
  compact?: boolean;
}

export function CardArtworkSvg({
  cardId,
  cardName,
  attribute,
  compact = false,
}: CardArtworkSvgProps) {
  // A card whose painting is not on disk yet shows its attribute colour instead of a broken-image icon
  const [missing, setMissing] = useState(false);
  return (
    <div
      className="relative w-full h-full overflow-hidden rounded-[3px]"
      style={{ backgroundColor: ATTR_FALLBACK_BG[attribute] ?? "#241E1A" }}
    >
      {!missing && (
        <img
          src={compact ? getCardThumbUrl(cardId) : getCardArtUrl(cardId)}
          alt={cardName}
          loading="eager"
          // small spellbook cards decode in the same frame they paint, so page turns never show empty frames
          decoding={compact ? "sync" : "async"}
          draggable={false}
          onError={() => setMissing(true)}
          className="w-full h-full object-cover object-center select-none pointer-events-none"
        />
      )}
      {/* Vintage printed-card inner shadow for cohesive foil framing */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          boxShadow: "inset 0 0 10px rgba(15, 10, 6, 0.42)",
        }}
      />
    </div>
  );
}
