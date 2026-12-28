import { gridMesh } from "../../src/model/mesh.ts";
import { expect, test } from "vitest";
import type { Rgba } from "../../src/images.ts";
import { checkModel, type Model, type Part } from "../../src/model/format.ts";
import { deepHead, earOpening, findOpening, liftClip } from "../../src/studio/depth.ts";
import { checkFinish } from "../../src/studio/finish.ts";
import { headTurns, roundTrip } from "../../src/studio/heads.ts";
import { renderPose } from "../../src/studio/render.ts";
import { neutral } from "../../src/model/params.ts";
import { kit } from "../model/kit.ts";

const FUR = [50, 25, 60], PINK = [210, 120, 150], WHITE = [250, 240, 245], HAIR = [90, 40, 120], SKIN = [250, 215, 195];
/** A pointed ear, its opening on the outer side with fur in it, and hair or skin for everything else. */
function paint(p: Part, x: number, y: number): number[] | null {
  const u = (x - p.box.x) / p.box.w, v = (y - p.box.y) / p.box.h;
  if (p.role === "ear") {
    const out = p.side === "img_left" ? u : 1 - u;
    if (Math.abs(out - 0.35) > 0.05 + 0.6 * v && out < 0.35 || out > 0.4 + 0.6 * v || (out < 0.35 - 0.32 * v)) return null;
    if (v > 0.35 && v < 0.88 && out > 0.45 - 0.35 * v && out < 0.32 + 0.25 * v) return v > 0.6 && out > 0.3 ? WHITE : PINK;
    return FUR;
  }
  if (p.role === "front_hair" || p.role === "back_hair") return p.role === "front_hair" && v > 0.45 && Math.abs(u - 0.5) < 0.38 ? null : HAIR;
  if (p.role === "face") return (2 * u - 1) ** 2 + (2 * v - 1) ** 2 <= 1 ? SKIN : null;
  if (p.role === "mouth_state") return u > 0.05 && u < 0.95 ? [150, 40, 50] : SKIN;
  return [90, 60, 60];
}
function pictures({ parts }: Model, scale = 4): Map<string, Rgba> {
  return new Map(parts.map((p) => {
    const width = p.box.w * scale, height = p.box.h * scale, data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const c = paint(p, p.box.x + (x + 0.5) / scale, p.box.y + (y + 0.5) / scale); if (c) data.set([...c, 255], (y * width + x) * 4); }
    return [p.id, { width, height, data }];
  }));
}
const before = kit(), drawn = pictures(before), done = deepHead(before, drawn), part = (id: string, m: Model = done.model) => m.parts.find((p) => p.id === id)!;
/** How far a part goes to the side in a full turn, on average, as a share of half the head's width. */
const goes = (p: Part, side: "left" | "right") => { const o = p.turned![side]!.offsets; let sum = 0; for (let i = 0; i < o.length; i += 2) sum += o[i]; return sum / (o.length / 2) / 60; };

test("the head goes round like a ball with the face moving for speech, and the model is sound", () => {
  expect(done.model.rig).toMatchObject({ round: true, faceMotion: true });
  expect(() => checkModel(done.model)).not.toThrow();
  const { stretch, folds, neck } = roundTrip(done.model, (p, x, y) => !!paint(p, Math.min(x, p.box.x + p.box.w - 0.1), Math.min(y, p.box.y + p.box.h - 0.1)));
  expect(folds).toBe(0); expect(stretch).toBeLessThan(0.1); expect(neck).toBe(0);
  for (const t of Object.values(headTurns(done.model)!)) { expect(Math.abs(t.eyes)).toBeLessThan(1); expect(Math.abs(t.head)).toBeLessThan(2); }
});

test("an animal ear becomes stiff layers that never fade into another drawing", () => {
  for (const side of ["img_left", "img_right"]) {
    const layers = done.model.parts.filter((p) => p.id.startsWith(`ear_${side}`));
    expect(layers.map((p) => p.id)).toEqual(["", "_more", "_inner", "_tuft", "_flap"].map((s) => `ear_${side}${s}`));
    for (const p of layers) { expect(p.turned!.left!.file).toBeUndefined(); expect(p.turned!.right!.file).toBeUndefined(); expect(done.pictures.get(p.id)).toBeDefined(); }
  }
});

