import { expect, test } from "vitest";
import { neutral, PARAM_IDS, PARAMS } from "../../src/model/params.ts";
import { ARKIT_SHAPES, checkFrame, createSmoother, frameToPose, type FaceFrame } from "../../src/model/tracking.ts";

const face = (f: Partial<FaceFrame> = {}): FaceFrame => ({ shapes: {}, yaw: 0, pitch: 0, roll: 0, at: 0, ...f });
const settings = { mirror: true, smoothing: 0.5, gain: {} };

test("there are 52 face values", () => expect(new Set(ARKIT_SHAPES).size).toBe(52));

test("a face at rest is the neutral pose", () => expect(frameToPose(face(), null, settings)).toEqual(neutral()));

test("as in a mirror, winking your left eye closes the eye on image left", () => {
  const pose = frameToPose(face({ shapes: { eyeBlinkLeft: 0.9 } }), null, settings);
  expect(pose.ParamEyeROpen).toBe(0); // the character's right eye is on image left
  expect(pose.ParamEyeLOpen).toBe(1);
});

test("as in a mirror, turning and tipping to your left goes to image left", () => {
  const pose = frameToPose(face({ yaw: 20, roll: 10, pitch: 5, shapes: { eyeLookOutLeft: 0.5, eyeLookInRight: 0.5 } }), null, settings);
  expect(pose.ParamAngleX).toBeCloseTo(-20);
  expect(pose.ParamAngleZ).toBeCloseTo(-10);
  expect(pose.ParamAngleY).toBeCloseTo(5);
  expect(pose.ParamEyeBallX).toBeLessThan(-0.3);
});

test("with only a face to follow, turning and tipping the head leaves the shoulders still", () => {
  for (const side of [1, -1]) {
    const pose = frameToPose(face({ yaw: 34 * side, roll: 12 * side }), null, settings);
    expect(pose.ParamAngleX).toBe(-30 * side);
    expect(pose.ParamAngleZ).toBeCloseTo(-12 * side);
    expect(pose.ParamBodyAngleX).toBe(0);
    expect(pose.ParamBodyAngleZ).toBe(0);
  }
});

test("turning mirror off swaps eyes, turn and tilt", () => {
  const pose = frameToPose(face({ yaw: 20, roll: 10, shapes: { eyeBlinkLeft: 0.9, eyeLookOutLeft: 0.5, eyeLookInRight: 0.5 } }), null, { ...settings, mirror: false });
  expect(pose.ParamEyeLOpen).toBe(0);
  expect(pose.ParamEyeROpen).toBe(1);
  expect(pose.ParamAngleX).toBeCloseTo(20);
  expect(pose.ParamAngleZ).toBeCloseTo(10);
  expect(pose.ParamEyeBallX).toBeGreaterThan(0.3);
});

test("the mouth opens with the jaw, and pressed lips keep it shut", () => {
  const mouth = (shapes: FaceFrame["shapes"]) => frameToPose(face({ shapes }), null, settings);
  expect(mouth({ jawOpen: 0.5 }).ParamMouthOpenY).toBeCloseTo(0.7);
  expect(mouth({ jawOpen: 0.5, mouthClose: 0.7 }).ParamMouthOpenY).toBe(0);
  expect(mouth({ mouthSmileLeft: 0.8, mouthSmileRight: 0.8 }).ParamMouthForm).toBeCloseTo(0.8);
  expect(mouth({ mouthPucker: 0.6 }).ParamMouthForm).toBeCloseTo(-0.6);
});

test("set neutral removes a tilted camera", () => {
  const seated = face({ yaw: 8, pitch: -12, roll: 3 });
  expect(frameToPose(seated, seated, settings)).toEqual(neutral());
  expect(frameToPose(face({ yaw: 18, pitch: -12, roll: 3 }), seated, settings).ParamAngleX).toBeCloseTo(-10);
});

test("a gain strengthens, weakens or flips one motion", () => {
  const of = (gain: number) => frameToPose(face({ yaw: 10 }), null, { ...settings, gain: { ParamAngleX: gain } }).ParamAngleX;
  expect([of(2), of(0.5), of(-1)]).toEqual([-20, -5, 10]);
});

test("losing the face eases back to neutral within a second, without a jump", () => {
  const s = createSmoother(), target = { ...neutral(), ParamAngleX: 30, ParamEyeLOpen: 0 };
  for (let i = 0; i < 120; i++) s.step(target, 0.5, 1 / 60);
  let before = s.step(target, 0.5, 1 / 60);
  for (let i = 0; i < 60; i++) {
    const now = s.step(null, 0.5, 1 / 60);
    for (const id of PARAM_IDS) expect(Math.abs(now[id] - before[id]), id).toBeLessThanOrEqual(0.15 * (PARAMS[id].max - PARAMS[id].min));
    before = now;
  }
  expect(Math.abs(before.ParamAngleX)).toBeLessThan(0.5);
  expect(before.ParamEyeLOpen).toBeGreaterThan(0.97);
});

