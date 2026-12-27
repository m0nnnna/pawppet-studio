import { expect, test } from "vitest";
import { createLife, MOMENTS } from "../../src/model/life.ts";
import { neutral, PARAM_IDS, PARAMS, type Pose } from "../../src/model/params.ts";

/** The same dice every time, so that a failure can be repeated. */
const dice = (seed = 7) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const FPS = 60;
function play(seconds: number, { tracked = (_t: number): boolean => false, desk = true, seed = 7, base = {} as Partial<Pose> } = {}) {
  const life = createLife(dice(seed)), poses: Pose[] = [], moments: (string | null)[] = [];
  for (let i = 0; i < seconds * FPS; i++) {
    poses.push(life.step({ ...neutral(), ...base }, 1 / FPS, tracked(i / FPS), desk ? "left" : undefined));
    moments.push(life.moment());
  }
  return { poses, moments };
}
const of = (poses: Pose[], id: keyof Pose) => poses.map((p) => p[id]);
const spread = (v: number[]) => Math.max(...v) - Math.min(...v);

test("without a face the head, eyes, brows, mouth and ears all move", () => {
  const { poses } = play(120);
  for (const [id, least] of [["ParamAngleX", 5], ["ParamAngleY", 5], ["ParamAngleZ", 5], ["ParamEyeBallX", 0.8], ["ParamEyeBallY", 0.3], ["ParamBrowLY", 0.2], ["ParamMouthForm", 0.4], ["ParamEarL", 0.5]] as const)
    expect(spread(of(poses, id)), id).toBeGreaterThan(least);
});

test("it is never still for a whole second", () => {
  const { poses } = play(60);
  for (let i = FPS; i < poses.length; i += FPS) expect(spread(of(poses.slice(i - FPS, i), "ParamAngleX")) + spread(of(poses.slice(i - FPS, i), "ParamAngleZ"))).toBeGreaterThan(0.05);
});

test("nothing leaves its range or jumps, whatever the dice say", () => {
  for (const seed of [1, 2, 3, 4]) {
    const { poses } = play(120, { seed });
    for (const id of PARAM_IDS) {
      const all = of(poses, id), range = PARAMS[id].max - PARAMS[id].min;
      expect(Math.max(...all), id).toBeLessThanOrEqual(PARAMS[id].max);
      expect(Math.min(...all), id).toBeGreaterThanOrEqual(PARAMS[id].min);
      let most = 0;
      for (let i = 1; i < all.length; i++) most = Math.max(most, Math.abs(all[i] - all[i - 1]));
      expect(most / range, id).toBeLessThan(0.14);
    }
  }
});

test("every moment comes by, never the same one twice in a row, with quiet in between", () => {
  const { moments } = play(600), order = moments.filter((m, i) => m && m !== moments[i - 1]);
  expect(new Set(order)).toEqual(new Set(MOMENTS));
  for (let i = 1; i < order.length; i++) expect(order[i]).not.toBe(order[i - 1]);
  expect(moments.filter((m) => m === null).length).toBeGreaterThan(moments.length * 0.4);
});

test("a followed face takes over head, eyes and mouth, smoothly, and typing goes on", () => {
  const { poses } = play(40, { tracked: (t) => t > 20, base: { ParamAngleX: 12 } }), after = poses.slice(22 * FPS);
  expect(after.every((p) => p.ParamAngleX === 12 && p.ParamEyeBallX === 0 && p.ParamMouthForm === 0 && p.ParamEyeLOpen === 1)).toBe(true);
  expect(spread(of(after, "ParamArmLA"))).toBeGreaterThan(2);
  const x = of(poses, "ParamAngleX");
  for (let i = 1; i < x.length; i++) expect(Math.abs(x[i] - x[i - 1])).toBeLessThan(2.5);
});

test("while typing the shoulders shift slowly, each by itself, and never twitch", () => {
  for (const seed of [1, 2, 3, 7]) {
    const { poses, moments } = play(180, { seed });
    for (const id of ["ParamArmLA", "ParamArmRA"] as const) {
      const v = of(poses, id), speed = v.map((x, i) => (i ? (x - v[i - 1]) * FPS : 0));
      expect(Math.max(...speed.filter((_, i) => moments[i] === null).map(Math.abs)), "calm").toBeLessThan(4);
      expect(Math.max(...speed.map(Math.abs)), "in a moment").toBeLessThan(15);
      // Up and down again within half a second is what looks like a twitch.
      for (let i = 0; i + 30 < v.length; i += 5) expect(Math.min(v[i + 15] - v[i], v[i + 15] - v[i + 30])).toBeLessThan(0.6);
    }
    expect(poses.some((p) => Math.abs(p.ParamArmLA - p.ParamArmRA) > 1)).toBe(true);
  }
});

test("eyes read a screen in small steps, and only look up from it now and then", () => {
  const { poses, moments } = play(120), calm = poses.filter((_, i) => moments[i] === null);
  expect(spread(of(calm, "ParamEyeBallX"))).toBeGreaterThan(0.8);
  // Eyes hold still on a word most of the time, and then jump to the next.
  const x = of(poses, "ParamEyeBallX"), still = x.filter((v, i) => i && Math.abs(v - x[i - 1]) < 0.004).length;
  expect(still / x.length).toBeGreaterThan(0.4);
});

test("without a screen nobody types", () => {
  const { poses } = play(120, { desk: false });
  expect(of(poses, "ParamAngleX").some((v) => Math.abs(v) > 1)).toBe(true);
  // A stretch and a sigh still raise both shoulders together.
  let apart = 0;
  const left = of(poses, "ParamArmLA"), right = of(poses, "ParamArmRA");
  left.forEach((v, i) => { if (Math.abs(v - right[i]) > 0.01) apart++; });
  expect(apart).toBe(0);
});

test("while an expression is on, nothing else plays on the face, and the rest goes on", () => {
  const life = createLife(dice(3)), seen = new Set<string | null>(), poses: Pose[] = [];
  for (let i = 0; i < 300 * FPS; i++) {
    const on = i > 30 * FPS, p = life.step(neutral(), 1 / FPS, false, "left", on);
    if (i > 31 * FPS) { poses.push(p); seen.add(life.moment()); }
  }
  expect([...seen].sort()).toEqual(["double blink", "glance", "tilt", null].sort());
  expect(poses.every((p) => p.ParamMouthForm === 0 && p.ParamMouthOpenY === 0)).toBe(true);
  expect(spread(of(poses, "ParamAngleX"))).toBeGreaterThan(5);
  expect(spread(of(poses, "ParamArmLA"))).toBeGreaterThan(2);
});

test("an expression that comes in the middle of a moment ends it without a jump", () => {
  const life = createLife(dice(11));
  let last: Pose | null = null, on = false;
  for (let i = 0; i < 200 * FPS; i++) {
    on = life.moment() === "stretch" ? true : i % (20 * FPS) === 0 ? false : on;
    const p = life.step(neutral(), 1 / FPS, false, "left", on);
    if (last) for (const id of ["ParamEyeLOpen", "ParamMouthOpenY", "ParamAngleY"] as const) expect(Math.abs(p[id] - last[id]) / (PARAMS[id].max - PARAMS[id].min), id).toBeLessThan(0.14);
    last = p;
  }
});
