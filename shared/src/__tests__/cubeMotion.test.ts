import { describe, expect, it } from "vitest";
import { CARD_CATALOG } from "../cards.js";
import {
  CARD_FLAVOR,
  FLAVORS,
  OP_FLAVOR,
  flavorForCard,
  newPose,
  planArrival,
  planExit,
  planFlight,
  runPlan,
  type MotionPlan,
  type Pose,
} from "../cubeMotion.js";

const SIZES = [2, 3, 5, 7, 10];

const finite = (p: Pose) =>
  [p.ox, p.oz, p.y, p.rx, p.ry, p.rz, p.roll, p.rax, p.raz, p.sx, p.sy, p.sz, p.glow].every((v) => Number.isFinite(v));

/** Runs a plan from before its start to after its end and reports the first thing that goes wrong (empty when all is well). */
function check(plan: MotionPlan, label: string): string {
  const pose = newPose();
  let sawDone = false;
  for (let age = -0.2; age <= plan.dur + 0.4; age += 0.04) {
    runPlan(plan, age, pose);
    if (!finite(pose)) return `${label}: not finite at ${age.toFixed(2)}`;
    // a cube is never scaled to nothing or inside out
    if (!(pose.sx > 0 && pose.sy > 0 && pose.sz > 0)) return `${label}: bad scale at ${age.toFixed(2)}`;
    if (sawDone && !pose.done) return `${label}: restarted after finishing`;
    if (pose.done) sawDone = true;
  }
  return sawDone ? "" : `${label}: never finishes`;
}

/** Same, for the test that expects it to be fine. */
function walk(plan: MotionPlan, label: string): { last: Pose } {
  expect(check(plan, label)).toBe("");
  const pose = newPose();
  runPlan(plan, plan.dur + 0.01, pose);
  return { last: pose };
}

describe("flavor tables", () => {
  it("every flavor a card or board trick names exists", () => {
    for (const [id, name] of Object.entries(CARD_FLAVOR)) {
      expect(FLAVORS[name] ?? FLAVORS[OP_FLAVOR[name] ?? ""], `card ${id} -> ${name}`).toBeDefined();
    }
    for (const [op, name] of Object.entries(OP_FLAVOR)) {
      expect(FLAVORS[name], `op ${op} -> ${name}`).toBeDefined();
    }
  });

  it("only real cards have a flavor", () => {
    const ids = new Set(CARD_CATALOG.map((c) => c.id));
    for (const id of Object.keys(CARD_FLAVOR)) expect(ids.has(id), id).toBe(true);
  });

  it("every card that moves cubes has its own flavor, and no two board tricks share one by accident", () => {
    const moves = CARD_CATALOG.filter((c) => {
      const n = Number(c.id);
      if (n < 101) return false;
      if (["CHAOS_BOARD_OP", "CHAOS_NAME_BOARD", "CHAOS_RESIZE", "CHAOS_REWRITE", "CHAOS_SPECIALS"].includes(c.effectKey)) return true;
      const beat = ["LETTER_HOP", "MUSICAL_CHAIRS", "LETTER_MUTATE", "BOARD_TWIRL", "TRAY_FLIPFLOP", "ROW_RUMBA", "CONGA_LINE", "RIFFLE_HOUR", "ROUNDABOUT"];
      return c.effectKey === "CHAOS_STATUS" && beat.includes(String(c.params.status));
    });
    expect(moves.length).toBeGreaterThan(60);
    for (const card of moves) expect(flavorForCard(card), `${card.id} ${card.name}`).toBeDefined();
    // the same trick under two names (Lazy Susan and Tilt-A-Whirl) may share a motion only on purpose: they differ here
    const byOp = new Map<string, Set<string>>();
    for (const card of moves.filter((c) => c.effectKey === "CHAOS_BOARD_OP")) {
      const op = String(card.params.op);
      byOp.set(op, (byOp.get(op) ?? new Set()).add(flavorForCard(card) as string));
    }
    expect(byOp.get("ROTATE_CW")?.size).toBe(2);
    expect(byOp.get("REVERSE")?.size).toBe(2);
    expect(byOp.get("SORT_ALPHA")?.size).toBe(1);
  });

  it("the old AOE relics with a tray effect have a flavor too", () => {
    for (const id of ["081", "085", "091", "093", "094"]) {
      expect(CARD_FLAVOR[id], id).toBeDefined();
    }
  });
});

