import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Canvas, useThree } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import { areTilesConnected, isTileLocked, VOWELS } from "@wordfactory/shared";
import { useGameStore } from "../../store/gameStore";
import { FactoryTray, type TrayFx } from "./FactoryTray";
import { LetterCube, type CubeFx } from "./LetterCube";
import { WordPathBeam } from "./WordPathBeam";
import { SpellVFX } from "./SpellVFX";
import { BoardSpellVFX } from "./BoardSpellVFX";
import { Atmosphere } from "./Atmosphere";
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

/**
 * Fits the entire 5x5 chunky 3D tray cleanly into any viewport size — tall desktop,
 * portrait phone, or a compact 200px strip above a mobile virtual keyboard.
 */
function AutoFitCameraRig() {
  const size = useThree((s) => s.size);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;

  useLayoutEffect(() => {
    const aspect = size.width / Math.max(1, size.height);
    // Rich 3D tabletop angle (72 deg on desktop so chunky sides & carved side letters peek out cleanly,
    // rising slightly only on ultra-short mobile keyboard strips so all 5x5 rows stay legible)
    const { elev, dist } = fitCamera(aspect);

    camera.fov = FOV;
    camera.near = 0.5;
    camera.far = 80;
    camera.position.set(0, Math.sin(elev) * dist, Math.cos(elev) * dist);
    camera.lookAt(0, 0.2, 0);
    camera.updateProjectionMatrix();
  }, [size.width, size.height, camera]);

  return null;
}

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

  const flip180 = hasEffect("FLIP_180");
  const mirrorX = hasEffect("MIRROR_X");
  const gyroSpin = hasEffect("GYRO_SPIN");
  const carousel90 = hasEffect("CAROUSEL_90");
  const zeroGravityEffect = me?.activeEffects.find(
    (e) => e.type === "ZERO_GRAVITY" && e.expiresAt > now
  );
  const zeroGravityUntil = zeroGravityEffect?.expiresAt ?? 0;
  const zeroGravity = zeroGravityUntil > now;
  const fogActive = hasEffect("FOG_SCREEN");
  const bloodMoon = hasEffect("BLOOD_MOON");
  const hasShield = Boolean(me?.hasShield);
  const boardEffects = useBoardEffects(me?.activeEffects);
  const sealVowelsUntil =
    me?.activeEffects.find((e) => e.type === "VOWEL_BAN" && e.expiresAt > now)?.expiresAt ?? 0;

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
  const lastSize = useRef(size);
  const entrance = lastSize.current !== size;
  useEffect(() => {
    lastSize.current = size;
  }, [size]);
  const sizeRef = useRef(size);
  useEffect(() => {
    if (sizeRef.current !== size && room?.phase === "PLAYING") soundEngine.playTrayResize(size > sizeRef.current);
    sizeRef.current = size;
  }, [size, room?.phase]);

  const trayFx: TrayFx = {
    tipsy: hasEffect("TIPSY_TRAY"),
    seas: hasEffect("ROLLING_SEAS"),
    pulse: hasEffect("TRAY_PULSE"),
    trampoline: hasEffect("TRAMPOLINE"),
    mirrorY: hasEffect("MIRROR_Y"),
    lean: hasEffect("TRAY_LEAN"),
    rumble: hasEffect("TRAY_RUMBLE"),
  };
  const cubeFx: CubeFx = hasEffect("JELLY_CUBES")
    ? "JELLY"
    : hasEffect("DISCO_CUBES")
    ? "DISCO"
    : hasEffect("CHUBBY_CUBES")
    ? "CHUBBY"
    : hasEffect("CUBES_TINY")
    ? "TINY"
    : hasEffect("CUBE_WAVE")
    ? "WAVE"
    : hasEffect("CUBE_SPIN")
    ? "SPIN"
    : hasEffect("CUBES_DUCK")
    ? "DUCK"
    : hasEffect("CUBES_ROCK")
    ? "ROCK"
    : null;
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
      <AutoFitCameraRig />

      {/* Warm tabletop studio lighting matching WordfactorySonnet2 */}
      <hemisphereLight args={["#fff4e0", "#4a3a2a", 0.58]} />
      <directionalLight
        position={[-4.5, 9, -2.5]}
        intensity={2.3}
        color="#fff0d6"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-normalBias={0.02}
        shadow-camera-left={-4.5}
        shadow-camera-right={4.5}
        shadow-camera-top={4.5}
        shadow-camera-bottom={-4.5}
        shadow-camera-near={1}
        shadow-camera-far={24}
      />

      <Atmosphere />

      <Environment resolution={256} frames={1}>
        <Lightformer
          form="rect"
          intensity={2.2}
          position={[0, 6, 2]}
          rotation-x={Math.PI / 2}
          scale={[8, 5, 1]}
          color="#fff6e6"
        />
        <Lightformer
          form="rect"
          intensity={1.1}
          position={[-6, 2, 0]}
          rotation-y={Math.PI / 2}
          scale={[6, 3, 1]}
          color="#dcecff"
        />
        <Lightformer
          form="rect"
          intensity={0.9}
          position={[6, 2, -2]}
          rotation-y={-Math.PI / 2}
          scale={[6, 3, 1]}
          color="#ffe3c0"
        />
        <Lightformer
          form="ring"
          intensity={1.5}
          position={[0, 3, -6]}
          scale={3}
          color="#ffffff"
        />
      </Environment>

      {/* Subtle shadow-receiving tabletop plane */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.39, 0]}
        receiveShadow
      >
        <planeGeometry args={[28, 28]} />
        <shadowMaterial transparent opacity={0.34} />
      </mesh>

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
              entrance={entrance}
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
