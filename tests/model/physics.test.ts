import { expect, test } from "vitest";
import { deform, still, type Swing } from "../../src/model/deform.ts";
import { neutral } from "../../src/model/params.ts";
import { createSwing } from "../../src/model/physics.ts";
import { kit } from "./kit.ts";

/** Turn to image right within 0.2 s and hold. Returns the swing after every frame. */
function turn(fps: number, seconds: number): Swing[] {
  const swing = createSwing(), out: Swing[] = [];
  for (let f = 1; f <= fps * seconds; f++) out.push(swing.step({ ...neutral(), ParamAngleX: 30 * Math.min(1, f / fps / 0.2) }, 1 / fps));
  return out;
}
const values = (s: Swing) => [...s.hair, s.behind];

test("hair lags behind a quick turn, overshoots, then settles", () => {
  const side = turn(60, 4).map((s) => s.hair[0]);
  expect(Math.min(...side.slice(0, 20))).toBeLessThan(-0.2);
  const end = side.at(-1)!;
  expect(Math.max(...side)).toBeGreaterThan(end + 0.03);
  expect(Math.abs(side.at(-1)! - side.at(-30)!)).toBeLessThan(0.01);
});

test("tilted hair hangs down instead of tilting along", () => {
  const swing = createSwing();
  let s = still;
  for (let i = 0; i < 300; i++) s = swing.step({ ...neutral(), ParamAngleZ: 30 }, 1 / 60);
  expect(s.hair[0]).toBeGreaterThan(0.2);
});

test("the result barely depends on the frame rate", () => {
  const slow = values(turn(30, 1).at(-1)!), fast = values(turn(144, 1).at(-1)!);
  slow.forEach((v, i) => expect(Math.abs(v - fast[i])).toBeLessThan(0.03));
});

test("a ten-minute pause does not make it explode", () => {
  const swing = createSwing();
  swing.step(neutral(), 1 / 60);
  for (const v of values(swing.step({ ...neutral(), ParamAngleX: 30, ParamAngleZ: -30 }, 600))) {
    expect(Number.isFinite(v)).toBe(true);
    expect(Math.abs(v)).toBeLessThanOrEqual(1.5);
  }
});

test("a frame that takes no time changes nothing", () => {
  const swing = createSwing();
  const before = values(swing.step({ ...neutral(), ParamAngleX: 5 }, 1 / 60));
  expect(values(swing.step({ ...neutral(), ParamAngleX: 30 }, 0))).toEqual(before);
});

test("hair roots and the tail's base stay put while the tips move", () => {
  const model = kit(), rest = deform(model, neutral()), moved = deform(model, neutral(), { hair: [1, 1, 1], behind: 1 });
  const shift = (id: string, pick: (x: number, y: number) => boolean) => {
    const i = model.parts.findIndex((p) => p.id === id), v = model.parts[i].mesh.vertices;
    let most = 0;
    for (let k = 0; k < v.length; k += 2)
      if (pick(v[k], v[k + 1])) most = Math.max(most, Math.hypot(moved[i].vertices[k] - rest[i].vertices[k], moved[i].vertices[k + 1] - rest[i].vertices[k + 1]));
    return most;
  };
  expect(shift("front_hair", (_, y) => y <= 60)).toBeLessThan(0.2);
  expect(shift("front_hair", (_, y) => y >= 185)).toBeGreaterThan(4);
  // Back hair swings less, or the background shows between it and the jaw.
  expect(shift("back_hair", (_, y) => y >= 215)).toBeGreaterThan(2);
  expect(shift("back_hair", () => true)).toBeLessThan(0.6 * shift("front_hair", () => true));
  expect(shift("behind_body", (x) => x <= 290)).toBeLessThan(1);
  expect(shift("behind_body", (x) => x >= 360)).toBeGreaterThan(5);
  expect(shift("face_base", () => true)).toBe(0);
});

test("only the side that swings moves", () => {
  const model = kit(), rest = deform(model, neutral()), moved = deform(model, neutral(), { hair: [1, 0, 0], behind: 0 });
  const i = model.parts.findIndex((p) => p.id === "front_hair"), last = moved[i].vertices.length - 2;
  expect(moved[i].vertices[last]).toBeCloseTo(rest[i].vertices[last], 3);
});

