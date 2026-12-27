import { expect, test } from "vitest";
import { fromMediapipe } from "../../src/model/tracking.ts";

const [c, s] = [Math.cos(Math.PI / 9), Math.sin(Math.PI / 9)]; // 20 degrees
/** Columns first: where the face's own right, up and forward point. x is image right, y up, z toward the camera. */
const matrix = (x: number[], y: number[], z: number[]) => [...x, 0, ...y, 0, ...z, 0, 3, -2, -40, 1];
const angles = (m: number[]) => { const { yaw, pitch, roll } = fromMediapipe([], m, 0)!; return [yaw, pitch, roll].map((v) => Math.round(v * 10) / 10 + 0); };

test("looking straight at the camera gives no angles", () => expect(angles(matrix([1, 0, 0], [0, 1, 0], [0, 0, 1]))).toEqual([0, 0, 0]));

test("each direction turns only its own angle", () => {
  // The camera picture is not mirrored, so the person's left is on image right.
  expect(angles(matrix([c, 0, -s], [0, 1, 0], [s, 0, c]))).toEqual([20, 0, 0]);
  expect(angles(matrix([1, 0, 0], [0, c, -s], [0, s, c]))).toEqual([0, 20, 0]);
  expect(angles(matrix([c, -s, 0], [s, c, 0], [0, 0, 1]))).toEqual([0, 0, 20]);
});

test("keeps the known face values and nothing else", () => {
  const f = fromMediapipe([{ categoryName: "_neutral", score: 0.9 }, { categoryName: "jawOpen", score: 0.4 }], matrix([1, 0, 0], [0, 1, 0], [0, 0, 1]), 12);
  expect(f).toEqual({ shapes: { jawOpen: 0.4 }, yaw: 0, pitch: 0, roll: 0, at: 12 });
  expect(fromMediapipe([], [NaN], 0)).toBeNull();
});
