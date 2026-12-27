import { expect, test } from "vitest";
import { deform } from "../../src/model/deform.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { besideScreen, neutral, type Pose } from "../../src/model/params.ts";
import { kit } from "./kit.ts";

/** The test figure at a desk: a screen at image left, and cut off at the right edge. */
function desk(): Model {
  const m = kit(), torso = m.parts.find((p) => p.id === "torso")!, box = { x: 0, y: 360, w: 130, h: 160 };
  torso.box = { x: 100, y: 250, w: 300, h: 270 };
  torso.mesh = gridMesh(torso.box, 10);
  m.parts.push({ id: "prop", file: "parts/prop.png", role: "prop", box, depth: 0, mesh: gridMesh(box, 20) });
  m.rig = { ...m.rig, screen: "left", cut: { right: true } };
  return checkModel(m);
}
const wild: Partial<Pose> = { ParamAngleX: 30, ParamAngleY: -20, ParamAngleZ: 25, ParamBodyAngleX: 10, ParamBodyAngleY: 10, ParamBodyAngleZ: 10, ParamBreath: 1 };
const drawn = (m: Model, pose: Partial<Pose>, id: string) => deform(m, { ...neutral(), ...pose }, { hair: [1, 1, 1], behind: 1, arms: 1 }).find((d) => d.id === id)!.vertices;
const rest = (m: Model, id: string) => m.parts.find((p) => p.id === id)!.mesh.vertices;
const middle = (v: ArrayLike<number>) => { let sum = 0; for (let i = 0; i < v.length; i += 2) sum += v[i]; return sum / (v.length / 2); };

test("the screen stands still, whatever the character does", () => {
  const m = desk();
  expect([...drawn(m, wild, "prop")]).toEqual(rest(m, "prop").map((v) => expect.closeTo(v, 3)));
});

test("the eyes rest as drawn and look around less, least toward the screen", () => {
  const m = desk(), at = (x: number, of = m) => middle(drawn(of, { ParamEyeBallX: x }, "iris_img_left")) - middle(drawn(of, {}, "iris_img_left"));
  const plain = Math.abs(at(1, kit()));
  expect(at(1)).toBeGreaterThan(0.4 * plain);
  expect(at(1)).toBeLessThan(0.8 * plain);
  expect(at(-1)).toBeLessThan(0);
  expect(-at(-1)).toBeLessThan(0.8 * at(1));
});

test("where the picture cuts the body off, it stays at the edge", () => {
  const m = desk(), moved = drawn(m, wild, "torso"), was = rest(m, "torso");
  let most = 0;
  for (let i = 0; i < was.length; i += 2) {
    const off = Math.hypot(moved[i] - was[i], moved[i + 1] - was[i + 1]);
    if (was[i] >= 399.9) expect(off).toBeLessThan(0.01);
    else most = Math.max(most, off);
  }
  expect(most).toBeGreaterThan(8);
});

test("a bad screen or cut is refused", () => {
  const m = desk();
  expect(() => checkModel({ ...m, rig: { ...m.rig, screen: "up" } })).toThrow(/rig/);
  expect(() => checkModel({ ...m, rig: { ...m.rig, cut: { right: 3 } } })).toThrow(/rig/);
});

test("eyes lowered to a screen open wide only half as far", () => {
  const tall = (of: Model, open: number) => { const v = drawn(of, { ParamEyeLOpen: open, ParamEyeROpen: open }, "eye_white_img_left"), y = v.filter((_, i) => i % 2); return Math.max(...y) - Math.min(...y); };
  const more = (of: Model, open: number) => tall(of, open) - tall(of, 1);
  expect(more(desk(), 1.4)).toBeCloseTo(more(kit(), 1.2), 1);
  expect(tall(desk(), 0.6)).toBeCloseTo(tall(kit(), 0.6), 3);
});

