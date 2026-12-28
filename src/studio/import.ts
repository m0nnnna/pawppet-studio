import { missingJoints } from "../model/joints.ts";
import { enliven } from "./alive.ts";
import { keepOutfits } from "../model/outfits.ts";
import { keepProps } from "../model/props.ts";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { applyMask, bbox, composite, crop, dilate, emptyCanvas, emptyMask, intersect, loadRgba, maskArea, maskFromAlpha, maskFromBox, paste, saveRgba, subtract, union, type Mask, type Rgba } from "../images.ts";
import { splitLeftRight } from "../islands.ts";
import { checkModel, TURNS, type Model, type Part, type Role, type Side, type Turned } from "../model/format.ts";
import { gridMesh } from "../model/mesh.ts";
import { armsOf, collarOf, handsOf } from "./arms.ts";
import { blushOf, joinNeck, posedHead, tinted, uncover, withoutNeck } from "./tidy.ts";
import { deepFolder } from "./deepen.ts";
import { closedMouth, followDrawings, withRoom, type Picture } from "./angles.ts";

type Entry = { file: string; id: string; role: Role; depth?: number; paired?: boolean; clip?: string; state?: string; optional?: boolean };

const MOUTHS = ["open", "a", "i", "u", "e", "o", "smile"];
const EARS: Entry = { file: "ears", id: "ear", role: "ear", depth: -0.1, paired: true };
/** Parts that hang on the body rather than the head. They bend less, so a coarser mesh will do. */
const BODY_ROLES: Role[] = ["body", "behind_body", "neck", "upper_arm", "forearm", "hand", "prop"];

/** Back to front. */
const entries = (ears: "front" | "behind", body: string, bodyFile: string, screen: boolean): Entry[] => [
  { file: "behind_body", id: "behind_body", role: "behind_body", optional: true },
  { file: "back_hair", id: "back_hair", role: "back_hair", depth: -0.45 },
  { file: "neck", id: "neck", role: "neck" },
  { file: bodyFile, id: body, role: "body" },
  { file: "face_base", id: "face_base", role: "face" },
  ...(ears === "behind" ? [EARS] : []),
  { file: "eye_whites", id: "eye_white", role: "eye_white", paired: true },
  { file: "irises", id: "iris", role: "iris", paired: true, clip: "eye_white" },
  { file: "lashes", id: "lash", role: "lash", paired: true },
  { file: "mouth_nose", id: "mouth_nose", role: "mouth" },
  ...MOUTHS.map((state): Entry => ({ file: `mouth-${state}`, id: `mouth_${state}`, role: "mouth_state", state })),
  ...["closed", "smile"].map((state): Entry => ({ file: `eyes-${state}`, id: `eye_${state}`, role: "eye_state", state, paired: true })),
  { file: "brows", id: "brow", role: "brow", paired: true },
  { file: "front_hair", id: "front_hair", role: "front_hair", depth: 0.18 },
  ...(ears === "front" ? [EARS] : []),
  ...(screen ? [{ file: "prop", id: "prop", role: "prop" } as Entry] : []),
];

function halves(img: Rgba): { left: Rgba; right: Rgba } {
  const b = bbox(maskFromAlpha(img))!, w = Math.round(b.w / 2);
  const side = (x: number, width: number) => applyMask(img, maskFromBox(img.width, img.height, { ...b, x, w: width }));
  return { left: side(b.x, w), right: side(b.x + w, b.w - w) };
}

/** A band along the inside of the face's outline, where the jaw line is drawn. */
function rim(face: Rgba): Mask {
  const inside = maskFromAlpha(face, 128);
  const outside = subtract(maskFromBox(face.width, face.height, { x: 0, y: 0, w: face.width, h: face.height }), inside);
  return dilate(outside, Math.round(face.width / 100));
}

