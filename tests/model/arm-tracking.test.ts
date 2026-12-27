import { expect, test } from "vitest";
import { armsFrom, createArms, createHold, shapeOf, type ArmFrame, type ArmsFrame } from "../../src/model/arm-tracking.ts";
import { armMotion } from "../../src/model/arms.ts";
import { checkBody, type BodyFrame, type Point } from "../../src/model/body.ts";
import { neutral } from "../../src/model/params.ts";
import type { FaceFrame } from "../../src/model/tracking.ts";
import { armed } from "./kit.ts";

/** A square picture 1 high, in which the person's left is on the right. Depth in the same measure. */
type At = [number, number, number?];
const person = (p: { le?: At; lw?: At; re?: At; rw?: At; sure?: number }) => {
  const points: Point[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0 }));
  const put = (i: number, [x, y, z = 0]: At, visibility = 1) => { points[i] = { x, y, z, visibility }; };
  put(0, [0.5, 0.2]); put(11, [0.65, 0.5]); put(12, [0.35, 0.5]);
  put(13, p.le ?? [0.65, 0.75]); put(15, p.lw ?? [0.65, 0.97], p.sure); put(14, p.re ?? [0.35, 0.75]); put(16, p.rw ?? [0.35, 0.97], p.sure);
  return points;
};
const read = (p: Parameters<typeof person>[0], hands: { points: Point[]; world: Point[] }[] = []) => armsFrom(person(p), hands, 1);

/** A hand at a wrist with the fingers up. `bent`: how far each finger is curled, from 0 to 1. */
const hand = ([x, y]: [number, number], bent: [number, number, number, number], size = 0.1) => {
  const points: Point[] = [{ x, y, z: 0, visibility: 1 }];
  for (let i = 0; i < 4; i++) points.push({ x: x + 0.02 * i, y: y - 0.02 * i, z: 0, visibility: 1 });
  bent.forEach((b, f) => {
    let px = x + (f - 1) * 0.02, py = y - size, angle = 0;
    points.push({ x: px, y: py, z: 0, visibility: 1 });
    for (let j = 0; j < 3; j++) {
      angle += b * 1.6;
      py -= 0.03 * Math.cos(angle);
      points.push({ x: px, y: py, z: 0.03 * Math.sin(angle) + points.at(-1)!.z, visibility: 1 });
    }
  });
  return { points, world: points };
};

test("arm angles come from the picture, outward is positive on both sides", () => {
  const out = read({ le: [0.9, 0.5], lw: [0.9, 0.25], re: [0.1, 0.5], rw: [0.1, 0.25] })!;
  for (const side of ["left", "right"] as const) {
    expect(out[side]!.upper).toBeCloseTo(90);
    expect(Math.abs(out[side]!.fore!)).toBeCloseTo(180);
    expect(out[side]!.reach).toBeCloseTo(1);
  }
  expect(read({ lw: [0.45, 0.6] })!.left!.fore).toBeLessThan(-90); // folded in front of the body
});

test("a hidden wrist, or one in the lowest tenth of the picture, is no arm", () => {
  expect(read({})).toEqual({});
  expect(read({ lw: [0.7, 0.4] })).toHaveProperty("left");
  expect(read({ lw: [0.7, 0.4] })).not.toHaveProperty("right");
  expect(read({ lw: [0.7, 0.4], sure: 0.3 })).toEqual({});
});

test("reaching toward the camera shortens the arm, and a forearm that points at it has no direction", () => {
  const forward = read({ le: [0.65, 0.7, -0.15], lw: [0.66, 0.68, -0.4] })!.left!;
  expect(forward.reach).toBeLessThan(0.7);
  expect(forward.fore).toBeNull();
});

test("hands held up beside the head leave the arm its full length", () => {
  // As measured from a person at a webcam: 0.9 and 0.5 shoulder widths.
  expect(read({ le: [0.72, 0.76], lw: [0.72, 0.61] })!.left!.reach).toBeGreaterThan(0.95);
});

