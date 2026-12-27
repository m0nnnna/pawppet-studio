import { expect, test } from "vitest";
import { armMotion } from "../../src/model/arms.ts";
import { backToFront, deform, still, type Drawn } from "../../src/model/deform.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { armed, kit } from "./kit.ts";

const model = armed(), pose = (p: Partial<Pose> = {}): Pose => ({ ...neutral(), ...p });
const at = (drawn: Drawn[], id: string) => drawn.find((d) => d.id === id)!;
const middle = (d: Drawn) => { let x = 0, y = 0; for (let i = 0; i < d.vertices.length; i += 2) { x += d.vertices[i]; y += d.vertices[i + 1]; } const n = d.vertices.length / 2; return [x / n, y / n]; };
const joints = model.rig.arms!.img_left, limb = (p: Partial<Pose>, m = model) => armMotion(m, pose(p), "img_left")!;
const near = (a: number[], b: number[], digits = 4) => { expect(a[0]).toBeCloseTo(b[0], digits); expect(a[1]).toBeCloseTo(b[1], digits); };

test("at rest every part of the arm stays where it was drawn", () => {
  const drawn = deform(model, pose(), still);
  for (const part of model.parts.filter((p) => ["upper_arm", "forearm", "hand"].includes(p.role)))
    at(drawn, part.id).vertices.forEach((v, i) => expect(v, part.id).toBeCloseTo(part.mesh.vertices[i], 3));
});

test("raising the arm goes outward and up, and takes forearm and hand along, the same on both sides", () => {
  const drawn = deform(model, pose({ ParamArmRA: 90, ParamArmLA: 90 }));
  const [lx, ly] = middle(at(drawn, "hand_relaxed_img_left")), [rx, ry] = middle(at(drawn, "hand_relaxed_img_right"));
  expect(lx).toBeLessThan(-60);
  expect(Math.abs(ly - 280)).toBeLessThan(15);
  expect(rx).toBeCloseTo(400 - lx, 1);
  expect(ry).toBeCloseTo(ly, 1);
  // Only the side that is asked for: the character's own right is at image left.
  const one = deform(model, pose({ ParamArmRA: 90 }));
  expect(middle(at(one, "hand_relaxed_img_right"))[0]).toBeCloseTo(305, 1);
});

test("the joints never come apart", () => {
  for (const ParamArmRA of [-40, 0, 60, 170]) for (const ParamArmRB of [-140, 0, 90, 150]) for (const ParamHandR of [-60, 45]) for (const ParamArmRReach of [0.6, 1]) {
    const m = limb({ ParamArmRA, ParamArmRB, ParamHandR, ParamArmRReach });
    near(m.upper(...joints.shoulder), joints.shoulder);
    near(m.upper(...joints.elbow), m.fore(...joints.elbow));
    near(m.fore(...joints.wrist), m.hand(...joints.wrist));
  }
});

test("reaching shortens the arm but leaves its thickness and the hand alone", () => {
  const m = limb({ ParamArmRReach: 0.6 }), [x, y] = joints.shoulder;
  near(m.upper(...joints.elbow), [x, y + 0.6 * 90]);
  near(m.fore(...joints.wrist), [x, y + 0.6 * 170]);
  expect(m.upper(x + 10, y + 50)[0]).toBeCloseTo(x + 10, 4);
  const [a, b] = [m.hand(90, 460), m.hand(100, 480)];
  expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeCloseTo(Math.hypot(10, 20), 4);
});

test("a leaning body takes the arm along, still in one piece", () => {
  const upright = deform(model, pose({ ParamArmRA: 120 })), leaning = deform(model, pose({ ParamArmRA: 120, ParamBodyAngleX: 10 }));
  expect(middle(at(leaning, "hand_relaxed_img_left"))[0]).toBeGreaterThan(middle(at(upright, "hand_relaxed_img_left"))[0] + 3);
});

test("a raised hand comes to the front, and the sleeve still covers the elbow", () => {
  const front = (p: Partial<Pose>) => backToFront(deform(model, pose(p))).filter((d) => d.front).map((d) => d.id);
  expect(front({})).toEqual([]);
  expect(front({ ParamArmRA: 40 })).toEqual([]);
  const raised = front({ ParamArmRA: 30, ParamArmRB: 140 });
  expect(raised).toEqual(expect.arrayContaining(["forearm_img_left", "upper_arm_img_left", "hand_relaxed_img_left"]));
  expect(backToFront(deform(model, pose({ ParamArmRA: 30, ParamArmRB: 140 }))).at(-1)!.id).toBe("hand_fist_img_left");
  expect(raised.some((id) => id.endsWith("img_right"))).toBe(false);
  expect(raised.indexOf("forearm_img_left")).toBeLessThan(raised.indexOf("upper_arm_img_left"));
  expect(raised.indexOf("upper_arm_img_left")).toBeLessThan(raised.indexOf("hand_relaxed_img_left"));
});

test("a hanging arm trails behind the body, a followed one does not swing by itself", () => {
  const swing = { ...still, arms: 1 }, hand = (p: Partial<Pose>, s = swing) => middle(at(deform(model, pose(p), s), "hand_relaxed_img_left"));
  expect(hand({})[0]).toBeGreaterThan(hand({}, still as typeof swing)[0] + 3);
  near(hand({ ParamArmRA: 50 }), hand({ ParamArmRA: 50 }, still as typeof swing), 3);
});