/** Keep only what an expression changes on the face, with soft edges. The rest is a copy of the face that would show when it moves. */
function onlyChanges(state: Rgba, face: Rgba, ignore: Mask | null): Rgba {
  const { width, height } = state, changed = emptyMask(width, height);
  for (let i = 0; i < changed.data.length; i++) {
    if (state.data[i * 4 + 3] < 128 || ignore?.data[i]) continue;
    let diff = 255 - face.data[i * 4 + 3];
    for (let c = 0; c < 3; c++) diff = Math.max(diff, Math.abs(state.data[i * 4 + c] - face.data[i * 4 + c]));
    if (diff > 28) changed.data[i] = 1;
  }
  // Close small holes, then fade out over a few pixels.
  const near = Math.max(2, Math.round(width / 250)), fade = Math.max(2, Math.round(width / 250));
  const everywhere = maskFromBox(width, height, { x: 0, y: 0, w: width, h: height });
  const solid = subtract(everywhere, dilate(subtract(everywhere, dilate(changed, near + 2)), 2));
  const data = new Uint8Array(state.data);
  const steps = [solid, ...Array.from({ length: fade }, (_, n) => dilate(solid, n + 1))];
  for (let i = 0; i < solid.data.length; i++) {
    const out = steps.findIndex((m) => m.data[i]);
    data[i * 4 + 3] = out < 0 ? 0 : Math.round(data[i * 4 + 3] * (1 - out / (fade + 1)));
  }
  return { width, height, data };
}

/** Where the sheet is solid but the parts are not, ignoring hairlines along edges. Null when there is nothing. */
function holes(drawn: Mask, covered: Mask): Mask | null {
  const missing = subtract(drawn, covered);
  // Shrink by a pixel to drop hairlines, then grow back with a margin that tucks under the parts around the hole.
  const everywhere = maskFromBox(drawn.width, drawn.height, { x: 0, y: 0, w: drawn.width, h: drawn.height });
  const core = subtract(missing, dilate(subtract(everywhere, missing), 1));
  return maskArea(core) ? intersect(dilate(core, 4), drawn) : null;
}

/** The visible pixel closest to a point, as the place where a tail or wings hold on. */
function nearestPixel(img: Rgba, px: number, py: number): [number, number] {
  let best = Infinity, at: [number, number] = [px, py];
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      if (img.data[(y * img.width + x) * 4 + 3] < 128) continue;
      const d = (x - px) ** 2 + (y - py) ** 2;
      if (d < best) [best, at] = [d, [x, y]];
    }
  return at;
}

type ImportOptions = { name: string; ears?: "front" | "behind"; /** The side of the screen it looks at. */ screen?: "left" | "right"; /** Swap out a model of this name. */ replace?: boolean; /** Follow the drawings of the turned head in `angles/`, as the studio did before the round turn. */ drawnTurns?: boolean; /** Leave the new folder as `.new-<name>`, for `replaceModel`. */ leave?: boolean };

/** Turn a finished run folder into a rigged model folder, which only appears once it is complete. */
export async function importRun(runDir: string, modelsDir: string, opts: ImportOptions): Promise<{ dir: string; model: Model; warnings: string[] }> {
  if (!/^[\w-]+$/.test(opts.name)) throw new Error("A model name can only have letters, numbers, - and _");
  const dir = join(modelsDir, opts.name), fresh = join(modelsDir, `.new-${opts.name}`);
  if (existsSync(dir) && !opts.replace) throw new Error(`A model called "${opts.name}" already exists. Pick another name.`);
  await rm(fresh, { recursive: true, force: true });
  try {
    const made = await build(runDir, fresh, opts);
    // The turn that every character gets: round like a ball, with animal ears that open and close. The whole drawings stay in the folder.
    if (!opts.drawnTurns) made.model = await deepFolder(fresh);
    if (!opts.leave) await replaceModel(modelsDir, opts.name);
    return { dir, ...made };
  } catch (e) {
    await rm(fresh, { recursive: true, force: true });
    throw e;
  }
}

