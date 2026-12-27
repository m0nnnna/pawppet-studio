// Free. Puts a hat, or anything else to wear, on any character. The manual is docs/manuals/hats.md.
//   npx tsx tools/hat.ts look <model> <out.png> [parts to leave out, with commas]   the head at rest with a grid of positions
//   npx tsx tools/hat.ts bare <model> <out.png> [parts to leave out]                the whole picture on green, to draw on
//   npx tsx tools/hat.ts try <settings.json>                                        on a copy in out/hats, with a picture of eight positions
//   npx tsx tools/hat.ts put <settings.json>                                        on the real character, after a backup
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import sharp from "sharp";
import { writeWhole } from "../src/files.ts";
import { bbox, crop, flatten, loadRgba, maskFromAlpha, saveRgba } from "../src/images.ts";
import { deform } from "../src/model/deform.ts";
import { checkModel, type Model, type Part } from "../src/model/format.ts";
import { gridMesh } from "../src/model/mesh.ts";
import { neutral, type Pose } from "../src/model/params.ts";
import { changeProp, type Hat, type Prop } from "../src/model/props.ts";
import { openModel } from "../src/studio/cli.ts";
import { loadTextures, renderPose } from "../src/studio/render.ts";
sharp.concurrency(1); sharp.cache(false);

/** `picture` and `ears` are see-through PNGs as large as the character's whole picture. Paths are from the settings file. */
type Settings = { model: string; id: string; label: string; picture: string; ears?: { img_left?: string; img_right?: string }; follows?: Prop["follows"]; hides?: string[]; hat?: Hat };
const [what, first, out, leave = ""] = process.argv.slice(2), usage = () => { throw new Error("Usage: hat.ts look|bare <model> <out.png> [parts], or hat.ts try|put <settings.json>"); };
const picture = (img: { data: Uint8Array }, { canvas: { width, height } }: Model) => sharp(img.data, { raw: { width, height, channels: 4 } });
/** The head and what is around it, inside the picture. */
const around = ({ canvas, rig: { head: { cx, cy, rx, ry } } }: Model) => { const left = Math.max(0, Math.round(cx - 2.2 * rx)), top = Math.max(0, Math.round(cy - 2 * ry)); return { left, top, width: Math.min(canvas.width - left, Math.round(4.4 * rx)), height: Math.min(canvas.height - top, Math.round(3.6 * ry)) }; };

async function look(): Promise<void> {
  if (!first || !out) return usage();
  const { dir, model: whole } = await openModel("models", first), gone = leave.split(",").filter(Boolean), ids = whole.parts.map((p) => p.id);
  for (const id of gone) if (!ids.includes(id)) throw new Error(`There is no part "${id}". There are: ${ids.join(", ")}`);
  const model = { ...whole, props: whole.props?.map((p) => ({ ...p, on: false })), parts: whole.parts.filter((p) => !gone.includes(p.id)) }, img = flatten(renderPose(model, await loadTextures(dir, model), neutral()), what === "bare" ? [40, 190, 90] : [190, 184, 204]);
  await mkdir(dirname(resolve(out)), { recursive: true });
  if (what === "bare") return void (await picture(img, model).removeAlpha().png().toFile(out));
  const a = around(model), step = Math.max(10, Math.round(a.width / 140) * 10), k = 1400 / a.width, h = Math.round(a.height * k), lines: string[] = [];
  for (let x = Math.ceil(a.left / step) * step; x < a.left + a.width; x += step) lines.push(`<path d="M${(x - a.left) * k} 0V${h}"/><text x="${(x - a.left) * k + 2}" y="14">${x}</text>`);
  for (let y = Math.ceil(a.top / step) * step; y < a.top + a.height; y += step) lines.push(`<path d="M0 ${(y - a.top) * k}H1400"/><text x="2" y="${(y - a.top) * k - 3}">${y}</text>`);
  const grid = `<svg width="1400" height="${h}" xmlns="http://www.w3.org/2000/svg"><g stroke="#fff" stroke-opacity=".5" font-size="14" font-family="sans-serif">${lines.join("").replaceAll("<text", '<text stroke="none" fill="#000"')}</g></svg>`;
  await sharp(await picture(img, model).extract(a).resize(1400, h).png().toBuffer()).composite([{ input: Buffer.from(grid) }]).png().toFile(out);
  const { cx, cy, rx, ry } = model.rig.head;
  console.log(`Picture ${model.canvas.width}x${model.canvas.height}. Middle of the head ${Math.round(cx)},${Math.round(cy)}, half as wide ${Math.round(rx)}, half as high ${Math.round(ry)}.`);
  console.log("Parts of the head:", model.parts.filter((p) => ["ear", "front_hair", "back_hair", "face"].includes(p.role)).map((p) => p.id).join(", "));
}