test("the five shapes are told apart by how straight the fingers are, and anything else is unclear", () => {
  const s = (...bent: [number, number, number, number]) => shapeOf(hand([0.5, 0.5], bent).world);
  expect(s(0, 0, 0, 0)).toBe("open");
  expect(s(1, 1, 1, 1)).toBe("fist");
  expect(s(0, 1, 1, 1)).toBe("point");
  expect(s(0, 0, 1, 1)).toBe("peace");
  expect(s(0.4, 0.4, 0.4, 0.4)).toBe("relaxed");
  expect(s(1, 0, 1, 0)).toBeNull();
  expect(shapeOf([])).toBeNull();
});

test("crossed hands stay with their own arms, because the wrist decides", () => {
  // The person's left wrist is at image left and the other way around.
  const crossed = { le: [0.6, 0.7], lw: [0.4, 0.55], re: [0.4, 0.7], rw: [0.6, 0.55] } as const;
  const fist = hand([0.4, 0.55], [1, 1, 1, 1]), open = hand([0.6, 0.55], [0, 0, 0, 0]);
  for (const hands of [[fist, open], [open, fist]]) {
    const got = read(crossed as any, hands)!;
    expect([got.left!.shape, got.right!.shape]).toEqual(["fist", "open"]);
  }
  expect(read({ lw: [0.7, 0.4] }, [hand([0.1, 0.1], [0, 0, 0, 0])])!.left!.shape).toBeUndefined(); // somebody else's hand
});

test("a hand in front of the face is noticed", () => {
  expect(read({ le: [0.7, 0.45], lw: [0.55, 0.3] })!.covers).toBe(true);
  expect(read({ le: [0.6, 0.75], lw: [0.55, 0.45] })!.covers).toBe(true); // the palm covers it, the wrist is below the chin
  expect(read({ lw: [0.8, 0.3] })!.covers).toBeUndefined();
});

const model = armed(), rig = model.rig.arms!;
const frame = (arms: ArmsFrame | undefined): BodyFrame => ({ x: 0, y: 0, tilt: 0, turn: 0, width: 0.3, at: 0, ...(arms && { arms }) });
const raised: ArmFrame = { upper: 30, fore: 170, reach: 1, hand: 170, shape: "open" };
const run = (a: ReturnType<typeof createArms>, arms: ArmsFrame | undefined, seconds: number, mirror = true, smoothing = 0) => {
  let out!: ReturnType<typeof a.step>;
  for (let t = 0; t < seconds - 1e-6; t += 1 / 60) out = a.step(frame(arms), rig, mirror, smoothing, 1 / 60);
  return out;
};

test("as in a mirror your left arm moves the arm at image left, and without the mirror the other one", () => {
  const m = run(createArms(), { left: raised }, 1), p = run(createArms(), { left: raised }, 1, false);
  expect(m.pose.ParamArmRA).toBeCloseTo(30);
  expect(m.pose.ParamArmRB).toBeCloseTo(140);
  expect(m.pose.ParamArmLA).toBe(0);
  expect(m.hands).toEqual({ img_left: "open", img_right: "relaxed" });
  expect(p.pose.ParamArmLA).toBeCloseTo(30);
  expect(p.hands.img_right).toBe("open");
});

test("the drawn arm points where yours does, however it hangs when it is drawn", () => {
  const slanted = structuredClone(model), j = slanted.rig.arms!.img_left;
  [j.elbow, j.wrist] = [[80, 370], [50, 450]];
  const arms = createArms();
  let out!: ReturnType<typeof arms.step>;
  for (let i = 0; i < 60; i++) out = arms.step(frame({ left: raised }), slanted.rig.arms, true, 0, 1 / 60);
  const m = armMotion(slanted, { ...neutral(), ...out.pose }, "img_left")!, [s, e, w] = [m.upper(...j.shoulder), m.upper(...j.elbow), m.fore(...j.wrist)];
  const angle = (a: number[], b: number[]) => (Math.atan2(-(b[0] - a[0]), b[1] - a[1]) * 180) / Math.PI;
  expect(angle(s, e)).toBeCloseTo(30, 1);
  expect(angle(e, w)).toBeCloseTo(170, 1);
});

