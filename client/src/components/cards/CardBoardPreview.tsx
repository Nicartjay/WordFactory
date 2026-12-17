import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useFrame } from "@react-three/fiber";
import { motion } from "framer-motion";
import { ArrowLeft } from "lucide-react";
import {
  boardSize,
  buildPreviewScript,
  type ActiveStatusEffect,
  type CardDefinition,
  type PreviewNames,
  type PreviewScript,
} from "@wordfactory/shared";
import { FactoryTray } from "../scene/FactoryTray";
import { LeavingCubes } from "../scene/LeavingCubes";
import { LetterCube } from "../scene/LetterCube";
import { useTrayResize } from "../scene/useTrayResize";
import { WordPathBeam } from "../scene/WordPathBeam";
import { SpellVFX } from "../scene/SpellVFX";
import { BoardSpellVFX } from "../scene/BoardSpellVFX";
import { StudioScene } from "../scene/SceneRig";
import { BoardAura, useBoardEffects } from "../scene/BoardEffects";
import { boardLooks } from "../scene/boardLooks";
import { BASE_SIZE, FOV, cellScale, setActiveTraySize, traySide } from "../scene/constants";
import { isJoltBurst } from "../scene/vfxHostility";
import { preloadTrayImages } from "../scene/trayImages";
import { hasHueRoll, screenFilterFor } from "../../screenFilter";
import { soundEngine } from "../../audio/soundEngine";
import type { VfxBurst } from "../../store/gameStore";

/**
 * The spellbook's "Show on the board" film: the card's spell played out on a real 3D tray, then back to the card.
 * It stands the same tray, cubes, lights and spell effects as a match on a stage of its own, and feeds them a
 * script from `buildPreviewScript` (shared), which follows the server's effect handlers step for step. Nothing
 * here touches the game store or the network.
 */

interface CardBoardPreviewProps {
  card: CardDefinition;
  names: PreviewNames;
  /** The film is over, or the player went back: show the card again. */
  onDone: () => void;
}

const NO_POINTER = () => undefined;

interface Stage {
  frame: number;
  /** One character per look in the script: "1" while it is on. */
  lookKey: string;
  burst: boolean;
  path: boolean;
  shield: boolean;
}

const START_STAGE: Stage = { frame: 0, lookKey: "", burst: false, path: false, shield: false };

interface SceneProps {
  script: PreviewScript;
  card: CardDefinition;
  onProgress: (fraction: number) => void;
  onScreen: (filter: string | undefined, hueRoll: boolean) => void;
  onDone: () => void;
}