/** Put `.new-<name>` in the place of the model, with the tracking settings the model has at that moment, as alive as it was, and with its props and outfits. */
export async function replaceModel(modelsDir: string, name: string): Promise<void> {
  const now = join(modelsDir, name, "model.json"), next = join(modelsDir, `.new-${name}`, "model.json");
  if (existsSync(now)) {
    const model = checkModel(JSON.parse(await readFile(next, "utf8")));
    const old = checkModel(JSON.parse(await readFile(now, "utf8")));
    model.tracking = old.tracking;
    const { model: hatted, files } = keepProps(old.rig.alive ? enliven(model, old.rig.alive) : model, old), { model: kept, files: clothes } = keepOutfits(hatted, old, true, checkModel);
    for (const f of [...files, ...clothes]) await copyFile(join(modelsDir, name, f), join(modelsDir, `.new-${name}`, f));
    await writeFile(next, JSON.stringify(kept));
    if (kept.rig.round && kept.rig.faceMotion) await deepFolder(join(modelsDir, `.new-${name}`)); // the clothes turn along
  }
  await swapIn(modelsDir, name);
}

/** Put the finished folder `.new-<name>` in the place of the model, or leave the old one there if that fails. */
export async function swapIn(modelsDir: string, name: string): Promise<void> {
  const dir = join(modelsDir, name), old = join(modelsDir, `.old-${name}`);
  if (existsSync(dir)) {
    await rm(old, { recursive: true, force: true });
    await rename(dir, old);
  }
  try {
    await rename(join(modelsDir, `.new-${name}`), dir);
  } catch (e) {
    if (existsSync(old)) await rename(old, dir);
    throw e;
  }
  await rm(old, { recursive: true, force: true });
}

/** Clean up after a crash in the middle of an import: an old model that was being replaced comes back. */
export async function recoverModels(modelsDir: string): Promise<void> {
  for (const folder of await readdir(modelsDir).catch(() => [])) {
    const [, kind, name] = /^\.(new|old)-([\w-]+)$/.exec(folder) ?? [];
    if (!kind) continue;
    if (kind === "old" && !existsSync(join(modelsDir, name))) await rename(join(modelsDir, folder), join(modelsDir, name));
    else await rm(join(modelsDir, folder), { recursive: true, force: true });
  }
}

