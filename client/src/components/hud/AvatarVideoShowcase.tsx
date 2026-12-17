import { useCallback, useEffect, useRef, useState } from "react";
import { RotateCcw, Volume2, VolumeX } from "lucide-react";
import { useGameStore } from "../../store/gameStore";
import { resolveAvatarPreset } from "./WizardAvatar";
import { cachedVideoUrl } from "../../preload/assetPreload";

interface AvatarVideoShowcaseProps {
  avatar: string;
  /** Increments every time the player actively clicks/picks an avatar (0 = initial mount). */
  pickSeq: number;
  /** Called when the player clicks the stage or replay button to replay the current reveal. */
  onReplay: () => void;
}

/**
 * Framed 16:9 tabletop showcase that plays each wizard's custom reveal video
 * whenever the player picks that avatar. Keeps frame 0's WebP poster underneath
 * so switching wizards never flashes black, and plays with sound on user picks
 * while honoring the global mute toggle and prefers-reduced-motion.
 */
export function AvatarVideoShowcase({
  avatar,
  pickSeq,
  onReplay,
}: AvatarVideoShowcaseProps) {
  const preset = resolveAvatarPreset(avatar);
  const muted = useGameStore((s) => s.muted);
  const toggleMute = useGameStore((s) => s.toggleMute);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [readyAvatarId, setReadyAvatarId] = useState<string | null>(null);
  const [errorAvatarId, setErrorAvatarId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [progress, setProgress] = useState(0);

  const videoReady = readyAvatarId === preset.id;
  const videoError = errorAvatarId === preset.id;

  // Keep live <video> mute property synchronized with global game mute toggle
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    // Initial auto-play before any user gesture stays muted so browsers never block it
    v.muted = pickSeq === 0 ? true : muted;
  }, [muted, pickSeq, preset.id]);

  const startPlayback = useCallback(
    (v: HTMLVideoElement, isUserPick: boolean) => {
      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

      // On initial load, honor prefers-reduced-motion by resting on the crisp poster frame
      if (!isUserPick && reduced) {
        v.pause();
        setPlaying(false);
        setEnded(true);
        return;
      }

      v.muted = isUserPick ? muted : true;
      v.volume = 0.72;
      try {
        v.currentTime = 0;
      } catch {
        // Ignore if metadata hasn't settled yet; play() will start at 0
      }

      const playPromise = v.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          // If unmuted playback was blocked by browser policy, fall back to muted playback
          v.muted = true;
          v.play().catch(() => {
            setPlaying(false);
          });
        });
      }
    },
    [muted],
  );

  // Trigger playback on avatar switch or repeated click/replay (pickSeq change)
  useEffect(() => {
    const v = videoRef.current;
    if (!v || videoError) return;
    setEnded(false);
    setProgress(0);
    startPlayback(v, pickSeq > 0);
  }, [preset.id, pickSeq, videoError, startPlayback]);

  return (
    <div className="relative mb-3 overflow-hidden rounded-xl bg-[#2a1b12] p-[5px] shadow-[0_10px_24px_rgba(24,14,8,0.28)] ring-1 ring-[#c9a25a]/60">
      <div
        role="button"
        tabIndex={0}
        aria-label={`Replay ${preset.label} entrance video`}
        onClick={onReplay}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onReplay();
          }
        }}
        className="group relative aspect-video w-full cursor-pointer overflow-hidden rounded-lg bg-[#17100b] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#e2b659]"
      >
        {/* Crisp frame-0 poster sits underneath so switching avatars never flashes black */}
        <img
          src={preset.poster}
          alt={preset.label}
          draggable={false}
          className="absolute inset-0 h-full w-full object-cover select-none"
        />

        {!videoError && (
          <video
            key={preset.id}
            ref={videoRef}
            src={cachedVideoUrl(preset.video)}
            poster={preset.poster}
            playsInline
            preload="auto"
            muted={pickSeq === 0 ? true : muted}
            onLoadedData={() => setReadyAvatarId(preset.id)}
            onPlay={() => {
              setPlaying(true);
              setEnded(false);
            }}
            onPlaying={() => {
              setReadyAvatarId(preset.id);
              setPlaying(true);
              setEnded(false);
            }}
            onPause={() => setPlaying(false)}
            onEnded={() => {
              setPlaying(false);
              setEnded(true);
              setProgress(1);
            }}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (v.duration > 0) {
                setProgress(Math.min(1, v.currentTime / v.duration));
              }
            }}
            onError={() => {
              setErrorAvatarId(preset.id);
              setPlaying(false);
            }}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${
              videoReady ? "opacity-100" : "opacity-0"
            }`}
          />
        )}

        {/* Subtle bottom vignette + character nameplate & tiny playback controls */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-[#120b07]/90 via-[#120b07]/45 to-transparent px-3 pb-2.5 pt-8">
          <div className="min-w-0">
            <div className="font-display text-sm font-extrabold leading-tight tracking-wide text-[#f9e7be] drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
              {preset.label}
            </div>
            <div className="truncate text-[10.5px] font-medium text-[#e6d3a6]/85 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
              {preset.tagline}
            </div>
          </div>

          <div className="pointer-events-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onReplay();
              }}
              aria-label={`Replay ${preset.label} video`}
              title="Replay reveal"
              className={`flex h-7 w-7 items-center justify-center rounded-md border border-[#d8a84a]/40 bg-[#1e140e]/75 text-[#f7e6be] backdrop-blur-xs transition-all hover:border-[#f0c76b] hover:bg-[#2d1e15]/90 ${
                ended ? "opacity-100" : "opacity-75 group-hover:opacity-100"
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleMute();
              }}
              aria-label={muted ? "Unmute sound" : "Mute sound"}
              title={muted ? "Unmute sound" : "Mute sound"}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[#d8a84a]/40 bg-[#1e140e]/75 text-[#f7e6be] backdrop-blur-xs transition-all hover:border-[#f0c76b] hover:bg-[#2d1e15]/90"
            >
              {muted ? (
                <VolumeX className="h-3.5 w-3.5 text-[#c7a87a]" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Hairline antique-gold playback progress bar */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-[#2a1b12]/70 transition-opacity duration-300 ${
            playing ? "opacity-100" : "opacity-0"
          }`}
        >
          <div
            className="h-full bg-gradient-to-r from-[#b87d1e] via-[#f0c76b] to-[#ffe6a3] transition-[width] duration-100 ease-linear"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>
      </div>
    </div>
  );
}
