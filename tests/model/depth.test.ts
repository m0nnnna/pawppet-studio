import { expect, test } from "vitest";
import { deform, still, type Swing } from "../../src/model/deform.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { createSwing } from "../../src/model/physics.ts";
import { createReactions } from "../../src/model/reactions.ts";
import { roundTrip, roundTurns } from "../../src/studio/heads.ts";
import { kit } from "./kit.ts";

const deep = (depth: Model["rig"]["depth"] = { body: 1, head: 1, jaw: 1 }): Model => { const m = kit(); m.rig.depth = depth; return checkModel(m); };
/** How far each part has gone from its place, at the point of it nearest to x, y. */
function goes(m: Model, pose: Partial<Pose>, swing: Swing = still) {
  const rest = new Map(deform(m, neutral()).map((d) => [d.id, d.vertices])), now = new Map(deform(m, { ...neutral(), ...pose }, swing).map((d) => [d.id, d.vertices]));
  return (id: string, x: number, y: number): [number, number] => {
    const a = rest.get(id)!, b = now.get(id)!; let best = Infinity, by: [number, number] = [0, 0];
    for (let i = 0; i < a.length; i += 2) { const d = Math.hypot(a[i] - x, a[i + 1] - y); if (d < best) { best = d; by = [b[i] - a[i], b[i + 1] - a[i + 1]]; } }
    return by;
  };
}
/** The head turns at once and stays there. */
function turning(seconds: number, hz = 60, follow = 1, pose: Partial<Pose> = { ParamAngleX: 30 }): Swing {
  const s = createSwing(); let now = s.step(neutral(), 1 / hz, 0, true, false, true, follow);
  for (let i = 0; i < seconds * hz; i++) now = s.step({ ...neutral(), ...pose }, 1 / hz, 0, true, false, true, follow);
  return now;
}
const only = ({ chest }: Swing): Swing => ({ ...still, chest });

test("without the setting nothing changes, and a broken one is refused", () => {
  const m = kit(), pose = { ...neutral(), ParamAngleX: 20, ParamAngleY: 15, ParamMouthOpenY: 0.8 };
  expect(deform(m, pose, { ...still, chest: { turn: 1, rise: 1, hips: 1 } })).toEqual(deform(m, pose, still));
  for (const depth of [{ body: 9 }, { jaw: "wide" }, 1, { head: -1 }]) expect(() => checkModel({ ...kit(), rig: { ...kit().rig, depth } })).toThrow();
});

test("the chest follows a turned head a moment later, the hips later and less, and then they hold still", () => {
  const early = turning(0.05).chest!, soon = turning(0.25).chest!, late = turning(4).chest!, later = turning(4.1).chest!;
  expect(early.turn).toBeLessThan(0.3); expect(soon.turn).toBeGreaterThan(early.turn); expect(soon.hips).toBeLessThan(soon.turn * 0.8);
  expect(late.turn).toBeCloseTo(1, 1); expect(late.hips).toBeGreaterThan(0.2); expect(late.hips).toBeLessThan(late.turn); expect(later.turn).toBeCloseTo(late.turn, 2);
  expect(turning(0.25, 30).chest!.turn).toBeCloseTo(turning(0.25, 120).chest!.turn, 1);
});

test("a turned head never makes the body lean: the head and both shoulders stay where they are", () => {
  const m = deep(), { cx, cy, rx, ry } = m.rig.head, torso = m.parts.find((p) => p.role === "body")!, at = goes(m, {}, only(turning(4)));
  for (const p of m.parts) if (!["body", "neck"].includes(p.role)) expect(at(p.id, cx, cy)[0], p.id).toBeCloseTo(0, 5);
  const top = cy + 2 * ry, middle = at(torso.id, m.rig.bodyPivot[0], top)[0];
  expect(middle).toBeGreaterThan(0.06 * rx); expect(middle).toBeLessThan(0.25 * rx);
  for (const side of [-1, 1]) { const [x, y] = at(torso.id, m.rig.bodyPivot[0] + side * 2.6 * rx, top); expect(Math.abs(x)).toBeLessThan(middle * 0.35); expect(Math.abs(y)).toBeLessThan(0.02 * rx); }
  expect(goes(m, {}, only(turning(4, 60, 1, { ParamAngleX: -30 })))(torso.id, m.rig.bodyPivot[0], top)[0]).toBeCloseTo(-middle, 1);
});

