import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { composite, emptyCanvas, saveRgba, type Rgba } from "../../src/images.ts";

export const W = 400, H = 520;
type Shape = [kind: "oval" | "box", x: number, y: number, w: number, h: number, color: [number, number, number]];

export function draw(...shapes: Shape[]): Rgba {
  const img = emptyCanvas(W, H);
  for (const [kind, x, y, w, h, [r, g, b]] of shapes)
    for (let py = y; py < y + h; py++)
      for (let px = x; px < x + w; px++) {
        const u = (px + 0.5 - x - w / 2) / (w / 2), v = (py + 0.5 - y - h / 2) / (h / 2);
        if (kind === "box" || u * u + v * v <= 1) img.data.set([r, g, b, 255], (py * W + px) * 4);
      }
  return img;
}

const SKIN: [number, number, number] = [250, 215, 195], HAIR: [number, number, number] = [90, 40, 120], INK: [number, number, number] = [40, 10, 20];
const both = (kind: "oval" | "box", x: number, y: number, w: number, h: number, c: [number, number, number]): Shape[] =>
  [[kind, x, y, w, h, c], [kind, W - x - w, y, w, h, c]];

/** A stand-in character, symmetric around x = 200 except for the tail. */
export const CHARACTER: Record<string, Rgba> = {
  "parts/behind_body": draw(["box", 280, 300, 90, 40, [80, 30, 90]]),
  "parts/back_hair": draw(["oval", 120, 40, 160, 180, [60, 20, 80]]),
  "parts/neck": draw(["box", 180, 190, 40, 70, [230, 180, 165]]),
  "parts/body": draw(["box", 100, 250, 200, 270, [50, 50, 60]], ["box", 280, 300, 90, 40, [80, 30, 90]]),
  "parts/torso": draw(["box", 100, 250, 200, 270, [50, 50, 60]]),
  // The same body, taken apart by "Add arms".
  "parts/arms_body": draw(["box", 140, 250, 120, 270, [50, 50, 60]]),
  "parts/forearms": draw(...both("box", 100, 340, 40, 110, [51, 50, 60])),
  "parts/upper_arms": draw(...both("box", 100, 250, 40, 110, [50, 50, 60])),
  "parts/hands": draw(...both("box", 100, 440, 40, 80, [52, 50, 60])),
  "parts/head": draw(["oval", 140, 70, 120, 150, SKIN]),
  "parts/face_base": draw(["oval", 140, 70, 120, 150, SKIN]),
  "parts/ears": draw(...both("box", 135, 40, 40, 45, [120, 60, 150])),
  "parts/eyes": draw(...both("oval", 155, 140, 34, 16, [255, 255, 255])),
  "parts/eye_whites": draw(...both("oval", 155, 140, 34, 16, [255, 255, 255])),
  "parts/irises": draw(...both("oval", 162, 137, 20, 22, [230, 160, 20])),
  "parts/lashes": draw(...both("box", 153, 136, 38, 5, INK)),
  "parts/brows": draw(...both("box", 155, 122, 34, 4, INK)),
  "parts/mouth_nose": draw(["box", 192, 192, 16, 3, INK], ["box", 198, 172, 4, 4, INK]),
  "parts/front_hair": draw(["box", 130, 50, 140, 60, HAIR], ...both("box", 130, 110, 18, 80, HAIR)),
  "parts/hair_left": draw(["box", 130, 50, 50, 140, HAIR]),
  "parts/acc_bow": draw(["box", 130, 60, 20, 20, [255, 0, 255]]),
  "states/eyes-closed": draw(...both("box", 151, 132, 42, 30, SKIN), ...both("box", 155, 150, 34, 3, INK)),
  "states/eyes-smile": draw(...both("box", 151, 132, 42, 30, SKIN), ...both("box", 155, 145, 34, 3, INK)),
  ...Object.fromEntries(["open", "a", "i", "u", "e", "o", "smile"].map((s, n) =>
    [`states/mouth-${s}`, draw(["box", 182, 184, 36, 24, SKIN], ["box", 190, 190, 20, 4 + n, [150, 40, 50]])])),
};

const NO_ARMS = { "parts/arms_body": null, "parts/forearms": null, "parts/upper_arms": null, "parts/hands": null };
export const ARMS = Object.fromEntries(Object.keys(NO_ARMS).map((name) => [name, CHARACTER[name]]));

/** Write the character as a finished spike run. Pass null to leave a file out, or an image to change it. */
export async function drawRun(dir: string, changes: Record<string, Rgba | null> = {}): Promise<void> {
  const all: Record<string, Rgba | null> = { ...CHARACTER, ...NO_ARMS, sheet: composite(["behind_body", "back_hair", "neck", "torso", "face_base", "ears", "eyes", "brows", "mouth_nose", "front_hair"].map((p) => CHARACTER[`parts/${p}`])), ...changes };
  await Promise.all(Object.entries(all).map(([name, img]) => img && saveRgba(img, join(dir, `${name}.png`))));
  await writeFile(join(dir, "ledger.json"), "[]");
}

/** The share of pixels where any channel is off by more than `by`, ignoring colour that cannot be seen. */
export function differing(a: Rgba, b: Rgba, by: number): number {
  let count = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const alphaA = a.data[i + 3], alphaB = b.data[i + 3];
    let off = Math.abs(alphaA - alphaB);
    for (let c = 0; c < 3; c++) off = Math.max(off, Math.abs(a.data[i + c] * alphaA - b.data[i + c] * alphaB) / 255);
    if (off > by) count++;
  }
  return count / (a.data.length / 4);
}
