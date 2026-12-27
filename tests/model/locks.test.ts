import { expect, test } from "vitest";
import { deform, still, type Swing } from "../../src/model/deform.ts";
import { checkModel, type Model, type Part } from "../../src/model/format.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { createSwing } from "../../src/model/physics.ts";
import { kit } from "./kit.ts";

/** The kit with its front hair, 140 by 140 at (130, 50), parted into a left and a right lock. */
function parted(): Model {
  const model = kit(), at = model.parts.findIndex((p) => p.id === "front_hair"), hair = model.parts[at];
  const lock = (id: string, x: number, spring: number): Part => {
    const box = { x, y: 50, w: 70, h: 140 };
    return { ...hair, id, file: `parts/${id}.png`, box, mesh: gridMesh(box, 10), lock: { root: [x + 35, 50], tip: [x + 35, 190], spring } };
  };
  return { ...model, parts: model.parts.toSpliced(at, 1, lock("lock_a", 130, 0), lock("lock_b", 200, 1)) };
}
const at = (model: Model, id: string, x: number, y: number, pose: Partial<Pose> = {}, swing: Swing = still) => {
  const i = model.parts.findIndex((p) => p.id === id), v = model.parts[i].mesh.vertices, d = deform(model, { ...neutral(), ...pose }, swing)[i].vertices;
  for (let k = 0; k < v.length; k += 2) if (v[k] === x && v[k + 1] === y) return [d[k], d[k + 1]];
  throw new Error(`no point at ${x}, ${y}`);
};

test("parted hair that swings together moves exactly like hair in one piece", () => {
  const swing: Swing = { hair: [0.8, 0.3, -0.5], tips: [0.5, 0.2, -0.2], lift: 0.4, crown: 0.3, behind: 0, wind: 2 };
  for (const [id, x] of [["lock_a", 130], ["lock_a", 200], ["lock_b", 200], ["lock_b", 270]] as const)
    for (const y of [50, 120, 190]) {
      const whole = at(kit(), "front_hair", x, y, { ParamAngleX: 10 }, swing), piece = at(parted(), id, x, y, { ParamAngleX: 10 }, { ...swing, locks: [], wind: 2 });
      piece.forEach((v, k) => expect(v).toBeCloseTo(whole[k], 3));
    }
});

test("each lock bends by itself, from a root that stays put", () => {
  const model = parted(), swing: Swing = { ...still, locks: [[1, 1], [0, 0]] };
  const moved = (id: string, x: number, y: number) => at(model, id, x, y, {}, swing)[0] - at(model, id, x, y)[0];
  expect(moved("lock_a", 160, 190)).toBeGreaterThan(3);
  expect(Math.abs(moved("lock_a", 160, 50))).toBeLessThan(0.01);
  // Where locks still belong together, near the crown, they do not come apart.
  expect(Math.abs(moved("lock_a", 200, 80))).toBeLessThan(0.3);
  expect(moved("lock_b", 230, 190)).toBe(0);
});

test("a gentle swing shows in full, and a wild one stops short of covering the face", () => {
  const model = parted(), far = (v: number) => at(model, "lock_a", 160, 190, {}, { ...still, locks: [[v, v], [0, 0]] })[0] - at(model, "lock_a", 160, 190)[0];
  expect(far(0.2)).toBeGreaterThan(1);
  expect(far(1.5) / far(0.2)).toBeGreaterThan(2);
  expect(far(1.5) / far(0.2)).toBeLessThan(4);
});

test("a lock can be given less room, such as one beside the jaw", () => {
  const model = parted(), swing: Swing = { ...still, locks: [[1, 1], [0, 0]] }, far = () => at(model, "lock_a", 160, 190, {}, swing)[0] - at(model, "lock_a", 160, 190)[0];
  const full = far();
  model.parts.find((p) => p.id === "lock_a")!.lock!.give = 0.5;
  expect(far() / full).toBeCloseTo(0.5, 1);
});

test("after a quick turn the locks swing out of step, and then all come to rest", () => {
  const swing = createSwing();
  let apart = 0, s = still;
  for (let f = 1; f <= 600; f++) {
    s = swing.step({ ...neutral(), ParamAngleX: 30 * Math.min(1, f / 12) }, 1 / 60);
    const now = s.locks!.map(([v]) => v);
    expect(Math.max(...now.map(Math.abs))).toBeLessThanOrEqual(1.5);
    if (f > 12) apart = Math.max(apart, Math.max(...now) - Math.min(...now));
  }
  expect(apart).toBeGreaterThan(0.25);
  for (const [value, tip] of s.locks!) { expect(Math.abs(value)).toBeLessThan(0.01); expect(Math.abs(tip)).toBeLessThan(0.01); }
});

test("a model file with locks is read, and a broken lock is refused", () => {
  const plain = () => JSON.parse(JSON.stringify(parted()));
  expect(checkModel(plain()).parts.find((p) => p.id === "lock_b")!.lock!.spring).toBe(1);
  for (const lock of [{}, { root: [1, 2], tip: [1, 2], spring: 0 }, { root: [1, 2], tip: [1], spring: 0 }, { root: [1, 2], tip: [1, 9], spring: -1 }, { root: [1, 2], tip: [1, 9], spring: 0.5 }, { root: [1, 2], tip: [1, 9], spring: 0, give: -1 }]) {
    const model = plain();
    model.parts.find((p: Part) => p.id === "lock_a").lock = lock;
    expect(() => checkModel(model)).toThrow(/lock_a.*lock/);
  }
});