test("a body that is followed by itself is not turned by the head", () => {
  expect(turning(2, 60, 0).chest!.turn).toBeCloseTo(0, 5);
  expect(turning(2, 60, 0, { ParamBodyAngleX: 10 }).chest!.turn).toBeGreaterThan(0.4);
});

test("the chin drops as the mouth opens, and the rest of the face stays", () => {
  const m = deep(), { cx, cy, rx, ry } = m.rig.head, at = goes(m, { ParamMouthOpenY: 1 }), face = m.parts.find((p) => p.role === "face")!.id;
  expect(at(face, cx, cy + ry)[1]).toBeGreaterThan(0.04 * ry); expect(at(face, cx, cy + ry)[1]).toBeLessThan(0.12 * ry);
  expect(at(face, cx, cy)).toEqual([0, 0]); expect(Math.abs(at(face, cx - rx, cy + 0.2 * ry)[1])).toBeLessThan(0.01 * ry);
  expect(goes(m, { ParamMouthOpenY: 0.1 })(face, cx, cy + ry)[1]).toBeCloseTo(0, 5);
});

test("the mouth and the chin go sideways with yours, the right way round in a mirror, and a little crookedness does nothing", () => {
  const step = (shapes: Record<string, number>, mirror: boolean) => { const r = createReactions(); let d = 0; for (let i = 0; i < 60; i++) d = r.step(neutral(), 1 / 60, { yaw: 0, pitch: 0, roll: 0, at: 0, shapes }, null, mirror).detail.aside; return d; };
  expect(step({ mouthLeft: 0.8 }, false)).toBeGreaterThan(0.5); expect(step({ mouthLeft: 0.8 }, true)).toBeCloseTo(-step({ mouthLeft: 0.8 }, false)); expect(step({ jawRight: 0.8 }, false)).toBeLessThan(-0.3);
  expect(step({ mouthLeft: 0.06 }, false)).toBe(0);
  const m = deep(), { cx, cy, ry } = m.rig.head, mouth = m.parts.find((p) => p.role === "mouth")!, at = goes(m, {}, { ...still, detail: { pupil: 0, smirk: 0, stretch: 0, aside: 1 } });
  expect(at(mouth.id, cx, m.rig.mouthLine!)[0]).toBeGreaterThan(2); expect(at(m.parts.find((p) => p.role === "face")!.id, cx, cy + ry)[0]).toBeGreaterThan(1);
});

/** A finer head, as real ones are, that can turn. */
function head(depth?: Model["rig"]["depth"]): Model {
  const m = kit(); if (depth) m.rig.depth = depth;
  for (const p of m.parts) if (!["body", "behind_body", "hand", "forearm", "upper_arm"].includes(p.role)) {
    const { x, y, w, h } = p.box, n = 10, vertices: number[] = [], triangles: number[] = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) vertices.push(x + (w * i) / n, y + (h * j) / n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; triangles.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1); }
    const zero = { offsets: vertices.map(() => 0) };
    p.mesh = { ...p.mesh, vertices, uvs: vertices.map((v, i) => (i % 2 ? (v - y) / h : (v - x) / w)), triangles }; p.turned = { left: zero, right: zero, up: zero, down: zero };
  }
  return checkModel(roundTurns(checkModel(m)));
}