test("a neck that comes with a piece of chest leaves the chest with the clothes when the head tilts", () => {
  const long = (m: Model) => { const p = m.parts.find((q) => q.id === "neck")!; p.box = { x: 180, y: 190, w: 40, h: 130 }; p.mesh = gridMesh(p.box, 10); return m; };
  const off = (m: Model, y: number) => { const v = m.parts.find((p) => p.id === "neck")!.mesh.vertices, d = drawn(m, { ParamAngleZ: 25 }, "neck"); let most = 0; for (let i = 0; i < v.length; i += 2) if (Math.abs(v[i + 1] - y) < 4) most = Math.max(most, Math.hypot(d[i] - v[i], d[i + 1] - v[i + 1])); return most; };
  expect(off(long(desk()), 190)).toBeGreaterThan(0.5);
  expect(off(long(desk()), 240)).toBeLessThan(0.01);
});

test("seen from the front, the shoulders drawn under the neck stay with the clothes in a tilt and in a drawn turn", () => {
  const m = kit(), neck = m.parts.find((p) => p.id === "neck")!, { neckPivot, head } = m.rig, collar = head.cy + 1.26 * head.ry;
  neck.box = { x: 120, y: Math.round(neckPivot[1] - 20), w: 160, h: 140 };
  neck.mesh = gridMesh(neck.box, 10);
  const shifted = () => ({ file: "parts/neck.png", offsets: neck.mesh.vertices.map((_, i) => (i % 2 ? 0 : -12)) });
  neck.turned = { left: shifted(), right: shifted() };
  for (const pose of [{ ParamAngleZ: 30 }, { ParamAngleZ: -30 }, { ParamAngleX: -30, ParamAngleZ: -11 }]) {
    const d = drawn(m, pose, "neck"), v = neck.mesh.vertices;
    let above = 0, below = 0;
    for (let i = 0; i < v.length; i += 2) {
      const off = Math.hypot(d[i] - v[i], d[i + 1] - v[i + 1]);
      if (v[i + 1] >= collar) below = Math.max(below, off); else above = Math.max(above, off);
    }
    expect(below).toBeLessThan(0.01);
    expect(above).toBeGreaterThan(3);
  }
});

test("toward the screen the head and body go less far, and away from it as far as ever", () => {
  const ids = ["ParamAngleX", "ParamAngleZ", "ParamBodyAngleX", "ParamBodyAngleZ"] as const, all = (v: number): Pose => ({ ...neutral(), ParamAngleY: v, ...Object.fromEntries(ids.map((id) => [id, v])) });
  const left = besideScreen(all(-10), "left"), right = besideScreen(all(10), "right");
  for (const id of ids) {
    expect(left[id]).toBeLessThan(-3);
    expect(left[id]).toBeGreaterThan(-9);
    expect(right[id]).toBeCloseTo(-left[id], 6);
  }
  expect(left.ParamAngleY).toBe(-10);
  expect(besideScreen(all(10), "left")).toEqual(all(10));
  expect(besideScreen(all(-10))).toEqual(all(-10));
});

test("with a line set at the shoulders, only the neck above it bends when the head tilts", () => {
  const set = (shoulders?: number) => { const m = kit(), p = m.parts.find((q) => q.id === "neck")!; p.box = { x: 140, y: 190, w: 120, h: 130 }; p.mesh = gridMesh(p.box, 10); return { ...m, rig: { ...m.rig, ...(shoulders !== undefined && { shoulders }) } }; };
  const off = (m: Model, y: number) => { const v = m.parts.find((p) => p.id === "neck")!.mesh.vertices, d = drawn(m, { ParamAngleZ: 25 }, "neck"); let most = 0; for (let i = 0; i < v.length; i += 2) if (Math.abs(v[i + 1] - y) < 6) most = Math.max(most, Math.hypot(d[i] - v[i], d[i + 1] - v[i + 1])); return most; };
  expect(off(set(), 220)).toBeGreaterThan(1); // without one it bends too, down to the collar
  for (const y of [260, 290, 320]) expect(off(set(250), y)).toBeLessThan(0.01);
  expect(off(set(250), 190)).toBeCloseTo(off(set(), 190), 3); // the top goes with the head as before
});
