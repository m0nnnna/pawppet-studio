import { expect, test } from "vitest";
import { createFeelings, expressionFor, type Feeling, FEELINGS, gently } from "../../src/model/feelings.ts";
import { createMoods, type Expression, EXPRESSIONS } from "../../src/model/moods.ts";
import { neutral } from "../../src/model/params.ts";
import type { ArkitShape, FaceFrame } from "../../src/model/tracking.ts";

type Shapes = FaceFrame["shapes"];
const both = (name: string, v: number): Shapes => ({ [`${name}Left`]: v, [`${name}Right`]: v });
/** Nobody's resting face is all zeros: this one has a lowered brow and a bit of a smile. */
const REST: Shapes = { ...both("browDown", 0.22), ...both("mouthSmile", 0.1), ...both("eyeBlink", 0.15), browInnerUp: 0.05, jawOpen: 0.03 };
const face = (shapes: Shapes = {}, more: Partial<FaceFrame> = {}): FaceFrame => ({ shapes: { ...REST, ...shapes }, yaw: 0, pitch: 0, roll: 0, at: 0, ...more });
/** Shows faces for some seconds each, and tells every change with its time. */
function watch(shots: [seconds: number, face: FaceFrame | ((t: number) => FaceFrame)][], { zero = null as FaceFrame | null, ease = 0.5, hz = 30 } = {}) {
  const feelings = createFeelings(), changes: [number, Feeling | null][] = []; let t = 0, now: Feeling | null = null;
  for (const [seconds, f] of shots) for (const end = t + seconds; t < end - 1e-6; t += 1 / hz) {
    const next = feelings.step(typeof f === "function" ? f(t) : f, zero, 1 / hz, ease);
    if (next !== now) changes.push([t, (now = next)]);
  }
  return { changes, now, seen: changes.map(([, f]) => f) };
}
const LOOKS: [Feeling, FaceFrame][] = [
  ["smile", face(both("mouthSmile", 0.65))],
  ["laugh", face({ ...both("mouthSmile", 0.7), jawOpen: 0.5 })],
  ["surprise", face({ browInnerUp: 0.75, ...both("browOuterUp", 0.6), ...both("eyeWide", 0.35), jawOpen: 0.4 })],
  ["anger", face(both("browDown", 0.7))],
  ["sadness", face({ ...both("mouthFrown", 0.45), browInnerUp: 0.5 })],
  ["smirk", face({ mouthSmileLeft: 0.6 })],
  ["pout", face({ mouthPucker: 0.9, ...both("browDown", 0.35) })],
  ["doubt", face({ browOuterUpLeft: 0.6 })],
];

test.each(LOOKS)("a clear %s is noticed within a second and goes away again", (feeling, look) => {
  const { changes } = watch([[2, face()], [3 - 0.4, look], [3, face()]]);
  expect(changes.map(([, f]) => f)).toEqual([feeling, null]);
  expect(changes[0][0] - 2).toBeLessThan(1);
  expect(changes[1][0] - 4.6).toBeLessThan(1.3);
});

test("a face that rests, blinks, looks down or talks gives nothing", () => {
  const talk = (t: number) => face({ jawOpen: 0.18 + 0.18 * Math.sin(t * 14), mouthPucker: 0.3 + 0.3 * Math.sin(t * 5), browInnerUp: 0.2 + 0.15 * Math.sin(t * 2) });
  const blink = (t: number) => face(both("eyeBlink", t % 2 < 0.2 ? 0.95 : 0.15));
  const keys = face({ ...both("eyeBlink", 0.6), ...both("eyeLookDown", 0.7), ...both("browDown", 0.55) }, { pitch: -22 });
  expect(watch([[4, face()], [8, talk], [6, blink], [6, keys]]).seen).toEqual([]);
});

test("somebody who smiles while talking smiles, and does not laugh", () => {
  expect(watch([[1, face()], [6, (t) => face({ ...both("mouthSmile", 0.6), jawOpen: 0.15 + 0.15 * Math.sin(t * 14) })]]).seen).toEqual(["smile"]);
});

