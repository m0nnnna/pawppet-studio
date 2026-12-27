import { expect, test } from "vitest";
import type { Rgba } from "../../src/images.ts";
import { checkModel, type Model, type Part } from "../../src/model/format.ts";
import { checkFinish, edgeWidth, type Finding } from "../../src/studio/finish.ts";
import { roundTurns } from "../../src/studio/heads.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { kit } from "../model/kit.ts";

type Paint = (part: Part, x: number, y: number) => number[] | null;
/** A picture `scale` times as large as its place. `paint` gives the colour at a spot of the canvas, or null where it is clear. */
function picture(p: Part, scale: number, paint: Paint): Rgba {
  const width = p.box.w * scale, height = p.box.h * scale, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const c = paint(p, p.box.x + (x + 0.5) / scale, p.box.y + (y + 0.5) / scale); if (c) data.set([...c, 255], (y * width + x) * 4); }
  return { width, height, data };
}
const stripes: Paint = (p, x) => {
  const { x: left, y: top, w, h } = p.box;
  if (p.role === "lash") return null;
  return Math.floor((x - left) / 9) % 2 ? [250, 220, 210] : [40, 20, 30];
};
const round: Paint = (p, x, y) => (p.role !== "iris" ? stripes(p, x, y) : ((x - p.box.x - p.box.w / 2) / (p.box.w / 2)) ** 2 + ((y - p.box.y - p.box.h / 2) / (p.box.h / 2)) ** 2 <= 1 ? [200, 120, 30] : null);
const check = (model: Model, { scale = 4, paint = round, change = (r: Rgba) => r } = {}) =>
  checkFinish(checkModel(model), async (m) => new Map(m.parts.map((p) => [p.id, change(picture(p, scale, paint))])));
const about = (all: Finding[], what: Finding["check"]) => all.filter((f) => f.check === what).map((f) => f.says).join("\n");

/** Every pixel becomes a block of pixels with soft steps between them, as when a small picture is enlarged. */
function enlarged(small: Rgba, by: number): Rgba {
  const width = small.width * by, height = small.height * by, data = new Uint8Array(width * height * 4), at = (x: number, y: number, c: number) => small.data[(Math.min(small.height - 1, Math.max(0, y)) * small.width + Math.min(small.width - 1, Math.max(0, x))) * 4 + c];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = (x + 0.5) / by - 0.5, v = (y + 0.5) / by - 0.5, x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
    for (let c = 0; c < 4; c++) data[(y * width + x) * 4 + c] = Math.round((at(x0, y0, c) * (1 - fx) + at(x0 + 1, y0, c) * fx) * (1 - fy) + (at(x0, y0 + 1, c) * (1 - fx) + at(x0 + 1, y0 + 1, c) * fx) * fy);
  }
  return { width, height, data };
}

test("large drawings are sharp enough, small ones are named", async () => {
  expect(about(await check(kit()), "sharp")).toBe("");
  const says = about(await check(kit(), { scale: 1 }), "sharp");
  expect(says).toMatch(/hair/); expect(says).toMatch(/face/); expect(says).toMatch(/torso/); expect(says).not.toMatch(/_/);
});

test("a small drawing that was only enlarged does not count as sharp", async () => {
  const small = picture(kit().parts.find((p) => p.id === "front_hair")!, 1, stripes);
  expect(edgeWidth(small)).toBeLessThan(1.6); expect(edgeWidth(enlarged(small, 4))).toBeGreaterThan(3.5);
  const says = about(await checkFinish(kit(), async (m) => new Map(m.parts.map((p) => [p.id, p.id === "front_hair" ? enlarged(small, 4) : picture(p, 4, round)]))), "sharp");
  expect(says).toMatch(/hair/); expect(says).not.toMatch(/torso/);
});

test("skin that fades out around a mouth is not soft", async () => {
  const fade = (r: Rgba): Rgba => { const data = r.data.slice(); for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) data[(y * r.width + x) * 4 + 3] = Math.min(255, Math.min(x, y, r.width - 1 - x, r.height - 1 - y) * 20); return { ...r, data }; };
  const mouths = await checkFinish(kit(), async (m) => new Map(m.parts.map((p) => { const own = picture(p, 4, round); return [p.id, p.role === "mouth_state" ? fade(own) : own]; })));
  expect(about(mouths, "sharp")).toBe("");
});

