import { expect, test } from "vitest";
import { describe } from "../../web/tracking.ts";
import { words } from "../../web/words.ts";

test("someone who only has the app never reads about the studio or a terminal", () => {
  const lost = describe({ status: null, connected: false, camera: { state: "off", error: "", bodyError: "" } }).text;
  for (const text of [lost, words.gone, words.notAllowed, words.missing("face")]) expect(text).not.toMatch(/studio|npm|browser|terminal/i);
  expect(lost).toBe(words.gone);
});