async function build(runDir: string, dir: string, opts: ImportOptions): Promise<{ model: Model; warnings: string[] }> {
  if (!existsSync(join(runDir, "sheet.png"))) throw new Error(`${runDir} is not a finished run: it has no sheet.png`);
  const sheet = await loadRgba(join(runDir, "sheet.png")), { width, height } = sheet;

  const warnings: string[] = [];
  const pictures: Picture[] = [];
  const drawings: [Turned, Rgba][] = [];
  for (const side of TURNS) {
    const path = join(runDir, "angles", `${side}.png`);
    if (!existsSync(path)) continue;
    const img = await loadRgba(path);
    if (img.width !== width || img.height !== height) throw new Error(`angles/${side}.png is not the same size as the character sheet`);
    drawings.push([side, img]);
  }
  const whole = new Map<Role, Rgba>();
  const body = existsSync(join(runDir, "parts/torso.png")) ? "torso" : "body";
  /** The face as the expressions were drawn on. */
  const face0 = async () => composite(await Promise.all(["face_base", "eye_whites", "irises", "lashes", "brows", "mouth_nose"].map(async (f) => {
    const path = ["filled", "parts"].map((d) => join(runDir, d, `${f}.png`)).find((p) => existsSync(p));
    const img = path ? await loadRgba(path) : null;
    const white = join(runDir, "parts/eye_whites.png");
    return !img ? emptyCanvas(width, height) : f === "irises" && existsSync(white) ? applyMask(img, maskFromAlpha(await loadRgba(white), 128)) : img;
  })));
  let plainFace: Rgba | null = null;
  const part = async (name: string) => {
    const path = ["filled", "parts"].map((d) => join(runDir, d, `${name}.png`)).find((p) => existsSync(p)), img = path && (await loadRgba(path));
    return img && img.width === width && img.height === height && bbox(maskFromAlpha(img)) ? img : null;
  };
  const bare = await part("face_base"), head = await part("head"), cut = bare && withoutNeck(bare);
  const features = (await Promise.all(["eyes", "eye_whites", "irises", "lashes", "brows", "mouth_nose", "ears"].map(part))).filter((f) => f !== null);
  const blush = bare && head && blushOf(cut?.face ?? bare, head, features);
  const files = { has: (name: string) => existsSync(join(runDir, name)), read: (name: string) => loadRgba(join(runDir, name)) };
  const arms = await armsOf(files), shapes = arms ? await handsOf(files, arms) : [];
  const above = arms && (await Promise.all(["face_base", "front_hair"].map(part))).filter((p) => p !== null).map((p) => maskFromAlpha(p, 1)).reduce(union, emptyMask(width, height));
  const split = async (name: string) => (existsSync(join(runDir, `parts/${name}.png`)) ? loadRgba(join(runDir, `parts/${name}.png`)) : null);
  const [ears, front, back, filledBack] = [await part("ears"), await part("front_hair"), await split("back_hair"), await part("back_hair")];
  const marks = (await Promise.all(["eyes", "brows", "mouth_nose"].map(part))).filter((p) => p !== null);
  const over = (await Promise.all([body, "neck", "behind_body"].map(part))).filter((p) => p !== null);
  const animal = opts.ears === "front";
  const posed = opts.screen && bare && front && back && filledBack
    ? posedHead({ sheet, face: cut?.face ?? bare, features: marks, ears: animal ? ears : null, humanEars: animal ? null : ears, prop: await part("prop"), front, back, filledBack, over }) : null;
  const instead: Record<string, Rgba | undefined> = posed ? { ...(posed.ears && { ears: posed.ears }), front_hair: posed.front, back_hair: posed.back } : {};
  for (const e of entries(opts.ears ?? "behind", body, arms ? "arms_body" : body, Boolean(opts.screen))) {
    const path = ["filled", "parts", "states"].map((d) => join(runDir, d, `${e.file}.png`)).find((f) => existsSync(f));
    let image = instead[e.file] ?? (path && (await loadRgba(path)));
    if (!image || !bbox(maskFromAlpha(image))) {
      if (e.role === "face") throw new Error(`This run has no usable face_base, so it cannot be rigged`);
      if (!e.optional) warnings.push(`${e.file} is ${image ? "blank" : "missing"}, so it is left out`);
      continue;
    }
    if (image.width !== width || image.height !== height) throw new Error(`${basename(path!)} is not the same size as the character sheet`);
    if (e.state) {
      image = onlyChanges(image, (plainFace ??= await face0()), e.role === "mouth_state" ? rim(whole.get("face")!) : null);
      if (!bbox(maskFromAlpha(image))) {
        warnings.push(`${e.file} looks the same as the resting face, so it is left out`);
        continue;
      }
    }
    if (e.role === "face" && cut) image = cut.face;
    if (e.role === "neck" && cut) image = joinNeck(cut.neck, image);
    if (e.role === "body" && whole.has("neck")) image = uncover(image, whole.get("neck")!, sheet);
    if ((e.role === "face" || e.state) && blush) image = tinted(image, blush);
    whole.set(e.role, image);
    const cell = width / (BODY_ROLES.includes(e.role) ? 24 : 40);
    const add = (picture: Rgba, side?: Side) => {
      const box = bbox(maskFromAlpha(picture))!, id = side ? `${e.id}_${side}` : e.id;
      const want = e.state ? "face_base" : e.clip && `${e.clip}_${side}`;
      const clip = pictures.some((p) => p.part.id === want) ? want : undefined;
      pictures.push({
        image: crop(picture, box),
        part: {
          id, file: `parts/${id}.png`, role: e.role, ...(side && { side }), ...(e.state && { state: e.state }),
          box, depth: e.depth ?? 0, ...(clip && { clipTo: clip }), mesh: gridMesh(box, cell),
        },
      });
    };
    if (!e.paired) {
      add(image);
      // The sleeve covers the elbow, and the hand the wrist.
      if (e.role === "body" && arms)
        for (const role of ["forearm", "upper_arm", "collar", "hand"] as const)
          for (const side of ["img_left", "img_right"] as const) {
            const picture = role === "collar" ? collarOf(image, arms[side].upper_arm, arms[side].joints.shoulder, above!) : arms[side][role], box = bbox(maskFromAlpha(picture)), id = `${role}${role === "hand" ? "_relaxed" : ""}_${side}`;
            if (!box) continue;
            pictures.push({ image: crop(picture, box), part: { id, file: `parts/${id}.png`, role: role === "collar" ? "body" : role, side, ...(role === "hand" && { state: "relaxed" }), box, depth: 0, mesh: gridMesh(box, cell) } });
            if (role === "hand") for (const { shape, [side]: at } of shapes) {
              const id = `hand_${shape}_${side}`;
              pictures.push({ image: at.image, part: { id, file: `parts/${id}.png`, role, side, state: shape, box: at.box, depth: 0, mesh: gridMesh(at.box, cell) } });
            }
          }
      continue;
    }
    const split = splitLeftRight(image);
    if (!split) warnings.push(`${e.file} came as one joined piece, so it was cut down the middle`);
    const { left, right } = split ?? halves(image);
    add(left, "img_left");
    add(right, "img_right");
  }

  // Splitting leaves nothing behind some front locks, and a swing would open a gap there. Let the hair go on under them.
  const hair = pictures.find((p) => p.part.role === "back_hair"), locks = whole.get("front_hair");
  if (hair && locks) {
    // A strand that stands up from the head has nothing to cover, and would show twice.
    const under = posed ? applyMask(front!, dilate(union(maskFromAlpha(bare!, 128), maskFromAlpha(back!, 128)), 1)) : locks;
    const full = composite([under, whole.get("back_hair")!]), box = bbox(maskFromAlpha(full))!;
    hair.image = crop(full, box);
    hair.part = { ...hair.part, box, mesh: gridMesh(box, width / 40) };
  }

  const boxOf = (role: Role) => pictures.find((p) => p.part.role === role)?.part.box;
  const face = boxOf("face")!, neck = boxOf("neck"), torso = boxOf("body"), behind = whole.get("behind_body");

  // Layers sometimes miss a sliver of the body. Show the character sheet through such holes, from behind.
  const stacked = composite(pictures.filter((p) => !p.part.state || p.part.state === "relaxed").map(({ part: { box }, image }) => paste(image, width, height, box.x, box.y)));
  // Behind an arm that would be a piece of arm, left hanging in the air when the arm moves.
  const near = arms ? dilate(pictures.filter((p) => ["upper_arm", "forearm", "hand"].includes(p.part.role)).map(({ part: { box }, image }) => maskFromAlpha(paste(image, width, height, box.x, box.y))).reduce(union), Math.round(width / 40)) : emptyMask(width, height);
  const gaps = torso && holes(subtract(intersect(maskFromAlpha(sheet, 200), maskFromBox(width, height, torso)), near), maskFromAlpha(stacked, 128));
  if (gaps) {
    const picture = applyMask(sheet, gaps), box = bbox(gaps)!;
    const at = Math.max(0, pictures.findIndex((p) => ["neck", "body"].includes(p.part.role)));
    pictures.splice(at, 0, { image: crop(picture, box), part: { id: "backing", file: "parts/backing.png", role: "body", box, depth: 0, mesh: gridMesh(box, width / 24) } });
  }

  // A head bent over a desk takes the collar along when it tilts, and next to the clothes nothing would be behind it.
  const nape = pictures.findIndex((p) => p.part.role === "neck");
  if (opts.screen && nape >= 0) {
    const { box } = pictures[nape].part, from = box.y + Math.round(Math.min(box.h, box.w) * 0.4), picture = applyMask(whole.get("neck")!, maskFromBox(width, height, { x: 0, y: from, w: width, h: height - from })), rest = bbox(maskFromAlpha(picture));
    if (rest) pictures.splice(nape, 0, { image: crop(picture, rest), part: { id: "chest", file: "parts/chest.png", role: "body", box: rest, depth: 0, mesh: gridMesh(rest, width / 24) } });
  }

  const drew = (side: Turned) => drawings.some(([s]) => s === side), sideways = drew("left") && drew("right");
  for (const [one, other] of [["left", "right"], ["up", "down"]] as const)
    if (drew(one) !== drew(other)) warnings.push(`Only angles/${drew(one) ? one : other}.png is there. Drawn turns need both ${one} and ${other}, so it is not used`);
  if (!sideways && drew("up") && drew("down")) warnings.push("Looking up and down is only used together with both left and right, so it is left out");
  const used = drawings.filter(([side]) => sideways && (side === "left" || side === "right" || (drew("up") && drew("down"))));
  if (used.length) {
    const roomy = pictures.map((p) => withRoom(p, width, height));
    pictures.length = 0;
    for (const { picture, turned } of followDrawings(roomy, sheet, used, Boolean(opts.screen))) {
      pictures.push(picture);
      for (const [side, image] of Object.entries(turned)) await saveRgba(image, join(dir, `parts/${picture.part.id}-${side}.png`));
    }
  }

  // Someone at a desk is not in the middle of the picture, and may be cut off at its sides.
  const middle = opts.screen && neck ? neck.x + neck.w / 2 : width / 2;
  const reaches = (x: number) => [whole.get("body"), behind].some((img) => img && maskArea(intersect(maskFromAlpha(img, 128), maskFromBox(width, height, { x, y: 0, w: 1, h: height }))));
  const cutAt = opts.screen && { ...(reaches(0) && { left: true }), ...(reaches(width - 1) && { right: true }) };
  const mouth = whole.get("mouth"), mouthLine = mouth && closedMouth(mouth)?.y;
  const model: Model = {
    format: 1,
    name: opts.name,
    canvas: { width, height },
    parts: pictures.map((p) => p.part),
    rig: {
      head: { cx: face.x + face.w / 2, cy: face.y + face.h / 2, rx: face.w / 2, ry: face.h / 2 },
      neckPivot: neck ? [neck.x + neck.w / 2, neck.y + neck.h * 0.1] : [face.x + face.w / 2, face.y + face.h],
      bodyPivot: [middle, height],
      ...(behind && { behindPivot: nearestPixel(behind, middle, torso ? torso.y + torso.h * 0.75 : height * 0.75) }),
      ...(mouthLine && { mouthLine }),
      ...(opts.screen && { screen: opts.screen, cut: cutAt! }),
      swing: { hair: 1, behind: 1 },
      ...(arms && { arms: { img_left: arms.img_left.joints, img_right: arms.img_right.joints } }),
    },
    tracking: { mirror: true, smoothing: 0.5, gain: {} },
  };

  if (missingJoints(model).length) warnings.push("The arms are still stiff: they are not cut at the shoulder, elbow and wrist yet. See docs/manuals/pieces.md");
  for (const { part, image } of pictures) await saveRgba(image, join(dir, part.file));
  await mkdir(join(dir, "source"), { recursive: true });
  for (const f of ["sheet.png", "ledger.json"]) if (existsSync(join(runDir, f))) await copyFile(join(runDir, f), join(dir, "source", f));
  await writeFile(join(dir, "model.json"), JSON.stringify(model));
  return { model, warnings };
}
