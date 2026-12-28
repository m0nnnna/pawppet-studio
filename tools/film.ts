/**
 * A short showcase video of a character: zooms, captions and planned expressions, from a storyboard as docs/manuals/showcase.md describes. Free: nothing is sent anywhere.
 *   npx tsx tools/film.ts storyboard.json <out.mp4 or out.png> [part/parts]
 * A .png gives one still for every caption. A .mp4 with "1/2" films only the first half, so that two can run side by side.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import type { Rgba } from "../src/images.ts";
import { createActing } from "../src/model/acting.ts";
import { deform } from "../src/model/deform.ts";
import type { Model } from "../src/model/format.ts";
import { createIdle } from "../src/model/idle.ts";
import { createMoods, expressionsOf } from "../src/model/moods.ts";
import { wearing } from "../src/model/outfits.ts";
import { clampPose, neutral } from "../src/model/params.ts";
import { createSwing } from "../src/model/physics.ts";
import { createReactions } from "../src/model/reactions.ts";
import { createStanding } from "../src/model/standing.ts";
import { loadTextures, renderParts } from "../src/studio/render.ts";

type Board = {
  model: string; name: string; tagline: string; seconds: number; facts: string[];
  /** From this second it wears this outfit (null is the usual one), with or without its props. */ outfits: [number, string | null, boolean][];
  looks: [number, string | null][]; says: [number, number, string][];
  /** Second, zoom, and the place in the picture that is in the middle. */ camera: [number, number, number, number][];
  shakes: [number, number][]; startles: number[]; wags: number[];
};
const [, , file, out, share = "1/1"] = process.argv, board = JSON.parse(readFileSync(file, "utf8")) as Board, dir = join("models", board.model);
const W = 1920, H = 1080, FPS = 30, INK = "#3b2057", FONT = "Lato";
sharp.concurrency(1);
const clamp = (v: number) => Math.min(1, Math.max(0, v)), smooth = (v: number) => { const t = clamp(v); return t * t * (3 - 2 * t); };
/** Pops up a little too far, then settles. */
const pop = (v: number) => { const t = clamp(v) - 1; return 1 + 2.2 * t * t * t + 1.2 * t * t; };
let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// Clothes, with every picture also in smaller sizes, so that thin lines do not flicker when he is far away.
const raw = JSON.parse(readFileSync(join(dir, "model.json"), "utf8")) as Model;
const half = async (t: Rgba): Promise<Rgba> => {
  const width = Math.max(1, t.width >> 1), height = Math.max(1, t.height >> 1);
  return { width, height, data: new Uint8Array(await sharp(t.data, { raw: { width: t.width, height: t.height, channels: 4 } }).resize(width, height, { fit: "fill" }).raw().toBuffer()) };
};
const sizes = new Map<string, Rgba[]>();
const dressed = await Promise.all(board.outfits.map(async ([from, outfit, props]) => {
  const model = wearing({ ...raw, outfit: outfit ?? undefined, props: raw.props?.map((p) => ({ ...p, on: props })) } as Model), files = new Map(model.parts.flatMap((p) => [[p.id, p.file], ...Object.entries(p.turned ?? {}).map(([side, t]) => [`${p.id}@${side}`, t.file])]) as [string, string][]);
  for (const [id, texture] of await loadTextures(dir, model)) {
    const name = files.get(id)!;
    if (sizes.has(name)) continue;
    const all = [texture];
    while (all.length < 4 && Math.min(all.at(-1)!.width, all.at(-1)!.height) > 16) all.push(await half(all.at(-1)!));
    sizes.set(name, all);
  }
  const at = (zoom: number) => new Map(model.parts.flatMap((p) => [p.id, ...Object.keys(p.turned ?? {}).map((side) => `${p.id}@${side}`)].flatMap((id) => {
    const all = sizes.get(files.get(id)!);
    return all ? [[id, all[Math.min(all.length - 1, Math.max(0, Math.round(Math.log2(all[0].width / (p.box.w * zoom)) - 0.2)))]] as const] : [];
  })));
  return { from, model, at };
}));

