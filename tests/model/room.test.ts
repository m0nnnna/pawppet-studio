import { expect, test } from "vitest";
import { roomAround } from "../../src/model/room.ts";
import { armed, kit } from "./kit.ts";

test("arms get room to reach out and up, and without arms nothing changes", () => {
  const plain = kit(), { width, height } = plain.canvas;
  const room = roomAround(plain);
  expect(room.width).toBeCloseTo(width * 1.28);
  expect(room.height).toBeCloseTo(height * 1.06);
  expect([room.left, room.top]).toEqual([width * 0.14, height * 0.06]);
  const m = armed(), wide = roomAround(m), { shoulder, elbow, wrist } = m.rig.arms!.img_left;
  const long = Math.hypot(elbow[0] - shoulder[0], elbow[1] - shoulder[1]) + Math.hypot(wrist[0] - elbow[0], wrist[1] - elbow[1]);
  expect(wide.left).toBeGreaterThanOrEqual(long - shoulder[0]);
  expect(wide.top).toBeGreaterThanOrEqual(long - shoulder[1]);
  expect(wide.width).toBeCloseTo(m.canvas.width + 2 * wide.left);
  expect(wide.height).toBeCloseTo(m.canvas.height + wide.top);
});

test("a scene gets room on top only for a tall hat, on or off", () => {
  const plain = kit(), { width, height } = plain.canvas, scene = { ...plain, rig: { ...plain.rig, scene: { width, height } } } as typeof plain;
  expect(roomAround(scene)).toEqual({ width, height, left: 0, top: 0 });
  const hat = (y: number) => roomAround({ ...scene, parts: [...scene.parts, { ...scene.parts[0], id: "hat", prop: "hat", box: { x: 10, y, w: 50, h: 50 } }] });
  expect(hat(height * 0.02).top).toBeCloseTo(height * 0.04);
  expect(hat(height * 0.02).height).toBeCloseTo(height * 1.04);
  expect(hat(height * 0.3)).toEqual({ width, height, left: 0, top: 0 });
});
