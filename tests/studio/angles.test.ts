import { beforeAll, expect, test } from "vitest";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composite, emptyCanvas, flatten, loadRgba, maskFromAlpha, saveRgba, type Rgba } from "../../src/images.ts";
import type { Model } from "../../src/model/format.ts";
import { neutral } from "../../src/model/params.ts";
import { onMouth } from "../../src/studio/angles.ts";
import { importRun } from "../../src/studio/import.ts";
import { loadTextures, renderPose } from "../../src/studio/render.ts";
import { CHARACTER, differing, draw, drawRun, H, W } from "./fixture.ts";

const HEAD = ["back_hair", "face_base", "ears", "eyes", "irises", "lashes", "brows", "mouth_nose", "front_hair"];
const layer = (names: string[]) => composite(names.map((n) => CHARACTER[`parts/${n}`]));
/** The character with its head moved sideways and its skin tinted, as another drawing of it would be. */
function turnedDrawing(dx: number, mouthUp = 0, lips = CHARACTER["parts/mouth_nose"]!): Rgba {
  const lifted = emptyCanvas(W, H);
  for (let y = 0; y < H; y++) // only the mouth, not the nose above it
    lifted.data.set(lips.data.slice(y * W * 4, (y + 1) * W * 4), (y < 185 ? y : y - mouthUp) * W * 4);
  const head = composite(HEAD.map((n) => (n === "mouth_nose" ? lifted : CHARACTER[`parts/${n}`]))), moved = emptyCanvas(W, H);
  for (let y = 0; y < H; y++)
    for (let x = Math.max(0, dx); x < Math.min(W, W + dx); x++) {
      const px = head.data.slice((y * W + x - dx) * 4, (y * W + x - dx) * 4 + 4);
      if (px[0] === 250 && px[1] === 215) px.set([250, 190, 160]);
      moved.data.set(px, (y * W + x) * 4);
    }
  return flatten(composite([layer(["behind_body", "neck"]), moved, layer(["torso"])]), [255, 255, 255]);
}