test("pupils that slip under the lids are found, and eyes that travel less far are fine", async () => {
  const heavy: Paint = (p, x, y) => (p.role === "lash" ? (y < p.box.y + 12 ? [30, 10, 20] : null) : round(p, x, y)), low = kit(); low.rig.glance = [0.1, 0.1];
  expect(about(await check(kit(), { paint: heavy }), "eyes")).toMatch(/up/); expect(about(await check(low, { paint: heavy }), "eyes")).toBe("");
});

test("an eye that is not a whole circle is found", async () => {
  const cut: Paint = (p, x, y) => (p.id === "iris_img_left" && y < p.box.y + p.box.h * 0.45 && x > p.box.x + p.box.w * 0.4 ? null : round(p, x, y)), still = kit(); still.rig.glance = [0, 0];
  expect(about(await check(still, { paint: cut }), "eyes")).toMatch(/left.*whole circle/); expect(about(await check(still), "eyes")).toBe("");
});

test("hair in one piece is found, front and back, but nobody needs hair", async () => {
  expect(about(await check(kit()), "hair")).toMatch(/front.*back/);
  const locks = kit(); locks.parts = locks.parts.flatMap((p) => (p.role === "front_hair" || p.role === "back_hair" ? [0, 1, 2].map((i) => ({ ...p, id: `${p.id}_${i}`, lock: { root: [200, 60] as [number, number], tip: [180 + i * 20, 180] as [number, number], spring: i } })) : [p]));
  expect(about(await check(locks), "hair")).toBe(""); expect(about(await check(kit(["front_hair", "back_hair"])), "hair")).toBe("");
});

test("a head without turns, and one that pulls the face or the neck, are found", async () => {
  expect(about(await check(kit()), "turns")).toMatch(/no turns/);
  const drawn = kit(), sides = (p: Part, by: (x: number, y: number) => number[]) => Object.fromEntries(["left", "right", "up", "down"].map((s) => { const o: number[] = []; for (let i = 0; i < p.mesh.vertices.length; i += 2) o.push(...by(p.mesh.vertices[i], p.mesh.vertices[i + 1])); return [s, { offsets: o }]; }));
  const HEAD = ["back_hair", "front_hair", "face", "eye_white", "iris", "lash", "brow", "ear", "mouth", "neck"];
  for (const p of drawn.parts) if (HEAD.includes(p.role)) p.turned = sides(p, (x) => [(x - 200) * 0.4, 0]);
  const says = about(await check(drawn), "turns"); expect(says).toMatch(/stretch/); expect(says).toMatch(/neck/);
  expect(says).toMatch(/slides around/);
  expect(about(await check(roundTurns(drawn)), "turns")).toBe("");
});

test("a head that sits too high on its neck is found", async () => {
  const long = kit(); long.rig.shoulders = 236; expect(about(await check(long), "neck")).toMatch(/too long.*--lower/);
  long.rig.shoulders = 222; expect(about(await check(long), "neck")).not.toMatch(/too long/);
  // Seen from the front a bit more may show than on someone who bends toward a screen.
  long.rig.shoulders = 229; expect(about(await check(long), "neck")).not.toMatch(/too long/);
  long.rig.screen = "left"; expect(about(await check(long), "neck")).toMatch(/too long/);
});

test("a gap that opens at the neck when the head tilts is found in the clothes where it happens", async () => {
  // The dress has a notch that the neck fills exactly, so any swing of the neck opens it.
  const notch: Paint = (p, x, y) => (p.id === "torso" && x > 180 && x < 220 && y < 262 ? null : [220, 180, 170]);
  const snug = kit(), torso = snug.parts.find((p) => p.id === "torso")!; torso.box = { x: 100, y: 205, w: 200, h: 315 }; torso.mesh = gridMesh(torso.box, 10);
  const says = about(await check(snug, { paint: notch }), "neck"); expect(says).toMatch(/usual clothes/);
  expect(about(await check(kit(), { paint: () => [220, 180, 170] }), "neck")).toBe("");
});

test("missing joints are named per outfit, and every finding says which manual helps", async () => {
  const dressed = kit(), torso = dressed.parts.find((p) => p.id === "torso")!; dressed.outfits = [{ id: "dress", label: "Red dress", parts: { torso: { file: "parts/dress.png", box: torso.box, mesh: torso.mesh } } }];
  const all = await check(dressed, { scale: 1 }); expect(about(all, "joints")).toMatch(/usual clothes.*elbow[\s\S]*Red dress.*elbow/i);
  for (const f of all) expect(f.manual).toMatch(/^docs\/manuals\/[\w-]+\.md$/);
});