test("the near ear opens and the far one closes, the same way to both sides", () => {
  /** How far the flap goes toward the outer side, compared with the ear itself, low down where it moves most. */
  const closes = (ear: "img_left" | "img_right", side: "left" | "right") => {
    const low = (p: Part) => { const v = p.mesh.vertices, o = p.turned![side]!.offsets; let sum = 0, n = 0; for (let i = 0; i < v.length; i += 2) if (v[i + 1] > p.box.y + p.box.h * 0.8) { sum += o[i]; n++; } return sum / n; };
    return (low(part(`ear_${ear}_flap`)) - low(part(`ear_${ear}`))) * (ear === "img_left" ? -1 : 1);
  };
  expect(closes("img_left", "right")).toBeLessThan(-1); expect(closes("img_left", "left")).toBeGreaterThan(2);
  expect(closes("img_right", "left")).toBeCloseTo(closes("img_left", "right"), 1); expect(closes("img_right", "right")).toBeCloseTo(closes("img_left", "left"), 1);
});

test("what is nearer to you goes further: mouth and eyes, then hair, and the back of the hair the other way", () => {
  expect(goes(part("iris_img_left"), "right")).toBeGreaterThan(0.2); expect(goes(part("mouth_nose"), "right")).toBeGreaterThan(goes(part("face_base"), "right"));
  expect(goes(part("back_hair"), "right")).toBeLessThan(0.05); expect(goes(part("hair_rear"), "right")).toBeLessThan(-0.3);
  for (const id of ["face_base", "front_hair", "mouth_nose"]) expect(goes(part(id), "left")).toBeCloseTo(-goes(part(id), "right"), 2);
});

test("seen from the front nothing changes", () => {
  const small = { ...before, parts: before.parts.filter((p) => p.role !== "mouth_state") }, a = renderPose(small, drawn, neutral()), b = renderPose(done.model, done.pictures, neutral());
  let changed = 0; for (let i = 0; i < a.data.length; i += 4) if (Math.max(...[0, 1, 2, 3].map((c) => Math.abs(a.data[i + c] - b.data[i + c]))) > 40) changed++;
  expect(changed / (120 * 150)).toBeLessThan(0.01);
});

test("a mouth that opens too wide gets smaller, and one that does not stays", () => {
  const wide = (m: Model) => { const v = part("mouth_open", m).mesh.vertices.filter((_, i) => i % 2 === 0); return Math.max(...v) - Math.min(...v); };
  expect(wide(done.model)).toBeLessThan(wide(before)); expect(wide(deepHead(done.model, done.pictures).model)).toBeCloseTo(wide(done.model), 5);
});

test("doing it again changes nothing, and the character that went in stays as it was", () => {
  const again = deepHead(done.model, done.pictures);
  expect(again.model).toEqual(done.model); expect(before).toEqual(kit());
});

test("a head that nods so far that its skin stretches nods less, and any other keeps its nod", () => {
  const nods = (by: number) => { const m = structuredClone(done.model); for (const p of m.parts) if (p.turned?.up) for (const l of ["up", "down"] as const) p.turned[l]!.offsets = p.turned[l]!.offsets.map((v) => v * by); return m; };
  const up = (m: Model) => Math.max(...m.parts.find((p) => p.id === "face_base")!.turned!.up!.offsets.map(Math.abs)), far = nods(1.8), tamed = deepHead(far, done.pictures).model;
  expect(roundTrip(far).stretch).toBeGreaterThan(0.1);
  expect(up(tamed)).toBeLessThan(up(far)); expect(roundTrip(tamed).stretch).toBeLessThan(0.1);
  expect(up(deepHead(nods(0.7), done.pictures).model)).toBeCloseTo(up(nods(0.7)), 2);
});

