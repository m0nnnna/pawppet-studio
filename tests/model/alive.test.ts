import { expect, test } from "vitest";
import { deform, still, type Swing } from "../../src/model/deform.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { createSwing } from "../../src/model/physics.ts";
import { kit } from "./kit.ts";

const charm = { parts: ["torso", "neck"], from: [200, 262] as [number, number], to: [200, 302] as [number, number], width: 30 };
const alive = (more: object = {}): Model => { const m = kit(); m.rig = { ...m.rig, screen: "left", alive: { charms: [charm] }, ...more }; return checkModel(m); };
const plain = (): Model => { const m = kit(); m.rig.screen = "left"; return checkModel(m); };
const drawn = (m: Model, swing: Partial<Swing>, pose: Partial<Pose> = {}, id = "torso") => deform(m, { ...neutral(), ...pose }, { ...still, ...swing }).find((d) => d.id === id)!.vertices;
/** How far each vertex went, with where it was. */
const moved = (m: Model, swing: Partial<Swing>, pose: Partial<Pose> = {}, id = "torso") => {
  const v = m.parts.find((p) => p.id === id)!.mesh.vertices, now = drawn(m, swing, pose, id), was = drawn(m, {}, {}, id);
  return Array.from({ length: v.length / 2 }, (_, i) => ({ x: v[2 * i], y: v[2 * i + 1], dx: now[2 * i] - was[2 * i], dy: now[2 * i + 1] - was[2 * i + 1] }));
};

test("a pendant swings from where it hangs, and the clothes around it stay", () => {
  const all = moved(alive(), { charms: [1, 0] }), at = (x: number, y: number) => all.reduce((a, b) => (Math.hypot(a.x - x, a.y - y) < Math.hypot(b.x - x, b.y - y) ? a : b));
  expect(Math.abs(at(200, 300).dx)).toBeGreaterThan(2);
  expect(Math.abs(at(200, 262).dx)).toBeLessThan(0.5);
  for (const p of all) if (Math.abs(p.x - 200) > 31 || p.y < 255 || p.y > 345) expect(Math.hypot(p.dx, p.dy)).toBeLessThan(0.01);
});

test("a charm drawn on two layers moves the same on both", () => {
  const near = (id: string) => moved(alive(), { charms: [1, 0] }, {}, id).filter((p) => Math.abs(p.x - 200) < 6 && p.y > 250 && p.y < 262);
  expect(near("neck").length).toBeGreaterThan(0);
  for (const p of near("neck")) expect(Math.abs(p.dx)).toBeLessThan(1);
});

test("a charm never folds the picture over, at any swing", () => {
  const m = alive(), { vertices: v, triangles } = m.parts.find((p) => p.id === "torso")!.mesh;
  for (const s of [-1.5, 1.5]) {
    const now = drawn(m, { charms: [s, s], wind: 2 }), area = (a: ArrayLike<number>, i: number) => { const [p, q, r] = [triangles[i], triangles[i + 1], triangles[i + 2]]; return (a[2 * q] - a[2 * p]) * (a[2 * r + 1] - a[2 * p + 1]) - (a[2 * r] - a[2 * p]) * (a[2 * q + 1] - a[2 * p + 1]); };
    for (let i = 0; i < triangles.length; i += 3) expect(area(now, i) / area(v, i)).toBeGreaterThan(0.2);
  }
});

test("typing lifts the sleeve on its own side, and the picture's lower edge stays closed", () => {
  const up = moved(alive(), {}, { ParamArmLA: 10 });
  expect(Math.min(...up.filter((p) => p.x > 270).map((p) => p.dy))).toBeLessThan(-2);
  for (const p of up) if (p.x < 200 || p.y > 519) expect(Math.abs(p.dy)).toBeLessThan(0.01);
});

test("the tail curls: at one moment its parts turn different ways", () => {
  const turns = new Set<number>();
  for (let t = 0; t < 12; t += 0.25) {
    const all = moved(alive(), { wind: t }, {}, "behind_body");
    if (Math.max(...all.map((p) => p.dy)) > 0.4 && Math.min(...all.map((p) => p.dy)) < -0.4) turns.add(t);
  }
  expect(turns.size).toBeGreaterThan(3);
});

test("whoever is not switched on moves exactly as before", () => {
  const swing: Swing = { ...still, wind: 3, behind: 0.5 }, pose = { ...neutral(), ParamArmLA: 10, ParamArmRA: 10 };
  const now = deform(plain(), pose, { ...swing, charms: [1, 1] }), before = deform(plain(), neutral(), swing);
  now.forEach((d, i) => expect([...d.vertices]).toEqual([...before[i].vertices]));
});

test("charms trail behind a body that moves, and settle", () => {
  const swing = createSwing(), most: number[] = [];
  for (let i = 0; i < 300; i++) most.push(Math.abs(swing.step({ ...neutral(), ParamBodyAngleX: i > 30 ? 8 : 0, ParamAngleX: i > 30 ? 20 : 0 }, 1 / 60).charms![0]));
  expect(Math.max(...most)).toBeGreaterThan(0.1);
  expect(most.at(-1)).toBeLessThan(0.02);
});

test("a broken charm is refused", () => {
  for (const bad of [{ ...charm, parts: ["nothing"] }, { ...charm, width: 0 }, { ...charm, to: charm.from }, { ...charm, from: [1] }]) expect(() => alive({ alive: { charms: [bad] } })).toThrow(/rig/);
  expect(() => alive({ alive: true })).toThrow(/rig/);
});

test("the tail of a character that stands gives way at the edge of the picture instead of being cut off", () => {
  const lean = { ParamBodyAngleX: 10, ParamBodyAngleZ: 10 }, tight = (stands: boolean) => { const m = alive(stands ? { alive: { charms: [charm], stands } } : {}); m.canvas.width = 372; return m; };
  const x = (m: Model) => [...drawn(m, {}, lean, "behind_body")].filter((_, i) => i % 2 === 0);
  expect(Math.max(...x(tight(false)))).toBeGreaterThan(372);
  expect(Math.max(...x(tight(true)))).toBeLessThan(372);
  // Away from the edge nothing changes.
  const [a, b] = [x(tight(false)), x(tight(true))];
  a.forEach((v, i) => { if (v < 300) expect(b[i]).toBeCloseTo(v, 3); });
});