let run: string, dir: string, model: Model, textures: Map<string, Rgba>;
const sheet = layer(["behind_body", "neck", ...HEAD, "torso"]), left = turnedDrawing(-9), right = turnedDrawing(9);
beforeAll(async () => {
  run = await mkdtemp(join(tmpdir(), "run-"));
  await drawRun(run, { sheet });
  await mkdir(join(run, "angles"));
  await saveRgba(left, join(run, "angles/left.png"));
  await saveRgba(right, join(run, "angles/right.png"));
  ({ dir, model } = await importRun(run, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" }));
  textures = await loadTextures(dir, model);
});
const part = (id: string) => model.parts.find((p) => p.id === id)!;

test("every head part follows the drawing, and the body does not", () => {
  for (const id of ["face_base", "front_hair", "iris_img_left", "mouth_a", "eye_closed_img_right", "ear_img_left"]) {
    const { offsets } = part(id).turned!.left!, xs = offsets.filter((_, i) => i % 2 === 0).sort((a, b) => a - b);
    expect(xs[xs.length >> 1], id).toBeGreaterThan(-11);
    expect(xs[xs.length >> 1], id).toBeLessThan(-7);
  }
  expect(part("torso").turned).toBeUndefined();
  expect(part("behind_body").turned).toBeUndefined();
});

test("head parts share one grid, so neighbours bend exactly alike", () => {
  const cell = Math.round(W / 108);
  for (const p of model.parts.filter((q) => q.turned))
    expect(p.mesh.vertices.every((v, i) => v % cell === 0 || v === (i % 2 ? H : W)), p.id).toBe(true);
});

test("a full turn looks like the drawing, and facing forward still looks like the sheet", () => {
  const white = (img: Rgba) => flatten(img, [255, 255, 255]);
  const before = differing(white(sheet), left, 40);
  expect(differing(white(renderPose(model, textures, { ...neutral(), ParamAngleX: -30 })), left, 40)).toBeLessThan(before * 0.3);
  expect(differing(white(renderPose(model, textures, neutral())), white(sheet), 40)).toBeLessThan(0.01);
});

test("parts take the drawing's colours where they show, and keep their own where they are hidden", async () => {
  const { box, turned } = part("face_base"), own = await loadRgba(join(dir, part("face_base").file)), now = await loadRgba(join(dir, turned!.left!.file!));
  expect([now.width, now.height]).toEqual([own.width, own.height]);
  const at = (img: Rgba, x: number, y: number) => [...img.data.slice(((y - box.y) * box.w + x - box.x) * 4, ((y - box.y) * box.w + x - box.x) * 4 + 4)];
  expect(Math.abs(at(now, 200, 165)[1] - 190)).toBeLessThan(4); // open skin: the new tint
  expect(at(now, 200, 80)).toEqual(at(own, 200, 80)); // under the hair: no hair colour bleeds in
  expect(at(now, 172, 148)).toEqual(at(own, 172, 148)); // under the eye
  expect(part("mouth_a").turned!.left!.file).toBeUndefined();
});

test("facing forward shows the sheet itself, even where the parts are stacked differently", async () => {
  await saveRgba(draw(["box", 135, 40, 40, 45, [230, 220, 240]], ["box", 225, 40, 40, 45, [230, 220, 240]]), join(run, "parts/ears.png"));
  const m = await importRun(run, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit", ears: "front" });
  expect(differing(renderPose(m.model, await loadTextures(m.dir, m.model), neutral()), sheet, 12)).toBeLessThan(0.002);
});

test("the area kept clear around the mouth does not reach the neck", async () => {
  const other = await mkdtemp(join(tmpdir(), "run-"));
  await drawRun(other, { sheet, "parts/neck": draw(["box", 180, 190, 40, 70, [180, 120, 110]]), "angles/right": right, "angles/left": left });
  const m = await importRun(other, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" });
  const img = renderPose(m.model, await loadTextures(m.dir, m.model), neutral());
  for (let y = 222; y < 250; y++) expect(img.data[(y * W + 200) * 4], `row ${y}`).toBe(230);
});

test("soft edges between parts do not let old paint or the background through", async () => {
  const soft = structuredClone(CHARACTER["parts/face_base"]), rest = await mkdtemp(join(tmpdir(), "run-"));
  for (let y = 190; y < 220; y++) for (let x = 180; x < 220; x++) if (soft.data[(y * W + x) * 4 + 3]) soft.data[(y * W + x) * 4 + 3] = 140;
  const neck = draw(["box", 180, 190, 40, 70, [40, 200, 40]]);
  await drawRun(rest, { sheet, "parts/face_base": soft, "parts/neck": neck, "angles/right": right, "angles/left": left });
  const m = await importRun(rest, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" }), tex = await loadTextures(m.dir, m.model);
  const px = (angle: number, x: number) => [...renderPose(m.model, tex, { ...neutral(), ParamAngleX: angle }).data.slice((210 * W + x) * 4, (210 * W + x) * 4 + 4)];
  for (const [angle, x, want] of [[0, 200, [250, 215, 195, 255]], [-30, 191, [250, 190, 160, 255]]] as const)
    px(angle, x).forEach((v, c) => expect(Math.abs(v - want[c]), `${angle} channel ${c}`).toBeLessThan(6));
});

test("the outline may grow a little past the part, softly", async () => {
  const more = await mkdtemp(join(tmpdir(), "run-"));
  // A lock of hair sticking out 4 px further than the hair on the sheet.
  await drawRun(more, { sheet, "angles/right": right, "angles/left": flatten(composite([left, draw(["box", 107, 110, 8, 20, [60, 20, 80]])]), [255, 255, 255]) });
  const m = await importRun(more, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" });
  const tex = await loadTextures(m.dir, m.model), alpha = (angle: number) => renderPose(m.model, tex, { ...neutral(), ParamAngleX: angle }).data[(120 * W + 110) * 4 + 3];
  expect(alpha(-30)).toBeGreaterThan(200);
  expect(alpha(0)).toBe(0);
});

test("a line drawn in a new place replaces the old one, right up to the part's edge", async () => {
  const { box, turned, file } = part("mouth_nose"), now = await loadRgba(join(dir, turned!.left!.file!)), own = await loadRgba(join(dir, file));
  const redrawn = await mkdtemp(join(tmpdir(), "run-"));
  await drawRun(redrawn, { sheet, "angles/right": right, "angles/left": flatten(composite([left, draw(["box", 186, 169, 10, 10, [250, 190, 160]])]), [255, 255, 255]) });
  const again = await importRun(redrawn, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" });
  const bare = await loadRgba(join(again.dir, turned!.left!.file!));
  const ink = (img: Rgba) => { let n = 0; for (let y = 0; y < 182 - box.y; y++) for (let x = 0; x < box.w; x++) { const i = (y * box.w + x) * 4; if (img.data[i + 3] > 128 && img.data[i] < 120) n++; } return n; };
  expect(ink(own)).toBeGreaterThan(10);
  expect(ink(now)).toBeGreaterThan(8);
  expect(ink(bare)).toBe(0); // the nose is gone in this drawing
});

test("the outline comes from the drawing too", async () => {
  const cut = await mkdtemp(join(tmpdir(), "run-"));
  await drawRun(cut, { sheet, "angles/right": right, "angles/left": flatten(composite([left, draw(["box", 100, 100, 30, 30, [255, 255, 255]])]), [255, 255, 255]) });
  const m = await importRun(cut, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" });
  const shown = renderPose(m.model, await loadTextures(m.dir, m.model), { ...neutral(), ParamAngleX: -30 });
  expect(shown.data[(115 * W + 122) * 4 + 3]).toBeLessThan(40);
});

test("a drawing of another size is refused before anything is written", async () => {
  await saveRgba(emptyCanvas(50, 50), join(run, "angles/right.png"));
  await expect(importRun(run, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" })).rejects.toThrow(/angles\/right.*size/);
});

test("one drawing alone is not used, and says so", async () => {
  const half = await mkdtemp(join(tmpdir(), "run-"));
  await drawRun(half, { sheet, "angles/left": left });
  const m = await importRun(half, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" });
  expect(m.warnings.join()).toMatch(/both.*left.*right/i);
  expect(m.model.parts.every((p) => !p.turned)).toBe(true);
});

test("ink from soft hair edges and a faint mouth is not copied onto the face behind", async () => {
  const hair = structuredClone(CHARACTER["parts/front_hair"]), faint = draw(["box", 190, 192, 20, 3, [40, 10, 20]]);
  for (let x = 148; x < 252; x++) { const i = (109 * W + x) * 4; hair.data[i + 3] = 150; }
  for (let i = 3; i < faint.data.length; i += 4) if (faint.data[i]) faint.data[i] = 150;
  const soft = composite([layer(["behind_body", "neck", ...HEAD.filter((n) => !["front_hair", "mouth_nose"].includes(n))]), faint, hair, layer(["torso"])]);
  const other = await mkdtemp(join(tmpdir(), "run-"));
  await drawRun(other, { sheet: soft, "parts/front_hair": hair, "parts/mouth_nose": faint, "angles/left": left, "angles/right": right });
  const m = await importRun(other, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" }), face = m.model.parts.find((p) => p.id === "face_base")!;
  const img = await loadRgba(join(m.dir, face.file)), at = (x: number, y: number) => [...img.data.slice(((y - face.box.y) * face.box.w + x - face.box.x) * 4).slice(0, 3)];
  expect(at(200, 109)).toEqual([250, 215, 195]);
  expect(at(200, 193)).toEqual([250, 215, 195]);
  expect(differing(renderPose(m.model, await loadTextures(m.dir, m.model), neutral()), soft, 12)).toBeLessThan(0.002);
});

test("a gap in the hair stays see-through, though it touches no edge of the picture", async () => {
  const gap = (dx: number): Rgba => {
    const img = dx ? structuredClone(turnedDrawing(dx)) : structuredClone(sheet);
    for (let y = 150; y < 162; y++) for (let x = 129 + dx; x < 139 + dx; x++) img.data.set(dx ? [255, 255, 255, 255] : [0, 0, 0, 0], (y * W + x) * 4);
    return img;
  };
  const cut = (n: string) => { const img = structuredClone(CHARACTER[`parts/${n}`]); for (let y = 150; y < 162; y++) for (let x = 129; x < 139; x++) img.data[(y * W + x) * 4 + 3] = 0; return img; };
  const holed = await mkdtemp(join(tmpdir(), "run-"));
  await drawRun(holed, { sheet: gap(0), "parts/back_hair": cut("back_hair"), "parts/front_hair": cut("front_hair"), "angles/left": gap(-9), "angles/right": gap(9) });
  const m = await importRun(holed, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" }), tex = await loadTextures(m.dir, m.model);
  for (const [angle, x] of [[-30, 122], [-30, 125], [30, 140], [30, 143]]) expect(renderPose(m.model, tex, { ...neutral(), ParamAngleX: angle }).data[(156 * W + x) * 4 + 3], `${angle}`).toBeLessThan(40);
});

test("the soft edge of the clothes is not taken for hair", async () => {
  // Clothes that reach up beside the hair, with a soft edge towards it.
  const torso = composite([CHARACTER["parts/torso"], draw(["box", 90, 115, 30, 145, [50, 50, 60]])]);
  for (let y = 115; y < 250; y++) torso.data[(y * W + 119) * 4 + 3] = 120;
  const dressed = composite([sheet, torso]), over = (d: Rgba) => flatten(composite([d, torso]), [255, 255, 255]);
  const other = await mkdtemp(join(tmpdir(), "run-"));
  await drawRun(other, { sheet: dressed, "parts/torso": torso, "angles/left": over(left), "angles/right": over(right) });
  const m = await importRun(other, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" });
  for (const p of m.model.parts.filter((q) => ["back_hair", "front_hair", "face"].includes(q.role))) {
    const img = await loadRgba(join(m.dir, p.file));
    for (let y = 120; y < 145; y++) for (let x = 116; x < 120; x++) {
      if (x < p.box.x || y < p.box.y || x >= p.box.x + p.box.w || y >= p.box.y + p.box.h) continue;
      const i = ((y - p.box.y) * p.box.w + x - p.box.x) * 4;
      expect(img.data[i + 3] && img.data[i] < 58 ? "clothes" : "", `${p.id} ${x},${y}`).toBe("");
    }
  }
});

test("jaw ink that reaches past the face is not copied onto the neck", async () => {
  const inked = composite([sheet, draw(["box", 185, 219, 30, 2, [40, 10, 20]])]);
  const other = await mkdtemp(join(tmpdir(), "run-"));
  await drawRun(other, { sheet: inked, "angles/left": left, "angles/right": right });
  const m = await importRun(other, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" }), neck = m.model.parts.find((p) => p.id === "neck")!;
  const img = await loadRgba(join(m.dir, neck.file));
  expect(img.data[((220 - neck.box.y) * neck.box.w + 200 - neck.box.x) * 4]).toBe(230);
});

test("drawings of looking up and down are used when both are there", async () => {
  const both = await mkdtemp(join(tmpdir(), "run-")), drawings = { sheet, "angles/left": left, "angles/right": right, "angles/up": left };
  await mkdir(join(both, "angles"));
  await drawRun(both, drawings);
  const one = await importRun(both, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" });
  expect(one.warnings.join()).toMatch(/both.*up.*down/i);
  expect(Object.keys(one.model.parts.find((p) => p.id === "face_base")!.turned!).sort()).toEqual(["left", "right"]);
  await drawRun(both, { ...drawings, "angles/down": right });
  const two = await importRun(both, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" });
  expect(Object.keys(two.model.parts.find((p) => p.id === "face_base")!.turned!).sort()).toEqual(["down", "left", "right", "up"]);
});

test("the height of the closed mouth is remembered, so it can open from there", () => {
  expect(model.rig.mouthLine).toBeGreaterThan(191);
  expect(model.rig.mouthLine).toBeLessThan(196);
});

test("a speck too faint to see does not move the mouth line", async () => {
  const specked = structuredClone(CHARACTER["parts/mouth_nose"])!, other = await mkdtemp(join(tmpdir(), "run-"));
  specked.data.set([20, 20, 20, 30], ((H - 2) * W + 200) * 4);
  await drawRun(other, { "parts/mouth_nose": specked });
  expect((await importRun(other, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" })).model.rig.mouthLine).toBe(model.rig.mouthLine);
});

test("a mouth that moves further than the face around it is still followed", async () => {
  const other = await mkdtemp(join(tmpdir(), "run-"));
  await mkdir(join(other, "angles"));
  // Thin and pale, so the motion of everything else drowns it out.
  const thin = draw(["box", 194, 193, 12, 1, [170, 120, 115]], ["box", 198, 172, 4, 4, [90, 40, 40]]);
  const front = composite([layer(["behind_body", "neck"]), ...HEAD.map((n) => (n === "mouth_nose" ? thin : CHARACTER[`parts/${n}`]!)), layer(["torso"])]);
  await drawRun(other, { sheet: front, "parts/mouth_nose": thin, "angles/left": turnedDrawing(-9, 5, thin), "angles/right": turnedDrawing(9, 0, thin) });
  const m = await importRun(other, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit" });
  const { mesh, turned } = m.model.parts.find((p) => p.id === "mouth_nose")!, near = (x: number, y: number) => {
    let best = 0;
    const far = (k: number) => Math.hypot(mesh.vertices[k] - x, mesh.vertices[k + 1] - y);
    for (let k = 0; k < mesh.vertices.length; k += 2) if (far(k) < far(best)) best = k;
    return turned!.left!.offsets.slice(best, best + 2);
  };
  expect(near(200, 193)[0]).toBeCloseTo(-9, -0.5);
  expect(Math.abs(near(200, 193)[1] + 5)).toBeLessThan(1.2);
  expect(Math.abs(near(200, 174)[1])).toBeLessThan(1.5); // the nose stays with the face
});

test("a mouth that moves much further than the face is followed too, without folding the skin around it", async () => {
  const other = await mkdtemp(join(tmpdir(), "run-"));
  await mkdir(join(other, "angles"));
  // Drawn again, the line is a little slanted and paler in the middle, so it never matches exactly.
  const LINE: [number, number, number] = [120, 70, 80], thin = draw(["box", 194, 193, 12, 1, LINE]), moved = (dx: number, dy: number) => draw(["box", 194 + dx, 194 + dy, 5, 1, LINE], ["box", 201 + dx, 193 + dy, 5, 1, LINE]);
  const drawn = (mouth: Rgba) => composite([layer(["behind_body", "neck"]), ...HEAD.map((n) => (n === "mouth_nose" ? mouth : CHARACTER[`parts/${n}`]!)), layer(["torso"])]);
  await drawRun(other, { sheet: drawn(thin), "parts/mouth_nose": thin, "angles/left": drawn(moved(-12, 0)), "angles/right": drawn(moved(12, 0)) });
  const m = await importRun(other, await mkdtemp(join(tmpdir(), "models-")), { drawnTurns: true, name: "kit", screen: "left" });
  const { mesh: { vertices: v }, turned } = m.model.parts.find((p) => p.id === "face_base")!, o = turned!.left!.offsets;
  let best = 0;
  for (let k = 0; k < v.length; k += 2) if (Math.hypot(v[k] - 200, v[k + 1] - 193) < Math.hypot(v[best] - 200, v[best + 1] - 193)) best = k;
  expect(Math.abs(o[best] + 12)).toBeLessThan(1.5);
  // The whole line moves as one, or it would come out crooked.
  for (let k = 0; k < v.length; k += 2) if (Math.abs(v[k] - 200) <= 6 && Math.abs(v[k + 1] - 193.5) < 2) expect(Math.hypot(o[k] - o[best], o[k + 1] - o[best + 1])).toBeLessThan(0.2);
  // The jaw did not move in the drawing, so it stays where it is, however near the mouth comes.
  const jaw = (x: number, y: number) => { let b = 0; for (let k = 0; k < v.length; k += 2) if (Math.hypot(v[k] - x, v[k + 1] - y) < Math.hypot(v[b] - x, v[b + 1] - y)) b = k; return Math.hypot(o[b], o[b + 1]); };
  const { box } = m.model.parts.find((p) => p.id === "face_base")!, chin = await loadRgba(join(other, "parts/face_base.png"));
  let low = 0;
  for (let y = 0; y < H; y++) if (chin.data[(y * W + 200) * 4 + 3] > 128) low = y;
  expect(low).toBeLessThan(box.y + box.h);
  expect(jaw(200, low)).toBeLessThan(1);
  // Neighbours in a row stay in order.
  for (let k = 2; k < v.length; k += 2) if (v[k + 1] === v[k - 1] && v[k] > v[k - 2]) expect(v[k] + o[k]).toBeGreaterThan(v[k - 2] + o[k - 2]);
});

test("no second piece of the mouth is picked up where the motion around it was measured wrong", () => {
  const SKIN: [number, number, number] = [250, 220, 210], LINE: [number, number, number] = [120, 70, 80], skin = draw(["box", 100, 100, 200, 200, SKIN]);
  const at = (x: number, y: number) => composite([skin, draw(["box", x, y, 12, 1, LINE])]), from = at(194, 193), to = at(182, 194);
  const face = maskFromAlpha(skin, 128), motion = onMouth((x) => (x < 188 ? [30, 3] : [2, 3]), { x: 200, y: 193.5, half: 6 }, from, to, face);
  const twice: string[] = [];
  for (let y = 180; y < 210; y++) for (let x = 170; x < 230; x++) {
    const [dx, dy] = motion(x, y), sx = Math.round(x + dx), sy = Math.round(y + dy);
    if (to.data[(sy * W + sx) * 4 + 1] < 150 && (Math.abs(x - 199.5) > 8 || Math.abs(y - 193) > 2)) twice.push(`${x},${y}`);
  }
  expect(motion(200, 193)[0]).toBeCloseTo(-12, 0);
  expect(twice).toEqual([]);
});

test("only someone at a screen gets the search for the mouth line, so the others keep their turns", () => {
  const SKIN: [number, number, number] = [250, 220, 210], LINE: [number, number, number] = [120, 70, 80], skin = draw(["box", 100, 100, 200, 200, SKIN]);
  const at = (x: number, y: number) => composite([skin, draw(["box", x, y, 12, 1, LINE])]), motion = () => [2, 3] as [number, number];
  expect(onMouth(motion, { x: 200, y: 193.5, half: 6 }, at(194, 193), at(182, 194))(200, 193)).toEqual([2, 3]);
});
