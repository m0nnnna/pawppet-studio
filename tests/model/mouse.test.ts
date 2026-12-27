import { expect, test } from "vitest";
import { deform, still, type Mouse } from "../../src/model/deform.ts";
import { checkModel, type Model, type Part } from "../../src/model/format.ts";
import { createMousing } from "../../src/model/mousing.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { neutral } from "../../src/model/params.ts";
import { kit } from "./kit.ts";

/** A hand on the keys around (100, 480), a mouse at (240, 490) alone, and the same arm holding it. The elbow is at (380, 440). */
const player = (): Model => {
  const model = kit(), prop = (id: string, x: number, y: number, w: number, h: number): Part => ({ id, file: `parts/${id}.png`, role: "prop", box: { x, y, w, h }, depth: 0, mesh: gridMesh({ x, y, w, h }, 10) });
  model.parts.push(prop("mouse", 220, 480, 40, 20), prop("keys_arm", 60, 420, 330, 90), prop("mouse_arm", 200, 420, 190, 90));
  model.rig.mouse = { alone: "mouse", typing: { part: "keys_arm", hand: [100, 480], still: [40, 250] }, holding: { part: "mouse_arm", hand: [240, 490], still: [30, 120] }, buttons: [[220, 490], [240, 490]], width: 8, room: { left: 10, right: 40, up: 6, down: 12 } };
  return model;
};
const at = (mouse: Mouse | undefined) => {
  const model = player(), drawn = deform(model, neutral(), { ...still, mouse });
  return (id: string, x: number, y: number) => {
    const i = model.parts.findIndex((p) => p.id === id), v = model.parts[i].mesh.vertices;
    for (let k = 0; k < v.length; k += 2) if (v[k] === x && v[k + 1] === y) return { x: drawn[i].vertices[k] - x, y: drawn[i].vertices[k + 1] - y, seen: drawn[i].opacity };
    throw new Error(`no point at ${x}, ${y}`);
  };
};
const rest: Mouse = { held: 0, x: 0, y: 0, press: [0, 0] };

test("without a real mouse the hand is on the keys and the mouse lies on the desk", () => {
  for (const m of [undefined, rest]) {
    const p = at(m);
    expect([p("keys_arm", 100, 480), p("mouse", 240, 490), p("mouse_arm", 240, 490).seen]).toEqual([{ x: 0, y: 0, seen: 1 }, { x: 0, y: 0, seen: 1 }, 0]);
  }
});

test("a mouse that his sleeve covers is not drawn while he types, or its edge would peek out", () => {
  const model = player(), seen = (mouse: Mouse) => deform(model, neutral(), { ...still, mouse }).find((d) => d.id === "mouse")!.opacity;
  model.rig.mouse!.covered = true;
  expect([rest, { ...rest, x: 0.5 }, { ...rest, held: 0.1 }, { ...rest, held: 1 }].map(seen)).toEqual([0, 1, 1, 1]);
});

test("the hand goes over to the mouse: the arm on the keys sets off, and the other drawing of it arrives", () => {
  const early = at({ ...rest, held: 0.3 }), late = at({ ...rest, held: 0.7 }), there = at({ ...rest, held: 1 });
  expect([early("keys_arm", 100, 480).seen, early("mouse_arm", 240, 490).seen, late("keys_arm", 100, 480).seen, late("mouse_arm", 240, 490).seen]).toEqual([1, 0, 0, 1]);
  expect(early("keys_arm", 100, 480).x).toBeGreaterThan(5);
  expect(late("mouse_arm", 240, 490).x).toBeLessThan(-5);
  expect(there("mouse_arm", 240, 490)).toEqual({ x: 0, y: 0, seen: 1 });
  // The hand never jumps, wherever the mouse is.
  for (const x of [-1, 0, 1]) {
    let last = 100;
    for (let held = 0; held <= 1.0001; held += 0.01) {
      const p = at({ ...rest, held: Math.min(1, held), x }), k = p("keys_arm", 100, 480), m = p("mouse_arm", 240, 490);
      expect(k.seen + m.seen).toBe(1);
      const now = k.seen ? 100 + k.x : 240 + m.x;
      expect(Math.abs(now - last)).toBeLessThan(6);
      last = now;
    }
    expect(last).toBeCloseTo(240 + (x < 0 ? -10 : x * 40), 3);
  }
  // The mouse waits where it is, and the sleeve stays where it meets the upper arm.
  expect([early, late, there].map((p) => p("mouse", 240, 490))).toEqual(Array(3).fill({ x: 0, y: 0, seen: 1 }));
  for (const p of [early("keys_arm", 380, 430), late("mouse_arm", 380, 430)]) expect(p.x).toBeCloseTo(0, 5);
});

