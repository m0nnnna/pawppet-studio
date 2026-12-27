import { bbox, type Box, dilate, emptyCanvas, intersect, maskArea, maskFromAlpha, type Mask, type Rgba } from "../images.ts";
import { sliceAlphaIslands } from "../islands.ts";
import { fromFrame, handFrame } from "../maker/pipeline/hands.ts";
import type { Joints, Side } from "../model/format.ts";
import { ARM_LAYERS, HAND_SHAPES, type HandShape } from "../maker/pipeline/parts.ts";
import type { Run } from "../maker/pipeline/run.ts";

type Piece = "forearms" | "upper_arms" | "hands";
export type ArmLayers = Record<"arms_body" | Piece, Rgba | null>;
export type ArmPieces = { upper_arm: Rgba; forearm: Rgba; hand: Rgba; joints: Joints };

const NAMES: Record<keyof ArmLayers, string> = { arms_body: "body", forearms: "forearms", upper_arms: "upper arms", hands: "hands" };
const refuse = (what: string) => new Error(`${what} Try again to ask Google for the arms again.`);

/** The two sides of a layer, without loose specks. */
function sides(layer: Rgba | null, name: Piece): Record<Side, Rgba> {
  const islands = layer ? sliceAlphaIslands(layer) : [], most = Math.max(0, ...islands.map((i) => i.area));
  if (!layer || !most) throw refuse(`Google left out the ${NAMES[name]}.`);
  const found = { img_left: emptyCanvas(layer.width, layer.height), img_right: emptyCanvas(layer.width, layer.height) }, any = { img_left: false, img_right: false };
  for (const { image, x, y, area } of islands) {
    if (area < most / 50) continue;
    const side = x + image.width / 2 < layer.width / 2 ? "img_left" : "img_right", to = found[side];
    any[side] = true;
    for (let r = 0; r < image.height; r++)
      for (let c = 0; c < image.width; c++) {
        const from = (r * image.width + c) * 4;
        if (image.data[from + 3]) to.data.set(image.data.subarray(from, from + 4), ((y + r) * layer.width + x + c) * 4);
      }
  }
  if (!any.img_left || !any.img_right) throw refuse(`Google drew only one of the ${NAMES[name]}, or joined the two.`);
  return found;
}

function middle(m: Mask): [number, number] {
  let x = 0, y = 0, n = 0;
  for (let i = 0; i < m.data.length; i++) if (m.data[i]) { x += (i % m.width) + 0.5; y += Math.floor(i / m.width) + 0.5; n++; }
  return [Math.round((x / n) * 10) / 10, Math.round((y / n) * 10) / 10];
}

/** The middle of where two pieces overlap or at least touch. */
function joint(a: Rgba, b: Rgba, name: string): [number, number] {
  const ma = maskFromAlpha(a, 128), mb = maskFromAlpha(b, 128), over = intersect(ma, mb);
  if (maskArea(over)) return middle(over);
  const near = Math.max(1, Math.round(a.width / 100)), touching = intersect(dilate(ma, near), dilate(mb, near));
  if (!maskArea(touching)) throw refuse(`There is a gap at the ${name}, so the arm would come apart.`);
  return middle(touching);
}

/**
 * Where the forearm turns, just inside the end of the sleeve, and the forearm from there on. Forearms often come back as
 * whole arms, whose upper end would stick out when the elbow bends. The new end is round and gets an outline.
 */
function elbowOf(upper: Rgba, fore: Rgba): { elbow: [number, number]; forearm: Rgba } {
  const m = maskFromAlpha(fore, 128), over = intersect(maskFromAlpha(upper, 128), m), box = bbox(over), { width, height } = fore;
  if (!box) return { elbow: joint(upper, fore, "elbow"), forearm: fore };
  const row = (y: number) => { let n = 0; for (let x = 0; x < width; x++) if (m.data[y * width + x]) n++; return n; };
  const low = box.y + box.h, thick = row(Math.max(box.y, low - 1 - Math.round(box.w / 4))), band = { ...over, data: over.data.slice() };
  band.data.fill(0, 0, Math.max(0, low - Math.max(4, thick)) * width);
  const elbow = middle(band), end = middle(m), long = Math.hypot(end[0] - elbow[0], end[1] - elbow[1]) || 1, ux = (end[0] - elbow[0]) / long, uy = (end[1] - elbow[1]) / long;
  const r = thick / 2, line = Math.max(1, width / 400), data = new Uint8Array(fore.data), ink = [255, 255, 255];
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 250 && data[i] + data[i + 1] + data[i + 2] < ink[0] + ink[1] + ink[2]) ink.splice(0, 3, data[i], data[i + 1], data[i + 2]);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4, dx = x + 0.5 - elbow[0], dy = y + 0.5 - elbow[1], d = Math.hypot(dx, dy);
      if (!data[at + 3] || dx * ux + dy * uy >= 0) continue;
      const inside = Math.min(1, Math.max(0, r + 0.5 - d)), inked = Math.min(1, Math.max(0, d - (r - line) + 0.5));
      for (let c = 0; c < 3; c++) data[at + c] = Math.round(data[at + c] * (1 - inked) + ink[c] * inked);
      data[at + 3] = Math.round(data[at + 3] * inside);
    }
  return { elbow, forearm: { width, height, data } };
}