test("an ear without an opening stays in one stiff piece, and human ears are left whole", () => {
  const plain = new Map(drawn); for (const s of ["img_left", "img_right"]) { const t = drawn.get(`ear_${s}`)!, data = t.data.slice(); for (let i = 0; i < data.length; i += 4) if (data[i + 3]) data.set(FUR, i); plain.set(`ear_${s}`, { ...t, data }); }
  expect(earOpening(plain.get("ear_img_left")!, 1)).toBe(false); expect(earOpening(drawn.get("ear_img_left")!, 1)).toBe(true);
  const ids = (m: Model) => m.parts.map((p) => p.id).filter((id) => id.startsWith("ear"));
  expect(ids(deepHead(before, plain).model)).toEqual(["ear_img_left", "ear_img_right"]);
  const human = { ...before, parts: [...before.parts.filter((p) => p.role === "ear"), ...before.parts.filter((p) => p.role !== "ear")] };
  expect(ids(deepHead(human, drawn).model)).toEqual(["ear_img_left", "ear_img_right"]);
});

test("a hat still hides the whole ear", () => {
  const m = structuredClone(before); m.props = [{ id: "cap", label: "Cap", follows: "head", on: true, hides: ["ear_img_left"] }] as Model["props"];
  m.parts.push({ ...structuredClone(part("brow_img_left", before)), id: "cap_top", role: "plain", side: undefined, prop: "cap" });
  const { model } = deepHead(m, new Map([...drawn, ["cap_top", drawn.get("brow_img_left")!]]));
  expect(model.props![0].hides).toEqual(["", "_more", "_inner", "_tuft", "_flap"].map((s) => `ear_img_left${s}`));
});

test("the finish check asks for it, until it is done", async () => {
  const says = async (m: Model, p: Map<string, Rgba>) => (await checkFinish(m, async () => p)).filter((f) => ["turns", "ears"].includes(f.check)).map((f) => f.says).join("\n");
  const flat = await says(before, drawn);
  expect(flat).toMatch(/ears.*one flat piece.*--layers/s);
  expect(await says(done.model, done.pictures)).toBe("");
});

test("a hair clip comes off its lock and lies on top of the others, and a wrong box is refused", () => {
  const hair = drawn.get("front_hair")!, data = hair.data.slice(); for (let y = 60; y < 90; y++) for (let x = 60; x < 90; x++) data.set([250, 250, 250, 255], (y * hair.width + x) * 4);
  const p = new Map([...drawn, ["front_hair", { ...hair, data }]]), lifted = liftClip(before, p, "front_hair", { x: 140, y: 60, w: 20, h: 20 }), t = lifted.pictures.get("hair_clip")!;
  expect(lifted.model.parts.findIndex((q) => q.id === "hair_clip")).toBe(before.parts.findIndex((q) => q.id === "front_hair") + 1);
  expect(t.data[(75 * t.width + 75) * 4 + 3]).toBe(255); expect(t.data[(120 * t.width + 75) * 4 + 3]).toBe(0);
  expect(deepHead(lifted.model, lifted.pictures).model.parts.some((q) => q.id === "hair_clip")).toBe(true);
  expect(() => liftClip(before, drawn, "front_hair", { x: 140, y: 60, w: 20, h: 20 })).toThrow(/nothing light/); expect(() => liftClip(before, p, "nope", { x: 0, y: 0, w: 1, h: 1 })).toThrow(/no front hair/);
});