// Pictures painted once.
const paint = async (width: number, height: number, inside: string): Promise<Rgba> => ({ width, height, data: new Uint8Array(await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${inside}</svg>`)).ensureAlpha().raw().toBuffer()) });
const safe = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const letters = (x: number, y: number, size: number, words: string, more = "") => `<text x="${x}" y="${y}" font-family="${FONT}" font-weight="900" font-size="${size}" ${more}>${safe(words)}</text>`;
const paw = (x: number, y: number, s: number, turn: number) => `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${s})"><ellipse cx="0" cy="14" rx="20" ry="16"/><ellipse cx="-23" cy="-6" rx="8" ry="11"/><ellipse cx="-8" cy="-18" rx="8" ry="12"/><ellipse cx="8" cy="-18" rx="8" ry="12"/><ellipse cx="23" cy="-6" rx="8" ry="11"/></g>`;
const back = await paint(W, H, `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#cdbdf2"/><stop offset=".55" stop-color="#f3c6dc"/><stop offset="1" stop-color="#ffd9ae"/></linearGradient><radialGradient id="l"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><ellipse cx="1190" cy="520" rx="820" ry="640" fill="url(#l)"/>`);
const STEP = 260, paws = await paint(W + 2 * STEP, H + 2 * STEP, `<g fill="#fff" fill-opacity=".33">${Array.from({ length: 80 }, (_, i) => { const row = Math.floor(i / 10), col = i % 10; return paw(col * STEP + (row % 2 ? STEP / 2 : 0) + 60, row * STEP / 1 + 60, 1.05, row % 2 ? 18 : -18); }).join("")}</g>`);
const title = await paint(1000, 520, letters(500, 260, 300, board.name, `text-anchor="middle" fill="#fff" stroke="${INK}" stroke-width="26" stroke-linejoin="round" paint-order="stroke"`) + letters(500, 370, 58, board.tagline, `text-anchor="middle" fill="${INK}"`));
const facts = await Promise.all(board.facts.map((f) => { const wide = 80 + f.length * 22; return paint(wide, 92, `<rect x="4" y="4" width="${wide - 8}" height="84" rx="42" fill="${INK}"/>${letters(wide / 2, 62, 46, f, `text-anchor="middle" fill="#fff"`)}`); }));
const bubbles = await Promise.all(board.says.map(([, , words]) => {
  const lines = words.split("\n"), wide = Math.max(...lines.map((l) => l.length)) * 31 + 110, tall = lines.length * 82 + 80;
  return paint(wide + 70, tall + 20, `<path d="M${wide - 40} ${tall * 0.42} L${wide + 60} ${tall * 0.62} L${wide - 40} ${tall * 0.74} Z" fill="#fff" stroke="${INK}" stroke-width="7" stroke-linejoin="round"/><rect x="6" y="6" width="${wide - 12}" height="${tall - 12}" rx="54" fill="#fff" stroke="${INK}" stroke-width="7"/><path d="M${wide - 44} ${tall * 0.42 + 6} L${wide + 48} ${tall * 0.62} L${wide - 44} ${tall * 0.74 - 6} Z" fill="#fff"/>${lines.map((l, i) => letters(wide / 2, 40 + 66 + i * 82, 62, l, `text-anchor="middle" fill="${INK}"`)).join("")}`);
}));
const star = await paint(80, 80, `<path d="M40 2 C43 30 50 37 78 40 C50 43 43 50 40 78 C37 50 30 43 2 40 C30 37 37 30 40 2 Z" fill="#fff" stroke="#ffb74d" stroke-width="3"/>`);

type Frame = Uint8Array;
/** Lays a picture over the frame around a middle point, larger or smaller. */
function lay(frame: Frame, p: Rgba, x: number, y: number, size = 1, opacity = 1): void {
  if (size <= 0.01 || opacity <= 0) return;
  const left = x - (p.width * size) / 2, top = y - (p.height * size) / 2;
  for (let j = Math.max(0, Math.floor(top)); j < Math.min(H, top + p.height * size); j++) for (let i = Math.max(0, Math.floor(left)); i < Math.min(W, left + p.width * size); i++) {
    const u = Math.min(p.width - 1.001, Math.max(0, (i + 0.5 - left) / size - 0.5)), v = Math.min(p.height - 1.001, Math.max(0, (j + 0.5 - top) / size - 0.5)), x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0, o = (j * W + i) * 4;
    let r = 0, g = 0, b = 0, a = 0;
    for (const [dx, dy, k] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
      const s = ((y0 + dy) * p.width + x0 + dx) * 4, w = p.data[s + 3] * k;
      r += p.data[s] * w; g += p.data[s + 1] * w; b += p.data[s + 2] * w; a += w;
    }
    if (!a) continue;
    const c = (a / 255) * opacity;
    frame[o] += (r / a - frame[o]) * c; frame[o + 1] += (g / a - frame[o + 1]) * c; frame[o + 2] += (b / a - frame[o + 2]) * c;
  }
}
/** The same without a change of size, for the large ones. */
function cover(frame: Frame, p: Rgba, left: number, top: number): void {
  const x0 = Math.round(left), y0 = Math.round(top);
  for (let j = Math.max(0, y0); j < Math.min(H, y0 + p.height); j++) for (let i = Math.max(0, x0), s = ((j - y0) * p.width + i - x0) * 4, o = (j * W + i) * 4; i < Math.min(W, x0 + p.width); i++, s += 4, o += 4) {
    const a = p.data[s + 3] / 255;
    if (a) for (let c = 0; c < 3; c++) frame[o + c] += (p.data[s + c] - frame[o + c]) * a;
  }
}

const latest = <T extends [number, ...unknown[]]>(list: T[], t: number) => list.filter(([from]) => from <= t).at(-1);
const camera = (t: number) => {
  const i = Math.max(0, board.camera.findLastIndex(([at]) => at <= t)), a = board.camera[i], b = board.camera[i + 1] ?? a, k = b === a ? 0 : smooth((t - a[0]) / (b[0] - a[0]));
  return { zoom: a[1] * (b[1] / a[1]) ** k, x: a[2] + (b[2] - a[2]) * k, y: a[3] + (b[3] - a[3]) * k };
};
/** He stands right of the middle while he talks, so the bubble has room. */
const PLACE = 1190;
/** A hand or the tail may swing this far out of the picture that he was drawn in. */
const AROUND = 160;

// He lives at 60 steps a second, as in the studio, from the first second on. So every part of the film fits the next.
const idle = createIdle(random), standing = createStanding(random), moods = createMoods(), swing = createSwing(), acting = createActing(), reactions = createReactions();
const trails = raw.rig.swing.followThrough ?? raw.rig.alive?.acts ?? false, reacts = raw.rig.swing.reactions ?? raw.rig.alive?.acts ?? false;
const looks = expressionsOf(raw), DT = 1 / 60;
let ticks = -120;
function live() {
  const t = ticks++ / 60, now = (at: number) => Math.abs(t - at) < DT / 2, look = looks.find((e) => e.id === latest(board.looks, t)?.[1]) ?? null;
  if (board.startles.some(now)) acting.startle();
  if (board.wags.some(now)) acting.wag();
  let pose = standing.step(idle.step(neutral(), DT, false), DT, { followThrough: trails, expression: look !== null });
  const line = board.says.find(([from, to]) => t >= from && t < Math.min(to - 0.35, from + 0.25 + (to - from) * 0.75));
  if (line) pose.ParamMouthOpenY = Math.max(pose.ParamMouthOpenY, 0.5 * smooth((t - line[0]) / 0.1) * clamp(0.45 + 0.6 * Math.sin(t * 21) + 0.35 * Math.sin(t * 13.3)));
  const shake = board.shakes.find(([from, to]) => t >= from && t < to);
  if (shake) { const u = t - shake[0]; pose.ParamAngleX += 18 * Math.sin(u * 7.5) * smooth(u / 0.25) * smooth((shake[1] - t) / 0.4); }
  pose = acting.step(moods.step(clampPose(pose), look, DT, raw.rig.alive?.acts), DT);
  const response = reacts ? reactions.step(pose, DT, null, null, false, raw.rig.screen === undefined) : null;
  if (response) pose = response.pose;
  return { pose, swing: { ...swing.step(pose, DT, acting.joy(), raw.rig.swing.soft, reacts, trails), detail: response?.detail, looks: moods.shares() } };
}
type Moment = ReturnType<typeof live>;

function draw(t: number, { pose, swing }: Moment): Frame {
  const frame: Frame = new Uint8Array(back.data), { zoom, x, y } = camera(t), drift = (t * 22) % STEP;
  cover(frame, paws, -STEP + drift, -STEP - ((zoom - 1) * 30) % STEP);
  const last = board.seconds - 2.7, side = 500;
  const shown = Math.max(pop((t - 0.25) / 0.45) * (1 - smooth((t - 2.35) / 0.25)), t > last ? pop((t - last) / 0.45) : 0);
  if (t > 0.25) lay(frame, title, side, t > last ? 360 : 500, shown, clamp(shown * 2));

  const wear = dressed.findLast(({ from }) => from <= t) ?? dressed[0], { model } = wear, since = t - wear.from, hop = wear.from > 0 ? 14 * Math.sin(Math.PI * clamp(since / 0.32)) : 0;
  const left = PLACE - x * zoom, top = H / 2 - y * zoom - hop, x0 = Math.max(0, Math.floor(left - AROUND * zoom)), x1 = Math.min(W, Math.ceil(left + (model.canvas.width + AROUND) * zoom));
  const small = { ...model, canvas: { width: x1 - x0, height: H }, parts: model.parts.map((p) => (p.shade ? { ...p, shade: { ...p.shade, by: p.shade.by.map((v) => v * zoom) as [number, number] } } : p)) };
  const placed = deform(model, pose, swing).map((d) => ({ ...d, vertices: d.vertices.map((v, i) => (i % 2 ? v * zoom + top : v * zoom + left - x0)) }));
  cover(frame, renderParts(small, wear.at(zoom), placed), x0, 0);

  // New clothes come with a flash and stars.
  if (wear.from > 0 && since < 0.9) {
    const flash = 0.8 * (1 - smooth(since / 0.35));
    if (flash > 0) for (let i = 0; i < frame.length; i++) if (i % 4 < 3) frame[i] += (255 - frame[i]) * flash;
    for (let i = 0; i < 14; i++) { const turn = (i / 14) * 2 * Math.PI + 0.3, far = 200 + (330 + 60 * (i % 3)) * (1 - (1 - clamp(since / 0.8)) ** 3); lay(frame, star, PLACE + Math.cos(turn) * far, 560 + Math.sin(turn) * far * 0.8, (0.7 + 0.35 * (i % 3)) * (1 - smooth((since - 0.35) / 0.5))); }
  }
  board.says.forEach(([from, to], i) => {
    if (t < from || t > to) return;
    const size = pop((t - from) / 0.3) * (1 - smooth((t - to + 0.14) / 0.14)), b = bubbles[i];
    lay(frame, b, Math.max(30, 735 - b.width - Math.max(0, zoom - 1.9) * 200) + b.width / 2, 480, size, clamp(size * 3));
  });
  if (t > last) facts.forEach((f, i) => { const size = pop((t - last - 0.35 - i * 0.22) / 0.35); if (t > last + 0.35 + i * 0.22) lay(frame, f, side, 640 + i * 112, size, clamp(size * 2)); });
  return frame;
}

const png = (frame: Frame) => sharp(frame, { raw: { width: W, height: H, channels: 4 } });
let moment = live();
const until = (t: number) => { while (ticks / 60 <= t) moment = live(); return moment; };
if (out.endsWith(".png")) {
  const times = process.argv[4] ? process.argv[4].split(",").map(Number) : [1.6, ...board.says.map(([from, to]) => (from + to) / 2 + 0.1), board.seconds - 0.8], tiles = [];
  for (const [i, t] of times.entries()) tiles.push({ input: await png(draw(t, until(t))).resize(960, 540).removeAlpha().png().toBuffer(), left: (i % 2) * 960, top: (i >> 1) * 540 });
  await sharp({ create: { width: 1920, height: Math.ceil(times.length / 2) * 540, channels: 3, background: "#222" } }).composite(tiles).png().toFile(out);
} else {
  const [part, parts] = share.split("/").map(Number), frames = Math.round(board.seconds * FPS), first = Math.floor((frames * (part - 1)) / parts), end = Math.floor((frames * part) / parts);
  const film = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-r", `${FPS}`, "-i", "-", "-c:v", "libx264", "-threads", "2", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p", out], { stdio: ["pipe", "inherit", "inherit"] });
  for (let f = first; f < end; f++) if (!film.stdin.write(draw(f / FPS, until(f / FPS)))) await once(film.stdin, "drain");
  film.stdin.end();
  const [code] = await once(film, "close");
  console.log(out, `${end - first} pictures`, code ? "failed" : "done");
}
