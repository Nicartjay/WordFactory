import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  FastForward,
  Maximize2,
  Play,
  RotateCcw,
  Trophy,
  Volume2,
  VolumeX,
} from "lucide-react";
import { soundEngine } from "../../audio/soundEngine";
import { useGameStore } from "../../store/gameStore";
import { resolveAvatarPreset } from "./WizardAvatar";
import { cachedVideoUrl } from "../../preload/assetPreload";

interface WinnerVictoryIntroProps {
  avatar: string;
  winnerName: string;
  score: number;
  isLocalWinner: boolean;
  onFinish: () => void;
}

/**
 * Full-screen 10-second champion celebration overlay played when a match ends
 * (or when replayed in fullscreen from ResultsCeremony). Plays the winning
 * wizard's epic victory video with synchronized orchestral/elemental audio,
 * supports skipping at any moment (button or Escape), and transitions cleanly
 * into the Results Ceremony podium once finished.
 */
export function WinnerVictoryIntro({
  avatar,
  winnerName,
  score,
  isLocalWinner,
  onFinish,
}: WinnerVictoryIntroProps) {
  const preset = resolveAvatarPreset(avatar);
  const muted = useGameStore((s) => s.muted);
  const toggleMute = useGameStore((s) => s.toggleMute);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [ready, setReady] = useState(false);
  const [progress, setProgress] = useState(0);

  // Allow Escape to skip immediately to the podium
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onFinish();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onFinish]);

  // Keep <video> mute property synchronized with global mute toggle
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = muted;
  }, [muted]);

  // Start playback on mount (fall back to muted if browser blocks unmuted autoplay)
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = muted;
    v.volume = 0.85;
    try {
      v.currentTime = 0;
    } catch {
      // Metadata not ready yet
    }
    const p = v.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        v.muted = true;
        v.play().catch(() => {
          soundEngine.playVictoryFanfare();
          onFinish();
        });
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset.id]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.3 }}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0c0603]/94 px-3 py-4 backdrop-blur-md sm:px-6"
    >
      {/* Ambient golden victory aura behind the widescreen cinema frame */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(232,175,68,0.22)_0%,rgba(12,6,3,0)_65%)]"
      />

      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 14 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.35, ease: "easeOut" }}
        className="relative flex w-full max-w-5xl flex-col items-center gap-3"
      >
        {/* Top Champion Banner */}
        <div className="flex items-center gap-2 rounded-lg border border-[#e3b95d]/55 bg-[#24160e]/85 px-4 py-1 text-[11px] font-extrabold uppercase tracking-[0.24em] text-[#fce09b] shadow-[0_6px_22px_rgba(0,0,0,0.55)]">
          <Trophy className="h-3.5 w-3.5 text-[#f6c453]" />
          {isLocalWinner ? "Victory — Champion Crowned" : "Match Champion Crowned"}
        </div>

        {/* Ornate Walnut & Antique Gold 16:9 Cinema Frame */}
        <div className="relative w-full overflow-hidden rounded-2xl bg-gradient-to-b from-[#4a311e] via-[#2b1a10] to-[#1a0f08] p-[6px] shadow-[0_28px_80px_rgba(0,0,0,0.8),0_0_50px_rgba(224,168,58,0.22)] ring-1 ring-[#e2b659]/65 sm:p-[8px]">
          <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-[#120b07]">
            {/* Crisp frame-0 WebP poster eliminates any black flash */}
            <img
              src={preset.victoryPoster}
              alt={`${winnerName} victory celebration`}
              draggable={false}
              className="absolute inset-0 h-full w-full object-cover select-none"
            />

            <video
              key={preset.id}
              ref={videoRef}
              src={cachedVideoUrl(preset.victoryVideo)}
              poster={preset.victoryPoster}
              playsInline
              preload="auto"
              muted={muted}
              onLoadedData={() => setReady(true)}
              onPlaying={() => setReady(true)}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                if (v.duration > 0) setProgress(Math.min(1, v.currentTime / v.duration));
              }}
              onEnded={onFinish}
              onError={() => {
                soundEngine.playVictoryFanfare();
                onFinish();
              }}
              className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${
                ready ? "opacity-100" : "opacity-0"
              }`}
            />

            {/* Top-right sound & skip controls */}
            <div className="absolute right-3 top-3 z-10 flex items-center gap-2">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? "Unmute victory audio" : "Mute victory audio"}
                title={muted ? "Unmute" : "Mute"}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#e3b95d]/45 bg-[#160e09]/80 text-[#fae7bd] backdrop-blur-xs transition-all hover:border-[#f8d47b] hover:bg-[#2a1a10]/95"
              >
                {muted ? (
                  <VolumeX className="h-4 w-4 text-[#c9ae82]" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                onClick={onFinish}
                className="flex items-center gap-1.5 rounded-lg border border-[#e3b95d]/55 bg-[#160e09]/85 px-3.5 py-2 text-xs font-extrabold tracking-wide text-[#fce8bc] backdrop-blur-xs transition-all hover:border-[#f8d47b] hover:bg-[#2d1c11]/95 active:scale-95"
              >
                Skip to Results <FastForward className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Bottom Nameplate Overlay */}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-2 bg-gradient-to-t from-[#0d0704]/95 via-[#0d0704]/55 to-transparent px-5 pb-4 pt-14 sm:px-7 sm:pb-5">
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-[#f2c45a] drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
                  {preset.label} • {preset.tagline}
                </div>
                <h2 className="font-display text-2xl font-extrabold leading-tight text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.95)] sm:text-4xl">
                  {winnerName} Wins!
                </h2>
              </div>
              <div className="rounded-lg border border-[#e3b95d]/45 bg-[#1a1009]/80 px-3.5 py-1.5 text-right backdrop-blur-xs">
                <div className="text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#d6b77b]">
                  Winning Score
                </div>
                <div className="font-mono-num text-lg font-extrabold text-[#ffe4a0] sm:text-xl">
                  {score.toLocaleString()} pts
                </div>
              </div>
            </div>

            {/* Hairline antique-gold victory progress bar */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-[#2a1b12]/80"
            >
              <div
                className="h-full bg-gradient-to-r from-[#b87d1e] via-[#f6c453] to-[#fff0bc] transition-[width] duration-100 ease-linear"
                style={{ width: `${Math.round(progress * 100)}%` }}
              />
            </div>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

interface WinnerVictoryBannerProps {
  avatar: string;
  winnerName: string;
  onOpenFullscreen: () => void;
}

/**
 * Compact replayable 16:9 victory cinema banner shown inside the ResultsCeremony
 * header after the intro finishes (or is skipped). Lets the player replay the
 * epic celebration inline or re-open it full-screen.
 */
export function WinnerVictoryBanner({
  avatar,
  winnerName,
  onOpenFullscreen,
}: WinnerVictoryBannerProps) {
  const preset = resolveAvatarPreset(avatar);
  const muted = useGameStore((s) => s.muted);
  const toggleMute = useGameStore((s) => s.toggleMute);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = muted;
  }, [muted]);

  const replayInline = () => {
    const v = videoRef.current;
    if (!v || videoError) return;
    v.muted = muted;
    v.volume = 0.78;
    try {
      v.currentTime = 0;
    } catch {
      // Ignore if metadata not loaded
    }
    const p = v.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        v.muted = true;
        v.play().catch(() => {});
      });
    }
  };

  return (
    <div className="mx-auto mt-2.5 w-full max-w-[360px] overflow-hidden rounded-xl bg-[#1d120b] p-[4px] shadow-[0_12px_28px_rgba(0,0,0,0.5)] ring-1 ring-[#d8aa4e]/60">
      <div
        role="button"
        tabIndex={0}
        aria-label={`Replay ${winnerName} victory video`}
        onClick={replayInline}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            replayInline();
          }
        }}
        className="group relative aspect-video w-full cursor-pointer overflow-hidden rounded-lg bg-[#120b07] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f0c76b]"
      >
        <img
          src={preset.victoryPoster}
          alt={`${winnerName} victory pose`}
          draggable={false}
          className="absolute inset-0 h-full w-full object-cover select-none"
        />

        {!videoError && (
          <video
            key={preset.id}
            ref={videoRef}
            src={cachedVideoUrl(preset.victoryVideo)}
            poster={preset.victoryPoster}
            playsInline
            preload="metadata"
            muted={muted}
            onLoadedData={() => setReady(true)}
            onPlay={() => setPlaying(true)}
            onPlaying={() => {
              setReady(true);
              setPlaying(true);
            }}
            onPause={() => setPlaying(false)}
            onEnded={() => {
              setPlaying(false);
              setProgress(1);
            }}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (v.duration > 0) setProgress(Math.min(1, v.currentTime / v.duration));
            }}
            onError={() => {
              setVideoError(true);
              setPlaying(false);
            }}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${
              ready && playing ? "opacity-100" : "opacity-0"
            }`}
          />
        )}

        {/* Controls overlay */}
        <div className="pointer-events-none absolute inset-0 flex items-end justify-between bg-gradient-to-t from-[#120b07]/85 via-transparent to-transparent p-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              replayInline();
            }}
            className="pointer-events-auto inline-flex items-center gap-1 rounded-md border border-[#d8a84a]/50 bg-[#1a1009]/80 px-2.5 py-1 text-[10.5px] font-bold text-[#fae7bd] backdrop-blur-xs transition-all hover:border-[#f4cc6c] hover:bg-[#2c1c12]"
          >
            {playing ? (
              <>
                <RotateCcw className="h-3 w-3" /> Replay
              </>
            ) : (
              <>
                <Play className="h-3 w-3 fill-current" /> Replay Victory
              </>
            )}
          </button>

          <div className="pointer-events-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleMute();
              }}
              aria-label={muted ? "Unmute victory audio" : "Mute victory audio"}
              title={muted ? "Unmute" : "Mute"}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[#d8a84a]/45 bg-[#1a1009]/80 text-[#fae7bd] backdrop-blur-xs transition-all hover:border-[#f4cc6c] hover:bg-[#2c1c12]"
            >
              {muted ? (
                <VolumeX className="h-3.5 w-3.5 text-[#c7a87a]" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenFullscreen();
              }}
              aria-label="Watch victory video fullscreen"
              title="Fullscreen victory"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[#d8a84a]/45 bg-[#1a1009]/80 text-[#fae7bd] backdrop-blur-xs transition-all hover:border-[#f4cc6c] hover:bg-[#2c1c12]"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Progress hairline */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-[#2a1b12]/70 transition-opacity duration-200 ${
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
