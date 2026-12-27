import { expect, test } from "vitest";
import { armsFrom, checkArms } from "../../src/model/arm-tracking.ts";
import type { Point } from "../../src/model/body.ts";
import { deform, still, type Held } from "../../src/model/deform.ts";
import { checkModel, type Hold, type Model } from "../../src/model/format.ts";
import { createHolding } from "../../src/model/holding.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { kit } from "./kit.ts";

/** A forearm drawn with its elbow on the desk at (330, 440) and its wrist beside the head at (280, 200). `keys_arm` is the same arm on the keys. */
const hold = (more: Partial<Hold> = {}): Hold => ({ id: "head", label: "Thinking", key: "h", when: "head", arm: "arm_head", shows: ["torso_head"], hides: ["torso", "keys_arm"], elbow: [330, 440], wrist: [280, 200], from: [220, 460], pose: { ParamAngleZ: 4 }, ...more });
function sitter(): Model {
  const model = kit(), part = (id: string, role: "prop" | "body", x: number, y: number, w: number, h: number) => ({ id, file: `parts/${id}.png`, role, box: { x, y, w, h }, depth: 0, mesh: gridMesh({ x, y, w, h }, 10) });
  model.parts.push(part("torso_head", "body", 100, 250, 200, 270), part("keys_arm", "prop", 200, 400, 120, 90), part("arm_head", "prop", 230, 130, 160, 340));
  model.rig.holds = [hold()];
  return model;
}
const held = (up: number, more: Partial<Held> = {}): Held => ({ id: "head", up, x: 0, y: 0, turn: 0, ...more });
function look(state: Held | undefined, pose: Partial<Pose> = {}) {
  const model = sitter(), drawn = deform(model, { ...neutral(), ...pose }, { ...still, hold: state });
  const seen = (id: string) => drawn.find((d) => d.id === id)!.opacity > 0;
  const at = (id: string, x: number, y: number) => {
    const rest = model.parts.find((p) => p.id === id)!.mesh.vertices, i = rest.findIndex((v, k) => k % 2 === 0 && Math.abs(v - x) < 6 && Math.abs(rest[k + 1] - y) < 6), v = drawn.find((d) => d.id === id)!.vertices;
    return [v[i] - rest[i], v[i + 1] - rest[i + 1]];
  };
  return { seen, at };
}

test("without a held pose only the usual arm and body show", () => {
  for (const state of [undefined, held(0)]) {
    const { seen } = look(state);
    expect(["torso", "keys_arm", "torso_head", "arm_head"].map(seen)).toEqual([true, true, false, false]);
  }
});

test("held up, the drawing takes over exactly as it was drawn", () => {
  const { seen, at } = look(held(1));
  expect(["torso", "keys_arm", "torso_head", "arm_head"].map(seen)).toEqual([false, false, true, true]);
  for (const [x, y] of [[280, 200], [330, 440], [250, 140]]) for (const v of at("arm_head", x, y)) expect(v).toBeCloseTo(0, 3);
});

test("the arm starts with its hand where the keys are, and never jumps on its way up", () => {
  const [dx, dy] = look(held(0.001)).at("arm_head", 280, 200);
  expect(Math.hypot(280 + dx - 220, 200 + dy - 460)).toBeLessThan(12);
  let last: number[] | null = null;
  for (let up = 0.01; up <= 1; up += 0.01) {
    const now = look(held(up)).at("arm_head", 280, 200);
    if (last) expect(Math.hypot(now[0] - last[0], now[1] - last[1])).toBeLessThan(18);
    last = now;
  }
});

test("the elbow rests on the desk all the while, whatever the body and the head do", () => {
  for (let up = 0.01; up <= 1; up += 0.03) expect(Math.hypot(...look(held(up), { ParamBodyAngleZ: 8, ParamAngleX: -25, ParamBreath: 1 }).at("arm_head", 330, 440)), String(up)).toBeLessThan(0.01);
});

