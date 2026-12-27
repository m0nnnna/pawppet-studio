import { expect, test } from "vitest";
import { checkBody, createLean, createSettler, fromPoseLandmarks, type BodyFrame } from "../../src/model/body.ts";
import { createIdle } from "../../src/model/idle.ts";
import { neutral } from "../../src/model/params.ts";
import { bodyPose, createSmoother, frameToPose, type FaceFrame } from "../../src/model/tracking.ts";

const ASPECT = 16 / 9;
/** Landmarks with only the shoulders set, in the webcam's own picture, where the person's left is on the right. */
const seen = (left: [number, number], right: [number, number], { away = 0, visible = 1 } = {}) => {
  const points = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0 })), world = points.map((p) => ({ ...p }));
  points[11] = { x: left[0], y: left[1], z: 0, visibility: visible };
  points[12] = { x: right[0], y: right[1], z: 0, visibility: 1 };
  world[11] = { x: 0.18, y: 0, z: away, visibility: 1 };
  world[12] = { x: -0.18, y: 0, z: 0, visibility: 1 };
  return fromPoseLandmarks(points, world, ASPECT, 5);
};
const straight = seen([0.6, 0.8], [0.4, 0.8])!;
const face = (f: Partial<FaceFrame> = {}): FaceFrame => ({ shapes: {}, yaw: 0, pitch: 0, roll: 0, at: 0, ...f });
const settings = { mirror: true, smoothing: 0.5, gain: {} };
/** The pose once the body has fully taken over. */
const posed = (body: BodyFrame, zero = straight, f = face(), t = settings) => {
  const lean = createLean();
  let now = null;
  for (let i = 0; i < 60; i++) now = lean.step(body, zero, 1 / 60);
  return frameToPose(f, null, t, now);
};

test("shoulders become a place, a size and two angles", () => {
  expect(straight).toMatchObject({ x: 0, tilt: 0, turn: 0, at: 5 });
  expect(straight.width).toBeCloseTo(0.2 * ASPECT);
  expect(seen([0.7, 0.8], [0.5, 0.8])!.x).toBeCloseTo(0.5);
  // Half as far down as across, in real distances: about 27 degrees, whatever the shape of the picture.
  expect(seen([0.6, 0.8 + 0.1 * ASPECT], [0.4, 0.8])!.tilt).toBeCloseTo(26.57, 1);
  expect(seen([0.6, 0.8], [0.4, 0.8], { away: 0.36 })!.turn).toBeCloseTo(45);
});

test("a hidden shoulder, a missing person or somebody's back gives nothing", () => {
  expect(seen([0.6, 0.8], [0.4, 0.8], { visible: 0.4 })).toBeNull();
  expect(seen([0.4, 0.8], [0.6, 0.8])).toBeNull();
  expect(fromPoseLandmarks([], [], ASPECT, 5)).toBeNull();
});

test("only sound numbers from another page are taken", () => {
  expect(checkBody(straight)).toEqual(straight);
  expect(checkBody({ ...straight, secret: 1 })).toEqual(straight);
  for (const bad of [null, 5, {}, { ...straight, x: NaN }, { ...straight, tilt: "3" }, { ...straight, width: 0 }, { ...straight, x: 1e9 }]) expect(checkBody(bad)).toBeNull();
});

test("the character leans, tips, turns and rises as in a mirror", () => {
  const left = posed(seen([0.66, 0.8], [0.46, 0.8])!), dropped = posed(seen([0.6, 0.84], [0.4, 0.78])!);
  expect(left.ParamBodyAngleX).toBeLessThan(-3); // the person's left is image left in a mirror
  expect(left.ParamBodyAngleZ).toBeCloseTo(0, 3);
  expect(dropped.ParamBodyAngleZ).toBeLessThan(-3);
  const turned = posed(seen([0.6, 0.8], [0.4, 0.8], { away: 0.2 })!).ParamBodyAngleX;
  expect(turned).toBeLessThan(-1);
  expect(turned).toBeGreaterThan(-6); // depth is a guess, so gently
  expect(posed(seen([0.6, 0.75], [0.4, 0.75])!).ParamBodyAngleY).toBeGreaterThan(1.5);
  expect(posed(seen([0.66, 0.8], [0.46, 0.8])!, straight, face(), { ...settings, mirror: false }).ParamBodyAngleX).toBeCloseTo(-left.ParamBodyAngleX, 3);
});

test("coming closer does not lean the character", () => {
  // Everything grows away from the middle of the picture.
  const off = seen([0.66, 0.7], [0.46, 0.7])!, closer = seen([0.74, 0.8], [0.44, 0.8])!;
  const pose = posed(closer, off);
  for (const id of ["ParamBodyAngleX", "ParamBodyAngleY", "ParamBodyAngleZ"] as const) expect(Math.abs(pose[id]), id).toBeLessThan(0.1);
});

test("neutral evens out a webcam that stands to one side", () => {
  const crooked = seen([0.8, 0.86], [0.62, 0.8], { away: 0.1 })!, pose = posed(crooked, crooked);
  for (const id of ["ParamBodyAngleX", "ParamBodyAngleY", "ParamBodyAngleZ"] as const) expect(pose[id], id).toBeCloseTo(0, 5);
});