test("a quick twitch does nothing, and a flickering face does not make it flicker", () => {
  expect(watch([[2, face()], [0.12, face(both("browDown", 0.9))], [2, face()]]).seen).toEqual([]);
  const edge = (t: number) => face(both("mouthSmile", Math.floor(t * 30) % 2 ? 0.62 : 0.4));
  expect(watch([[2, face()], [8, edge]]).seen.length).toBeLessThanOrEqual(1);
});

test("a laugh that goes on becomes delight, and a smile becomes a laugh right away", () => {
  const laugh = LOOKS[1][1];
  expect(watch([[1, face()], [1.5, LOOKS[0][1]], [5, laugh], [2, face()]]).seen).toEqual(["smile", "laugh", "delight", null]);
});

test("a laugh that is ending does not turn into delight at the last moment", () => {
  for (let long = 2.6; long < 3.8; long += 0.1) {
    const { changes } = watch([[1, face()], [long, LOOKS[1][1]], [2, face()]]), delight = changes.find(([, f]) => f === "delight");
    if (delight) expect(delight[0]).toBeLessThan(1 + long + 0.2);
  }
});

test("eyes that stay shut are sleepy, but only after a while", () => {
  const { changes } = watch([[1, face()], [5, face(both("eyeBlink", 0.9))], [2, face()]]);
  expect(changes.map(([, f]) => f)).toEqual(["sleepy", null]);
  expect(changes[0][0]).toBeGreaterThan(3);
});

test("it measures from the usual face: from the neutral one, or by learning it", () => {
  const stern = face(both("browDown", 0.6));
  expect(watch([[5, stern]], { zero: stern }).seen).toEqual([]);
  // Without a neutral face, a look that never changes is taken for the usual one after a while.
  expect(watch([[120, stern]]).now).toBeNull();
});

test("nothing is read from a half hidden face, and a turned one gives no one-sided looks", () => {
  expect(watch([[1, face()], [4, face({ mouthSmileLeft: 0.6 }, { yaw: 35 })]]).seen).toEqual([]);
});

test("how easily it reacts can be set", () => {
  const faint = face(both("mouthSmile", 0.42));
  expect([0, 1].map((ease) => watch([[1, face()], [4, faint]], { ease }).now)).toEqual([null, "smile"]);
});

test("it works at the speed of a slow webcam and of an iPhone", () => {
  for (const hz of [12, 60]) expect(watch([[1, face()], [2, LOOKS[1][1]], [2, face()]], { hz }).seen).toEqual(["laugh", null]);
});

const look = (id: string, more: Partial<Expression> = {}): Expression => ({ id, label: id, add: {}, ...more });
test("every character shows a feeling its own way, or not at all", () => {
  expect(FEELINGS.map((f) => expressionFor(EXPRESSIONS, f)?.id)).toEqual(["happy", "happy", "happy", "surprised", "angry", "sad", "smug", undefined, undefined, "sleepy"]);
  const own = [look("grin"), look("squee"), look("beam", { feels: "smile" }), look("angry", { feels: "none" })];
  expect([expressionFor(own, "smile")?.id, expressionFor(own, "laugh")?.id, expressionFor(own, "delight")?.id, expressionFor(own, "anger")]).toEqual(["beam", "grin", "squee", null]);
  expect(expressionFor([look("soft_smile")], "delight")?.id).toBe("soft_smile");
  expect(expressionFor(own, null)).toBeNull();
});

test("by itself it moves the head less than when it was asked to, without a windup", () => {
  const nod = look("happy", { add: { ParamAngleY: 8, ParamAngleZ: 6, ParamMouthForm: 1 } }), soft = gently(nod);
  expect(soft).toMatchObject({ id: "happy", add: { ParamAngleY: 4, ParamAngleZ: 3, ParamMouthForm: 1 } });
  const lowest = (one: Expression) => { const moods = createMoods(); let low = 0; for (let i = 0; i < 60; i++) low = Math.min(low, moods.step(neutral(), one, 1 / 60, true).ParamAngleY); return low; };
  expect(lowest(nod)).toBeLessThan(-0.5);
  expect(lowest(soft)).toBeGreaterThan(-0.01);
});