test("looking up and down goes much further than before, but the chin stays near the collar and nothing tears", () => {
  const was = roundTrip(head()), is = roundTrip(head({ head: 1 })), m = head({ head: 1 }), { cx, cy, rx, ry } = m.rig.head;
  expect(is.reach.up).toBeGreaterThan(was.reach.up * 1.2); expect(is.reach.down).toBeGreaterThan(was.reach.down * 1.5);
  expect(is.reach.left).toBeCloseTo(was.reach.left, 1); expect(is.folds).toBe(0); expect(is.neck).toBeLessThan(0.5); expect(is.stretch).toBeLessThan(0.1);
  expect(-goes(m, { ParamAngleY: 30 })(m.parts.find((p) => p.role === "face")!.id, cx, cy + ry)[1]).toBeLessThan(0.09 * rx);
});

test("ears that look down with the head hardly grow", () => {
  const m = head({ head: 1 }), ear = m.parts.find((p) => p.role === "ear")!, v = ear.mesh.vertices, o = ear.turned!.down!.offsets, tall = (by: number[]) => { const ys = v.flatMap((y, i) => (i % 2 ? [y + by[i]] : [])); return Math.max(...ys) - Math.min(...ys); };
  expect(tall(o) / tall(v.map(() => 0))).toBeLessThan(1.1);
});

test("fringe, skin and eyes still go together, so the face does not slide under the hair", () => {
  const m = head({ head: 1 }), { cx, cy } = m.rig.head, by = (role: string) => goes(m, { ParamAngleY: 30 })(m.parts.find((p) => p.role === role)!.id, cx, cy)[1];
  expect(by("front_hair")).toBeCloseTo(by("face"), 0);
});

test("the line of the eyes curves over a tipped head, and on a diagonal the chin leads the crown", () => {
  const m = head({ head: 1 }), { cx, cy, rx, ry } = m.rig.head, face = m.parts.find((p) => p.role === "face")!.id, up = goes(m, { ParamAngleY: 30 });
  expect(-up(face, cx, cy)[1]).toBeGreaterThan(-up(face, cx + 0.8 * rx, cy)[1] + 1);
  const side = goes(m, { ParamAngleX: 30 }), both = goes(m, { ParamAngleX: 30, ParamAngleY: 30 }), more = (y: number) => both(face, cx, y)[0] - side(face, cx, y)[0];
  expect(more(cy + 0.8 * ry)).toBeGreaterThan(more(cy - 0.5 * ry) + 2);
});

test("a chest that is measured leaves a bare neck straight and the shoulders where they are", () => {
  const plain = deep({ body: 1 }), { cx, cy, rx, ry } = plain.rig.head, chin = cy + ry, from = chin + 0.4 * ry, half = rx;
  const measured = deep({ body: 1, chest: { from, half } }), swing: Swing = { ...still, chest: { turn: 1, rise: 0, hips: 0 } };
  const moved = (m: Model, near: (x: number, y: number) => boolean) => {
    const rest = deform(m, neutral(), still), now = deform(m, neutral(), swing); let most = 0;
    for (const [k, d] of now.entries()) if (m.parts.find((p) => p.id === d.id)!.role === "body") for (let i = 0; i < d.vertices.length; i += 2) { const [x, y] = [rest[k].vertices[i], rest[k].vertices[i + 1]]; if (near(x, y)) most = Math.max(most, Math.abs(d.vertices[i] - x)); }
    return most;
  };
  expect(moved(measured, (_, y) => y <= from)).toBeLessThan(0.01);
  expect(moved(measured, (x) => Math.abs(x - cx) >= half)).toBeLessThan(0.01);
  expect(moved(measured, (x) => Math.abs(x - cx) < half / 2)).toBeGreaterThan(1);
  for (const chest of [{ from }, { from, half: 0 }, [from, half], 3]) expect(() => checkModel({ ...plain, rig: { ...plain.rig, depth: { body: 1, chest } } })).toThrow();
});
