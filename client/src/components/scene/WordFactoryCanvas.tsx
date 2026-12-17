import { useCallback, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Canvas } from "@react-three/fiber";
import { areTilesConnected, isTileLocked, VOWELS } from "@wordfactory/shared";
import { useGameStore } from "../../store/gameStore";
import { FactoryTray } from "./FactoryTray";
import { LeavingCubes } from "./LeavingCubes";
import { LetterCube } from "./LetterCube";
import { useTrayResize } from "./useTrayResize";
import { WordPathBeam } from "./WordPathBeam";
import { SpellVFX } from "./SpellVFX";
import { BoardSpellVFX } from "./BoardSpellVFX";
import { StudioScene } from "./SceneRig";
import { boardLooks } from "./boardLooks";
import {
  BASE_SIZE,
  FOV,
  cellScale,
  fitCamera,
  setActiveTraySize,
  traySide,
  type PathTone,
} from "./constants";
import { isJoltBurst } from "./vfxHostility";
import { markArenaReady } from "../transition/arenaReady";
import { soundEngine } from "../../audio/soundEngine";
import { BoardAura, LengthGems, useBoardEffects } from "./BoardEffects";

function SceneContents() {
  const room = useGameStore((s) => s.room);
  const playerId = useGameStore((s) => s.playerId);
  const privateState = useGameStore((s) => s.privateState);
  const activePath = useGameStore((s) => s.activePath);
  const swipePath = useGameStore((s) => s.swipePath);
  const typedWord = useGameStore((s) => s.typedWord);
  const setSwipePath = useGameStore((s) => s.setSwipePath);
  const submitCurrentWord = useGameStore((s) => s.submitCurrentWord);
  const trayQuarterTurns = useGameStore((s) => s.trayQuarterTurns);
  const wordBurstSeq = useGameStore((s) => s.wordBurstSeq);
  const vfxBursts = useGameStore((s) => s.vfxBursts);
  const inputShakeSeq = useGameStore((s) => s.inputShakeSeq);

  const draggingRef = useRef(false);
  const me = room?.players.find((p) => p.id === playerId);
  const now = Date.now();

  const hasEffect = (t: string) =>
    Boolean(me?.activeEffects.some((e) => e.type === t && e.expiresAt > now));

  const { flip180, mirrorX, gyroSpin, carousel90, zeroGravityUntil, zeroGravity, fogActive, eclipseUntil, bloodMoon, sealVowelsUntil, trayFx, cubeFx } =
    boardLooks(me?.activeEffects, now);
  const hasShield = Boolean(me?.hasShield);
  const boardEffects = useBoardEffects(me?.activeEffects);

  // a ward thud as the vowels are sealed, a chime as the curse lifts
  const sealPrev = useRef(0);
  useEffect(() => {
    if (sealVowelsUntil > 0 && sealPrev.current === 0) soundEngine.playWardSeal();
    else if (sealVowelsUntil === 0 && sealPrev.current > 0) soundEngine.playWardLift();
    sealPrev.current = sealVowelsUntil;
  }, [sealVowelsUntil]);
  const allowQuantumSkip = hasEffect("QUANTUM_LEAP");
  const minLen = hasEffect("ALLOW_TWO_LETTER")
    ? 2
    : room?.config.minWordLength ?? 3;

  const handlePointerStartCube = useCallback(
    (index: number) => {
      if (!privateState || room?.phase !== "PLAYING") return;
      const tile = privateState.board[index];
      if (!tile || isTileLocked(tile, Date.now())) return;
      // No Vowel Start: a word may not begin on a vowel, so a swipe cannot start on one (the server enforces the same)
      if (sealVowelsUntil > Date.now() && (VOWELS as readonly string[]).includes(tile.letter)) return;
      draggingRef.current = true;
      setSwipePath([index]);
    },
    [privateState, room?.phase, setSwipePath, sealVowelsUntil]
  );

  const handlePointerEnterCube = useCallback(
    (index: number) => {
      if (!draggingRef.current || !privateState) return;
      const curr = useGameStore.getState().swipePath;
      if (curr.length === 0) return;

      if (curr.length >= 2 && curr[curr.length - 2] === index) {
        setSwipePath(curr.slice(0, -1));
        return;
      }

      if (curr.includes(index)) return;
      const prevTile = privateState.board[curr[curr.length - 1]];
      const nextTile = privateState.board[index];
      if (!prevTile || !nextTile || isTileLocked(nextTile, Date.now())) return;

      const connected = areTilesConnected(prevTile, nextTile);
      if (!connected) {
        if (!allowQuantumSkip) return;
        let skips = 0;
        for (let i = 1; i < curr.length; i++) {
          if (
            !areTilesConnected(
              privateState.board[curr[i - 1]],
              privateState.board[curr[i]]
            )
          ) {
            skips++;
          }
        }
        if (skips >= 1) return;
      }

      setSwipePath([...curr, index]);
    },
    [privateState, setSwipePath, allowQuantumSkip]
  );

  useEffect(() => {
    const onPointerUp = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      const curr = useGameStore.getState().swipePath;
      if (curr.length >= 2) {
        submitCurrentWord(curr);
      } else {
        setSwipePath([]);
      }
    };
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [submitCurrentWord, setSwipePath]);

  const board = privateState?.board ?? [];
  const shuffleSeq = privateState?.shuffleSeq ?? 0;

  // A chaos relic can make the tray anything from 2x2 to 10x10. The frame stays the same size and the cubes
  // shrink or swell to fill it, so the camera never has to move.
  const size = board.length > 0 ? traySide(board.length) : BASE_SIZE;
  setActiveTraySize(size);
  const resize = useTrayResize(board, size);
  const sizeRef = useRef(size);
  useEffect(() => {
    if (sizeRef.current !== size && room?.phase === "PLAYING") soundEngine.playTrayResize(size > sizeRef.current);
    sizeRef.current = size;
  }, [size, room?.phase]);

  const oracleHintPath = privateState?.oracleHintPath ?? null;

  // Determine lit path & tone (prefix gold / valid emerald / oracle cyan)
  const { litPath, litTone } = useMemo(() => {
    if (swipePath.length > 0) {
      return {
        litPath: swipePath,
        litTone: (swipePath.length >= minLen ? "valid" : "prefix") as PathTone,
      };
    }
    if (activePath.length > 0) {
      const isAlreadyUsed = Boolean(
        privateState?.foundWords.some((w) => w.word === typedWord)
      );
      return {
        litPath: activePath,
        litTone: (isAlreadyUsed
          ? "bad"
          : typedWord.length >= minLen
          ? "valid"
          : "prefix") as PathTone,
      };
    }
    if (oracleHintPath && oracleHintPath.length > 0) {
      return { litPath: oracleHintPath, litTone: "oracle" as PathTone };
    }
    return { litPath: [] as number[], litTone: "prefix" as PathTone };
  }, [swipePath, activePath, oracleHintPath, minLen, privateState?.foundWords, typedWord]);

  const litMap = useMemo(() => {
    const m = new Map<number, number>();
    litPath.forEach((tileIdx, order) => m.set(tileIdx, order));
    return m;
  }, [litPath]);

  const quakeSeq =
    inputShakeSeq +
    vfxBursts.filter(isJoltBurst).length;

  const tumbleKey = shuffleSeq * 10 + (room?.phase === "PLAYING" ? 1 : 0);

  return (
    <>
      <StudioScene />

      <FactoryTray
        phase={room?.phase ?? "LOBBY"}
        quarterTurns={trayQuarterTurns}
        flip180={flip180}
        mirrorX={mirrorX}
        gyroSpin={gyroSpin}
        carousel90={carousel90}
        quakeTriggerSeq={quakeSeq}
        size={size}
        fx={trayFx}
      >
        {/* The cube layer: every cube, pad and beam inside is laid out for a 1-unit pitch and scaled to fit */}
        <group scale={cellScale(size)}>
          {board.map((tile) => (
            <LetterCube
              key={`${size}-${tile.index}`}
              tile={tile}
              size={size}
              fromSize={resize.fromSize}
              fromIndex={resize.fromSize > 0 ? resize.sources[tile.index] ?? -1 : -1}
              cubeFx={cubeFx}
              litIndex={litMap.get(tile.index) ?? -1}
              tone={litTone}
              shuffleSeq={tumbleKey}
              rattling={room?.phase === "COUNTDOWN"}
              zeroGravityUntil={zeroGravityUntil}
              sealVowelsUntil={sealVowelsUntil}
              onPointerStartCube={handlePointerStartCube}
              onPointerEnterCube={handlePointerEnterCube}
            />
          ))}

        </group>

        {/* After a resize, the cubes that no longer fit bounce out over the rim */}
        <LeavingCubes groups={resize.groups} />

        <group scale={cellScale(size)}>
          {/* Glowing Catmull-Rom 3D spline ribbon + rotating rune pads */}
          {litPath.length > 0 && (
            <WordPathBeam
              path={litPath}
              size={size}
              tone={litTone}
              zeroGravityUntil={zeroGravityUntil}
            />
          )}
          {litTone !== "oracle" && oracleHintPath && oracleHintPath.length > 1 && (
            <WordPathBeam
              path={oracleHintPath}
              size={size}
              tone="oracle"
              faint
              zeroGravityUntil={zeroGravityUntil}
            />
          )}
        </group>

        {/* What the spells working on you are doing to the board: an aura around the felt and the five-letter gems */}
        <BoardAura effects={boardEffects} />
        <LengthGems effects={boardEffects} pathLength={litPath.length} />

        {/* Signature spell geometry (bolts, meteors, blasts...) rides the tray so it lands on the right cubes */}
        <BoardSpellVFX vfxBursts={vfxBursts} />

      </FactoryTray>

      <SpellVFX
        wordBurstSeq={wordBurstSeq}
        vfxBursts={vfxBursts}
        hasShield={hasShield}
        fogActive={fogActive}
        eclipseUntil={eclipseUntil}
        bloodMoon={bloodMoon}
        zeroGravity={zeroGravity}
        finished={room?.phase === "FINISHED"}
      />
    </>
  );
}

export function WordFactoryCanvas({ isCompact: _isCompact }: { isCompact: boolean }) {
  return (
    <div className="relative w-full h-full touch-none select-none">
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
          // two frames later the tray has painted: the page transition may lift its dice wall now
          requestAnimationFrame(() => requestAnimationFrame(markArenaReady));
        }}
      >
        <SceneContents />
      </Canvas>
    </div>
  );
}
