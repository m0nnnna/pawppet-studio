import { expect, test } from "vitest";
import { deform, still } from "../../src/model/deform.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { createVaping } from "../../src/model/vaping.ts";
import { armed } from "./kit.ts";

const DT = 1 / 60, mouth: [number, number] = [200, 193];
const vape = { side: "img_left" as const, hand: "fist", pose: { ParamArmRA: 10, ParamArmRB: -160 }, mouth };
const puff = (i: number) => { const box = { x: 180, y: 173, w: 40, h: 40 }; return { id: `vapour_${i}`, file: "parts/vapour_0.png", role: "prop" as const, box, depth: 0, vapour: i / 2, mesh: gridMesh(box, 20) }; };
const smoker = (): Model => { const m = armed(); return { ...m, parts: [...m.parts, puff(0), puff(1)], rig: { ...m.rig, vape } }; };
const run = (v: ReturnType<typeof createVaping>, seconds: number, from: Partial<Pose> = {}) => Array.from({ length: Math.round(seconds / DT) }, () => v.step({ ...neutral(), ...from }, vape, DT));

test("nothing asked, nothing changed, and a character without a vape never does it", () => {
  const v = createVaping(), pose = { ...neutral(), ParamAngleX: 5 };
  expect(v.step(pose, vape, DT)).toEqual({ pose, hands: {} });
  v.hit();
  expect(v.step(pose, undefined, DT)).toEqual({ pose, hands: {} });
});

test("the vape goes up to the mouth, comes down, and then the vapour comes out", () => {
  const v = createVaping();
  v.hit();
  const seen = run(v, 9), up = seen.findIndex((s) => s.pose.ParamArmRB <= -159.9), out = seen.findIndex((s) => s.vapour !== undefined);
  expect(up * DT).toBeLessThan(1.3);
  expect(seen[up].hands).toEqual({ img_left: "fist" });
  expect(seen[up].vapour).toBeUndefined();
  expect(out).toBeGreaterThan(up);
  expect(seen[out].pose.ParamArmRB).toBeGreaterThan(-159);
  expect(seen[out + 20].pose.ParamMouthOpenY).toBeGreaterThan(0.2);
  expect(seen.at(-1)).toEqual({ pose: neutral(), hands: {} });
  // The arm swings, it does not jump.
  expect(Math.max(...seen.slice(1).map((s, i) => Math.abs(s.pose.ParamArmRB - seen[i].pose.ParamArmRB)))).toBeLessThan(6);
});

test("asked again in the middle, it finishes the one it is on", () => {
  const v = createVaping();
  v.hit();
  const before = run(v, 1.5).at(-1)!.pose.ParamArmRB;
  v.hit();
  expect(run(v, DT).at(-1)!.pose.ParamArmRB).toBeCloseTo(before, 0);
});

test("vapour shows only while it is blown out, rises from the mouth, grows and fades", () => {
  const model = smoker(), at = (vapour?: number) => deform(model, neutral(), { ...still, ...(vapour !== undefined && { vapour }) }).find((d) => d.id === "vapour_0")!;
  const spot = (vapour: number) => { const v = [...at(vapour).vertices], xs = v.filter((_, i) => i % 2 === 0), ys = v.filter((_, i) => i % 2); return { y: (Math.min(...ys) + Math.max(...ys)) / 2, w: Math.max(...xs) - Math.min(...xs) }; };
  expect(at().opacity).toBe(0);
  expect(at(0.3).opacity).toBeGreaterThan(at(0.45).opacity);
  expect(at(1).opacity).toBe(0);
  expect(spot(0.45).w).toBeGreaterThan(spot(0.1).w);
  expect(spot(0.45).y).toBeLessThan(spot(0.1).y);
});

test("a vape that points at nothing is refused", () => {
  expect(checkModel(smoker()).rig.vape).toEqual(vape);
  for (const bad of [{ ...vape, hand: "claw" }, { ...vape, side: "left" }, { ...vape, pose: { nose: 1 } }, { ...vape, mouth: [1] }])
    expect(() => checkModel({ ...smoker(), rig: { ...smoker().rig, vape: bad } })).toThrow("vape");
  expect(() => checkModel({ ...smoker(), parts: [...armed().parts, { ...puff(0), vapour: -1 }] })).toThrow("vapour");
});