test("one hand shape shows at a time, and one that was never drawn leaves the relaxed hand", () => {
  const shown = (left?: string) => deform(model, pose(), still, { img_left: left }).filter((d) => d.opacity && d.id.startsWith("hand") && d.id.endsWith("img_left")).map((d) => d.id);
  expect(shown()).toEqual(["hand_relaxed_img_left"]);
  expect(shown("fist")).toEqual(["hand_fist_img_left"]);
  expect(shown("peace")).toEqual(["hand_relaxed_img_left"]);
});

test("a character without arms is drawn exactly as before, whatever the arms do", () => {
  const plain = kit(), swing = { ...still, arms: 0.7 };
  expect(deform(plain, pose({ ParamArmRA: 120, ParamHandL: 30, ParamBodyAngleZ: 5 }), swing)).toEqual(deform(plain, pose({ ParamBodyAngleZ: 5 }), swing));
});

test("a model file with arms is checked", () => {
  expect(checkModel(structuredClone(model)).rig.arms).toBeDefined();
  const broken = structuredClone(model) as Model;
  (broken.rig.arms!.img_left as any).elbow = [1];
  expect(() => checkModel(broken)).toThrow(/rig/);
});

test("the collar of a raised arm comes to the front with it, right after the sleeve", () => {
  const m = armed(), torso = m.parts.find((p) => p.id === "torso")!, at = m.parts.findIndex((p) => p.role === "hand");
  m.parts.splice(at, 0, { ...torso, id: "collar_img_left", side: "img_left" });
  const order = (pose: Partial<Pose>) => backToFront(deform(m, { ...neutral(), ...pose })).map((d) => d.id);
  const up = order({ ParamArmRA: 150 }), down = order({});
  expect(up.indexOf("collar_img_left")).toBeGreaterThan(up.indexOf("front_hair"));
  expect(up.indexOf("collar_img_left")).toBe(up.indexOf("upper_arm_img_left") + 1);
  expect(down.indexOf("collar_img_left")).toBeLessThan(down.indexOf("front_hair"));
});

test("a forearm folded across the body lies over its sleeve and collar, but under its hand", () => {
  const m = armed(), torso = m.parts.find((p) => p.id === "torso")!;
  m.parts.splice(m.parts.findIndex((p) => p.role === "hand"), 0, { ...torso, id: "collar_img_left", side: "img_left" });
  const order = (p: Partial<Pose>) => backToFront(deform(m, pose(p))).map((d) => d.id);
  for (const folded of [order({ ParamArmRB: -120 }), order({ ParamArmRA: 12, ParamArmRB: -158 })]) {
    expect(folded).toHaveLength(m.parts.length);
    expect(deform(m, pose({ ParamArmRB: -120 })).map((d) => d.id)).toEqual(m.parts.map((x) => x.id)); // renderers pair them by place
    expect(folded.indexOf("forearm_img_left")).toBeGreaterThan(folded.indexOf("collar_img_left"));
    expect(folded.indexOf("forearm_img_left")).toBeLessThan(folded.indexOf("hand_relaxed_img_left"));
    expect(folded.indexOf("forearm_img_right")).toBeLessThan(folded.indexOf("upper_arm_img_right"));
  }
  const waving = order({ ParamArmRA: 35, ParamArmRB: 125 });
  expect(waving.indexOf("forearm_img_left")).toBeLessThan(waving.indexOf("upper_arm_img_left"));
});

test("a bent wrist bends the cuff and the end of the forearm together, so neither sticks out", () => {
  const [wx, wy] = joints.wrist, straight = limb({ ParamArmRA: 30 }), bent = limb({ ParamArmRA: 30, ParamHandR: 50 });
  near(bent.hand(wx + 8, wy - 40), straight.hand(wx + 8, wy - 40)); // the cuff stays on the forearm
  near(bent.fore(wx + 8, wy + 40), bent.hand(wx + 8, wy + 40)); // the hidden end of the forearm follows the hand
  near(bent.fore(wx + 8, wy - 40), straight.fore(wx + 8, wy - 40));
  const [ax, ay] = straight.hand(wx, wy + 40), [bx, by] = bent.hand(wx, wy + 40), [ox, oy] = bent.hand(wx, wy);
  const turn = (Math.atan2(by - oy, bx - ox) - Math.atan2(ay - oy, ax - ox)) * (180 / Math.PI);
  expect(Math.abs(turn)).toBeCloseTo(50, 3); // the fingers turn all the way
});

test("a hand at the chin comes to the front as soon as its fingers reach above the shoulder", () => {
  const chin = { ParamArmRA: 12, ParamArmRB: -158, ParamArmRReach: 0.85 }, m = limb(chin);
  const low = { ParamArmRA: 20, ParamArmRB: -100 };
  expect(limb(low).up).toBe(false);
  // The wrist is still below the shoulder here, only the fingers are above it.
  const mid = [...Array(60).keys()].map((i) => ({ ParamArmRA: 12, ParamArmRB: -100 - i })).find((p) => limb(p).up)!;
  expect(limb(mid).fore(...joints.wrist)[1]).toBeGreaterThan(joints.shoulder[1]);
  expect(m.up).toBe(true);
});

test("a forearm folded straight back up is layered the same on both sides of straight", () => {
  const order = (b: number) => backToFront(deform(model, pose({ ParamArmRB: b }))).map((d) => d.id);
  expect(order(179.9)).toEqual(order(-179.9));
  expect(order(147)).not.toEqual(order(179.9)); // a wave stays behind the sleeve
});