/** The tray, its cubes and every spell effect, driven by the film's clock. */
function PreviewScene({ script, card, onProgress, onScreen, onDone }: SceneProps) {
  const [t0, setT0] = useState(() => Date.now());
  const clock = useRef({ start: Date.now(), started: false, done: false });
  const keyRef = useRef("");
  const [stage, setStage] = useState<Stage>({ ...START_STAGE, lookKey: "0".repeat(script.looks.length) });

  // cube statuses carry a real expiry time, so the film's relative stamps are shifted to the moment it began
  const frames = useMemo(
    () =>
      script.frames.map((f) => ({
        ...f,
        board: f.board.map((t) => (t.status ? { ...t, status: { ...t.status, expiresAt: t.status.expiresAt + t0 } } : t)),
      })),
    [script, t0]
  );

  useFrame(() => {
    const c = clock.current;
    if (!c.started) {
      c.started = true;
      c.start = Date.now();
      setT0(c.start);
    }
    const el = Date.now() - c.start;

    let fi = 0;
    while (fi + 1 < script.frames.length && script.frames[fi + 1].at <= el) fi++;
    const lookKey = script.looks.map((l) => (el >= l.from && el < l.to ? "1" : "0")).join("");
    const burst = el >= script.vfx.at;
    const path = Boolean(script.path && el >= script.path.from && el < script.path.to);
    const shield = Boolean(script.shield && el >= script.shield.from && el < script.shield.to);
    const key = `${fi}|${lookKey}|${burst ? 1 : 0}|${path ? 1 : 0}|${shield ? 1 : 0}`;
    if (key !== keyRef.current) {
      keyRef.current = key;
      setStage({ frame: fi, lookKey, burst, path, shield });
    }

    onProgress(Math.min(1, el / script.durationMs));
    if (el >= script.durationMs && !c.done) {
      c.done = true;
      onDone();
    }
  });

  const board = frames[stage.frame].board;
  const size = board.length > 0 ? traySide(board.length) : BASE_SIZE;
  setActiveTraySize(size);
  useEffect(() => () => setActiveTraySize(BASE_SIZE), []);

  const resize = useTrayResize(board, size);

  // the tray tumbles on every shuffle frame, like the real shuffle
  const tumbleKey = useMemo(
    () => frames.slice(0, stage.frame + 1).filter((f, i) => i > 0 && f.tumble).length * 10 + 1,
    [frames, stage.frame]
  );

  const activeEffects = useMemo<ActiveStatusEffect[]>(
    () =>
      script.looks
        .map((l, i) => ({ l, i }))
        .filter(({ i }) => stage.lookKey[i] === "1")
        .map(({ l, i }) => ({
          id: `preview-${card.id}-${i}`,
          type: l.type,
          label: l.label,
          isDebuff: l.isDebuff,
          expiresAt: t0 + l.to,
        })),
    [script, stage.lookKey, card.id, t0]
  );
  const boardEffects = useBoardEffects(activeEffects);
  const looks = boardLooks(activeEffects, Date.now());

  // the page-wide looks (photo negative, blur ...) are applied by the frame around the canvas
  const filter = screenFilterFor(activeEffects, Date.now());
  const hueRoll = hasHueRoll(activeEffects, Date.now());
  useEffect(() => {
    onScreen(filter, hueRoll);
  }, [filter, hueRoll, onScreen]);

  const burstId = useRef(`preview-${card.id}-${Math.random().toString(36).slice(2, 8)}`);
  const vfxBursts = useMemo<VfxBurst[]>(
    () =>
      stage.burst && script.vfx.type !== "NONE"
        ? [
            {
              id: burstId.current,
              vfxType: script.vfx.type,
              cardId: card.id,
              createdAt: Date.now(),
              affectedTiles: script.vfx.tiles,
              isOutgoing: false,
              isHostile: script.vfx.hostile,
            },
          ]
        : [],
    [stage.burst, script.vfx, card.id]
  );

  // sound: the spell's own cue when it lands, the announcer for table-wide cards, and tray/shuffle cues
  useEffect(() => {
    if (!stage.burst) return;
    if (script.vfx.type !== "NONE") soundEngine.playSpellVfx(script.vfx.type, { selfCast: !script.vfx.hostile });
    if (card.targetScope === "ALL_ENEMIES" || card.targetScope === "GLOBAL_ALL") soundEngine.playAoeCardVoice(card.id, card.name);
  }, [stage.burst, script.vfx, card]);
  useEffect(() => {
    if (stage.frame === 0) return;
    const before = script.frames[stage.frame - 1];
    const now = script.frames[stage.frame];
    const from = boardSize(before.board);
    const to = boardSize(now.board);
    if (from !== to) soundEngine.playTrayResize(to > from);
    else if (now.tumble) soundEngine.playLetterRiffle();
  }, [stage.frame, script.frames]);

  return (
    <>
      <StudioScene />

      <FactoryTray
        phase="PLAYING"
        quarterTurns={0}
        flip180={looks.flip180}
        mirrorX={looks.mirrorX}
        gyroSpin={looks.gyroSpin}
        carousel90={looks.carousel90}
        quakeTriggerSeq={vfxBursts.filter(isJoltBurst).length}
        size={size}
        fx={looks.trayFx}
      >
        <group scale={cellScale(size)}>
          {board.map((tile) => (
            <LetterCube
              key={`${size}-${tile.index}`}
              tile={tile}
              size={size}
              fromSize={resize.fromSize}
              fromIndex={resize.fromSize > 0 ? resize.sources[tile.index] ?? -1 : -1}
              cubeFx={looks.cubeFx}
              litIndex={-1}
              tone="prefix"
              shuffleSeq={tumbleKey}
              rattling={false}
              zeroGravityUntil={looks.zeroGravityUntil}
              sealVowelsUntil={looks.sealVowelsUntil}
              onPointerStartCube={NO_POINTER}
              onPointerEnterCube={NO_POINTER}
            />
          ))}
          {stage.path && script.path && <WordPathBeam path={script.path.tiles} size={size} tone="oracle" />}
        </group>
        <LeavingCubes groups={resize.groups} />

        <BoardAura effects={boardEffects} />
        <BoardSpellVFX vfxBursts={vfxBursts} />
      </FactoryTray>

      <SpellVFX
        wordBurstSeq={0}
        vfxBursts={vfxBursts}
        hasShield={stage.shield}
        fogActive={looks.fogActive}
        eclipseUntil={looks.eclipseUntil}
        bloodMoon={looks.bloodMoon}
        zeroGravity={looks.zeroGravity}
        finished={false}
      />
    </>
  );
}

