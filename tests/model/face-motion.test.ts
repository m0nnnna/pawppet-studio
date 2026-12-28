import { expect, it } from "vitest";
import { deform } from "../../src/model/deform.ts";
import { neutral } from "../../src/model/params.ts";
import { kit } from "./kit.ts";

function sample(turn: number, form = 0, open = 0.5, enabled = true) {
  const model = kit();
  if (enabled) model.rig.faceMotion = true;
  const drawn = deform(model, { ...neutral(), ParamAngleX: turn, ParamMouthForm: form, ParamMouthOpenY: open });
  const width = (id: string) => {
    const xs = drawn.find(p => p.id === id)!.vertices.filter((_, i) => i % 2 === 0);
    return Math.max(...xs) - Math.min(...xs);
  };
  return { width, mouth: drawn.find(p => p.id.startsWith("mouth_") && p.id !== "mouth_nose" && p.opacity)?.id };
}

it("keeps the same lip outline through speech and narrows it continuously for a pucker", () => {
  for (const form of [-0.351, -0.349, 0.349, 0.351])
    for (const open of [0.3, 0.6, 0.9]) expect(sample(0, form, open).mouth).toBe("mouth_open");
  expect(sample(0, -1).width("mouth_open")).toBeLessThan(sample(0).width("mouth_open"));
  expect(sample(0, 0, 0.5, false).mouth).toBe("mouth_e");
});

it("foreshortens the receding eye only, on either turn", () => {
  for (const direction of [-1, 1]) {
    const before = sample(direction * 30, 0, 0, false), after = sample(direction * 30, 0, 0);
    for (const side of ["img_left", "img_right"]) {
      const id = "lash_" + side;
      if ((direction > 0) === (side === "img_right")) expect(after.width(id)).toBeLessThan(before.width(id));
      else expect(after.width(id)).toBeCloseTo(before.width(id), 3);
    }
  }
});

it("keeps a tilted lip line tilted as the jaw closes", () => {
  const model = kit();
  model.rig.faceMotion = true;
  model.rig.mouthSlope = -0.2;
  const pose = { ...neutral(), ParamMouthOpenY: 0.19 };
  const v = deform(model, pose).find(p => p.id === "mouth_open")!.vertices;
  // A segment on the lip line must retain its slope after both width and height change.
  const original = model.parts.find(p => p.id === "mouth_open")!.mesh.vertices;
  const rise = -0.2 * (original[2] - original[0]) * 0.1;
  expect((v[3] - v[1] + rise) / (v[2] - v[0])).toBeCloseTo(-0.2, 3);
});

it("a round head turns along a curve and arrives where it was drawn on both sides", () => {
  const model = kit();
  const at = (angle: number, round: boolean) => {
    const part = model.parts.find((p) => p.role === "face")!, n = part.mesh.vertices.length;
    const flat = (x: number) => Array.from({ length: n }, (_, i) => (i % 2 ? 0 : x));
    part.turned = { right: { offsets: flat(20) }, left: { offsets: flat(-12) } };
    const m = { ...model, rig: { ...model.rig, round } };
    return deform(m, { ...neutral(), ParamAngleX: angle }).find((d) => d.id === part.id)!.vertices[0];
  };
  for (const angle of [30, -30, 0]) expect(at(angle, true)).toBeCloseTo(at(angle, false), 3);
  // 16 to the side with the sine of the angle, 4 toward the middle with its cosine.
  const a = Math.PI / 12, side = 16 * Math.sin(a) / Math.sin(2 * a), inward = 4 * (1 - Math.cos(a)) / (1 - Math.cos(2 * a));
  expect(at(15, true) - at(15, false)).toBeCloseTo(side + inward - 10, 3);
  expect(at(-15, true) - at(-15, false)).toBeCloseTo(inward - side + 6, 3);
});

it("leaves the mouths alone when their sizes were measured", () => {
  const states = ["open", "a", "i", "u", "e", "o", "smile", "closed"], model = kit(), pose = { ...neutral(), ParamMouthOpenY: 0.4 };
  model.rig.mouthSizes = Object.fromEntries(states.map((s) => [s, [200, 30, 12]]));
  const seen = (faceMotion: boolean) => deform({ ...model, rig: { ...model.rig, faceMotion } }, pose).filter((p) => p.id.startsWith("mouth")).map((p) => [p.id, p.opacity]);
  expect(seen(true)).toEqual(seen(false));
});