test("the mouse moves with the hand inside its room, stays where it was left, and is met there", () => {
  const right = at({ ...rest, held: 1, x: 1, y: 1 })("mouse_arm", 240, 490), left = at({ ...rest, held: 1, x: -1, y: -1 })("mouse_arm", 240, 490);
  expect([right.x, right.y, left.x, left.y]).toEqual([40, 12, -10, -6].map((v) => expect.closeTo(v, 3)));
  expect(at({ ...rest, held: 1, x: 1 })("mouse_arm", 380, 430).x).toBeCloseTo(0, 5);
  expect(at({ ...rest, x: 1 })("mouse", 240, 490).x).toBeCloseTo(40, 3);
  expect(at({ ...rest, held: 1, x: 1 })("mouse", 240, 490).x).toBeCloseTo(40, 3);
});

test("each button has its own finger", () => {
  const p = at({ ...rest, held: 1, press: [1, 0] });
  expect(p("mouse_arm", 220, 490).y).toBeGreaterThan(1.5);
  expect(Math.abs(p("mouse_arm", 240, 490).y)).toBeLessThan(0.3);
});

test("a model file with a mouse is read, and broken ones are refused", () => {
  const plain = () => JSON.parse(JSON.stringify(player()));
  expect(checkModel(plain()).rig.mouse!.alone).toBe("mouse");
  for (const bad of [{ alone: "nothing" }, { typing: { part: "keys_arm" } }, { buttons: [[1, 2]] }, { width: 0 }, { room: { left: 1 } }, { holding: { part: "mouse_arm", hand: [1, 2], still: [50, 40] } }]) {
    const m = plain(); Object.assign(m.rig.mouse, bad);
    expect(() => checkModel(m), JSON.stringify(bad)).toThrow(/mouse/);
  }
});

const run = (m: ReturnType<typeof createMousing>, seconds: number, each: () => void = () => {}) => { const seen: Mouse[] = []; for (let f = 0; f < seconds * 60; f++) { each(); seen.push(m.step(1 / 60)); } return seen; };

test("moving the real mouse takes the hand there quickly, and it follows", () => {
  const m = createMousing();
  m.follow(true);
  expect(run(m, 1).at(-1)!.held).toBe(0);
  expect(run(m, 0.6, () => m.move(20, 0)).at(-1)!.held).toBe(1);
  const right = run(m, 0.3, () => m.move(30, 0)).at(-1)!.x;
  expect(right).toBeGreaterThan(0.3);
  expect(run(m, 1, () => m.move(-60, 0)).at(-1)!.x).toBeLessThan(-0.3);
  // Even a wild sweep stays in its room.
  for (const s of run(m, 2, () => m.move(4000, -4000))) { expect(Math.abs(s.x)).toBeLessThanOrEqual(1); expect(Math.abs(s.y)).toBeLessThanOrEqual(1); }
});

test("the hand stays on a mouse that rests, and a nudge of the desk does not call it", () => {
  const m = createMousing();
  m.follow(true);
  m.move(3, 1);
  expect(Math.max(...run(m, 1).map((s) => s.held))).toBe(0);
  run(m, 0.6, () => m.move(20, 0));
  expect(run(m, 20).at(-1)!.held).toBe(1);
});

test("once the hand is back on the keys, the mouse is soon where it belongs", () => {
  const m = createMousing();
  m.follow(true);
  run(m, 1, () => m.move(40, 0));
  m.key();
  expect(run(m, 1.5).at(-1)!.x).toBeLessThan(0.05);
});

test("a key for that hand calls it back, and it does not flutter between the two", () => {
  const m = createMousing();
  m.follow(true);
  run(m, 0.6, () => m.move(20, 0));
  m.key();
  expect(run(m, 0.4).at(-1)!.held).toBe(0);
  // Typing while the mouse is bumped.
  let f = 0;
  expect(Math.max(...run(m, 2, () => { if (f++ % 12 === 0) m.key(); m.move(10, 0); }).map((s) => s.held))).toBe(0);
  expect(run(m, 1.5, () => m.move(20, 0)).at(-1)!.held).toBe(1);
});

test("clicks press a finger, only once the hand is there, and even a very short one shows", () => {
  const m = createMousing();
  m.follow(true);
  m.buttons(true, false);
  m.buttons(false, false);
  const all = run(m, 1);
  expect(all.at(-1)!.held).toBe(1);
  for (const s of all) if (s.held < 1) expect(s.press[0]).toBe(0);
  m.buttons(true, false);
  m.buttons(false, false);
  const click = run(m, 0.5);
  expect(Math.max(...click.map((s) => s.press[0]))).toBeGreaterThan(0.6);
  expect(Math.max(...click.map((s) => s.press[1]))).toBe(0);
  expect(click.at(-1)!.press[0]).toBeLessThan(0.05);
  m.buttons(false, true);
  expect(run(m, 1).at(-1)!.press[1]).toBeGreaterThan(0.9);
});

test("switched off, the hand goes back to the keys and nothing moves it", () => {
  const m = createMousing();
  m.follow(true);
  run(m, 0.6, () => m.move(20, 0));
  m.buttons(true, false);
  m.follow(false);
  const last = run(m, 1, () => m.move(50, 50)).at(-1)!;
  expect([last.held, last.press[0]]).toEqual([0, 0]);
});
