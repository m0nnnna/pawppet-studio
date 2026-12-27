import { expect, test } from "vitest";
import { neutral, PARAM_IDS, PARAMS, type Pose } from "../../src/model/params.ts";
import { createStanding } from "../../src/model/standing.ts";

const dice = (seed = 7) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const FPS = 60;
type How = { tracked?: boolean; quiet?: boolean; arms?: boolean; expression?: boolean };
function play(seconds: number, how: (t: number) => How = () => ({}), seed = 7) {
  const standing = createStanding(dice(seed)), poses: Pose[] = [];
  for (let i = 0; i < seconds * FPS; i++) {
    const t = i / FPS;
    poses.push(standing.step({ ...neutral(), ParamBreath: 0.5 - 0.5 * Math.cos((t / 4) * 2 * Math.PI) }, 1 / FPS, how(t)));
  }
  return poses;
}
const of = (poses: Pose[], id: keyof Pose) => poses.map((p) => p[id]);
const spread = (v: number[]) => Math.max(...v) - Math.min(...v);
const speeds = (v: number[]) => v.slice(1).map((x, i) => Math.abs(x - v[i]) * FPS);

test("the weight goes well over to both sides", () => {
  for (const seed of [1, 2, 3]) {
    const z = of(play(60, undefined, seed), "ParamBodyAngleZ");
    expect(Math.max(...z)).toBeGreaterThan(2.5);
    expect(Math.min(...z)).toBeLessThan(-2.5);
  }
});

test("it rests on a side most of the time and then moves, instead of rocking evenly", () => {
  const v = speeds(of(play(120), "ParamBodyAngleZ")), resting = v.filter((s) => s < 0.4).length / v.length;
  expect(resting).toBeGreaterThan(0.45);
  expect(resting).toBeLessThan(0.9);
  expect(Math.max(...v)).toBeGreaterThan(4);
});

test("the hips lead, the chest follows, and the head tilts the other way after them", () => {
  const poses = play(120), hips = of(poses, "ParamBodyAngleZ"), chest = of(poses, "ParamBodyAngleX"), head = of(poses, "ParamAngleZ");
  const together = (a: number[], b: number[], late: number) => a.reduce((sum, v, i) => sum + (i + late < b.length ? v * b[i + late] : 0), 0);
  const lag = (b: number[], sign: number) => { let best = 0, most = -Infinity; for (let k = -30; k <= 60; k++) { const s = sign * (k >= 0 ? together(hips, b, k) : together(b, hips, -k)); if (s > most) [most, best] = [s, k]; } return best; };
  expect(lag(chest, 1)).toBeGreaterThan(2);
  expect(lag(head, -1)).toBeGreaterThan(lag(chest, 1));
});

test("nothing leaves its range, jumps or twitches, whatever the dice say", () => {
  for (const seed of [1, 2, 3, 4]) for (const arms of [false, true]) {
    const poses = play(120, () => ({ arms }), seed);
    for (const id of PARAM_IDS) {
      const all = of(poses, id);
      expect(Math.max(...all), id).toBeLessThanOrEqual(PARAMS[id].max);
      expect(Math.min(...all), id).toBeGreaterThanOrEqual(PARAMS[id].min);
      expect(Math.max(...speeds(all)) / FPS / (PARAMS[id].max - PARAMS[id].min), id).toBeLessThan(0.08);
    }
    for (const id of ["ParamArmLA", "ParamArmRA"] as const) expect(Math.max(...speeds(of(poses, id))), id).toBeLessThan(arms ? 12 : 4);
  }
});

test("now and then the eyes close slowly, stay shut for a moment and open again", () => {
  const open = of(play(120), "ParamEyeLOpen"), shut: number[] = [];
  let run = 0;
  for (const v of open) { if (v < 0.1) run++; else if (run) { shut.push(run / FPS); run = 0; } }
  expect(shut.length).toBeGreaterThan(4);
  expect(shut.length).toBeLessThan(20);
  expect(Math.min(...shut)).toBeGreaterThan(0.4);
  expect(Math.max(...shut)).toBeLessThan(2.5);
  // An expression has the eyes to itself.
  expect(of(play(120, () => ({ expression: true })), "ParamEyeLOpen").every((v) => v === 1)).toBe(true);
});

test("breathing lifts the chest and the shoulders", () => {
  const poses = play(20, () => ({ quiet: true }));
  expect(spread(of(poses, "ParamBodyAngleY"))).toBeGreaterThan(2);
  expect(spread(of(poses, "ParamArmLA"))).toBeGreaterThan(1);
});

test("arms of their own drift, each by itself", () => {
  const poses = play(60, () => ({ arms: true }));
  for (const id of ["ParamArmLA", "ParamArmRA", "ParamArmLB", "ParamArmRB"] as const) expect(spread(of(poses, id)), id).toBeGreaterThan(2);
  expect(poses.some((p) => Math.abs(p.ParamArmLA - p.ParamArmRA) > 1)).toBe(true);
});

test("a followed face takes over smoothly and completely", () => {
  const poses = play(40, (t) => ({ tracked: t > 20, arms: true }));
  for (const p of poses.slice(22 * FPS)) expect({ ...p, ParamBreath: 0 }).toEqual(neutral());
  expect(Math.max(...speeds(of(poses, "ParamBodyAngleZ")))).toBeLessThan(25);
});

test("asleep or in a held pose it stops shifting", () => {
  const z = of(play(60, (t) => ({ quiet: t > 20 })), "ParamBodyAngleZ").slice(25 * FPS);
  expect(z.every((v) => Math.abs(v) < 0.01)).toBe(true);
});