test("a nose painted with the mouth stays stiff, and moves farther than the mouth", () => {
  const old = before.parts.find((p) => p.role === "mouth")!, eyes = before.parts.find((p) => p.role === "eye_white")!.box, box = { ...old.box, y: eyes.y + eyes.h / 2 }, part = { ...old, box, mesh: gridMesh(box, box.h / 10), turned: undefined }, model = { ...before, parts: before.parts.map((p) => (p === old ? part : p)) }, w = Math.round(part.box.w * 2), h = Math.round(part.box.h * 2), data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = Math.round(w * 0.4); x < w * 0.6; x++) if (y < h * 0.3 || y > h * 0.75) data.set([200, 90, 90, 255], (y * w + x) * 4);
  const turned = deepHead(model, new Map([...drawn, [part.id, { width: w, height: h, data }]])).model.parts.find((p) => p.id === part.id)!, v = turned.mesh.vertices, o = turned.turned!.right!.offsets;
  const move = (from: number, to: number) => { const all: number[] = []; for (let i = 0; i < v.length; i += 2) { const at = (v[i + 1] - part.box.y) / part.box.h; if (Math.abs(v[i] - v[0]) < 0.01 && at >= from && at <= to) all.push(o[i]); } return all; };
  const nose = move(0, 0.29), mouth = move(0.76, 1);
  expect(nose.length).toBeGreaterThan(1); expect(Math.max(...nose) - Math.min(...nose)).toBeLessThan(0.01); expect(nose[0]).toBeGreaterThan(mouth[0]);
});

test("after the hair is cut in locks, doing it again leaves no copy of the old hair behind the face", () => {
  const once = deepHead(before, drawn), hair = once.model.parts.find((p) => p.id === "front_hair")!, lock = { ...hair, id: "lock_a", file: "parts/lock_a.png", lock: { root: [hair.box.x, hair.box.y] as [number, number], tip: [hair.box.x, hair.box.y + hair.box.h] as [number, number], spring: 1, give: 0.8 } };
  const cut = { ...once.model, parts: once.model.parts.map((p) => (p === hair ? lock : p)) }, again = deepHead(cut, new Map([...once.pictures, ["lock_a", drawn.get("front_hair")!]])).model.parts;
  expect(once.model.parts.some((p) => p.id === "front_hair_behind")).toBe(true);
  expect(again.some((p) => p.id === "front_hair_behind")).toBe(false); expect(again.some((p) => p.id === "lock_a_behind")).toBe(true);
  expect(again.find((p) => p.id === "lock_a")!.turned!.left!.file).toBe("parts/lock_a-far-left.png");
});

test("clothes from before the ears came in layers hide every layer when they come back on", () => {
  const once = deepHead(before, drawn), dressed = { ...once.model, outfits: [{ id: "cap", label: "Cap", parts: {}, hides: ["ear_img_left"] }] } as Model, layers = once.model.parts.filter((p) => p.id.startsWith("ear_img_left")).map((p) => p.id);
  const again = deepHead(dressed, once.pictures).model;
  expect(layers.length).toBeGreaterThan(4); expect([...again.outfits![0].hides!].sort()).toEqual([...layers].sort());
  expect(deepHead(again, once.pictures).model).toEqual(again);
});

test("fur with light and shade on it is still fur, also with a thin rim and a gold ornament on it", () => {
  const w = 220, h = 260, ear = (paint: (x: number, y: number, inside: number) => number[] | null): Rgba => { const data = new Uint8Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const half = (y - 10) * 0.42, c = paint(x, y, half - Math.abs(x - 110)); if (c && y > 10 && y < 250) data.set([...c, 255], (y * w + x) * 4); } return { width: w, height: h, data }; };
  const dark = [64, 26, 87], bright = [120, 52, 166], pink = [230, 150, 165], gold = [225, 160, 70];
  const shaded = ear((x, y, inside) => (inside < 0 ? null : inside > 14 && y > 70 && y < 215 ? pink : x > 120 ? bright : dark));
  const open = findOpening(shaded, 0.6)!, at = (x: number, y: number) => open.open[y * w + x];
  expect(at(110, 160)).toBe(1); expect(at(110, 40)).toBe(0); expect(at(150, 125)).toBe(0); expect(at(110, 235)).toBe(0);
  const jewel = ear((x, y, inside) => (y > 190 ? (Math.abs(x - 110) < 50 ? gold : null) : inside < 0 ? null : inside > 14 && y > 70 && y < 170 ? pink : dark)), seen = findOpening(jewel, 0.6)!;
  expect(seen.open[130 * w + 110]).toBe(1); expect(seen.open[40 * w + 110]).toBe(0);
});