test("the hand swings up in one arc and never goes further out than it has to", () => {
  let last = Infinity;
  for (let up = 0.05; up <= 1; up += 0.05) {
    const [x, y] = look(held(up)).at("arm_head", 280, 200);
    expect(200 + y).toBeLessThan(last + 0.01);
    last = 200 + y;
    expect(280 + x).toBeGreaterThan(130); expect(280 + x).toBeLessThan(300);
  }
});

test("the hand goes along with the head", () => {
  const straight = look(held(1)), turned = look(held(1), { ParamAngleX: -25 }), leaning = look(held(1), { ParamBodyAngleZ: 8 });
  expect(turned.at("arm_head", 280, 200)[0] - straight.at("arm_head", 280, 200)[0]).toBeLessThan(-4);
  expect(leaning.at("arm_head", 280, 200)[0] - straight.at("arm_head", 280, 200)[0]).toBeGreaterThan(4);
});

test("a small movement of the real hand moves his hand a little", () => {
  const [x, y] = look(held(1, { x: 1, y: -1 })).at("arm_head", 280, 200);
  expect(x).toBeGreaterThan(3); expect(x).toBeLessThan(20);
  expect(y).toBeLessThan(-3); expect(y).toBeGreaterThan(-20);
});

test("a model file with a broken held pose is refused", () => {
  const read = (h: unknown) => { const m = sitter(); m.rig.holds = [h as Hold]; return () => checkModel(JSON.parse(JSON.stringify(m))); };
  expect(read(hold())).not.toThrow();
  for (const bad of [{ arm: "nothing" }, { hides: ["nothing"] }, { key: "w" }, { key: "9" }, { label: "" }, { from: [1] }, { pose: { nonsense: 1 } }, { when: "feet" }, { elbow: [280, 200] }, { from: [330, 440] }])
    expect(read({ ...hold(), ...bad } as unknown), JSON.stringify(bad)).toThrow("held pose");
});

const run = (h: ReturnType<typeof createHolding>, seconds: number, hand?: [number, number], rig: Hold[] | undefined = [hold()]) => { let out = h.step(neutral(), rig, hand, true, 0); for (let t = 0; t < seconds; t += 1 / 60) out = h.step(neutral(), rig, hand, true, 1 / 60); return out; };

test("a button puts the arm up, where it stays, and down again", () => {
  const h = createHolding();
  expect(run(h, 1).hold).toBeUndefined();
  h.choose("head");
  expect(run(h, 0.1).hold!.up).toBeLessThan(0.5);
  const { hold: up, pose } = run(h, 20);
  expect(up).toMatchObject({ id: "head", up: 1 });
  expect(pose.ParamAngleZ).toBeCloseTo(4);
  // Typing does not end what a button started: the key for it is a key too.
  h.key();
  expect(run(h, 2).hold!.up).toBe(1);
  h.choose(null);
  expect(run(h, 1.5).hold).toBeUndefined();
});

test("a character without that pose does nothing", () => {
  const h = createHolding();
  h.choose("head");
  for (let i = 0; i < 90; i++) expect(h.step(neutral(), undefined, [0.3, -0.2], true, 1 / 60)).toEqual({ pose: neutral() });
  expect(run(h, 1, undefined, [hold({ id: "chin", when: undefined })]).hold).toBeUndefined();
});

test("a real hand at the head brings it up after a moment, and it goes down with it", () => {
  const h = createHolding();
  expect(run(h, 0.3, [0.35, -0.1]).hold).toBeUndefined();
  expect(run(h, 1.5, [0.35, -0.1]).hold!.up).toBe(1);
  // The tracker loses a hand now and then.
  expect(run(h, 0.2).hold!.up).toBe(1);
  expect(run(h, 0.5, [0.35, -0.1]).hold!.up).toBe(1);
  expect(run(h, 2).hold).toBeUndefined();
});

