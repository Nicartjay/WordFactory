export interface AvatarPreset {
  id: string;
  label: string;
  tagline: string;
  image: string;
  video: string;
  poster: string;
  victoryVideo: string;
  victoryPoster: string;
}

export const AVATAR_PRESETS: readonly AvatarPreset[] = [
  {
    id: "arcanist",
    label: "Oracle",
    tagline: "Seer of the Starlight Eye",
    image: "/avatars/arcanist.png",
    video: "/avatars/videos/arcanist.mp4",
    poster: "/avatars/videos/arcanist.webp",
    victoryVideo: "/avatars/victory/arcanist.mp4",
    victoryPoster: "/avatars/victory/arcanist.webp",
  },
  {
    id: "dragonlord",
    label: "Wyrm",
    tagline: "Keeper of Molten Scales",
    image: "/avatars/dragonlord.png",
    video: "/avatars/videos/dragonlord.mp4",
    poster: "/avatars/videos/dragonlord.webp",
    victoryVideo: "/avatars/victory/dragonlord.mp4",
    victoryPoster: "/avatars/victory/dragonlord.webp",
  },
  {
    id: "alchemist",
    label: "Midas",
    tagline: "Brewer of Liquid Gold",
    image: "/avatars/alchemist.png",
    video: "/avatars/videos/alchemist.mp4",
    poster: "/avatars/videos/alchemist.webp",
    victoryVideo: "/avatars/victory/alchemist.mp4",
    victoryPoster: "/avatars/victory/alchemist.webp",
  },
  {
    id: "chrono",
    label: "Chrono",
    tagline: "Warden of the Hourglass",
    image: "/avatars/chrono.png",
    video: "/avatars/videos/chrono.mp4",
    poster: "/avatars/videos/chrono.webp",
    victoryVideo: "/avatars/victory/chrono.mp4",
    victoryPoster: "/avatars/victory/chrono.webp",
  },
  {
    id: "mirage",
    label: "Mirror",
    tagline: "Weaver of Glass Echoes",
    image: "/avatars/mirage.png",
    video: "/avatars/videos/mirage.mp4",
    poster: "/avatars/videos/mirage.webp",
    victoryVideo: "/avatars/victory/mirage.mp4",
    victoryPoster: "/avatars/victory/mirage.webp",
  },
  {
    id: "shadow",
    label: "Trickster",
    tagline: "Dealer of Velvet Blades",
    image: "/avatars/shadow.png",
    video: "/avatars/videos/shadow.mp4",
    poster: "/avatars/videos/shadow.webp",
    victoryVideo: "/avatars/victory/shadow.mp4",
    victoryPoster: "/avatars/victory/shadow.webp",
  },
  {
    id: "phoenix",
    label: "Phoenix",
    tagline: "Herald of Rising Embers",
    image: "/avatars/phoenix.png",
    video: "/avatars/videos/phoenix.mp4",
    poster: "/avatars/videos/phoenix.webp",
    victoryVideo: "/avatars/victory/phoenix.mp4",
    victoryPoster: "/avatars/victory/phoenix.webp",
  },
  {
    id: "sovereign",
    label: "Sovereign",
    tagline: "Archmage of the Crown",
    image: "/avatars/sovereign.png",
    video: "/avatars/videos/sovereign.mp4",
    poster: "/avatars/videos/sovereign.webp",
    victoryVideo: "/avatars/victory/sovereign.mp4",
    victoryPoster: "/avatars/victory/sovereign.webp",
  },
];

const PRESET_MAP = new Map(AVATAR_PRESETS.map((p) => [p.id, p]));

export function resolveAvatarPreset(avatarId: string): AvatarPreset {
  return PRESET_MAP.get(avatarId) ?? AVATAR_PRESETS[0];
}

/** The name shown to other players: what was typed, or the character's own name when the field is blank. */
export function wizardDisplayName(typed: string, avatarId: string): string {
  return typed.trim() || resolveAvatarPreset(avatarId).label;
}

export function WizardAvatar({
  avatar,
  size = "sm",
}: {
  avatar: string;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
}) {
  const preset = resolveAvatarPreset(avatar);
  const dim =
    size === "xs"
      ? "w-4 h-4"
      : size === "sm"
      ? "w-5 h-5"
      : size === "md"
      ? "w-8 h-8"
      : size === "lg"
      ? "w-11 h-11"
      : "w-24 h-24 sm:w-32 sm:h-32";

  return (
    <img
      src={preset.image}
      alt={preset.label}
      draggable={false}
      className={`${dim} shrink-0 object-contain drop-shadow-[0_1px_2px_rgba(36,30,26,0.35)] bg-transparent`}
    />
  );
}
