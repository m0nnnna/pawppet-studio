import { expect, test } from "vitest";
import { deform } from "../../src/model/deform.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { createSpeech } from "../../src/model/speech.ts";
import { kit } from "./kit.ts";

const SIZES: Record<string, [number, number, number]> = { open: [200, 30, 22], a: [200, 24, 20], i: [200, 32, 9], u: [200, 8, 8], e: [200, 28, 15], o: [200, 18, 17], smile: [200, 36, 7] };
const speaks = (): Model => { const m = kit(); return { ...m, rig: { ...m.rig, mouthSizes: SIZES, speaks: true } }; };
/** Every open mouth that shows, with the width of what is drawn in it. */
function seen(m: Model, open: number, form: number) {
  return deform(m, { ...neutral(), ParamMouthOpenY: open, ParamMouthForm: form }).filter((d) => /^mouth_(open|a|i|u|e|o)$/.test(d.id) && d.opacity > 0).map((d) => {
    const part = m.parts.find((p) => p.id === d.id)!, xs = [...d.vertices].filter((_, i) => i % 2 === 0);
    return { state: part.state!, opacity: d.opacity, width: ((Math.max(...xs) - Math.min(...xs)) / part.box.w) * SIZES[part.state!][1] };
  });
}
const range = (from: number, to: number, step: number) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);

test("a mouth glides from wide to round, instead of jumping to another drawing", () => {
  const m = speaks();
  for (const open of [0.2, 0.4, 0.7, 1]) {
    let before: number | null = null;
    for (const form of range(-1, 1, 0.02)) {
      const all = seen(m, open, form), widths = all.map((d) => d.width);
      expect(Math.max(...widths) - Math.min(...widths), `${open} ${form.toFixed(2)}`).toBeLessThan(0.5); // drawings that show together are the same size
      if (before !== null) expect(Math.abs(widths[0] - before), `${open} ${form.toFixed(2)}`).toBeLessThan(2);
      before = widths[0];
    }
  }
  expect(seen(m, 0.4, -1)[0].width).toBeLessThan(seen(m, 0.4, 0)[0].width * 0.5); // still round when pursed
});

test("it also glides as it opens, whatever its shape", () => {
  const m = speaks();
  for (const form of [-1, -0.35, 0, 0.35, 1]) {
    let before: number | null = null;
    for (const open of range(0.12, 1, 0.01)) { const w = seen(m, open, form)[0].width; if (before !== null) expect(Math.abs(w - before), `${open.toFixed(2)} ${form}`).toBeLessThan(1.5); before = w; }
  }
});

test("one drawing fades into the next without the face showing through", () => {
  const m = speaks();
  for (const open of [0.2, 0.5, 0.52, 0.65, 0.75, 1]) for (const form of range(-1, 1, 0.05)) expect(1 - seen(m, open, form).reduce((left, d) => left * (1 - d.opacity), 1), `${open} ${form.toFixed(2)}`).toBeGreaterThan(0.99);
  expect(seen(m, 0.4, 0).map((d) => d.state)).toEqual(["e"]);
  expect(seen(m, 0.4, -0.9).map((d) => d.state)).toEqual(["u"]);
});

test("two drawings hardly ever show at once, so no pale double outline stays", () => {
  const m = speaks(), forms = range(-1, 1, 0.01), opens = range(0.2, 1, 0.01);
  for (const open of [0.2, 0.4, 1]) expect(forms.filter((form) => seen(m, open, form).length > 1).length / forms.length, `${open}`).toBeLessThan(0.08);
  for (const form of [-1, 0, 1]) expect(opens.filter((open) => seen(m, open, form).length > 1).length / opens.length, `${form}`).toBeLessThan(0.06);
});

test("a mouth that opens starts as wide as the closed one, when that was measured", () => {
  const m = speaks(), wide: Model = { ...m, rig: { ...m.rig, mouthSizes: { ...SIZES, closed: [200, 26, 4] } } };
  for (const form of [-1, 0, 1]) for (const d of seen(wide, 0.105, form)) expect(Math.abs(d.width - 26), `${form}`).toBeLessThan(form === 1 ? 8 : 1.5);
  expect(seen(m, 0.105, 0)[0].width).toBeLessThan(16);
  for (const form of [-1, 0, 1]) expect(seen(wide, 1, form)[0].width).toBeCloseTo(seen(m, 1, form)[0].width, 1);
  expect(checkModel(wide).rig.mouthSizes!.closed).toEqual([200, 26, 4]);
});