test("typing brings a followed hand back to the keys, and keeps it there", () => {
  const h = createHolding();
  run(h, 2, [0.35, -0.1]);
  h.key();
  expect(run(h, 0.9, [0.35, -0.1]).hold).toBeUndefined();
  for (let i = 0; i < 10; i++) { h.key(); expect(run(h, 0.3, [0.35, -0.1]).hold).toBeUndefined(); }
});

test("resting is calm: a short scratch now and then, and never far", () => {
  const h = createHolding();
  h.choose("head");
  run(h, 2);
  let busy = 0, last = 0;
  for (let i = 0; i < 60 * 60; i++) {
    const { x, y, turn } = h.step(neutral(), [hold()], undefined, true, 1 / 60).hold!;
    expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThanOrEqual(1);
    expect(Math.abs(turn - last)).toBeLessThan(2.5);
    last = turn;
    if (Math.abs(turn) > 0.5) busy++;
  }
  expect(busy / 3600).toBeGreaterThan(0.02);
  expect(busy / 3600).toBeLessThan(0.25);
});

test("his hand shifts with the real one, the way a mirror does", () => {
  const h = createHolding();
  run(h, 1.4, [0.35, -0.1]);
  let out = h.step(neutral(), [hold()], [0.35, -0.1], true, 1 / 60);
  for (let i = 0; i < 12; i++) out = h.step(neutral(), [hold()], [0.5, -0.1], true, 1 / 60);
  expect(out.hold!.x).toBeLessThan(-0.15);
});

/** Nose at (0.5, 0.3), shoulders 0.3 apart, in a square picture. */
const person = (wrist: [number, number], elbow: [number, number] = [0.85, 0.6]) => {
  const points: Point[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0 })), put = (i: number, x: number, y: number) => { points[i] = { x, y, z: 0, visibility: 1 }; };
  put(0, 0.5, 0.3); put(11, 0.65, 0.55); put(12, 0.35, 0.55); put(13, ...elbow); put(15, ...wrist);
  return armsFrom(points, [], 1);
};
test("the webcam tells a hand at the head from one at the mouth, in the air or on the desk", () => {
  expect(person([0.64, 0.29]).head).toBeDefined(); // beside the head
  expect(person([0.6, 0.14], [0.8, 0.35]).head).toBeDefined(); // on top of it
  expect(person([0.61, 0.36], [0.68, 0.72]).head).toBeDefined(); // fingers at the temple, elbow on the desk
  expect(person([0.54, 0.42]).head).toBeUndefined(); // drinking
  expect(person([0.9, 0.2], [0.85, 0.5]).head).toBeUndefined(); // waving
  expect(person([0.6, 0.85]).head).toBeUndefined(); // typing
});
test("where the hand is survives the way to another page, and nonsense does not", () => {
  expect(checkArms({ head: [0.3, -0.2] })!.head).toEqual([0.3, -0.2]);
  for (const head of ["x", [1], [9, 0], [NaN, 0]]) expect(checkArms({ head })!.head).toBeUndefined();
});

test("the owner's own example counts: fingers at the temple, seen in a wide picture", () => {
  const points: Point[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0 })), put = (i: number, x: number, y: number) => { points[i] = { x: x / 740, y: y / 493, z: 0, visibility: 1 }; };
  put(0, 403, 165); put(11, 510, 235); put(12, 290, 235); put(13, 530, 370); put(15, 487, 222);
  expect(armsFrom(points, [], 740 / 493).head).toBeDefined();
});

/** Both arms crossed while he leans back by 10 degrees. `near_arm` and `far_arm` are drawn where they are then. */
const crossed = (more: Partial<Hold> = {}): Hold => ({ id: "crossed", label: "Crossed arms", key: "c", arm: "near_arm", shows: [], hides: ["keys_arm"], elbow: [360, 400], wrist: [220, 410], from: [220, 460], starts: [330, 470],
  second: { arm: "far_arm", elbow: [140, 400], wrist: [300, 380], from: [90, 420], starts: [30, 420] }, away: { part: "far_hand", by: [-10, -60] }, back: { around: [250, 500], lean: 10, head: 6 }, ...more });