test("an arm takes over after 0.2 seconds, eases in, and hangs again half a second after it is gone", () => {
  const arms = createArms();
  expect(run(arms, { left: raised }, 0.15).pose.ParamArmRA).toBe(0);
  const early = run(arms, { left: raised }, 0.15).pose.ParamArmRA!;
  expect(early).toBeGreaterThan(0);
  expect(early).toBeLessThan(28);
  expect(run(arms, { left: raised }, 0.5).pose.ParamArmRA).toBeCloseTo(30);
  expect(run(arms, {}, 0.1).pose.ParamArmRA).toBeCloseTo(30); // one missed picture is nothing
  const gone = run(arms, undefined, 0.45);
  expect(gone.pose.ParamArmRA).toBeCloseTo(0);
  expect(gone.hands.img_left).toBe("relaxed");
  expect(createArms().step(null, undefined, true, 0, 1)).toEqual({ pose: {}, hands: {} });
});

test("a wrist that flickers while typing never lifts the arm", () => {
  const arms = createArms();
  for (let i = 0; i < 10; i++) {
    expect(run(arms, { left: raised }, 0.1).pose.ParamArmRA).toBe(0);
    expect(run(arms, {}, 0.15).pose.ParamArmRA).toBe(0);
  }
});

test("a forearm passing straight up takes the short way, not all the way around", () => {
  const arms = createArms(), up = (fore: number) => ({ left: { ...raised, upper: 0, fore } });
  run(arms, up(175), 1, true, 0.5);
  for (let i = 0; i < 30; i++) {
    const { ParamArmRB: b } = arms.step(frame(up(-175)), rig, true, 0.5, 1 / 60).pose;
    expect(Math.abs(b!)).toBeGreaterThan(174);
  }
});

test("a new shape has to hold for a moment, and an unclear or lost hand keeps the last one", () => {
  const arms = createArms(), show = (shape: ArmFrame["shape"], seconds: number) => run(arms, { left: { ...raised, hand: undefined, shape } }, seconds).hands.img_left;
  show("open", 1);
  expect(show("fist", 0.06)).toBe("open");
  expect(show("open", 0.06)).toBe("open");
  expect(show("fist", 0.06)).toBe("open");
  expect(show("fist", 0.1)).toBe("fist");
  expect(show(undefined, 2)).toBe("fist");
});

test("with a hand over the face the expression holds for a second, otherwise it lets go at once", () => {
  const face: FaceFrame = { shapes: { jawOpen: 0.5 }, yaw: 1, pitch: 0, roll: 0, at: 0 }, held = createHold();
  expect(held.step(face, true, 0.1)).toBe(face);
  expect(held.step(null, true, 0.5)).toBe(face);
  expect(held.step(null, true, 0.4)).toBe(face);
  expect(held.step(null, true, 0.2)).toBeNull();
  expect(held.step(null, true, 0.1)).toBeNull();
  held.step(face, false, 0.1);
  expect(held.step(null, false, 0.1)).toBeNull();
  expect(held.step(null, true, 0.1)).toBeNull(); // it was not the hand that hid it
});

test("only sound arms from another page are taken", () => {
  const good = frame({ left: raised, covers: true });
  expect(checkBody(good)).toEqual(good);
  expect(checkBody(frame({ left: { ...raised, fore: null } }))!.arms!.left!.fore).toBeNull();
  const bad = checkBody({ ...good, arms: { left: { ...raised, upper: NaN }, right: { ...raised, shape: "gun", hand: "x", extra: 1 }, covers: 5 } })!;
  expect(bad.arms).toEqual({ right: { upper: 30, fore: 170, reach: 1 } });
  expect(checkBody({ ...good, arms: 7 })).toEqual(frame(undefined));
});

