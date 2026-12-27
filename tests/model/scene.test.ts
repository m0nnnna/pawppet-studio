import { expect, test } from "vitest";
import { deform, still, type Swing } from "../../src/model/deform.ts";
import { checkModel, type Model, type Part } from "../../src/model/format.ts";
import { createLife } from "../../src/model/life.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { createSwing } from "../../src/model/physics.ts";
import { roomAround } from "../../src/model/room.ts";
import { enliven } from "../../src/studio/alive.ts";
import { kit } from "./kit.ts";

const where = (model: Model, id: string, x: number, y: number, pose: Partial<Pose> = {}, swing: Swing = still) => {
  const i = model.parts.findIndex((p) => p.id === id), v = model.parts[i].mesh.vertices, d = deform(model, { ...neutral(), ...pose }, swing)[i].vertices;
  for (let k = 0; k < v.length; k += 2) if (v[k] === x && v[k + 1] === y) return [d[k], d[k + 1]];
  throw new Error(`no point at ${x}, ${y}`);
};
/** A tail that goes up from (300, 500) and then over to (380, 340). */
const tailed = (): Model => {
  const model = kit(), box = { x: 270, y: 320, w: 130, h: 180 };
  Object.assign(model.parts.find((p) => p.id === "behind_body")!, { box, mesh: gridMesh(box, 10) });
  model.rig.tail = [[300, 500], [300, 420], [310, 350], [380, 340]];
  return model;
};
/** The kit in a picture with 200 more on the left, 30 on top and 300 below. */
const larger = (): Model => {
  const model = JSON.parse(JSON.stringify(kit())) as Model, [dx, dy] = [200, 30], r = model.rig;
  const by = (p: [number, number]): [number, number] => [p[0] + dx, p[1] + dy];
  for (const p of model.parts) { p.box.x += dx; p.box.y += dy; p.mesh.vertices = p.mesh.vertices.map((v, i) => v + (i % 2 ? dy : dx)); }
  Object.assign(r, { neckPivot: by(r.neckPivot), bodyPivot: by(r.bodyPivot), behindPivot: by(r.behindPivot!), mouthLine: r.mouthLine! + dy, head: { ...r.head, cx: r.head.cx + dx, cy: r.head.cy + dy }, scene: { ...model.canvas } });
  model.canvas = { width: 900, height: 850 };
  return model;
};
const desk = (): Model => {
  const model = larger(), box = { x: 300, y: 600, w: 120, h: 80 };
  const hand: Part = { id: "hand_left", file: "parts/hand_left.png", role: "prop", side: "img_left", box, depth: 0, mesh: gridMesh(box, 10), typing: { wrist: [410, 610], fingers: [[310, 670], [340, 670], [370, 670], [400, 670]], width: 15 } };
  model.parts.push(hand);
  return model;
};

test("a character in a larger picture moves exactly as before", () => {
  const pose = { ParamBodyAngleX: 7, ParamBodyAngleY: 5, ParamBodyAngleZ: -6, ParamBreath: 1, ParamAngleX: 12 };
  for (const [id, x, y] of [["torso", 100, 250], ["torso", 200, 400], ["torso", 300, 520], ["front_hair", 130, 190]] as const) {
    const before = where(kit(), id, x, y, pose), after = where(larger(), id, x + 200, y + 30, pose);
    // Hair locks differ a little with where they are, so only the body is compared exactly.
    expect(after[0] - 200).toBeCloseTo(before[0], id === "torso" ? 2 : -1);
    expect(after[1] - 30).toBeCloseTo(before[1], id === "torso" ? 2 : -1);
  }
});

test("a whole scene fills its picture, without room around it", () => {
  expect(roomAround(larger())).toEqual({ width: 900, height: 850, left: 0, top: 0 });
  expect(roomAround(kit()).left).toBeGreaterThan(0);
});

