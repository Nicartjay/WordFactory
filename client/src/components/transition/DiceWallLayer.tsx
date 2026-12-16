import { useEffect, useRef } from "react";
import {
  ACESFilmicToneMapping,
  AmbientLight,
  CanvasTexture,
  Color,
  DirectionalLight,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearMipmapLinearFilter,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PMREMGenerator,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Quaternion,
  SRGBColorSpace,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";
import type { BufferGeometry } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { SpecialTileType } from "@wordfactory/shared";
import { SIZE, drawFace } from "../scene/cubeFaceDraw";
import { soundEngine } from "../../audio/soundEngine";
import { pageTransition, wallTiming } from "./pageTransition";

/**
 * The page transition: a wall of lettered dice (the same ceramic faces as the game's own cubes) slams down over
 * the screen, spells the next destination in gold, then tumbles away toward the viewer to reveal the new screen.
 * One instanced mesh, one draw call, drawn only while a transition runs.
 */

const CELL = 160;
const ATLAS_COLS = 8;
const ATLAS_ROWS = 5;
const SPECIAL_CELLS: Array<[string, SpecialTileType]> = [
  ["D", "RUNE"],
  ["T", "EMBER"],
  ["N", "FROST"],
  ["L", "VOLT"],
  ["O", "PORTAL"],
  ["?", "WILD"],
  ["G", "CURSED"],
  ["E", "2L"],
  ["A", "3L"],
  ["R", "2W"],
  ["S", "2W"],
  ["I", "3L"],
];
const LETTER_POOL = "EEEEAAAIIOONNRRTTLLSSUDGBCMPFHVWYKJXQZ";
const DUR_COVER = 0.46;
const DUR_REVEAL = 0.62;
const CAM_Z = 14;
const GOLD = new Color(1.5, 0.92, 0.24);

type Mode = "idle" | "cover" | "hold" | "reveal";

interface Wall {
  n: number;
  cols: number;
  rows: number;
  mesh: InstancedMesh;
  hx: Float32Array;
  hy: Float32Array;
  /** cover delay, reveal delay (s) */
  dc: Float32Array;
  dr: Float32Array;
  /** start height (toward the camera) and start drop (screen y) of the slam */
  z0: Float32Array;
  yd: Float32Array;
  q0: Quaternion[];
  axis: Vector3[];
  spin: Float32Array;
  /** index inside the gold word, or -1 */
  gold: Int16Array;
  coverTotal: number;
  revealTotal: number;
  slamAt: number;
  plane: Mesh;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

function buildAtlas(): CanvasTexture {
  const atlas = document.createElement("canvas");
  atlas.width = CELL * ATLAS_COLS;
  atlas.height = CELL * ATLAS_ROWS;
  const g = atlas.getContext("2d")!;
  const face = document.createElement("canvas");
  face.width = face.height = SIZE;
  const fg = face.getContext("2d")!;
  const cells: Array<[string, SpecialTileType]> = [
    ...[..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((l) => [l, "none"] as [string, SpecialTileType]),
    ...SPECIAL_CELLS,
  ];
  cells.forEach(([letter, special], i) => {
    drawFace(fg, letter, special);
    g.drawImage(face, (i % ATLAS_COLS) * CELL, Math.floor(i / ATLAS_COLS) * CELL, CELL, CELL);
  });
  const tex = new CanvasTexture(atlas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = LinearMipmapLinearFilter;
  return tex;
}

export function DiceWallLayer() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let disposed = false;
    let started = false;
    let cleanup: (() => void) | null = null;

    const init = () => {
      if (disposed || started) return;
      started = true;
      let renderer: WebGLRenderer;
      try {
        renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
      } catch {
        return; // no WebGL: screens just change instantly
      }
      renderer.toneMapping = ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.setClearColor(0x000000, 0);

      const scene = new Scene();
      const camera = new PerspectiveCamera(30, 1, 0.1, 80);
      camera.position.set(0, 0, CAM_Z);

      const pmrem = new PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      const envTex = pmrem.fromScene(roomEnv, 0.04).texture;
      roomEnv.dispose();
      scene.environment = envTex;
      scene.environmentIntensity = 0.8;
      scene.add(new AmbientLight(0xfff0dd, 0.55));
      const key = new DirectionalLight(0xffe2b4, 2.4);
      key.position.set(-6, 8, 10);
      scene.add(key);
      const sweep = new PointLight(0xffd79a, 34, 0, 2);
      sweep.position.set(0, 0, 3.5);
      scene.add(sweep);

      const atlas = buildAtlas();
      const material = new MeshStandardMaterial({ map: atlas, roughness: 0.4, metalness: 0.02 });
      material.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nattribute vec2 aCell;")
          .replace(
            "#include <uv_vertex>",
            `#include <uv_vertex>
#ifdef USE_MAP
  vMapUv = aCell + (vMapUv * 0.96 + 0.02) * vec2(${(1 / ATLAS_COLS).toFixed(5)}, ${(1 / ATLAS_ROWS).toFixed(5)});
#endif`,
          );
      };
      material.customProgramCacheKey = () => "awf-dice-wall";

      const baseGeo = new RoundedBoxGeometry(1.03, 1.03, 1.03, 3, 0.1);
      const planeGeo = new PlaneGeometry(1, 1);
      const planeMat = new MeshBasicMaterial({ color: 0x15100c, transparent: true, opacity: 0, depthWrite: false });

      let wall: Wall | null = null;
      let mode: Mode = "idle";
      let raf = 0;
      let lastSeq = -1;
      let tCoverStart = 0;
      let tRevealStart = 0;
      let slammed = false;
      let instantHold = false;

      const disposeWall = () => {
        if (!wall) return;
        scene.remove(wall.mesh);
        scene.remove(wall.plane);
        wall.mesh.geometry.dispose();
        wall.mesh.dispose();
        wall = null;
      };

      const layout = (word: string) => {
        disposeWall();
        const W = window.innerWidth;
        const H = window.innerHeight;
        let cols = Math.max(Math.ceil(W / 84), word.length + 2);
        if ((cols - word.length) % 2 !== 0) cols += 1;
        const size = W / cols;
        let rows = Math.ceil(H / size) + 1;
        if (rows % 2 === 0) rows += 1;
        const n = cols * rows;

        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(W, H, false);
        camera.aspect = W / H;
        camera.fov = MathUtils.radToDeg(2 * Math.atan(H / size / 2 / CAM_Z));
        camera.updateProjectionMatrix();

        const geo: BufferGeometry = baseGeo.clone();
        const cellAttr = new InstancedBufferAttribute(new Float32Array(n * 2), 2);
        geo.setAttribute("aCell", cellAttr);
        const mesh = new InstancedMesh(geo, material, n);
        mesh.frustumCulled = false;

        const hx = new Float32Array(n);
        const hy = new Float32Array(n);
        const dc = new Float32Array(n);
        const dr = new Float32Array(n);
        const z0 = new Float32Array(n);
        const yd = new Float32Array(n);
        const spin = new Float32Array(n);
        const gold = new Int16Array(n).fill(-1);
        const q0: Quaternion[] = [];
        const axis: Vector3[] = [];

        const midRow = (rows - 1) / 2;
        const startCol = (cols - word.length) / 2;
        const maxDist = Math.hypot(cols / 2, rows / 2);
        const color = new Color();
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const i = r * cols + c;
            hx[i] = c - (cols - 1) / 2;
            hy[i] = midRow - r;
            const wi = r === midRow ? c - startCol : -1;
            const isGold = wi >= 0 && wi < word.length;
            let cell: number;
            if (isGold) {
              gold[i] = wi;
              cell = word.charCodeAt(wi) - 65;
              color.copy(GOLD);
            } else {
              cell =
                Math.random() < 0.7
                  ? LETTER_POOL.charCodeAt(Math.floor(Math.random() * LETTER_POOL.length)) - 65
                  : 26 + Math.floor(Math.random() * SPECIAL_CELLS.length);
              const tint = 0.9 + Math.random() * 0.1;
              color.setRGB(tint, tint, tint);
            }
            mesh.setColorAt(i, color);
            cellAttr.setXY(i, (cell % ATLAS_COLS) / ATLAS_COLS, 1 - (Math.floor(cell / ATLAS_COLS) + 1) / ATLAS_ROWS);

            dc[i] = isGold ? 0.32 + wi * 0.03 : Math.random() * 0.3 + 0.1 * (c / cols);
            const dist = Math.hypot(hx[i], hy[i]);
            dr[i] = isGold ? 0.3 + wi * 0.03 : (dist / maxDist) * 0.34 + Math.random() * 0.08;
            z0[i] = 5 + Math.random() * 4;
            yd[i] = 1.6 + Math.random() * 2.2;
            spin[i] = (1.5 + Math.random()) * Math.PI * (Math.random() < 0.5 ? -1 : 1);
            q0.push(
              new Quaternion().setFromAxisAngle(
                new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.3).normalize(),
                (1.1 + Math.random() * 1.6) * Math.PI,
              ),
            );
            axis.push(new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() * 0.4).normalize());
          }
        }
        cellAttr.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

        const lands = Array.from(dc, (d) => d + DUR_COVER).sort((a, b) => a - b);
        const plane = new Mesh(planeGeo, planeMat);
        plane.position.z = -0.56;
        plane.scale.set(cols + 8, rows + 8, 1);
        scene.add(plane);
        scene.add(mesh);

        wall = {
          n,
          cols,
          rows,
          mesh,
          hx,
          hy,
          dc,
          dr,
          z0,
          yd,
          q0,
          axis,
          spin,
          gold,
          coverTotal: lands[lands.length - 1],
          revealTotal: Math.max(...Array.from(dr)) + DUR_REVEAL,
          slamAt: lands[Math.floor(lands.length * 0.55)],
          plane,
        };
      };

      const obj = new Object3D();
      const ID = new Quaternion();
      const tmpQ = new Quaternion();

      const update = (nowS: number) => {
        const w = wall;
        if (!w) return;
        const scale = wallTiming.scale || 1;
        const tw = instantHold ? 99 : (nowS - tCoverStart) / scale;
        const tr = (nowS - tRevealStart) / scale;
        const clock = nowS / scale;

        // the backdrop hides the thin gaps between dice once the wall is whole, and fades away as dice leave
        let planeOpacity = 1;
        if (mode === "cover") planeOpacity = MathUtils.smoothstep(tw / w.coverTotal, 0.6, 1);
        else if (mode === "reveal") planeOpacity = 1 - MathUtils.smoothstep(tr, 0, 0.3);
        planeMat.opacity = planeOpacity;

        if (mode === "cover" && !slammed && tw >= w.slamAt) {
          slammed = true;
          soundEngine.playPageSlam();
        }

        const sweepFrac = (clock * 0.55) % 1;
        sweep.position.set(MathUtils.lerp(-w.cols * 0.7, w.cols * 0.7, sweepFrac), w.rows * 0.12, 3.5);

        for (let i = 0; i < w.n; i++) {
          const x = w.hx[i];
          let y = w.hy[i];
          let z = 0;
          let s = 1;
          const g = w.gold[i];
          let rotated = false;

          if (mode === "cover") {
            const u = clamp01((tw - w.dc[i]) / DUR_COVER);
            if (u <= 0) {
              s = 0;
            } else if (u < 1) {
              const fall = u * u;
              z = w.z0[i] * (1 - fall);
              y += w.yd[i] * (1 - fall);
              s = MathUtils.smoothstep(u, 0, 0.12);
              tmpQ.slerpQuaternions(w.q0[i], ID, 1 - (1 - u) * (1 - u));
              obj.quaternion.copy(tmpQ);
              rotated = true;
            }
          }
          if (!rotated) obj.quaternion.identity();

          if (mode !== "reveal" && !(mode === "cover" && tw - w.dc[i] < DUR_COVER)) {
            // landed: a short thud as it hits the table, then (for gold dice) a travelling bob
            const v = tw - w.dc[i] - DUR_COVER;
            if (v > 0 && v < 1) z += 0.2 * Math.exp(-9 * v) * Math.sin(22 * v);
            if (g >= 0) z += 0.1 + 0.2 * (0.5 + 0.5 * Math.sin(clock * 4.4 - g * 0.9));
          }

          if (mode === "reveal") {
            const u = clamp01((tr - w.dr[i]) / DUR_REVEAL);
            const bob = g >= 0 ? (0.1 + 0.2 * (0.5 + 0.5 * Math.sin(clock * 4.4 - g * 0.9))) * (1 - u) : 0;
            if (u > 0) {
              const e = u * u * u;
              z = e * (g >= 0 ? 6 : 3.5) + bob;
              y += e * (g >= 0 ? 0.4 : 1.0);
              obj.quaternion.setFromAxisAngle(w.axis[i], e * w.spin[i]);
              s = g >= 0 ? (1 + e * 0.8) * (1 - MathUtils.smoothstep(u, 0.82, 1)) : 1 - MathUtils.smoothstep(u, 0.7, 1);
            } else {
              z = bob;
            }
          }

          obj.position.set(x, y, z);
          obj.scale.setScalar(Math.max(s, 0.0001));
          obj.updateMatrix();
          w.mesh.setMatrixAt(i, obj.matrix);
        }
        w.mesh.instanceMatrix.needsUpdate = true;

        if (mode === "cover" && tw >= w.coverTotal + 0.05) pageTransition.coverDone();
        else if (mode === "reveal" && tr >= w.revealTotal) pageTransition.revealDone();
      };

      const stop = () => {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      };

      const fail = () => {
        stop();
        mode = "idle";
        canvas.style.visibility = "hidden";
        pageTransition.setEnabled(false);
      };

      const frame = () => {
        raf = requestAnimationFrame(frame);
        try {
          update(performance.now() / 1000);
          if (mode === "idle") {
            stop();
            return;
          }
          renderer.render(scene, camera);
        } catch {
          fail();
        }
      };

      const run = () => {
        if (!raf) raf = requestAnimationFrame(frame);
      };

      const sync = () => {
        const s = pageTransition.getSnapshot();
        if (s.seq === lastSeq) return;
        lastSeq = s.seq;
        if (s.kind !== "dice") {
          // the spellbook's page storm is running: this layer stays out of the way
          if (mode !== "idle") {
            mode = "idle";
            canvas.style.visibility = "hidden";
            canvas.style.pointerEvents = "none";
            stop();
            disposeWall();
          }
          return;
        }
        canvas.style.pointerEvents = s.phase === "covering" || s.phase === "covered" ? "auto" : "none";
        const now = performance.now() / 1000;
        try {
          if (s.phase === "covering") {
            layout(s.word);
            mode = "cover";
            instantHold = false;
            slammed = false;
            tCoverStart = now;
            canvas.style.visibility = "visible";
            run();
          } else if (s.phase === "covered") {
            if (s.instant || !wall) {
              layout(s.word);
              instantHold = true;
              tCoverStart = now;
              canvas.style.visibility = "visible";
              mode = "hold";
              // painted right now (not on the next frame), so the new screen never shows through for even one frame
              update(now);
              renderer.render(scene, camera);
            }
            mode = "hold";
            run();
          } else if (s.phase === "revealing") {
            mode = "reveal";
            tRevealStart = now;
            soundEngine.playPageWave(0.6);
            canvas.style.visibility = "visible";
            run();
          } else {
            mode = "idle";
            canvas.style.visibility = "hidden";
            stop();
            disposeWall();
          }
        } catch {
          fail();
        }
      };

      const onContextLost = (e: Event) => {
        e.preventDefault();
        fail();
      };
      canvas.addEventListener("webglcontextlost", onContextLost);
      const unsub = pageTransition.subscribe(sync);

      // compile the shaders and upload the atlas once, behind the scenes, so the first slam never hitches
      try {
        layout("ARCANE");
        update(performance.now() / 1000);
        renderer.render(scene, camera);
        disposeWall();
        lastSeq = pageTransition.getSnapshot().seq;
        pageTransition.setEnabled(true);
      } catch {
        fail();
      }

      cleanup = () => {
        unsub();
        canvas.removeEventListener("webglcontextlost", onContextLost);
        stop();
        pageTransition.setEnabled(false);
        disposeWall();
        atlas.dispose();
        material.dispose();
        baseGeo.dispose();
        planeGeo.dispose();
        planeMat.dispose();
        envTex.dispose();
        pmrem.dispose();
        renderer.dispose();
      };
    };

    // the dice use the game's mono face font: wait for it (at most briefly) so the first letters are right
    const fontsReady = document.fonts?.load?.('800 120px "JetBrains Mono"') ?? Promise.resolve();
    const timer = setTimeout(init, 2500);
    void Promise.resolve(fontsReady)
      .catch(() => undefined)
      .then(() => {
        clearTimeout(timer);
        init();
      });

    return () => {
      disposed = true;
      clearTimeout(timer);
      cleanup?.();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 z-[300] h-full w-full"
      style={{ visibility: "hidden", pointerEvents: "none" }}
    />
  );
}
