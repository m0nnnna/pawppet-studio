import { expect, test } from "vitest";
import { deform } from "../../src/model/deform.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { kit } from "./kit.ts";

/** Middle, width and height of the ink in each drawing: a small round one and a wide one. */
const SIZES: Record<string, [number, number, number]> = { open: [200, 30, 22], a: [200, 24, 20], i: [200, 32, 9], u: [200, 8, 8], e: [200, 28, 15], o: [200, 18, 17], smile: [200, 36, 7] };
const speaks = (): Model => { const m = kit(); return { ...m, rig: { ...m.rig, mouthSizes: SIZES } }; };
const seen = (m: Model, pose: Partial<Pose>) => deform(m, { ...neutral(), ...pose }).filter((d) => d.id.startsWith("mouth_") && d.id !== "mouth_nose" && d.opacity > 0);
/** How much a drawing is stretched, up and down and sideways. */
function scale(m: Model, id: string, pose: Partial<Pose>) {
  const { box, mesh: { vertices: from } } = m.parts.find((p) => p.id === id)!, to = deform(m, { ...neutral(), ...pose }).find((d) => d.id === id)!.vertices;
  const at = (x: number, y: number) => { for (let i = 0; i < from.length; i += 2) if (from[i] === x && from[i + 1] === y) return [to[i], to[i + 1]]; throw new Error("no such corner"); };
  const a = at(box.x, box.y), b = at(box.x + box.w, box.y), c = at(box.x, box.y + box.h);
  return { wide: (b[0] - a[0]) / box.w, tall: (c[1] - a[1]) / box.h };
}
const id = (state: string) => `mouth_${state}`;

test("a mouth that has just opened fades in, and is never squashed so flat that its outline breaks up", () => {
  const m = speaks(), ry = m.rig.head.ry;
  let before = 0;
  for (const open of [0.105, 0.115, 0.13, 0.16]) {
    const [drawn] = seen(m, { ParamMouthOpenY: open });
    expect(drawn.id).toBe(id("e"));
    expect(drawn.opacity).toBeGreaterThanOrEqual(before);
    expect(scale(m, drawn.id, { ParamMouthOpenY: open }).tall * SIZES.e[2], `${open}`).toBeGreaterThan(0.03 * ry);
    before = drawn.opacity;
  }
  expect(seen(m, { ParamMouthOpenY: 0.105 })[0].opacity).toBeLessThan(0.2);
  expect(before).toBe(1);
});

test("a closed smile stays while the open mouth fades in under it", () => {
  const all = seen(speaks(), { ParamMouthOpenY: 0.115, ParamMouthForm: 1 }), of = (s: string) => all.find((d) => d.id === id(s))?.opacity ?? 0;
  expect(of("smile")).toBeGreaterThan(0.3);
  expect(of("i")).toBeGreaterThan(0.05);
  expect(seen(speaks(), { ParamMouthOpenY: 0.3, ParamMouthForm: 1 }).map((d) => d.id)).toEqual([id("i")]);
});

test("a slight smile is one clear line, not two that are half there", () => {
  const m = speaks();
  expect(seen(m, { ParamMouthForm: 0.25 }).map((d) => [d.id, d.opacity])).toEqual([[id("smile"), 1]]);
});

test("teeth that have just come out keep the curve of the smile", () => {
  const m = speaks(), part = m.parts.find((p) => p.id === id("i"))!, corner = (form: number) => { const to = deform(m, { ...neutral(), ParamMouthOpenY: 0.15, ParamMouthForm: form }).find((d) => d.id === part.id)!.vertices, xs = part.mesh.vertices; let edge = 0, middle = 0, n = 0, k = 0; for (let i = 0; i < xs.length; i += 2) { if (Math.abs(xs[i] - 200) < 3) { middle += to[i + 1]; n++; } if (xs[i] === part.box.x) { edge += to[i + 1]; k++; } } return middle / n - edge / k; };
  expect(corner(1)).toBeGreaterThan(corner(0.4) + 0.5);
  expect(corner(0.4)).toBeGreaterThan(0.5);
});