async function wear(): Promise<void> {
  if (!first) return usage();
  const s = JSON.parse(await readFile(first, "utf8")) as Settings, near = (f: string) => resolve(dirname(first), f), root = what === "try" ? `out/hats/${s.id}` : "models", dir = `${root}/${s.model}`;
  if (what === "try") {
    await rm(root, { recursive: true, force: true });
    await cp(`models/${s.model}`, dir, { recursive: true, filter: (f) => !/\.(mp4|webp)$/.test(f) });
  }
  const { model } = await openModel(root, s.model), { width, height } = model.canvas;
  const taken = model.props?.find((p) => p.id === s.id);
  if (taken) throw new Error(`${s.model} already has "${s.id}". Use another id, or take that one out of model.json first.`);
  const parts: Part[] = [], files = new Map<string, Awaited<ReturnType<typeof loadRgba>>>();
  for (const [id, file, more] of [[s.id, s.picture, {}], ...(["img_left", "img_right"] as const).flatMap((side) => (s.ears?.[side] ? [[`${s.id}_ear_${side.slice(4)}`, s.ears[side]!, { role: "ear", side }]] : []))] as [string, string, Partial<Part>][]) {
    const img = await loadRgba(near(file)), box = bbox(maskFromAlpha(img, 1));
    if (img.width !== width || img.height !== height) throw new Error(`${file} is ${img.width}x${img.height}. It has to be as large as the character's picture, ${width}x${height}.`);
    if (!box || box.w * box.h > 0.9 * width * height) throw new Error(`${file} is empty or has no see-through background`);
    if (model.parts.some((p) => p.id === id)) throw new Error(`${s.model} already has a part "${id}"`);
    files.set(`${dir}/parts/${id}.png`, crop(img, box));
    parts.push({ id, file: `parts/${id}.png`, role: "plain", box, depth: 0.18, mesh: gridMesh(box, Math.max(box.w, box.h) / 14), prop: s.id, ...more });
  }
  const prop: Prop = { id: s.id, label: s.label, on: false, follows: s.follows ?? "head", ...(s.hides && { hides: s.hides }), ...(s.hat && { hat: s.hat }) };
  const next = checkModel(changeProp({ ...model, parts: [...model.parts, ...parts], props: [...(model.props ?? []), prop] }, s.id, { on: true }));
  if (what === "put") {
    const backup = `out/hats/before-${s.id}-${s.model}`;
    if (existsSync(backup)) throw new Error(`${backup} is already there`);
    await cp(dir, backup, { recursive: true });
    console.log("Backup:", backup);
  }
  for (const [file, img] of files) await saveRgba(img, file);
  await writeWhole(`${dir}/model.json`, JSON.stringify(next));
  if (what === "put") return console.log(`${s.model} has "${s.label}". Restart the studio to see it.`);

  const tex = await loadTextures(dir, next), a = around(next), W = 480, H = Math.round((a.height * W) / a.width), tiles = [];
  const POSES: [number, number, number, number][] = [[0, 0, 0, 0], [-30, 0, 0, 0], [30, 0, 0, 0], [0, 30, 0, -0.5], [0, -30, 0, 1], [-22, -22, -15, 0], [22, 22, 15, 0], [30, -20, 0, -0.5]];
  for (const [i, [x, y, z, ear]] of POSES.entries()) {
    const pose: Pose = { ...neutral(), ParamAngleX: x, ParamAngleY: y, ParamAngleZ: z, ParamEarL: ear, ParamEarR: ear }, tops = deform(next, pose).find((d) => d.id === s.id)!.vertices.filter((_, n) => n % 2);
    if (Math.min(...tops) < 0) console.log(`Position ${i + 1}: it goes ${Math.round(-Math.min(...tops))} pixels above the picture. This sheet cuts that off; look in the studio, which leaves some room.`);
    tiles.push({ input: await picture(flatten(renderPose(next, tex, pose), [150, 176, 190]), next).extract(a).resize(W, H).png().toBuffer(), left: (i % 4) * (W + 4), top: Math.floor(i / 4) * (H + 4) });
  }
  await sharp({ create: { width: 4 * W + 12, height: 2 * H + 4, channels: 3, background: "#222" } }).composite(tiles).png().toFile(`${root}/positions.png`);
  console.log(`Copy: ${dir}\nPicture: ${root}/positions.png`);
}

if (what === "look" || what === "bare") await look();
else if (what === "try" || what === "put") await wear();
else usage();
