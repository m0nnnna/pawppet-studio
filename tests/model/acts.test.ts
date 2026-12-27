import { expect, test } from "vitest";
import { checkModel } from "../../src/model/format.ts";
import { createLife } from "../../src/model/life.ts";
import { createMoods, type Expression } from "../../src/model/moods.ts";
import { neutral, PARAM_IDS, PARAMS, type ParamId, type Pose } from "../../src/model/params.ts";
import { kit } from "./kit.ts";

const proud: Expression = { id: "proud", label: "Proud", add: { ParamAngleX: 12, ParamAngleZ: 8, ParamAngleY: 5, ParamEyeBallX: 0.8, ParamMouthForm: 0.8, ParamEarL: 0.6 }, lids: [0.7, 0.7], jaw: 0.2 };
const gloomy: Expression = { id: "gloomy", label: "Gloomy", add: { ParamAngleY: -9, ParamMouthFrown: 0.8 }, lids: [0.6, 0.6] };
const play = (moods: ReturnType<typeof createMoods>, mood: Expression | null, seconds: number, pose = neutral()): Pose[] => Array.from({ length: Math.round(seconds * 60) }, () => moods.step(pose, mood, 1 / 60, true));
/** When it is half way to where it ends. */
const half = (all: Pose[], id: ParamId) => { const from = neutral()[id], by = all.at(-1)![id] - from; return all.findIndex((p) => Math.abs(p[id] - from) >= Math.abs(by) / 2 && Math.sign(p[id] - from) === Math.sign(by)) / 60; };

test("the eyes go first, then the head, and the body last", () => {
  const all = play(createMoods(), proud, 4), [eyes, lids, mouth, head, body] = (["ParamEyeBallX", "ParamEyeLOpen", "ParamMouthForm", "ParamAngleX", "ParamBodyAngleX"] as const).map((id) => half(all, id));
  expect(eyes).toBeLessThan(0.12);
  expect(lids).toBeLessThan(mouth + 0.05);
  expect(head).toBeGreaterThan(eyes + 0.1);
  expect(body).toBeGreaterThan(head + 0.08);
  expect(body).toBeLessThan(0.8);
});

test("it dips before it comes up, goes a little too far and settles, and the other way round for a sad one", () => {
  const up = play(createMoods(), proud, 4).map((p) => p.ParamAngleY), down = play(createMoods(), gloomy, 4).map((p) => p.ParamAngleY);
  expect(Math.min(...up)).toBeLessThan(-1.5);
  expect(Math.max(...up)).toBeGreaterThan(6);
  expect(up.indexOf(Math.min(...up))).toBeLessThan(up.indexOf(Math.max(...up)));
  expect(Math.max(...down)).toBeGreaterThan(0.8);
  expect(down.indexOf(Math.max(...down))).toBeLessThan(down.indexOf(Math.min(...down)));
});

test("it ends as the same expression, with a share of it in the body, and leaves nothing behind", () => {
  const moods = createMoods(), end = play(moods, proud, 5).at(-1)!, plain = createMoods();
  let usual = neutral(); for (let i = 0; i < 60; i++) usual = plain.step(neutral(), proud, 1 / 60);
  for (const id of PARAM_IDS) if (!id.startsWith("ParamBody")) expect(end[id], id).toBeCloseTo(usual[id], 2);
  expect(end.ParamBodyAngleX).toBeCloseTo(0.29 * 12, 1);
  const gone = play(moods, null, 5).at(-1)!;
  for (const id of PARAM_IDS) expect(gone[id], id).toBeCloseTo(neutral()[id], 2);
  expect(moods.shares()).toEqual({});
});

test("it stays in range and never jumps, however fast somebody clicks", () => {
  const moods = createMoods(); let last = neutral();
  for (let i = 0; i < 900; i++) {
    const next = moods.step({ ...neutral(), ParamAngleX: 25 }, [proud, null, gloomy, proud][Math.floor(i / 7) % 4], 1 / 60, true);
    for (const id of PARAM_IDS) {
      expect(next[id]).toBeGreaterThanOrEqual(PARAMS[id].min); expect(next[id]).toBeLessThanOrEqual(PARAMS[id].max);
      if (i) expect(Math.abs(next[id] - last[id]) / (PARAMS[id].max - PARAMS[id].min), id).toBeLessThan(0.2);
    }
    last = next;
  }
});

test("a slow computer and one that was asleep end up at the same place", () => {
  const moods = createMoods(); let out = neutral();
  for (const dt of [0.1, 0.1, 30, 0.1, 0.05, ...Array(60).fill(0.1)]) out = moods.step(neutral(), proud, dt, true);
  expect(out.ParamAngleX).toBeCloseTo(12, 1);
});

test("in a glance aside the eyes lead too, only for a character that acts", () => {
  const lead = (acts: boolean) => {
    // Always the first moment, which is the glance.
    const life = createLife(() => 0.0001), seen: Pose[] = [];
    for (let i = 0; i < 60 * 6; i++) { const p = life.step(neutral(), 1 / 60, false, undefined, false, false, acts); if (life.moment() === "glance") seen.push(p); }
    const from = seen[0], most = (id: ParamId) => Math.max(...seen.map((p) => Math.abs(p[id] - from[id]))), at = (id: ParamId) => seen.findIndex((p) => Math.abs(p[id] - from[id]) >= most(id) / 2) / 60;
    return at("ParamAngleX") - at("ParamEyeBallX");
  };
  expect(lead(true)).toBeGreaterThan(lead(false) + 0.12);
});

test("only a yes or no can switch it on", () => {
  const m = kit();
  expect(checkModel({ ...m, rig: { ...m.rig, alive: { acts: true } } }).rig.alive?.acts).toBe(true);
  expect(() => checkModel({ ...m, rig: { ...m.rig, alive: { acts: "yes" } } })).toThrow(/rig/);
});