test("the tips of the hair follow later than the rest, and a nod lifts them", () => {
  const go = turn(60, 0.2).at(-1)!;
  expect(Math.abs(go.tips![1])).toBeLessThan(Math.abs(go.hair[1]));
  const swing = createSwing();
  let most = 0;
  for (let f = 1; f <= 60; f++) most = Math.max(most, swing.step({ ...neutral(), ParamAngleY: -30 * Math.min(1, f / 12) }, 1 / 60).lift!);
  expect(most).toBeGreaterThan(0.2);
});

test("ears and hair come to rest again, apart from a light breeze", () => {
  const end = turn(60, 5).at(-1)!;
  for (const v of [...end.ears!, end.earLag!, end.crown!, end.lift!]) expect(Math.abs(v)).toBeLessThan(0.02);
});

test("no triangle flips when hair and ears move as far as they can", () => {
  const model = kit(), area = (v: ArrayLike<number>, [a, b, c]: number[]) =>
    (v[b * 2] - v[a * 2]) * (v[c * 2 + 1] - v[a * 2 + 1]) - (v[b * 2 + 1] - v[a * 2 + 1]) * (v[c * 2] - v[a * 2]);
  for (const s of [1.5, -1.5]) for (const ear of [1, -1]) for (const wind of [0.1, 2, 4]) {
    const drawn = deform(model, { ...neutral(), ParamEarL: ear, ParamEarR: ear }, { hair: [s, s, s], tips: [-s, s, -s], behind: s, lift: s, crown: s, ears: [s / 3, s / 3], earLag: s, wind });
    for (const [i, part] of model.parts.entries())
      for (let t = 0; t < part.mesh.triangles.length; t += 3) {
        const tri = part.mesh.triangles.slice(t, t + 3);
        expect(area(part.mesh.vertices, tri) * area(drawn[i].vertices, tri), part.id).toBeGreaterThan(0);
      }
  }
});

test("hair next to the neck stays close, so a fast turn opens no gap there", () => {
  const model = kit(), i = model.parts.findIndex((p) => p.id === "back_hair"), v = model.parts[i].mesh.vertices;
  const moved = deform(model, neutral(), { hair: [1.5, 1.5, 1.5], tips: [1.5, 1.5, 1.5], behind: 0 })[i].vertices, rest = deform(model, neutral())[i].vertices;
  const most = (pick: (x: number, y: number) => boolean) => Math.max(...[...v.keys()].filter((k) => k % 2 === 0 && pick(v[k], v[k + 1])).map((k) => Math.abs(moved[k] - rest[k])));
  expect(most((x, y) => y > 200 && Math.abs(x - 200) < 25)).toBeLessThan(1);
  expect(most((x, y) => y > 200 && Math.abs(x - 200) > 65)).toBeGreaterThan(3);
});

test("the body follows late, goes a little too far, and settles; the arms trail and come to rest", () => {
  const swing = createSwing(), out: Swing[] = [];
  swing.step(neutral(), 1 / 60);
  for (let f = 1; f <= 300; f++) out.push(swing.step({ ...neutral(), ParamBodyAngleX: 8 * Math.min(1, f / 12) }, 1 / 60));
  const extra = out.map((s) => s.body![0]);
  expect(extra[11]).toBeLessThan(-2); // still behind when the lean is done
  expect(Math.max(...extra)).toBeGreaterThan(0.4);
  expect(Math.min(...out.map((s) => s.arms!))).toBeLessThan(-0.2);
  for (const v of [...out.at(-1)!.body!, out.at(-1)!.arms!]) expect(Math.abs(v)).toBeLessThan(0.05);
});

test("a character that starts leaning is not thrown", () => {
  for (const v of createSwing().step({ ...neutral(), ParamBodyAngleX: 10, ParamBodyAngleZ: -10 }, 1 / 60).body!) expect(Math.abs(v)).toBeLessThan(0.01);
});