test("smoothing barely depends on the frame rate, and none means none", () => {
  const run = (fps: number) => { const s = createSmoother(); s.step(neutral(), 0.6, 1 / fps); let p = neutral(); for (let i = 0; i < fps / 10; i++) p = s.step({ ...neutral(), ParamAngleX: 30 }, 0.6, 1 / fps); return p.ParamAngleX; };
  expect(Math.abs(run(30) - run(120))).toBeLessThan(0.5);
  expect(createSmoother().step({ ...neutral(), ParamAngleX: 30 }, 0, 1 / 60).ParamAngleX).toBe(30);
});

test("a frame from outside keeps only what is known and finite", () => {
  expect(checkFrame({ shapes: { jawOpen: 3, nope: 1, eyeBlinkLeft: "x" }, yaw: 1, pitch: 2, roll: 3, at: 4 }))
    .toEqual({ shapes: { jawOpen: 1 }, yaw: 1, pitch: 2, roll: 3, at: 4 });
  for (const bad of [null, 3, {}, { shapes: {}, yaw: null, pitch: 0, roll: 0, at: 0 }]) expect(checkFrame(bad)).toBeNull();
});

const eyes = (shapes: FaceFrame["shapes"], zero: FaceFrame | null = null) => frameToPose(face({ shapes }), zero, settings).ParamEyeLOpen;
const both = (blink: number, down = 0) => ({ eyeBlinkLeft: blink, eyeBlinkRight: blink, eyeLookDownLeft: down, eyeLookDownRight: down });

test("a relaxed eye stays open, also when looking down, and a blink still closes it", () => {
  expect(eyes(both(0.17, 0.3))).toBe(1);
  expect(eyes(both(0.35, 0.45))).toBeGreaterThan(0.9);
  expect(eyes(both(0.7, 0.5))).toBeLessThan(0.2); // from here on the closed drawing shows
  expect(eyes(both(0.45))).toBeGreaterThan(0.2);
  expect(eyes(both(0.45))).toBeLessThan(0.9); // half closed on purpose still shows
});

test("set neutral takes naturally narrow eyes as open, but not a blink", () => {
  expect(eyes(both(0.3), face({ shapes: both(0.3) }))).toBe(1);
  expect(eyes(both(1), face({ shapes: both(1) }))).toBe(0);
});

test("the ears perk up when surprised and fold back when angry or sad", () => {
  const ears = (shapes: FaceFrame["shapes"], zero: FaceFrame | null = null) => { const p = frameToPose(face({ shapes }), zero, settings); return [p.ParamEarL, p.ParamEarR]; };
  for (const e of ears({ browInnerUp: 0.7, browOuterUpLeft: 0.6, browOuterUpRight: 0.6 })) expect(e).toBeGreaterThan(0.7);
  for (const e of ears({ browDownLeft: 0.6, browDownRight: 0.6 })) expect(e).toBeLessThan(-0.7);
  for (const e of ears({ mouthFrownLeft: 0.6, mouthFrownRight: 0.6, browInnerUp: 0.4 })) expect(e).toBeLessThan(-0.4);
  const [l, r] = ears({ browOuterUpLeft: 0.7 }); // as in a mirror, your left is the character's right
  expect(r).toBeGreaterThan(l + 0.5);
  const calm = { browInnerUp: 0.25, mouthSmileLeft: 0.1, mouthSmileRight: 0.1 };
  expect(ears(calm, face({ shapes: calm }))).toEqual([0, 0]);
});

test("a surprised face opens the eyes wider than usual, and a calm one does not", () => {
  const shocked = frameToPose(face({ shapes: { eyeWideLeft: 0.5, eyeWideRight: 0.5, browInnerUp: 0.6, browOuterUpLeft: 0.5, browOuterUpRight: 0.5, jawOpen: 0.3 } }), null, settings);
  expect(shocked.ParamEyeLOpen).toBeGreaterThan(1.35);
  expect(shocked.ParamBrowLY).toBeGreaterThan(0.6);
  expect(frameToPose(face({ shapes: { eyeWideLeft: 0.05, browInnerUp: 0.05 } }), null, settings).ParamEyeLOpen).toBe(1);
});

test("an angry face pulls the brows together, narrows the eyes and turns the mouth down without pursing it", () => {
  const angry = frameToPose(face({ shapes: { browDownLeft: 0.5, browDownRight: 0.5, noseSneerLeft: 0.2, noseSneerRight: 0.2 } }), null, settings);
  expect(angry.ParamBrowLForm).toBeLessThan(-0.7);
  expect(angry.ParamBrowRForm).toBeLessThan(-0.7);
  expect(angry.ParamEyeLOpen).toBeLessThan(0.9);
  expect(angry.ParamEyeLOpen).toBeGreaterThan(0.6);
  expect(angry.ParamMouthFrown).toBeGreaterThan(0.4);
  expect(angry.ParamMouthForm).toBe(0); // so a shout opens wide instead of round
});

test("the smile you have at rest does not count as smiling", () => {
  const usual = { mouthSmileLeft: 0.2, mouthSmileRight: 0.2 }, zero = face({ shapes: usual });
  expect(frameToPose(zero, zero, settings).ParamMouthForm).toBe(0);
  expect(frameToPose(face({ shapes: { mouthSmileLeft: 1, mouthSmileRight: 1 } }), zero, settings).ParamMouthForm).toBeCloseTo(1);
});