const MemoScene = memo(PreviewScene);

export default function CardBoardPreview({ card, names, onDone }: CardBoardPreviewProps) {
  const script = useMemo(() => buildPreviewScript(card, names), [card, names]);
  const [ready, setReady] = useState(false);
  const [screen, setScreen] = useState<{ filter?: string; hueRoll: boolean }>({ hueRoll: false });
  const bar = useRef<HTMLDivElement>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  // the tray's wood, felt and brass pictures are decoded before the stage opens, as for a match
  useEffect(() => {
    let alive = true;
    void preloadTrayImages().then(() => {
      if (alive) setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Escape goes back to the card, never past it to close the whole book. Once the film has ended (or the player
  // already went back) the stage is only fading out, and Escape belongs to the card that is coming back.
  const finishedRef = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || finishedRef.current) return;
      finishedRef.current = true;
      e.stopImmediatePropagation();
      e.preventDefault();
      doneRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const onProgress = useCallback((f: number) => {
    if (bar.current) bar.current.style.transform = `scaleX(${f})`;
  }, []);
  const onScreen = useCallback((filter: string | undefined, hueRoll: boolean) => {
    setScreen((prev) => (prev.filter === filter && prev.hueRoll === hueRoll ? prev : { filter, hueRoll }));
  }, []);
  const finish = useCallback(() => {
    finishedRef.current = true;
    doneRef.current();
  }, []);

  return (
    <motion.div
      className="absolute inset-0 z-40 bg-black/85 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
    >
      <div className="mx-auto flex h-full w-full max-w-[1180px] flex-col gap-2.5 px-3 py-3 sm:gap-3 sm:px-6 sm:py-5">
        <div className="flex items-center gap-3">
          <img
            src={`/attributes/${card.attribute.toLowerCase()}.png`}
            alt=""
            className="h-8 w-8 shrink-0 object-contain"
            draggable={false}
          />
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-display text-base font-extrabold leading-tight text-[#f4e9d2] sm:text-lg">{card.name}</h3>
            <div className="font-mono-num truncate text-[10.5px] tracking-wider text-[#e9c875] sm:text-[11px]">
              {script.viewpoint.toUpperCase()}
            </div>
          </div>
          <button
            type="button"
            autoFocus
            onClick={finish}
            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-[#2a1b12] px-3.5 py-1.5 text-xs font-bold text-[#f4e9d2] shadow-md ring-1 ring-[#c9a25a]/50 transition-colors hover:bg-[#3b281a]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to card
          </button>
        </div>

        <div
          className={`relative min-h-0 flex-1 touch-none select-none overflow-hidden rounded-lg ring-1 ring-[#c9a25a]/60 arcane-table-bg${
            screen.hueRoll ? " awf-hue-roll" : ""
          }`}
          style={{ filter: screen.filter, transition: "filter 300ms ease" }}
        >
          {ready ? (
            <Canvas
              shadows="percentage"
              dpr={[1, 2]}
              camera={{ position: [0, 10, 7], fov: FOV }}
              gl={{
                antialias: true,
                alpha: true,
                powerPreference: "high-performance",
                toneMapping: THREE.ACESFilmicToneMapping,
                outputColorSpace: THREE.SRGBColorSpace,
              }}
              onCreated={({ gl }) => {
                gl.toneMappingExposure = 1.05;
              }}
            >
              <MemoScene script={script} card={card} onProgress={onProgress} onScreen={onScreen} onDone={finish} />
            </Canvas>
          ) : (
            <div className="flex h-full items-center justify-center text-sm font-semibold text-[#e9dcc0]">Setting the tray</div>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <p className="text-[12.5px] font-semibold leading-snug text-[#e9dcc0] sm:text-[13.5px]">{script.note}</p>
          <div className="h-1.5 w-full overflow-hidden rounded-md bg-[#f4e9d2]/15" aria-hidden="true">
            <div
              ref={bar}
              className="h-full w-full origin-left rounded-md bg-[#e2b659]"
              style={{ transform: "scaleX(0)" }}
            />
          </div>
        </div>
      </div>
    </motion.div>
  );
}