function folder(): Model {
  const model = sitter(), part = (id: string, x: number, y: number, w: number, h: number) => ({ id, file: `parts/${id}.png`, role: "prop" as const, box: { x, y, w, h }, depth: 0, mesh: gridMesh({ x, y, w, h }, 10) });
  model.parts.push(part("far_hand", 60, 440, 60, 40), part("screen", 0, 300, 120, 200), part("near_arm", 160, 360, 220, 80), part("far_arm", 120, 340, 220, 100));
  model.rig.holds = [hold(), crossed()];
  return model;
}
function folded(up: number, pose: Partial<Pose> = {}, turn = 0) {
  const model = folder(), drawn = deform(model, { ...neutral(), ...pose }, { ...still, hold: { id: "crossed", up, x: 0, y: 0, turn } });
  const seen = (id: string) => drawn.find((d) => d.id === id)!.opacity > 0;
  const to = (id: string, x: number, y: number) => {
    const rest = model.parts.find((p) => p.id === id)!.mesh.vertices, v = drawn.find((d) => d.id === id)!.vertices; let i = 0;
    for (let k = 0; k < rest.length; k += 2) if (Math.hypot(rest[k] - x, rest[k + 1] - y) < Math.hypot(rest[i] - x, rest[i + 1] - y)) i = k;
    return [v[i], v[i + 1], rest[i], rest[i + 1]];
  };
  return { seen, to };
}

test("with crossed arms both drawn arms lie exactly where they were drawn", () => {
  const { seen, to } = folded(1);
  expect(["keys_arm", "near_arm", "far_arm", "arm_head", "screen"].map(seen)).toEqual([false, true, true, false, true]);
  for (const id of ["near_arm", "far_arm"]) for (const [x, y] of [[220, 410], [300, 380], [180, 360]]) { const [a, b, c, d] = to(id, x, y); expect(a).toBeCloseTo(c, 2); expect(b).toBeCloseTo(d, 2); }
  expect(["near_arm", "far_arm"].map(folded(0).seen)).toEqual([false, false]);
});

test("he leans back as one, his head stays more level, and the desk stays put", () => {
  const { to } = folded(1), before = folded(0), top = (id: string) => { const b = folder().parts.find((p) => p.id === id)!.box; return [b.x + b.w / 2, b.y] as const; }, face = folder().parts.find((p) => p.role === "face")!;
  const shoulders = to("torso", ...top("torso"))[0] - before.to("torso", ...top("torso"))[0];
  expect(shoulders).toBeGreaterThan(15);
  expect(to(face.id, ...top(face.id))[0] - before.to(face.id, ...top(face.id))[0]).toBeGreaterThan(shoulders);
  const { x, y, w, h } = face.box, tilt = (f: typeof to) => { const [a, b, a0, b0] = f(face.id, x, y + h / 2), [c, d, c0, d0] = f(face.id, x + w, y + h / 2); return (Math.atan2(d - b, c - a) - Math.atan2(d0 - b0, c0 - a0)) * 180 / Math.PI; };
  expect(tilt(to) - tilt(before.to)).toBeCloseTo(4, 0);
  const [a, b, c, d] = to("screen", 60, 400); expect([a, b]).toEqual([c, d]);
});

test("the arms start at the keys and behind the screen, and nothing jumps on the way", () => {
  const first = folded(0.001);
  expect(Math.hypot(first.to("near_arm", 220, 410)[0] - 220, first.to("near_arm", 220, 410)[1] - 460)).toBeLessThan(12);
  expect(Math.max(...[300, 330, 340].map((x) => first.to("far_arm", x, 380)[0]))).toBeLessThan(135);
  const spots: [string, number, number][] = [["near_arm", 220, 410], ["near_arm", 360, 400], ["far_arm", 300, 380], ["far_arm", 140, 400], ["torso", 200, 260], ["far_hand", 90, 460]];
  for (const [id, x, y] of spots) { let last: number[] | null = null; for (let up = 0.01; up <= 1; up += 0.01) { const now = folded(up).to(id, x, y); if (last) expect(Math.hypot(now[0] - last[0], now[1] - last[1]), `${id} ${up}`).toBeLessThan(12); last = now; } }
});