/** Where the wrist at image left ends up, for a series of arms at 60 pictures per second. */
const wrists = (arms: (ArmFrame | undefined)[], smoothing = 0.5) => {
  const a = createArms();
  return arms.map((left) => {
    const { pose } = a.step(frame({ left }), rig, true, smoothing, 1 / 60), m = armMotion(model, { ...neutral(), ...pose }, "img_left")!;
    return { pose, at: m.fore(...rig.img_left.wrist) };
  });
};
const biggestJump = (w: ReturnType<typeof wrists>) => Math.max(...w.slice(1).map((x, i) => Math.hypot(x.at[0] - w[i].at[0], x.at[1] - w[i].at[1])));
const wrapped = (v: number) => v - 360 * Math.round(v / 360);

test("an upper arm that points at the camera has no direction and keeps the last one", () => {
  expect(read({ le: [0.66, 0.51], lw: [0.7, 0.3] })!.left!.upper).toBeNull();
  const steady = wrists([...Array(60).fill(raised), ...Array(60).fill({ ...raised, upper: null })]);
  expect(steady.at(-1)!.pose.ParamArmRA).toBeCloseTo(30);
  expect(checkBody(frame({ left: { ...raised, upper: null } }))!.arms!.left!.upper).toBeNull();
});

test("a forearm that passes straight up while the arm still rises or falls never crosses the body in a jump", () => {
  for (const [from, speed] of [[150, 2], [165, 1], [-150, -2], [178, 0.5]]) {
    const rising = Array.from({ length: 60 }, (_, i) => ({ ...raised, upper: 10, fore: wrapped(from + speed * i) }));
    expect(biggestJump(wrists([...rising, ...Array(40).fill(undefined)])), `${from}`).toBeLessThan(25);
  }
});

test("an elbow lifted across the chest does not snap the arm straight up", () => {
  const across = Array.from({ length: 120 }, (_, i) => ({ ...raised, upper: -40 - i * 0.5, fore: 170 })); // -40 to -100
  expect(biggestJump(wrists([...Array(40).fill(across[0]), ...across]))).toBeLessThan(25);
  expect(wrists([...Array(40).fill(across[0]), ...across]).at(-1)!.pose.ParamArmRA).toBe(-45);
  // From overhead, a little too far inward stays overhead.
  const over = Array.from({ length: 120 }, (_, i) => ({ ...raised, upper: wrapped(150 + i * 0.6), fore: 180 }));
  expect(wrists([...Array(40).fill(over[0]), ...over]).at(-1)!.pose.ParamArmRA).toBe(180);
  // All the way around it has to change sides, but quickly and not at once.
  const round = Array.from({ length: 200 }, (_, i) => ({ ...raised, upper: wrapped(-40 - i), fore: 170 }));
  expect(biggestJump(wrists([...Array(40).fill(round[0]), ...round]))).toBeLessThan(60);
});

test("a hand that rests at the edge of the desk does not make the arm pump", () => {
  const shares: number[] = [], b = createArms();
  for (let i = 0; i < 600; i++) shares.push(b.step(frame(read({ lw: [0.7, 0.9 + 0.012 * Math.sin((i / 60) * 2 * Math.PI * 1.2)] })!), rig, true, 0.5, 1 / 60).pose.ParamArmRB!);
  const late = shares.slice(200);
  expect(Math.max(...late) - Math.min(...late)).toBeLessThan(5);
});

test("a new raise starts with a relaxed hand, not with the shape from last time", () => {
  const a = createArms();
  expect(run(a, { left: { ...raised, shape: "peace" } }, 1).hands.img_left).toBe("peace");
  run(a, {}, 2);
  expect(run(a, { left: { ...raised, shape: undefined } }, 1).hands.img_left).toBe("relaxed");
});

test("one long pause of the page does not make the arm jump up", () => {
  const a = createArms();
  a.step(frame({}), rig, true, 0.5, 1 / 60);
  expect(a.step(frame({ left: raised }), rig, true, 0.5, 5).pose.ParamArmRB).toBe(0);
});