test("a tail bends along its length: the root holds still, the tip goes furthest, and it keeps its length", () => {
  const model = tailed(), swing: Swing = { ...still, tail: [1, 1, 1, 1, 1, 1] };
  const gone = (x: number, y: number) => { const [ax, ay] = where(model, "behind_body", x, y), [bx, by] = where(model, "behind_body", x, y, {}, swing); return Math.hypot(bx - ax, by - ay); };
  expect(gone(300, 500)).toBeLessThan(1);
  expect(gone(300, 420)).toBeGreaterThan(gone(300, 480));
  expect(gone(380, 340)).toBeGreaterThan(gone(300, 420) * 1.5);
  expect(gone(380, 340)).toBeGreaterThan(25);
  const line = [[300, 500], [300, 420], [310, 350], [380, 340]], length = (s: Swing) => { const p = line.map(([x, y]) => where(model, "behind_body", x, y, {}, s)); return p.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - p[i][0], y - p[i][1]), 0); };
  expect(length(swing) / length(still)).toBeGreaterThan(0.85);
  expect(length(swing) / length(still)).toBeLessThan(1.15);
});

test("a tail at rest is exactly as drawn", () => {
  const model = tailed();
  const [x, y] = where(model, "behind_body", 380, 340, {}, { ...still, tail: [0, 0, 0, 0, 0, 0] });
  expect(x).toBeCloseTo(where(model, "behind_body", 380, 340)[0], 3);
  expect(y).toBeCloseTo(where(model, "behind_body", 380, 340)[1], 3);
});

/** How the root and the tip of the tail move in a held pose. */
const wagging = (pose: Partial<Pose>, seconds = 40) => {
  const swing = createSwing(), tails: number[][] = [];
  for (let f = 0; f < seconds * 60; f++) tails.push(swing.step({ ...neutral(), ...pose }, 1 / 60).tail!);
  return tails.slice(300);
};
const travel = (tails: number[][]) => tails.slice(1).reduce((sum, t, i) => sum + Math.abs(t.at(-1)! - tails[i].at(-1)!), 0) / tails.length;

test("the tail never stops, and its tip comes after its root", () => {
  const tails = wagging({}), second = 60;
  for (let from = 0; from + 5 * second < tails.length; from += second) { const tip = tails.slice(from, from + 5 * second).map((t) => t.at(-1)!); expect(Math.max(...tip) - Math.min(...tip)).toBeGreaterThan(0.2); }
  const together = (lag: number) => tails.slice(0, -120).reduce((sum, t, i) => sum + t[0] * tails[i + lag].at(-1)!, 0);
  expect(together(30)).toBeGreaterThan(together(0));
  for (const t of tails) for (const v of t) expect(Math.abs(v)).toBeLessThanOrEqual(1.5);
});

test("the tail is livelier when happy, and flicks when angry", () => {
  const calm = travel(wagging({}));
  expect(travel(wagging({ ParamMouthForm: 1 }))).toBeGreaterThan(calm * 1.6);
  expect(travel(wagging({ ParamBrowLForm: -1, ParamBrowRForm: -1 }))).toBeGreaterThan(calm * 1.4);
});

test("a finger lifts by itself, and the wrist stays where the arm ends", () => {
  const model = desk(), keys = { fingers: [0, 1, 0, 0, 0, 0, 0, 0], drift: [0, 0] as [number, number] };
  const up = (x: number, y: number) => where(model, "hand_left", x, y)[1] - where(model, "hand_left", x, y, {}, { ...still, keys })[1];
  expect(up(340, 670)).toBeGreaterThan(4);
  expect(up(370, 670)).toBeLessThan(0.5);
  expect(up(340, 610)).toBeLessThan(0.5);
  const [ax, ay] = where(model, "hand_left", 410, 610), [bx, by] = where(model, "hand_left", 410, 610, {}, { ...still, keys: { fingers: Array(8).fill(1), drift: [1, 1] } });
  expect(Math.hypot(ax - bx, ay - by)).toBeLessThan(0.5);
});

test("the sleeve behind the wrist does not drift along with the hand", () => {
  const model = desk(), hand = model.parts.at(-1)!;
  hand.typing!.wrist = [370, 630];
  hand.typing!.fingers = [[310, 640]];
  const swing: Swing = { ...still, keys: { fingers: Array(8).fill(0), drift: [1, 1] } };
  expect(where(model, "hand_left", 310, 640, {}, swing)[0] - where(model, "hand_left", 310, 640)[0]).toBeGreaterThan(3);
  expect(where(model, "hand_left", 420, 630, {}, swing)).toEqual(where(model, "hand_left", 420, 630));
});