describe("cube flights", () => {
  const flavors = Object.keys(FLAVORS).filter((k) => FLAVORS[k].kind !== "resize");

  it("every flavor plays out on every tray size, stays finite and ends", () => {
    const problems: string[] = [];
    for (const flavor of flavors) {
      for (const size of SIZES) {
        const total = size * size;
        for (const idx of [0, Math.floor(total / 2), total - 1, size - 1]) {
          for (const from of [idx, (idx + size + 1) % total, total - 1 - idx]) {
            for (const seq of [1, 9]) {
              const plan = planFlight({ flavor, idx, from, size, seq, vowel: idx % 2 === 0 });
              if (!plan) {
                problems.push(`${flavor} gave no plan`);
                continue;
              }
              const bad = check(plan, `${flavor} size ${size} ${from}->${idx}`);
              if (bad) problems.push(bad);
            }
          }
        }
      }
    }
    expect(problems.slice(0, 5)).toEqual([]);
  });

  it("a cube comes to rest exactly where it belongs", () => {
    for (const flavor of flavors) {
      const plan = planFlight({ flavor, idx: 7, from: 17, size: 5, seq: 3, vowel: false }) as MotionPlan;
      const pose = newPose();
      // just before the end (after the delay, inside the landing) the cube is back on its square and upright
      runPlan(plan, plan.dur - 1e-3, pose);
      expect(Math.abs(pose.ox), flavor).toBeLessThan(0.02);
      expect(Math.abs(pose.oz), flavor).toBeLessThan(0.02);
      expect(Math.abs(pose.y), flavor).toBeLessThan(0.02);
      expect(Math.abs(pose.sx - 1), flavor).toBeLessThan(0.03);
      expect(Math.abs(pose.sy - 1), flavor).toBeLessThan(0.03);
      expect(Math.abs(Math.sin(pose.roll / 2)), flavor).toBeLessThan(0.02);
      expect(Math.abs(Math.sin(pose.rx / 2)) + Math.abs(Math.sin(pose.ry / 2)) + Math.abs(Math.sin(pose.rz / 2)), flavor).toBeLessThan(0.03);
    }
  });

  it("a cube that waits its turn stays where it came from", () => {
    // Merry-Go-Round: a cube that is going to slide waits on the square it came from before its stagger is over
    const plan = planFlight({ flavor: "ELEVATOR", idx: 12, from: 7, size: 5, seq: 1, vowel: false }) as MotionPlan;
    expect(plan.delay).toBeGreaterThanOrEqual(0);
    const pose = newPose();
    runPlan(plan, -0.1, pose);
    expect(pose.done).toBe(false);
    // square 7 is one row above square 12: waiting, the cube is still on its old square
    expect(Math.abs(pose.ox)).toBeLessThan(1e-6);
    expect(pose.oz).toBeCloseTo(-1, 5);
    expect(Math.abs(pose.y)).toBeLessThan(1e-6);
  });

  it("a cube that changes letter shows the new one only once the spell has turned it", () => {
    const flavors2 = flavors.filter((f) => {
      const plan = planFlight({ flavor: f, idx: 3, from: 3, size: 5, seq: 1, vowel: false }) as MotionPlan;
      return plan.swapAt >= 0;
    });
    expect(flavors2.length).toBeGreaterThan(8);
    for (const f of flavors2) {
      const plan = planFlight({ flavor: f, idx: 3, from: 3, size: 5, seq: 1, vowel: false }) as MotionPlan;
      const pose = newPose();
      runPlan(plan, 0, pose);
      expect(pose.swapped, f).toBe(false);
      runPlan(plan, plan.dur - 0.01, pose);
      expect(pose.swapped, f).toBe(true);
    }
  });

  it("the same card moves differently on every cast", () => {
    const seen = new Set<string>();
    for (let seq = 1; seq <= 12; seq++) {
      const plan = planFlight({ flavor: "SOUP", idx: 8, from: 13, size: 5, seq, vowel: false }) as MotionPlan;
      const pose = newPose();
      runPlan(plan, plan.dur * 0.4, pose);
      seen.add(`${pose.ox.toFixed(2)}|${pose.y.toFixed(2)}|${pose.roll.toFixed(2)}|${pose.ry.toFixed(2)}`);
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it("different spells move the same cube differently", () => {
    const sig = (flavor: string) => {
      const plan = planFlight({ flavor, idx: 8, from: 16, size: 5, seq: 4, vowel: false }) as MotionPlan;
      const pose = newPose();
      const parts: string[] = [];
      for (const u of [0.2, 0.4, 0.6, 0.8]) {
        runPlan(plan, plan.delay + plan.dur * u, pose);
        parts.push([pose.ox, pose.oz, pose.y, pose.rx, pose.ry, pose.rz, pose.roll, pose.rax, pose.raz].map((v) => v.toFixed(2)).join(","));
      }
      return parts.join("|");
    };
    // the unique motions (every card that has its own look) must not collapse into a few shared ones
    const names = Array.from(new Set(Object.values(CARD_FLAVOR))).filter((f) => FLAVORS[f] && FLAVORS[f].kind !== "resize");
    const sigs = new Map<string, string>();
    for (const f of names) {
      const key = sig(f);
      if (sigs.has(key)) throw new Error(`${f} moves exactly like ${sigs.get(key)}`);
      sigs.set(key, f);
    }
    expect(names.length).toBeGreaterThan(55);
  });

  it("the flip folds the tray in a way a plain scramble does not", () => {
    // the cube on the diagonal does not move in a flip: it still plays a hop, so the whole tray visibly lifts
    const plan = planFlight({ flavor: "FOLD", idx: 6, from: 6, size: 5, seq: 1, vowel: false }) as MotionPlan;
    const pose = newPose();
    let top = 0;
    for (let a = 0; a < plan.dur; a += 0.02) {
      runPlan(plan, a, pose);
      top = Math.max(top, pose.y);
    }
    expect(top).toBeGreaterThan(0.5);
  });
});

describe("resizes", () => {
  const resizeFlavors = Object.keys(FLAVORS).filter((k) => FLAVORS[k].kind === "resize");

  it("every resize flavor brings cubes in and sends cubes out, on every size pair", () => {
    for (const flavor of [...resizeFlavors, undefined]) {
      for (const [from, to] of [[5, 10], [5, 2], [2, 10], [10, 3], [4, 7]]) {
        for (const idx of [0, Math.floor((to * to) / 2), to * to - 1]) {
          for (const fromIndex of [-1, Math.min(idx, from * from - 1)]) {
            const plan = planArrival({ flavor, idx, size: to, seq: 5, fromSize: from, fromIndex });
            const { last } = walk(plan, `arrive ${flavor} ${from}->${to}`);
            expect(last.done).toBe(true);
          }
        }
        for (const idx of [0, Math.floor((from * from) / 2), from * from - 1]) {
          const plan = planExit({ flavor, idx, size: from, seq: 5 });
          expect(plan.delay + plan.dur).toBeLessThan(2.81);
          walk(plan, `exit ${flavor} ${from}->${to}`);
        }
      }
    }
  });

  it("new cubes start out of sight until their turn, and survivors stay visible", () => {
    const fresh = planArrival({ flavor: "SKY_HIGH", idx: 0, size: 10, seq: 1, fromSize: 5, fromIndex: -1 });
    const kept = planArrival({ flavor: "SKY_HIGH", idx: 55, size: 10, seq: 1, fromSize: 5, fromIndex: 12 });
    const pose = newPose();
    runPlan(fresh, -0.05, pose);
    expect(pose.hidden).toBe(true);
    runPlan(kept, -0.05, pose);
    expect(pose.hidden).toBe(false);
  });

  it("the tray size flavors differ from one another", () => {
    const sig = (flavor: string, kind: "in" | "out") => {
      const pose = newPose();
      const plan = kind === "in" ? planArrival({ flavor, idx: 0, size: 10, seq: 1, fromSize: 5, fromIndex: -1 }) : planExit({ flavor, idx: 0, size: 10, seq: 1 });
      const out: string[] = [];
      for (const u of [0.3, 0.6]) {
        runPlan(plan, plan.delay + plan.dur * u, pose);
        out.push([pose.ox, pose.oz, pose.y, pose.sx, pose.ry].map((v) => v.toFixed(2)).join(","));
      }
      return out.join("|");
    };
    expect(sig("SKY_HIGH", "in")).not.toBe(sig("GRAND", "in"));
    expect(sig("POCKET", "out")).not.toBe(sig("SKY_HIGH", "out"));
    expect(sig("SHRINK_RAY", "out")).not.toBe(sig("SLIM", "out"));
  });
});
