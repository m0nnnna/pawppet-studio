import { expect, test } from "vitest";
import type { Model } from "../../src/model/format.ts";
import { aliveShots } from "../../src/studio/poses.ts";

test("the sheet of expressions shows what is drawn for one of them, such as a blush", () => {
  const model = { rig: { alive: { expressions: [{ id: "love", label: "In love", add: {} }, { id: "calm", label: "Calm", add: {} }] } } } as unknown as Model;
  const [, love, calm] = aliveShots(model);
  expect(love.swing?.looks?.love).toBeCloseTo(1, 1);
  expect(calm.swing?.looks?.love ?? 0).toBeCloseTo(0, 1);
});
