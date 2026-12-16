import { useEffect, useRef } from "react";
import {
  AdditiveBlending,
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedMesh,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  PointsMaterial,
  Quaternion,
  RingGeometry,
  SRGBColorSpace,
  Scene,
  Texture,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { grimoireBox } from "../cards/grimoireLayout";
import { soundEngine } from "../../audio/soundEngine";
import { pageTransition, wallTiming } from "./pageTransition";

/**
 * The spellbook's own page transition: "the page storm".
 *
 * A whirlwind of loose parchment leaves and real spell cards spirals in toward the spot where the book lies, a
 * ring of gold runes lights up under it, and the leather cover slams down on exactly that spot (camera shake,
 * shock ring, a burst of gold sparks). The real book is mounted underneath while the cover rests; then the cover
 * fades into it and every leaf bursts away. Closing the book is the short version: the storm gathers, the book is
 * put away, and the leaves scatter over the lobby.
 *
 * Units are screen pixels: the camera is set up so that one world unit at z=0 is one CSS pixel.
 */

const D = 1600; // camera distance
const CARD_IDS = ["007", "026", "036", "049", "062", "078", "091", "098"];
const SIGIL = 512;

const T_DROP = 0.74; // the cover starts to fall
const DROP_DUR = 0.4;
const T_IMPACT = T_DROP + DROP_DUR;
const COVER_TOTAL_OPEN = T_IMPACT + 0.3;
const COVER_TOTAL_CLOSE = 1.0;
const REVEAL_TOTAL = 1.3;
const GOLD = new Color("#ffcf6a");

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

interface Pack {
  n: number;
  mesh: InstancedMesh;
  size: Float32Array;
  // gather (cover) phase
  delay: Float32Array;
  dur: Float32Array;
  r0: Float32Array;
  th0: Float32Array;
  dir: Float32Array;
  z0: Float32Array;
  q0: Quaternion[];
  qEnd: Quaternion[];
  axis: Vector3[];
  tumble: Float32Array;
  // burst (reveal) phase
  bAng: Float32Array;
  bSpeed: Float32Array;
  bLift: Float32Array;
  bDelay: Float32Array;
  bLife: Float32Array;
  bAxis: Vector3[];
  bSpin: Float32Array;
  ox: Float32Array;
  oy: Float32Array;
}

interface Storm {
  withCover: boolean;
  bx: number;
  by: number;
  pw: number;
  ph: number;
  leaves: Pack;
  cards: Pack;
  cover: Mesh | null;
  coverTex: CanvasTexture | null;
  coverTotal: number;
}

type Mode = "idle" | "cover" | "hold" | "reveal";

function loadImg(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), 6000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function radialTexture(stops: Array<[number, string]>): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [o, col] of stops) grad.addColorStop(o, col);
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** A ring of gold runes: outer circles, a tick band, twelve diamonds and an eight-pointed star. */
function sigilTexture(): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = SIGIL;
  const g = c.getContext("2d")!;
  const m = SIGIL / 2;
  g.translate(m, m);
  g.strokeStyle = "rgba(255,214,130,0.95)";
  g.lineCap = "round";
  const circle = (r: number, w: number, a = 1) => {
    g.globalAlpha = a;
    g.lineWidth = w;
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.stroke();
  };
  circle(246, 4);
  circle(232, 1.5, 0.8);
  circle(168, 3);
  circle(150, 1.2, 0.7);
  g.globalAlpha = 0.85;
  g.lineWidth = 2;
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const r1 = i % 6 === 0 ? 198 : 214;
    g.beginPath();
    g.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
    g.lineTo(Math.cos(a) * 230, Math.sin(a) * 230);
    g.stroke();
  }
  g.lineWidth = 2.4;
  for (let i = 0; i < 12; i++) {
    g.save();
    g.rotate((i / 12) * Math.PI * 2);
    g.translate(0, -184);
    g.rotate(Math.PI / 4);
    g.strokeRect(-9, -9, 18, 18);
    g.restore();
  }
  g.globalAlpha = 0.9;
  g.lineWidth = 2.2;
  for (const step of [3]) {
    g.beginPath();
    for (let i = 0; i <= 8; i++) {
      const a = ((i * step) / 8) * Math.PI * 2 - Math.PI / 2;
      const x = Math.cos(a) * 140;
      const y = Math.sin(a) * 140;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }
  circle(58, 2.5, 0.9);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function dotTexture(): CanvasTexture {
  return radialTexture([
    [0, "rgba(255,244,214,1)"],
    [0.35, "rgba(255,214,130,0.9)"],
    [1, "rgba(255,190,80,0)"],
  ]);
}

function buildCardAtlas(imgs: Array<HTMLImageElement | null>): CanvasTexture {
  const CW = 256;
  const CH = 384;
  const c = document.createElement("canvas");
  c.width = CW * 4;
  c.height = CH * 2;
  const g = c.getContext("2d")!;
  const frames = ["#d9a441", "#c9893a", "#cfae5c", "#b9863f", "#d6b25a", "#c79a46", "#d1a24e", "#bf8d3c"];
  imgs.forEach((img, i) => {
    const x = (i % 4) * CW;
    const y = Math.floor(i / 4) * CH;
    g.fillStyle = "#1a0f08";
    rr(g, x + 2, y + 2, CW - 4, CH - 4, 20);
    g.fill();
    g.strokeStyle = frames[i % frames.length];
    g.lineWidth = 8;
    rr(g, x + 5, y + 5, CW - 10, CH - 10, 18);
    g.stroke();
    g.save();
    rr(g, x + 16, y + 16, CW - 32, CW - 32, 8);
    g.clip();
    if (img) g.drawImage(img, x + 16, y + 16, CW - 32, CW - 32);
    else {
      g.fillStyle = "#3a2410";
      g.fillRect(x + 16, y + 16, CW - 32, CW - 32);
    }
    g.restore();
    g.fillStyle = "#e9dcc0";
    rr(g, x + 16, y + CW - 6, CW - 32, CH - CW - 10, 8);
    g.fill();
    g.fillStyle = "rgba(80,52,24,0.55)";
    g.fillRect(x + 30, y + CW + 14, CW - 60, 7);
    g.fillRect(x + 30, y + CW + 32, CW - 90, 5);
    g.fillRect(x + 30, y + CW + 47, CW - 74, 5);
  });
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** The closed cover, drawn from the same leather picture and plaque the real book wears. */
function buildCoverTexture(
  leather: HTMLImageElement | null,
  plate: HTMLImageElement | null,
  pw: number,
  ph: number,
): CanvasTexture {
  const cw = pw + 8;
  const ch = ph + 14;
  const W = 800;
  const H = Math.round((W * ch) / cw);
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  g.fillStyle = "#4a2316";
  g.fillRect(0, 0, W, H);
  if (leather) {
    if (ph / pw > 1.12) g.drawImage(leather, 0, 0, W, H);
    else {
      // "left center / cover"
      const k = Math.max(W / leather.width, H / leather.height);
      g.drawImage(leather, 0, (H - leather.height * k) / 2, leather.width * k, leather.height * k);
    }
  }
  const gx = g.createLinearGradient(0, 0, W * 0.07, 0);
  gx.addColorStop(0, "rgba(0,0,0,0.45)");
  gx.addColorStop(0.6, "rgba(0,0,0,0.1)");
  gx.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = gx;
  g.fillRect(0, 0, W * 0.07, H);

  const s = W / cw;
  const plW = cw * 0.42 * s;
  const plH = plW * 0.43;
  const plX = (W - plW) / 2;
  const plY = H * 0.407 - plH / 2;
  if (plate) g.drawImage(plate, plX, plY, plW, plH);
  else {
    g.fillStyle = "#b99a55";
    rr(g, plX, plY, plW, plH, 8);
    g.fill();
  }
  const ls = g as CanvasRenderingContext2D & { letterSpacing?: string };
  g.textAlign = "center";
  g.textBaseline = "middle";
  const font = (px: number, wt = 800) => `${wt} ${px}px Cinzel, Georgia, serif`;
  const text = (t: string, x: number, y: number, px: number, color: string, spacing: number, wt = 800) => {
    g.font = font(px, wt);
    if ("letterSpacing" in ls) ls.letterSpacing = `${spacing}px`;
    g.fillStyle = color;
    g.fillText(t, x + spacing / 2, y);
  };
  text("ARCANE", W / 2, plY + plH * 0.27, W * 0.034, "#2a1b12", W * 0.007);
  text("GRIMOIRE", W / 2, plY + plH * 0.54, W * 0.045, "#2a1b12", W * 0.006);
  text("100 DUEL CARDS", W / 2, plY + plH * 0.82, W * 0.017, "#2a1b12", W * 0.005, 700);
  text("MADE BY", W / 2, H * 0.842, W * 0.0165, "rgba(233,200,117,0.82)", W * 0.0105, 700);
  text("NICART JAY DAVID", W / 2, H * 0.874, W * 0.03, "#e9c875", W * 0.0055);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function GrimoireStormLayer() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let disposed = false;
    let cleanup: (() => void) | null = null;

    const init = async () => {
      let renderer: WebGLRenderer;
      try {
        renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
      } catch {
        return; // no WebGL: the book simply opens
      }
      renderer.setClearColor(0x000000, 0);

      const fontsReady = document.fonts?.load?.('800 40px "Cinzel"') ?? Promise.resolve();
      const [paperImg, leatherImg, plateImg, cardImgs] = await Promise.all([
        loadImg("/ui/book-paper.webp"),
        loadImg("/ui/book-cover.webp"),
        loadImg("/ui/modal-plate.webp"),
        Promise.all(CARD_IDS.map((id) => loadImg(`/cards/${id}.webp`))),
        Promise.resolve(fontsReady).catch(() => undefined),
      ]);
      if (disposed) {
        renderer.dispose();
        return;
      }

      const scene = new Scene();
      const camera = new PerspectiveCamera(30, 1, 10, 6000);
      camera.position.set(0, 0, D);
      scene.add(new AmbientLight(0xfff0dc, 2.0));
      const key = new DirectionalLight(0xffe4b8, 2.2);
      key.position.set(-600, 800, 900);
      scene.add(key);

      // --- shared textures and materials ---
      const paperTex = paperImg ? new Texture(paperImg) : null;
      if (paperTex) {
        paperTex.colorSpace = SRGBColorSpace;
        paperTex.anisotropy = 4;
        paperTex.needsUpdate = true;
      }
      const cardAtlas = buildCardAtlas(cardImgs);
      const sigilTex = sigilTexture();
      const dotTex = dotTexture();
      const backdropTex = radialTexture([
        [0, "rgba(74,44,18,1)"],
        [0.55, "rgba(30,17,8,1)"],
        [1, "rgba(9,5,3,1)"],
      ]);
      const flashTex = radialTexture([
        [0, "rgba(255,246,222,1)"],
        [0.3, "rgba(255,210,128,0.7)"],
        [1, "rgba(255,180,70,0)"],
      ]);

      const uTime = { value: 0 };
      const leafMat = new MeshLambertMaterial({ map: paperTex, color: 0xffffff, side: DoubleSide });
      leafMat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = uTime;
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nuniform float uTime;\nattribute float aPhase;")
          .replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>
  float flutter = sin(position.x * 5.6 + uTime * 8.0 + aPhase) * 0.085 + position.x * position.x * 0.2;
  transformed.z += flutter;`,
          );
      };
      leafMat.customProgramCacheKey = () => "awf-storm-leaf";

      const cardMat = new MeshBasicMaterial({ map: cardAtlas, side: DoubleSide });
      cardMat.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nattribute vec2 aCell;")
          .replace(
            "#include <uv_vertex>",
            `#include <uv_vertex>
#ifdef USE_MAP
  vMapUv = aCell + vMapUv * vec2(0.25, 0.5);
#endif`,
          );
      };
      cardMat.customProgramCacheKey = () => "awf-storm-card";

      const backdropMat = new MeshBasicMaterial({ map: backdropTex, transparent: true, opacity: 0, depthWrite: false });
      const flashMat = new MeshBasicMaterial({
        map: flashTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: AdditiveBlending,
        toneMapped: false,
      });
      const sigilMat = new MeshBasicMaterial({
        map: sigilTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: AdditiveBlending,
        toneMapped: false,
      });
      const ringMat = new MeshBasicMaterial({
        color: 0xffe6a8,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: DoubleSide,
        blending: AdditiveBlending,
        toneMapped: false,
      });
      const SPARKS = 140;
      const sparkGeo = new BufferGeometry();
      const sparkPos = new Float32Array(SPARKS * 3);
      sparkGeo.setAttribute("position", new BufferAttribute(sparkPos, 3));
      const sparkMat = new PointsMaterial({
        map: dotTex,
        color: 0xffffff,
        size: 9,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: AdditiveBlending,
        toneMapped: false,
      });
      const sparks = new Points(sparkGeo, sparkMat);
      sparks.frustumCulled = false;
      sparks.visible = false;
      const sparkVel = Array.from({ length: SPARKS }, () => ({
        a: Math.random() * Math.PI * 2,
        s: rnd(160, 760),
        z: rnd(-40, 220),
        ox: rnd(-0.5, 0.5),
        oy: rnd(-0.5, 0.5),
      }));

      const unitPlane = new PlaneGeometry(1, 1);
      const leafGeo = new PlaneGeometry(1, 1.35, 8, 1);
      const cardGeo = new PlaneGeometry(1, 1.5);
      const ringGeo = new RingGeometry(0.985, 1, 128);
      const backdrop = new Mesh(unitPlane, backdropMat);
      backdrop.position.z = -30;
      backdrop.renderOrder = 0;
      const flash = new Mesh(unitPlane, flashMat);
      flash.position.z = 60;
      flash.renderOrder = 9;
      const sigil = new Mesh(unitPlane, sigilMat);
      sigil.position.z = -10;
      sigil.renderOrder = 1;
      const ring = new Mesh(ringGeo, ringMat);
      ring.position.z = 30;
      ring.renderOrder = 8;
      sparks.renderOrder = 10;
      scene.add(backdrop, flash, sigil, ring, sparks);

      let storm: Storm | null = null;
      let mode: Mode = "idle";
      let raf = 0;
      let lastSeq = -1;
      let tCover = 0;
      let tReveal = 0;
      let slammed = false;
      let burstSounded = false;

      const makePack = (kind: "leaf" | "card", n: number, W: number, H: number, bx: number, by: number, pw: number, ph: number): Pack => {
        const geo = (kind === "leaf" ? leafGeo : cardGeo).clone();
        const aPhase = new InstancedBufferAttribute(new Float32Array(n), 1);
        const aCell = new InstancedBufferAttribute(new Float32Array(n * 2), 2);
        if (kind === "leaf") geo.setAttribute("aPhase", aPhase);
        else geo.setAttribute("aCell", aCell);
        const mesh = new InstancedMesh(geo, kind === "leaf" ? leafMat : cardMat, n);
        mesh.frustumCulled = false;
        mesh.renderOrder = kind === "leaf" ? 4 : 5;
        const p: Pack = {
          n,
          mesh,
          size: new Float32Array(n),
          delay: new Float32Array(n),
          dur: new Float32Array(n),
          r0: new Float32Array(n),
          th0: new Float32Array(n),
          dir: new Float32Array(n),
          z0: new Float32Array(n),
          q0: [],
          qEnd: [],
          axis: [],
          tumble: new Float32Array(n),
          bAng: new Float32Array(n),
          bSpeed: new Float32Array(n),
          bLift: new Float32Array(n),
          bDelay: new Float32Array(n),
          bLife: new Float32Array(n),
          bAxis: [],
          bSpin: new Float32Array(n),
          ox: new Float32Array(n),
          oy: new Float32Array(n),
        };
        const base = MathUtils.clamp(Math.min(W, H) * (kind === "leaf" ? 0.12 : 0.14), kind === "leaf" ? 46 : 54, kind === "leaf" ? 120 : 132);
        const reach = Math.hypot(W, H) * 0.62;
        const col = new Color();
        for (let i = 0; i < n; i++) {
          p.size[i] = base * (kind === "leaf" ? rnd(0.65, 1.3) : rnd(0.85, 1.15));
          p.delay[i] = rnd(0, 0.5);
          p.dur[i] = rnd(0.62, 0.86);
          p.r0[i] = reach * rnd(0.55, 1.15);
          p.th0[i] = Math.random() * Math.PI * 2;
          p.dir[i] = Math.random() < 0.85 ? 1 : -1;
          p.z0[i] = rnd(-120, 520);
          p.q0.push(new Quaternion().setFromAxisAngle(new Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-0.4, 1)).normalize(), rnd(0.8, 3.1)));
          p.qEnd.push(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), rnd(-0.9, 0.9)));
          p.axis.push(new Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-0.3, 0.6)).normalize());
          p.tumble[i] = rnd(2.5, 7) * (Math.random() < 0.5 ? -1 : 1);
          p.bAng[i] = Math.random() * Math.PI * 2;
          p.bSpeed[i] = rnd(380, 1500) * (Math.min(W, H) / 800 + 0.4);
          p.bLift[i] = rnd(120, 640);
          p.bDelay[i] = rnd(0, 0.16);
          p.bLife[i] = rnd(0.85, 1.15);
          p.bAxis.push(new Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-0.6, 1)).normalize());
          p.bSpin[i] = rnd(2.5, 9) * (Math.random() < 0.5 ? -1 : 1);
          p.ox[i] = rnd(-0.42, 0.42) * pw;
          p.oy[i] = rnd(-0.42, 0.42) * ph;
          aPhase.setX(i, Math.random() * 6.28);
          if (kind === "leaf") {
            const tint = rnd(0.8, 1);
            col.setRGB(tint, tint * 0.97, tint * 0.9);
            mesh.setColorAt(i, col);
          } else {
            const ci = i % CARD_IDS.length;
            aCell.setXY(i, (ci % 4) / 4, 1 - (Math.floor(ci / 4) + 1) / 2);
            col.setRGB(1, 1, 1);
            mesh.setColorAt(i, col);
          }
        }
        aPhase.needsUpdate = true;
        aCell.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        // (bx, by) is where the pack gathers; stored on the mesh so update() needs no extra argument
        mesh.userData = { bx, by };
        return p;
      };

      const disposeStorm = () => {
        if (!storm) return;
        for (const pack of [storm.leaves, storm.cards]) {
          scene.remove(pack.mesh);
          pack.mesh.geometry.dispose();
          pack.mesh.dispose();
        }
        if (storm.cover) {
          scene.remove(storm.cover);
          storm.cover.geometry.dispose();
          const mats = storm.cover.material as MeshLambertMaterial[];
          mats.forEach((m) => m.dispose());
        }
        storm.coverTex?.dispose();
        storm = null;
      };

      const layout = (variant: "OPEN" | "CLOSE") => {
        disposeStorm();
        const W = window.innerWidth;
        const H = window.innerHeight;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(W, H, false);
        camera.aspect = W / H;
        camera.fov = MathUtils.radToDeg(2 * Math.atan(H / 2 / D));
        camera.updateProjectionMatrix();
        camera.position.set(0, 0, D);

        const withCover = variant === "OPEN";
        const box = grimoireBox(W, H);
        const bx = withCover ? box.cx - W / 2 : 0;
        const by = withCover ? H / 2 - box.cy : 0;
        const small = W < 700;

        const leaves = makePack("leaf", small ? 96 : 150, W, H, bx, by, box.pw, box.ph);
        const cards = makePack("card", small ? 9 : 15, W, H, bx, by, box.pw, box.ph);
        scene.add(leaves.mesh, cards.mesh);

        let cover: Mesh | null = null;
        let coverTex: CanvasTexture | null = null;
        if (withCover) {
          coverTex = buildCoverTexture(leatherImg, plateImg, box.pw, box.ph);
          const depth = MathUtils.clamp(box.pw * 0.034, 8, 18);
          const geo = new RoundedBoxGeometry(box.pw + 8, box.ph + 14, depth, 3, 3);
          const side = () => new MeshLambertMaterial({ color: 0x2f180c, transparent: true });
          const mats = [
            side(),
            side(),
            side(),
            side(),
            new MeshLambertMaterial({ map: coverTex, color: 0xffffff, transparent: true }),
            new MeshLambertMaterial({ color: 0x3a2012, transparent: true }),
          ];
          cover = new Mesh(geo, mats);
          cover.visible = false;
          cover.renderOrder = 6;
          scene.add(cover);
        }

        backdrop.scale.set(W * 1.7, H * 1.7, 1);
        flash.scale.set(Math.max(W, H) * 1.6, Math.max(W, H) * 1.6, 1);
        flash.position.set(bx, by, 60);
        const sg = Math.max(box.pw, box.ph) * 2.0;
        sigil.scale.set(sg, sg, 1);
        sigil.position.set(bx, by, -10);
        ring.position.set(bx, by, 30);

        storm = {
          withCover,
          bx,
          by,
          pw: box.pw,
          ph: box.ph,
          leaves,
          cards,
          cover,
          coverTex,
          coverTotal: withCover ? COVER_TOTAL_OPEN : COVER_TOTAL_CLOSE,
        };
      };

      const obj = new Object3D();
      const qa = new Quaternion();
      const qb = new Quaternion();
      const ID = new Quaternion();

      const updatePack = (pack: Pack, tw: number, tr: number) => {
        const { bx, by } = pack.mesh.userData as { bx: number; by: number };
        for (let i = 0; i < pack.n; i++) {
          let s = 0;
          let x = bx;
          let y = by;
          let z = 0;
          obj.quaternion.copy(ID);

          if (mode === "cover") {
            const u = clamp01((tw - pack.delay[i]) / pack.dur[i]);
            if (u > 0 && u < 1) {
              const k = 1 - u;
              const r = pack.r0[i] * Math.pow(k, 1.6);
              const th = pack.th0[i] + pack.dir[i] * u * Math.PI * 2.6;
              x = bx + Math.cos(th) * r;
              y = by + Math.sin(th) * r * 0.78;
              z = pack.z0[i] * k * k + 26 * Math.sin(Math.PI * u);
              qa.slerpQuaternions(pack.q0[i], pack.qEnd[i], 1 - k * k);
              qb.setFromAxisAngle(pack.axis[i], pack.tumble[i] * k);
              obj.quaternion.copy(qb).multiply(qa);
              s = pack.size[i] * MathUtils.smoothstep(u, 0, 0.1) * (1 - MathUtils.smoothstep(u, 0.84, 1));
            }
          } else if (mode === "reveal") {
            const t = tr - pack.bDelay[i];
            const life = pack.bLife[i];
            if (t > 0 && t < life) {
              const u = t / life;
              const travel = (1 - Math.exp(-3.1 * t)) / 3.1;
              x = bx + pack.ox[i] + Math.cos(pack.bAng[i]) * pack.bSpeed[i] * travel;
              y = by + pack.oy[i] + Math.sin(pack.bAng[i]) * pack.bSpeed[i] * travel * 0.8;
              z = pack.bLift[i] * (1 - Math.exp(-2.6 * t)) + 60 * Math.sin(Math.PI * u);
              qb.setFromAxisAngle(pack.bAxis[i], pack.bSpin[i] * t);
              obj.quaternion.copy(qb).multiply(pack.q0[i]);
              s = pack.size[i] * MathUtils.smoothstep(u, 0, 0.06) * (1 - MathUtils.smoothstep(u, 0.62, 1));
            }
          }

          obj.position.set(x, y, z);
          obj.scale.setScalar(Math.max(s, 0.0001));
          obj.updateMatrix();
          pack.mesh.setMatrixAt(i, obj.matrix);
        }
        pack.mesh.instanceMatrix.needsUpdate = true;
      };

      const update = (nowS: number) => {
        const st = storm;
        if (!st) return;
        const scale = wallTiming.scale || 1;
        const tw = (nowS - tCover) / scale;
        const tr = (nowS - tReveal) / scale;
        const clock = nowS / scale;
        uTime.value = clock;

        // backdrop: the room darkens as the storm gathers and lifts as it bursts
        let back = 1;
        if (mode === "cover") back = MathUtils.smoothstep(tw, 0.04, st.withCover ? 0.78 : 0.6);
        else if (mode === "reveal") back = 1 - MathUtils.smoothstep(tr, 0.1, 0.62);
        backdropMat.opacity = back;
        backdrop.position.set(0, 0, -30);

        let shake = 0;
        let sigilA = 0;
        let ringA = 0;
        let ringS = 0;
        let flashA = 0;
        let sparkT = -1;

        const cov = st.cover;
        if (cov) {
          const mats = cov.material as MeshLambertMaterial[];
          const depth = (cov.geometry as RoundedBoxGeometry).parameters.depth;
          let z = -depth / 2;
          let rx = 0;
          let ry = 0;
          let rz = 0.014; // the real book lies at -0.8 degrees
          let alpha = 0;
          if (mode === "cover") {
            const u = clamp01((tw - T_DROP) / DROP_DUR);
            if (tw >= T_DROP) {
              const fall = u * u;
              z += 760 * (1 - fall);
              rx = 0.6 * (1 - fall);
              ry = -0.42 * (1 - fall);
              rz += 0.55 * (1 - fall);
              alpha = MathUtils.smoothstep(u, 0, 0.3);
              const v = tw - T_IMPACT;
              if (v > 0) {
                z += 22 * Math.exp(-8 * v) * Math.abs(Math.sin(15 * v));
                shake = 9 * Math.exp(-9 * v);
                flashA = Math.exp(-6.5 * v) * 0.95;
                ringA = Math.max(0, 1 - v / 0.7) * 0.7;
                ringS = 0.55 + 1.9 * (1 - Math.exp(-5 * v));
                sparkT = v;
              }
            }
            sigilA = MathUtils.smoothstep(tw, 0.12, 0.62) * (1 - MathUtils.smoothstep(tw, T_IMPACT - 0.08, T_IMPACT + 0.12));
          } else if (mode === "hold") {
            alpha = 1;
            sigilA = 0.12 + 0.06 * Math.sin(clock * 3);
          } else if (mode === "reveal") {
            alpha = 1 - MathUtils.smoothstep(tr, 0.3, 0.64);
            flashA = 0.6 * (1 - MathUtils.smoothstep(tr, 0, 0.4));
            sparkT = tr;
            ringA = Math.max(0, 1 - tr / 0.6) * 0.8;
            ringS = 0.5 + 2.4 * (1 - Math.exp(-4 * tr));
          }
          cov.visible = alpha > 0.003;
          cov.position.set(st.bx, st.by, z);
          cov.rotation.set(rx, ry, rz);
          for (const m of mats) m.opacity = alpha;
        } else if (mode === "cover") {
          sigilA = MathUtils.smoothstep(tw, 0.1, 0.5) * (1 - MathUtils.smoothstep(tw, 0.7, 1));
        } else if (mode === "reveal") {
          flashA = 0.35 * (1 - MathUtils.smoothstep(tr, 0, 0.3));
          sparkT = tr;
          ringA = Math.max(0, 1 - tr / 0.5) * 0.6;
          ringS = 0.4 + 1.6 * (1 - Math.exp(-4 * tr));
        }

        sigil.rotation.z = clock * 0.55;
        sigilMat.opacity = sigilA;
        flashMat.opacity = Math.min(1, flashA);
        const rs = Math.max(st.pw, st.ph) * ringS;
        ring.scale.set(rs, rs, 1);
        ringMat.opacity = ringA;
        ring.visible = ringA > 0.01;

        if (sparkT > 0 && sparkT < 1.1) {
          const decay = (1 - Math.exp(-3.6 * sparkT)) / 3.6;
          for (let i = 0; i < SPARKS; i++) {
            const sv = sparkVel[i];
            sparkPos[i * 3] = st.bx + sv.ox * st.pw * 0.9 + Math.cos(sv.a) * sv.s * decay;
            sparkPos[i * 3 + 1] = st.by + sv.oy * st.ph * 0.9 + Math.sin(sv.a) * sv.s * decay * 0.85 - 140 * sparkT * sparkT;
            sparkPos[i * 3 + 2] = 40 + sv.z * decay;
          }
          sparkGeo.attributes.position.needsUpdate = true;
          sparkMat.opacity = Math.max(0, 1 - sparkT / 1.1);
          sparks.visible = true;
        } else {
          sparks.visible = false;
        }

        camera.position.set(Math.sin(clock * 83) * shake, Math.cos(clock * 71) * shake, D);

        if (mode === "cover" && st.withCover && !slammed && tw >= T_IMPACT) {
          slammed = true;
          soundEngine.playBookSlam();
        }
        if (mode === "reveal" && !burstSounded) {
          burstSounded = true;
          soundEngine.playBookBurst();
        }

        updatePack(st.leaves, tw, tr);
        updatePack(st.cards, tw, tr);

        if (mode === "cover" && tw >= st.coverTotal) pageTransition.coverDone();
        else if (mode === "reveal" && tr >= REVEAL_TOTAL) pageTransition.revealDone();
      };

      const stop = () => {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      };
      const fail = () => {
        stop();
        mode = "idle";
        canvas.style.visibility = "hidden";
        canvas.style.pointerEvents = "none";
        pageTransition.setEnabled(false, "grimoire");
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

      const hide = () => {
        mode = "idle";
        canvas.style.visibility = "hidden";
        canvas.style.pointerEvents = "none";
        stop();
        disposeStorm();
      };

      const sync = () => {
        const s = pageTransition.getSnapshot();
        if (s.seq === lastSeq) return;
        lastSeq = s.seq;
        if (s.kind !== "grimoire") {
          if (mode !== "idle") hide();
          return;
        }
        canvas.style.pointerEvents = s.phase === "covering" || s.phase === "covered" ? "auto" : "none";
        const now = performance.now() / 1000;
        try {
          if (s.phase === "covering") {
            layout(s.word === "CLOSE" ? "CLOSE" : "OPEN");
            mode = "cover";
            slammed = false;
            burstSounded = false;
            tCover = now;
            canvas.style.visibility = "visible";
            soundEngine.playBookStorm();
            run();
          } else if (s.phase === "covered") {
            if (!storm) layout(s.word === "CLOSE" ? "CLOSE" : "OPEN");
            mode = "hold";
            canvas.style.visibility = "visible";
            update(now);
            renderer.render(scene, camera);
            run();
          } else if (s.phase === "revealing") {
            mode = "reveal";
            tReveal = now;
            burstSounded = false;
            canvas.style.visibility = "visible";
            run();
          } else {
            hide();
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

      // compile every shader and upload every texture once, behind the scenes, so the first storm never hitches
      try {
        layout("OPEN");
        mode = "cover";
        tCover = performance.now() / 1000 - 1.0;
        const cv = storm as Storm | null;
        if (cv?.cover) cv.cover.visible = true;
        update(performance.now() / 1000);
        sparks.visible = true;
        renderer.render(scene, camera);
        mode = "idle";
        disposeStorm();
        canvas.style.visibility = "hidden";
        lastSeq = pageTransition.getSnapshot().seq;
        pageTransition.setEnabled(true, "grimoire");
      } catch {
        fail();
      }

      cleanup = () => {
        unsub();
        canvas.removeEventListener("webglcontextlost", onContextLost);
        stop();
        pageTransition.setEnabled(false, "grimoire");
        disposeStorm();
        for (const t of [paperTex, cardAtlas, sigilTex, dotTex, backdropTex, flashTex]) t?.dispose();
        for (const m of [leafMat, cardMat, backdropMat, flashMat, sigilMat, ringMat, sparkMat]) m.dispose();
        for (const g of [unitPlane, leafGeo, cardGeo, ringGeo, sparkGeo]) g.dispose();
        renderer.dispose();
      };
    };

    void init();
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 z-[310] h-full w-full"
      style={{ visibility: "hidden", pointerEvents: "none" }}
    />
  );
}