test("a head that tips along with the body is not tipped twice", () => {
  const tipped = seen([0.6, 0.86], [0.4, 0.78])!, alone = frameToPose(face({ roll: 15 }), null, settings);
  const together = posed(tipped, straight, face({ roll: 15 }));
  expect(Math.abs(together.ParamAngleZ)).toBeLessThan(Math.abs(alone.ParamAngleZ) - 4);
  expect(together.ParamAngleZ).toBeLessThan(0);
});

test("without a body the pose is what it was", () => {
  const f = face({ yaw: 12, pitch: 5, roll: 8 });
  expect(frameToPose(f, null, settings, null)).toEqual(frameToPose(f, null, settings));
  expect(frameToPose(f, null, settings, createLean().step(null, straight, 1 / 60))).toEqual(frameToPose(f, null, settings));
  expect(frameToPose(f, null, settings, createLean().step(straight, null, 1 / 60))).toEqual(frameToPose(f, null, settings)); // no neutral yet
});

test("a body that is lost or found takes half a second to let go or take over, also without smoothing", () => {
  const lean = createLean(), far = seen([0.7, 0.8], [0.5, 0.8])!, x: number[] = [];
  const f = face({ yaw: -20 }), at = (b: BodyFrame | null) => frameToPose(f, null, { ...settings, smoothing: 0 }, lean.step(b, straight, 1 / 60)).ParamBodyAngleX;
  for (let i = 0; i < 60; i++) x.push(at(far));
  for (let i = 0; i < 60; i++) x.push(at(null));
  expect(x[59]).toBeLessThan(-5);
  expect(x[119]).toBeCloseTo(frameToPose(f, null, settings).ParamBodyAngleX, 5);
  expect(x[75]).toBeGreaterThan(x[59] + 1);
  expect(x[75]).toBeLessThan(x[119] - 1);
  for (let i = 1; i < x.length; i++) expect(Math.abs(x[i] - x[i - 1])).toBeLessThan(1.5);
});

test("one steady second counts as neutral, and fidgeting starts it over", () => {
  const settle = createSettler(), still = { ...straight, x: 0.1 };
  for (let t = 0; t < 900; t += 50) expect(settle.add(still, t)).toBeNull();
  expect(settle.add({ ...still, x: 0.6 }, 900)).toBeNull();
  for (let t = 950; t < 1850; t += 50) expect(settle.add(still, t), String(t)).toBeNull();
  expect(settle.add(still, 2000)!.x).toBeCloseTo(0.1);
});

test("the character fidgets less by itself while a body is followed", () => {
  const most = (share: number) => {
    const idle = createIdle(() => 0.5);
    return Math.max(...Array.from({ length: 1800 }, () => Math.abs(idle.step(neutral(), 1 / 60, true, share).ParamBodyAngleX)));
  };
  expect(most(1)).toBeCloseTo(most(0) / 3, 1);
});

test("with no face to follow, the body still moves and the head rides along", () => {
  const lean = createLean().step(seen([0.66, 0.84], [0.46, 0.78])!, straight, 1), pose = bodyPose(settings, lean!);
  expect(pose.ParamBodyAngleX).toBeLessThan(-3);
  expect(pose.ParamBodyAngleZ).toBeLessThan(-3);
  expect(pose).toEqual({ ...neutral(), ParamBodyAngleX: pose.ParamBodyAngleX, ParamBodyAngleY: pose.ParamBodyAngleY, ParamBodyAngleZ: pose.ParamBodyAngleZ });
});

test("shoulders seen edge-on are a misreading, and no slide counts for more than a big one", () => {
  expect(seen([0.6, 0.8], [0.4, 0.8], { away: 1 })).toBeNull();
  const step = (b: BodyFrame) => createLean().step(b, straight, 1)!;
  expect(step({ ...straight, x: 6 })).toEqual(step({ ...straight, x: 1 }));
  expect(step({ ...straight, y: straight.y - 6 })).toEqual(step({ ...straight, y: straight.y - 1 }));
});

test("a head that stays level is not tipped the other way when the body cannot tip any further", () => {
  const steep = (degrees: number) => posed({ ...straight, tilt: degrees });
  expect(steep(30).ParamBodyAngleZ).toBe(steep(20).ParamBodyAngleZ);
  expect(steep(30).ParamAngleZ).toBeCloseTo(steep(20).ParamAngleZ, 3);
  // A body that is set to move less carries the head less.
  const calm = posed({ ...straight, tilt: 10 }, straight, face(), { ...settings, gain: { ParamBodyAngleZ: 0 } });
  expect(calm.ParamAngleZ).toBeCloseTo(0, 3);
});

test("losing the face eases the head back at the same pace, with or without a body", () => {
  for (const smoothing of [0, 0.5, 1]) {
    const start = { ...neutral(), ParamAngleX: 25, ParamMouthOpenY: 1 }, [with_, without] = [createSmoother(), createSmoother()];
    for (const s of [with_, without]) s.step(start, 0, 1);
    const a = with_.step(neutral(), smoothing, 1 / 60, true), b = without.step(null, smoothing, 1 / 60);
    expect(a.ParamAngleX).toBeCloseTo(b.ParamAngleX, 5);
    expect(a.ParamMouthOpenY).toBeCloseTo(b.ParamMouthOpenY, 5);
  }
});
