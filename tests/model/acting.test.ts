import { expect, test } from "vitest";
import { createActing } from "../../src/model/acting.ts";
import { neutral, type ParamId, type Pose } from "../../src/model/params.ts";

const DT = 1 / 60;
/** Plays this long and gives every pose. */
const play = (acting: ReturnType<typeof createActing>, seconds: number, from: Partial<Pose> = {}) =>
  Array.from({ length: Math.round(seconds / DT) }, () => acting.step({ ...neutral(), ...from }, DT));
/** The furthest that one value moves in one picture. */
const jump = (poses: Pose[], id: ParamId) => Math.max(...poses.slice(1).map((p, i) => Math.abs(p[id] - poses[i][id])));

test("nothing asked, nothing changed", () => {
  const pose = { ...neutral(), ParamAngleX: 12, ParamEyeLOpen: 0.4 };
  expect(createActing().step(pose, DT)).toEqual(pose);
});

test("asleep, the eyes are shut and the head hangs, whatever the tracked face does", () => {
  const acting = createActing();
  acting.sleep(true);
  const poses = play(acting, 6, { ParamAngleX: 25, ParamMouthOpenY: 1, ParamEyeLOpen: 1.4, ParamArmLA: 90 }), last = poses.at(-1)!;
  expect([last.ParamEyeLOpen, last.ParamEyeROpen, last.ParamMouthOpenY]).toEqual([0, 0, 0]);
  expect(last.ParamAngleY).toBeLessThan(-8);
  expect(Math.abs(last.ParamAngleX)).toBeLessThan(1);
  expect(last.ParamArmLA).toBeCloseTo(0);
  // He sinks into it.
  expect(jump(poses, "ParamAngleX")).toBeLessThan(0.5);
  expect(jump(poses, "ParamAngleY")).toBeLessThan(0.5);
});

test("asleep, he still breathes slowly", () => {
  const acting = createActing();
  acting.sleep(true);
  play(acting, 5);
  const heads = play(acting, 6).map((p) => p.ParamAngleY);
  expect(Math.max(...heads) - Math.min(...heads)).toBeGreaterThan(1);
});

test("woken, he is back to the pose he gets, without a jump", () => {
  const acting = createActing();
  acting.sleep(true);
  play(acting, 5);
  acting.sleep(false);
  const poses = play(acting, 4, { ParamAngleX: 10 });
  expect(poses.at(-1)).toEqual({ ...neutral(), ParamAngleX: 10 });
  expect(jump(poses, "ParamAngleX")).toBeLessThan(1);
});

test("a wag lasts a few seconds and is over", () => {
  const acting = createActing();
  expect(acting.joy()).toBe(0);
  acting.wag();
  play(acting, 1);
  expect(acting.joy()).toBe(1);
  play(acting, 5);
  expect(acting.joy()).toBe(0);
});

test("a loud noise perks the ears for a moment, and a second one does not start it over", () => {
  const acting = createActing();
  acting.startle();
  const poses = play(acting, 0.4);
  acting.startle();
  const more = play(acting, 2);
  expect(Math.max(...poses.map((p) => p.ParamEarL))).toBeGreaterThan(0.8);
  expect(more.at(-1)).toEqual(neutral());
  // The owner dislikes anything that looks like a twitch in the shoulders.
  expect([...poses, ...more].every((p) => p.ParamArmLA === 0 && p.ParamArmRA === 0)).toBe(true);
});

test("he nods along with a beat, softly, and stops when the music does", () => {
  const acting = createActing(), poses: Pose[] = [];
  for (let i = 0; i < 12; i++) { acting.beat(0.5); poses.push(...play(acting, 0.5)); }
  const late = poses.slice(-120).map((p) => p.ParamAngleY);
  expect(Math.max(...late) - Math.min(...late)).toBeGreaterThan(3);
  expect(jump(poses, "ParamAngleY")).toBeLessThan(1);
  expect(play(acting, 6).at(-1)).toEqual(neutral());
});

test("asleep, he hears nothing", () => {
  const acting = createActing();
  acting.sleep(true);
  play(acting, 5);
  acting.startle();
  acting.beat(0.5);
  expect(play(acting, 0.5).every((p) => p.ParamEyeLOpen === 0 && p.ParamEarL < 0)).toBe(true);
});