test("a mouth takes over from a smaller one at the size that one had", () => {
  const m = speaks();
  for (const [form, small, tall, at] of [[-1, "u", "o", 0.6], [0, "e", "open", 0.7], [0.5, "i", "open", 0.42]] as const) {
    const open = (h: number) => 0.1 + 0.9 * h, before = scale(m, id(small), { ParamMouthForm: form, ParamMouthOpenY: open(at - 0.001) }), after = scale(m, id(tall), { ParamMouthForm: form, ParamMouthOpenY: open(at + 0.001) });
    expect(after.wide * SIZES[tall][1], tall).toBeCloseTo(before.wide * SIZES[small][1], 0);
    if (form < 0.3) expect(after.tall * SIZES[tall][2], tall).toBeCloseTo(before.tall * SIZES[small][2], 0);
    expect(scale(m, id(tall), { ParamMouthForm: form, ParamMouthOpenY: 1 }).wide).toBeCloseTo(form > 0.35 ? scale(kit(), id(tall), { ParamMouthForm: form, ParamMouthOpenY: 1 }).wide : 1, 1);
  }
});

test("a frown hardly bends a small round mouth", () => {
  const k = speaks(), part = k.parts.find((p) => p.id === id("u"))!, edge = 200 + SIZES.u[1] / 2, mesh = { vertices: [200, 195, edge, 195, 200, 200], uvs: [0, 0, 0, 0, 0, 0], triangles: [0, 1, 2] };
  const m = { ...k, parts: k.parts.map((p) => (p === part ? { ...p, mesh } : p)) }, at = (frown: number) => deform(m, { ...neutral(), ParamMouthOpenY: 0.5, ParamMouthForm: -0.5, ParamMouthFrown: frown }).find((d) => d.id === part.id)!.vertices;
  const [calm, sad] = [at(0), at(1)];
  expect(Math.abs(sad[3] - calm[3] - (sad[1] - calm[1]))).toBeLessThan(0.1 * SIZES.u[2]);
});

test("teeth on a tilted face are not curved more because its smile is drawn slanted", () => {
  const k = speaks(), tilted = { ...k, parts: k.parts.map((p) => (p.role === "eye_white" && p.side === "img_right" ? { ...p, box: { ...p.box, y: p.box.y - 10 } } : p)) };
  const bend = (m: Model) => { const part = m.parts.find((p) => p.id === id("i"))!, mesh = { vertices: [184, 193, 200, 193, 216, 193], uvs: [0, 0, 0, 0, 0, 0], triangles: [0, 1, 2] }; const v = deform({ ...m, parts: m.parts.map((p) => (p === part ? { ...p, mesh } : p)) }, { ...neutral(), ParamMouthOpenY: 0.15, ParamMouthForm: 1 }).find((d) => d.id === part.id)!.vertices; return v[3] - (v[1] + v[5]) / 2; };
  expect(bend(k)).toBeGreaterThan(1);
  expect(bend(tilted)).toBeLessThan(bend(k) * 0.7);
});

test("without the sizes of its mouths a character keeps moving as before", () => {
  const all = seen(kit(), { ParamMouthOpenY: 0.105 });
  expect(all.map((d) => d.opacity)).toEqual([1]);
});

test("the sizes have to be numbers, for mouths that there are", () => {
  const m = speaks(), wrong = (mouthSizes: unknown) => () => checkModel({ ...m, rig: { ...m.rig, mouthSizes } });
  expect(() => checkModel(m)).not.toThrow();
  for (const bad of [{ e: [1, 2] }, { e: [1, 0, 3] }, { grin: [1, 2, 3] }, [1], { e: ["1", 2, 3] }]) expect(wrong(bad), JSON.stringify(bad)).toThrow();
});