test("the other hand leaves the keys, and crossed arms breathe and sway with him", () => {
  const [x, y, x0, y0] = folded(1).to("far_hand", 90, 460);
  expect(x - x0).toBeCloseTo(-10); expect(y - y0).toBeCloseTo(-60);
  const calm = folded(1), sways = folded(1, { ParamBodyAngleZ: 8 });
  expect(sways.to("far_arm", 300, 340)[0]).not.toBeCloseTo(calm.to("far_arm", 300, 340)[0], 1);
  // Only the hand on top moves a little by itself.
  expect(folded(1, {}, 3).to("far_arm", 340, 380)).not.toEqual(calm.to("far_arm", 340, 380));
  expect(folded(1, {}, 3).to("near_arm", 160, 410)).toEqual(calm.to("near_arm", 160, 410));
});

test("crossed arms take their time, stay until switched off, and a real hand never brings them up", () => {
  const h = createHolding(), rig = [hold(), crossed()];
  h.choose("crossed");
  expect(run(h, 0.8, undefined, rig).hold!.up).toBeLessThan(1);
  expect(run(h, 20, undefined, rig).hold).toMatchObject({ id: "crossed", up: 1 });
  h.key(); expect(run(h, 2, [0.35, -0.1], rig).hold).toMatchObject({ id: "crossed", up: 1 });
  h.choose(null); expect(run(h, 2, undefined, rig).hold).toBeUndefined();
});

test("a broken second arm or lean is refused", () => {
  const read = (h: unknown) => { const m = folder(); m.rig.holds = [h as Hold]; return () => checkModel(JSON.parse(JSON.stringify(m))); };
  expect(read(crossed())).not.toThrow();
  for (const bad of [{ starts: [1] }, { second: { ...crossed().second!, arm: "nothing" } }, { second: { ...crossed().second!, wrist: [140, 400] } }, { second: { arm: "far_arm" } }, { away: { part: "nothing", by: [1, 1] } }, { away: { part: "far_hand", by: [1] } }, { back: { around: [1, 1], lean: 90, head: 0 } }, { back: { around: [1], lean: 5, head: 0 } }])
    expect(read({ ...crossed(), ...bad } as unknown), JSON.stringify(bad)).toThrow("held pose");
});

test("he never has three hands: the one on the keys is gone before the other arm sets off", () => {
  const start = folded(0.001).to("far_arm", 300, 380);
  for (let up = 0.01; up < 1; up += 0.01) {
    const [x, y, x0, y0] = folded(up).to("far_hand", 90, 460), gone = Math.hypot(x - x0 + 10, y - y0 + 60) < 1, [ax, ay] = folded(up).to("far_arm", 300, 380);
    if (!gone) expect(Math.hypot(ax - start[0], ay - start[1]), String(up)).toBeLessThan(12);
  }
});

test("the second hand hangs a little on its way and lands from above", () => {
  const wrist = (up: number) => folded(up).to("far_arm", 300, 380), tip = (up: number) => folded(up).to("far_arm", 340, 380), bent = (up: number) => { const [a, b] = wrist(up), [c, d] = tip(up), [e, f] = folded(up).to("far_arm", 250, 380); return (Math.atan2(d - b, c - a) - Math.atan2(b - f, a - e)) * 180 / Math.PI; };
  expect(bent(0.6)).toBeGreaterThan(8);
  expect(bent(1)).toBeCloseTo(0, 1);
  expect(wrist(0.85)[1]).toBeLessThan(wrist(1)[1] - 2);
});