/** The body around a shoulder, drawn once more over the sleeve, so that the hood and the shirt's seam stay on top of it. */
export function collarOf(body: Rgba, upper: Rgba, [cx, cy]: [number, number], inFront: Mask): Rgba {
  const r = bbox(maskFromAlpha(upper, 128))!.h * 0.45, fade = body.width / 100, hidden = dilate(inFront, 1), data = new Uint8Array(body.data);
  for (let y = 0; y < body.height; y++)
    for (let x = 0; x < body.width; x++) {
      const i = y * body.width + x, share = hidden.data[i] ? 0 : Math.min(1, Math.max(0, (r - Math.hypot(x + 0.5 - cx, y + 0.5 - cy)) / fade));
      data[i * 4 + 3] = Math.round(data[i * 4 + 3] * share);
    }
  return { ...body, data };
}

/** The highest part of an upper arm, where it turns in the shoulder. */
function shoulderOf(upper: Rgba): [number, number] {
  const m = maskFromAlpha(upper, 128), box = bbox(m)!, top = { ...m, data: m.data.slice() };
  top.data.fill(0, Math.round(box.y + box.h * 0.3) * m.width);
  return middle(top);
}

/** Tell the arm pieces of a split apart and find the joints. Throws in plain words when the pieces cannot be used. */
export function readArms(layers: ArmLayers): Record<Side, ArmPieces> {
  if (!layers.arms_body || !bbox(maskFromAlpha(layers.arms_body))) throw refuse("Google left out the body.");
  const upper = sides(layers.upper_arms, "upper_arms"), fore = sides(layers.forearms, "forearms"), hands = sides(layers.hands, "hands");
  const read = (side: Side): ArmPieces => {
    const heights = [upper[side], fore[side], hands[side]].map((p) => middle(maskFromAlpha(p, 128))[1]);
    if (heights[0] >= heights[1] || heights[1] >= heights[2]) throw refuse("The arm pieces came back in the wrong order.");
    const { elbow, forearm } = elbowOf(upper[side], fore[side]);
    const joints = { shoulder: shoulderOf(upper[side]), elbow, wrist: joint(fore[side], hands[side], "wrist") };
    return { upper_arm: upper[side], forearm, hand: hands[side], joints };
  };
  return { img_left: read("img_left"), img_right: read("img_right") };
}

/** The arms of a run, or null when it has none. */
export async function armsOf(run: Pick<Run, "has" | "read">): Promise<Record<Side, ArmPieces> | null> {
  if (!run.has("parts/arms_body.png")) return null;
  const [arms_body, forearms, upper_arms, hands] = await Promise.all(ARM_LAYERS.slice(1).map(async (name) => (run.has(`parts/${name}.png`) ? run.read(`parts/${name}.png`) : null)));
  return readArms({ arms_body, forearms, upper_arms, hands });
}

type Placed = { image: Rgba; box: Box };
/** The drawn hand shapes at the end of both arms. One drawing serves both, mirrored. */
export async function handsOf(run: Pick<Run, "has" | "read">, arms: Record<Side, ArmPieces>): Promise<{ shape: HandShape; img_left: Placed; img_right: Placed }[]> {
  const { hand, joints: { wrist } } = arms.img_left, other = arms.img_right.joints.wrist, frame = handFrame(hand, wrist);
  return Promise.all(HAND_SHAPES.filter((shape) => run.has(`hands/${shape}.png`)).map(async (shape) => {
    const left = await fromFrame(await run.read(`hands/${shape}.png`), frame), { image, box } = left, data = new Uint8Array(image.data.length);
    for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) data.set(image.data.subarray((y * box.w + x) * 4, (y * box.w + x) * 4 + 4), (y * box.w + box.w - 1 - x) * 4);
    const right = { image: { ...image, data }, box: { ...box, x: Math.round(wrist[0] + other[0] - box.x - box.w), y: Math.round(box.y + other[1] - wrist[1]) } };
    return { shape, img_left: left, img_right: right };
  }));
}

/** Refuse hand shapes without a hand, and forget only those answers. */
export async function requireHands(run: Run): Promise<void> {
  const empty: HandShape[] = [];
  for (const shape of HAND_SHAPES) if (!run.has(`hands/${shape}.png`) || !bbox(maskFromAlpha(await run.read(`hands/${shape}.png`), 128))) empty.push(shape);
  if (!empty.length) return;
  await run.reset((m) => empty.some((shape) => m.label === `hand-${shape}`));
  throw new Error(`Google sent no usable picture for this hand shape: ${empty.join(", ")}. Try again to ask only for that.`);
}

/** Stop before a rig is made from unusable arms, and forget the answer so that trying again asks for a new one. */
export async function requireArms(run: Run): Promise<void> {
  const get = async (name: string) => (run.has(`parts/${name}.png`) ? run.read(`parts/${name}.png`) : null);
  const [arms_body, forearms, upper_arms, hands] = await Promise.all(ARM_LAYERS.slice(1).map(get));
  try { readArms({ arms_body, forearms, upper_arms, hands }); } catch (e) {
    await run.reset((m) => m.step === "arms");
    throw e;
  }
}