test("he types in spells: fingers go up and down softly, few at a time, and rest in between", () => {
  let seed = 7;
  const life = createLife(() => ((seed = (seed * 16807) % 2147483647) / 2147483647));
  let last = life.keys().fingers, busy = 0, quiet = 0, presses = 0;
  for (let f = 0; f < 60 * 60; f++) {
    life.step(neutral(), 1 / 60, true, "left");
    const { fingers, drift } = life.keys(), up = fingers.filter((v) => v > 0.5).length;
    expect(fingers).toHaveLength(8);
    expect(up).toBeLessThanOrEqual(3);
    fingers.forEach((v, i) => { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); expect(Math.abs(v - last[i])).toBeLessThan(0.5); if (v > 0.5 && last[i] <= 0.5) presses++; });
    for (const d of drift) expect(Math.abs(d)).toBeLessThanOrEqual(1);
    if (Math.max(...fingers) > 0.05) busy++; else quiet++;
    last = fingers;
  }
  expect(presses / 60).toBeGreaterThan(1.5);
  expect(busy).toBeGreaterThan(60 * 15);
  expect(quiet).toBeGreaterThan(60 * 5);
});

test("with real key presses the fingers of that hand go up right away, and otherwise rest", () => {
  const life = createLife(), run = (seconds: number) => { let most = Array(8).fill(0) as number[]; for (let f = 0; f < seconds * 60; f++) { life.step(neutral(), 1 / 60, true, "left"); most = most.map((v, i) => Math.max(v, life.keys().fingers[i])); } return most; };
  life.follow(true);
  run(1);
  expect(Math.max(...run(20))).toBeLessThan(0.01);
  life.press(0);
  const left = run(0.15);
  expect(Math.max(...left.slice(0, 4))).toBeGreaterThan(0.5);
  expect(Math.max(...left.slice(4))).toBeLessThan(0.01);
  run(1);
  // Quick typing never uses the same finger twice in a row, or it would just stay up.
  const used = new Set<number>();
  for (let i = 0; i < 12; i++) { life.press(1); const { fingers } = (run(0.1), life.keys()); used.add(fingers.indexOf(Math.max(...fingers))); }
  expect(used.size).toBeGreaterThan(1);
  life.follow(false);
  expect(Math.max(...run(20))).toBeGreaterThan(0.5);
});

test("a character that does not type by itself rests its hands and shoulders until a real key is hit", () => {
  const life = createLife(), run = (seconds: number) => { let most = 0; for (let f = 0; f < seconds * 60; f++) { const pose = life.step(neutral(), 1 / 60, true, "left", false, false); most = Math.max(most, ...life.keys().fingers, Math.abs(pose.ParamArmLA), Math.abs(pose.ParamArmRA)); } return most; };
  expect(run(30)).toBeLessThan(0.01);
  life.follow(true);
  life.press(1);
  expect(run(0.15)).toBeGreaterThan(0.5);
  life.follow(false);
  run(6);
  expect(run(20)).toBeLessThan(0.01);
});

test("whether it types by itself is kept in the model file", () => {
  const m = JSON.parse(JSON.stringify(desk()));
  m.rig.alive = { typing: false };
  expect(enliven(checkModel(m), checkModel(m).rig.alive!).rig.alive).toEqual({ typing: false });
  m.rig.alive = { typing: "no" as never };
  expect(() => checkModel(m)).toThrow();
});

test("a model file with a scene, a tail and typing hands is read, and broken ones are refused", () => {
  const plain = () => { const m = desk(); m.rig.tail = [[1, 2], [3, 4], [5, 6]]; return JSON.parse(JSON.stringify(m)); };
  expect(checkModel(plain()).rig.scene).toEqual({ width: 400, height: 520 });
  for (const bad of [{ tail: [[1, 2]] }, { tail: [[1, 2], [1, 2]] }, { tail: [[1, 2], [3]] }, { scene: { width: 0, height: 5 } }, { scene: {} }]) {
    const m = plain(); Object.assign(m.rig, bad);
    expect(() => checkModel(m)).toThrow(/rig/);
  }
  for (const typing of [{}, { wrist: [1, 2], fingers: [], width: 5 }, { wrist: [1, 2], fingers: [[1, 2]], width: 0 }, { wrist: [1], fingers: [[1, 2]], width: 5 }]) {
    const m = plain(); m.parts.find((p: Part) => p.id === "hand_left").typing = typing;
    expect(() => checkModel(m)).toThrow(/hand_left.*typing/);
  }
});
