import { expect, test } from "vitest";
import { deform } from "../../src/model/deform.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { kit } from "./kit.ts";

const laughing = (): Model => { const m = kit(); return { ...m, rig: { ...m.rig, laughs: 200 } }; };
/** The wide open mouth: how high its corners, the middle of its top and its bottom are, and how wide it is. */
function mouth(m: Model, pose: Partial<Pose>) {
  const part = m.parts.find((p) => p.id === "mouth_open")!, v = part.mesh.vertices, d = deform(m, { ...neutral(), ...pose }).find((p) => p.id === part.id)!, { x, y, w, h } = part.box;
  const at = (u: number, t: number) => { let best = 0; for (let i = 0; i < v.length; i += 2) if (Math.hypot(v[i] - x - u * w, v[i + 1] - y - t * h) < Math.hypot(v[best] - x - u * w, v[best + 1] - y - t * h)) best = i; return [d.vertices[best], d.vertices[best + 1]]; };
  const [left, right, top, bottom] = [at(0, 0), at(1, 0), at(0.5, 0), at(0.5, 1)];
  return { shown: d.opacity > 0, left, right, top, bottom, wide: right[0] - left[0], all: d.vertices };
}
const WIDE = { ParamMouthOpenY: 1 };

test("a character that laughs lifts the corners of its open mouth when it smiles", () => {
  const plain = mouth(laughing(), WIDE), laugh = mouth(laughing(), { ...WIDE, ParamMouthForm: 1 }), { ry } = kit().rig.head;
  expect(laugh.shown).toBe(true);
  for (const side of ["left", "right"] as const) expect(plain[side][1] - laugh[side][1]).toBeGreaterThan(0.02 * ry);
  expect(laugh.top[1]).toBeGreaterThanOrEqual(plain.top[1]); // the middle of the lip does not go up with them
  expect(laugh.bottom[1] - plain.bottom[1]).toBeLessThan(0.02 * ry); // and it stays on the chin
  expect(laugh.wide / plain.wide).toBeLessThan(1.08); // room for what is painted on the cheeks
});

test("the laugh comes gradually, with the smile and with the opening", () => {
  for (const pose of [(t: number) => ({ ...WIDE, ParamMouthForm: t }), (t: number) => ({ ParamMouthForm: 1, ParamMouthOpenY: 0.5 + t / 2 })])
    for (let t = 0.02, before = mouth(laughing(), pose(0)); t <= 1; t += 0.02) {
      const now = mouth(laughing(), pose(t));
      expect(Math.abs(now.left[1] - before.left[1]), `${t}`).toBeLessThan(1);
      before = now;
    }
});

test("without a smile, and on every other character, the open mouth stays as it was", () => {
  expect(mouth(laughing(), WIDE).all).toEqual(mouth(kit(), WIDE).all);
  expect(mouth(kit(), { ...WIDE, ParamMouthForm: 1 }).all).toEqual(mouth(kit(), WIDE).all);
});

test("on a face drawn at a slant the corners go up along the face", () => {
  const m = laughing(), slanted = { ...m, parts: m.parts.map((p) => (p.role === "eye_white" && p.side === "img_right" ? { ...p, box: { ...p.box, y: p.box.y - 20 } } : p)) };
  const moved = (n: Model) => { const a = mouth(n, WIDE), b = mouth(n, { ...WIDE, ParamMouthForm: 1 }); return b.left[0] + b.right[0] - a.left[0] - a.right[0]; };
  expect(moved(m)).toBeCloseTo(0, 1);
  expect(moved(slanted)).toBeLessThan(-0.5);
});

test("a rig says where the laughing mouth has its middle", () => {
  const m = laughing();
  expect(checkModel(m).rig.laughs).toBe(200);
  expect(() => checkModel({ ...m, rig: { ...m.rig, laughs: "loud" } })).toThrow("rig");
});
