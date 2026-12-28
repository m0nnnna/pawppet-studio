import sharp from "sharp";
import { crop, flatten, resizeTo, type Rgba } from "../images.ts";
import { still, type Swing } from "../model/deform.ts";
import type { Model } from "../model/format.ts";
import { createMoods, expressionsOf } from "../model/moods.ts";
import { besideScreen, neutral, type Pose } from "../model/params.ts";
import { renderPose } from "./render.ts";

type Shot = { label: string; pose: Partial<Pose>; swing?: Swing };
const swung = (n: number): Swing => ({ hair: [n, n, n], behind: n });
/** Everything worth looking at when judging a rig. */
const SHOTS: Shot[] = [
  { label: "neutral", pose: {} },
  { label: "turn left", pose: { ParamAngleX: -30, ParamBodyAngleX: -5 } },
  { label: "turn right", pose: { ParamAngleX: 30, ParamBodyAngleX: 5 } },
  { label: "look up", pose: { ParamAngleY: 30 } },
  { label: "look down", pose: { ParamAngleY: -30 } },
  { label: "tilt left", pose: { ParamAngleZ: -30, ParamBodyAngleZ: -5 } },
  { label: "tilt right", pose: { ParamAngleZ: 30, ParamBodyAngleZ: 5 } },
  { label: "up and left", pose: { ParamAngleX: -30, ParamAngleY: 30, ParamMouthForm: 1 } },
  { label: "down and right", pose: { ParamAngleX: 30, ParamAngleY: -30 } },
  { label: "half blink", pose: { ParamEyeLOpen: 0.45, ParamEyeROpen: 0.45 } },
  { label: "blink", pose: { ParamEyeLOpen: 0, ParamEyeROpen: 0 } },
  { label: "blink, turned", pose: { ParamEyeLOpen: 0, ParamEyeROpen: 0, ParamAngleX: 30, ParamMouthOpenY: 0.6 } },
  { label: "wink", pose: { ParamEyeLOpen: 0, ParamMouthForm: 1 } },
  { label: "happy", pose: { ParamEyeLOpen: 0, ParamEyeROpen: 0, ParamEyeLSmile: 1, ParamEyeRSmile: 1, ParamMouthOpenY: 0.9, ParamMouthForm: 1 } },
  { label: "gaze left", pose: { ParamEyeBallX: -1 } },
  { label: "gaze right", pose: { ParamEyeBallX: 1 } },
  { label: "gaze up", pose: { ParamEyeBallY: 1, ParamBrowLY: 1, ParamBrowRY: 1 } },
  { label: "gaze down", pose: { ParamEyeBallY: -1, ParamBrowLForm: -1, ParamBrowRForm: -1, ParamBrowLY: -0.5, ParamBrowRY: -0.5 } },
  { label: "ears perked", pose: { ParamEarL: 1, ParamEarR: 1 } },
  { label: "ears folded", pose: { ParamEarL: -1, ParamEarR: -1 } },
  { label: "hair swung left", pose: {}, swing: swung(-1) },
  { label: "hair swung right", pose: {}, swing: swung(1) },
];
const COLUMNS = 5, WIDTH = 330, HEIGHT = 400, BAR = 26, PAPER: [number, number, number] = [127, 179, 138];

/** Its expressions, and everything that `rig.alive` adds at its furthest, to judge those. */
export function aliveShots(model: Model): Shot[] {
  const worn = expressionsOf(model).map((e) => { const moods = createMoods(); let pose = neutral(); for (let i = 0; i < 30; i++) pose = moods.step(neutral(), e, 0.1, model.rig.alive?.acts); return { label: e.label, pose: besideScreen(pose,model.rig.screen), swing: { ...still, looks: moods.shares() } }; });
  const swing = (n: number): Swing => ({ ...still, charms: [n, n], wind: 1 });
  return [{ label: "neutral", pose: {} }, ...worn, { label: "charms one way", pose: {}, swing: swing(1.2) }, { label: "charms the other way", pose: {}, swing: swing(-1.2) }, { label: "shoulders up", pose: { ParamArmLA: 8, ParamArmRA: 8 } }];
}

/** One labelled picture of the head and shoulders in every pose. */
export async function poseSheet(model: Model, textures: Map<string, Rgba>, whole = false, shots = SHOTS): Promise<Buffer> {
  const { head } = model.rig, { width, height } = model.canvas;
  const w = Math.min(width, Math.round(head.rx * 4.2)), h = Math.min(height, Math.round((w * HEIGHT) / WIDTH));
  const x = Math.max(0, Math.min(width - w, Math.round(head.cx - w / 2))), y = Math.max(0, Math.min(height - h, Math.round(head.cy - h * 0.45)));
  const tiles = [];
  for (const [i, { label, pose, swing }] of shots.entries()) {
    const img = flatten(renderPose(model, textures, { ...neutral(), ...pose }, swing ?? still), PAPER);
    const cut = whole ? img : crop(img, { x, y, w, h });
    const fit = Math.min(WIDTH / cut.width, HEIGHT / cut.height), small = await resizeTo(cut, Math.round(cut.width * fit), Math.round(cut.height * fit));
    const left = (i % COLUMNS) * (WIDTH + 6), top = Math.floor(i / COLUMNS) * (HEIGHT + BAR);
    const text = `<svg width="${WIDTH}" height="${BAR}"><text x="4" y="18" font-family="sans-serif" font-size="16" fill="white">${label}</text></svg>`;
    tiles.push({ input: Buffer.from(text), left, top }, { input: Buffer.from(small.data), raw: { width: small.width, height: small.height, channels: 4 as const }, left, top: top + BAR });
  }
  return sharp({ create: { width: COLUMNS * (WIDTH + 6), height: Math.ceil(shots.length / COLUMNS) * (HEIGHT + BAR), channels: 3, background: "#222" } }).composite(tiles).png().toBuffer();
}