test("the closed line, folded away, hides behind the open mouth and leaves no dot beside it", () => {
  const m = speaks(), part = m.parts.find((p) => p.role === "mouth")!, middle = part.box.x + part.box.w / 2;
  const reach = (ParamMouthOpenY: number) => { const v = deform(m, { ...neutral(), ParamMouthOpenY, ParamMouthFrown: 1 }).find((d) => d.id === part.id)!.vertices, xs = [...v].filter((_, i) => i % 2 === 0 && v[i + 1] > m.rig.mouthLine! - 2).map((x) => Math.abs(x - middle)); return Math.max(...xs); };
  expect(reach(0.5)).toBeLessThan(reach(0) * 0.6);
});

const at60 = (seconds: number) => Math.round(seconds * 60);
function say(parts: [number, Partial<Pose>][]) {
  const speech = createSpeech(), out: Pose[] = [];
  for (const [seconds, pose] of parts) for (let i = 0; i < at60(seconds); i++) out.push(speech.step({ ...neutral(), ...pose }, 1 / 60));
  return out;
}
const open = { ParamMouthOpenY: 0.5 };

test("between two syllables the mouth dips, and it only shuts when it stays shut", () => {
  const quick = say([[0.3, open], [0.066, {}], [0.3, open]]), long = say([[0.3, open], [0.3, {}]]);
  expect(Math.min(...quick.slice(at60(0.2)).map((p) => p.ParamMouthOpenY))).toBeGreaterThan(0.15);
  expect(long.at(-1)!.ParamMouthOpenY).toBeLessThan(0.05);
});

test("it still opens right away", () => expect(say([[0.1, open]]).at(-1)!.ParamMouthOpenY).toBeGreaterThan(0.4));

test("the shape takes a moment to change", () => {
  const out = say([[0.4, open], [0.4, { ...open, ParamMouthForm: -0.8 }]]), steps = out.slice(1).map((p, i) => Math.abs(p.ParamMouthForm - out[i].ParamMouthForm));
  expect(Math.max(...steps)).toBeLessThan(0.25);
  expect(out.at(-1)!.ParamMouthForm).toBeLessThan(-0.6);
});

test("a mouth that talks does not frown between words, and one that rests may", () => {
  const word: [number, Partial<Pose>][] = [[0.12, { ...open, ParamMouthFrown: 0.5 }], [0.2, { ParamMouthFrown: 0.5 }]], talking = say([...word, ...word, ...word]);
  expect(talking.at(-1)!.ParamMouthFrown).toBeLessThan(0.2);
  expect(say([...word, [4, { ParamMouthFrown: 0.5 }]]).at(-1)!.ParamMouthFrown).toBeGreaterThan(0.45);
  expect(say([[1, { ParamMouthFrown: 0.5 }]]).at(-1)!.ParamMouthFrown).toBeCloseTo(0.5);
});

test("a mouth that is nearly shut stays a little open while someone talks, but closes for an m and at the end", () => {
  const nearly = { ParamMouthOpenY: 0.08 }, word: [number, Partial<Pose>][] = [[0.12, open], [0.15, nearly]];
  expect(say([...word, ...word, ...word]).at(-1)!.ParamMouthOpenY).toBeGreaterThan(0.14);
  expect(say([...word, ...word, [2, nearly]]).at(-1)!.ParamMouthOpenY).toBeLessThan(0.1);
  expect(say([[1, nearly]]).at(-1)!.ParamMouthOpenY).toBeLessThan(0.1);
  expect(say([...word, ...word, [0.12, open], [0.16, {}]]).at(-1)!.ParamMouthOpenY).toBeLessThan(0.1);
});

test("nothing but the mouth changes, and the speed of the computer makes no difference", () => {
  const speech = createSpeech(), pose = { ...neutral(), ...open, ParamAngleX: 12, ParamEyeLOpen: 0.4 }, { ParamAngleX, ParamEyeLOpen } = speech.step(pose, 1 / 60);
  expect([ParamAngleX, ParamEyeLOpen]).toEqual([12, 0.4]);
  const run = (fps: number) => { const s = createSpeech(); let p = neutral(); for (let i = 0; i < fps / 10; i++) p = s.step({ ...neutral(), ...open }, 1 / fps); return p.ParamMouthOpenY; };
  expect(run(30)).toBeCloseTo(run(120), 2);
});

test("a character can only speak like this when all its mouths are measured", () => {
  expect(() => checkModel(speaks())).not.toThrow();
  const m = speaks(), { u: _, ...some } = SIZES;
  for (const rig of [{ ...m.rig, speaks: "yes" }, { ...m.rig, mouthSizes: undefined }, { ...m.rig, mouthSizes: some }]) expect(() => checkModel({ ...m, rig })).toThrow();
});
