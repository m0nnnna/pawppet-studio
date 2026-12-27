import { expect, test } from "vitest";
import { createIdle } from "../../src/model/idle.ts";
import { neutral } from "../../src/model/params.ts";

const play = (seconds: number, tracked: boolean, random = Math.random) => {
  const idle = createIdle(random), poses = [];
  for (let i = 0; i < seconds * 60; i++) poses.push(idle.step({ ...neutral(), ParamAngleX: 12 }, 1 / 60, tracked));
  return poses;
};
const blinks = (poses: { ParamEyeLOpen: number }[]) => poses.filter((p, i) => i && p.ParamEyeLOpen < 0.2 && poses[i - 1].ParamEyeLOpen >= 0.2).length;

test("breathes slowly and leaves the rest of the pose alone", () => {
  const poses = play(8, true), breath = poses.map((p) => p.ParamBreath);
  expect(Math.min(...breath)).toBeLessThan(0.05);
  expect(Math.max(...breath)).toBeGreaterThan(0.95);
  for (let i = 1; i < breath.length; i++) expect(Math.abs(breath[i] - breath[i - 1])).toBeLessThan(0.03);
  expect(poses.every((p) => p.ParamAngleX === 12)).toBe(true);
});

test("without a face it blinks every 3 to 6 seconds, with both eyes, and opens again", () => {
  expect(blinks(play(60, false, () => 0))).toBeGreaterThanOrEqual(17);
  expect(blinks(play(60, false, () => 0.999))).toBeGreaterThanOrEqual(8);
  const poses = play(60, false);
  expect(poses.every((p) => p.ParamEyeLOpen === p.ParamEyeROpen)).toBe(true);
  expect(poses.filter((p) => p.ParamEyeLOpen < 1).length).toBeLessThan(60 * 60 * 0.12);
});

test("a tracked face does its own blinking", () => expect(play(30, true).every((p) => p.ParamEyeLOpen === 1)).toBe(true));

test("now and then one ear flicks, also while a face is followed", () => {
  const poses = play(60, true), moving = poses.filter((p) => p.ParamEarL || p.ParamEarR);
  expect(moving.length).toBeGreaterThan(20);
  expect(moving.length).toBeLessThan(60 * 60 * 0.12);
  expect(moving.every((p) => !p.ParamEarL || !p.ParamEarR)).toBe(true);
  for (let i = 1; i < poses.length; i++) expect(Math.abs(poses[i].ParamEarL - poses[i - 1].ParamEarL)).toBeLessThan(0.35);
});

test("the body shifts its weight slowly, never far, also while a face is followed", () => {
  const poses = play(60, true);
  for (const id of ["ParamBodyAngleX", "ParamBodyAngleZ"] as const) {
    const all = poses.map((p) => p[id]);
    expect(Math.max(...all)).toBeGreaterThan(0.8);
    expect(Math.min(...all)).toBeLessThan(-0.8);
    expect(Math.max(...all.map(Math.abs))).toBeLessThan(3);
    for (let i = 1; i < all.length; i++) expect(Math.abs(all[i] - all[i - 1])).toBeLessThan(0.06);
  }
});
