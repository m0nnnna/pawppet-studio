import { test, expect } from "vitest";
import { createActing } from "../../src/model/acting.ts";
import { createLife } from "../../src/model/life.ts";
import { neutral } from "../../src/model/params.ts";
import { readAct } from "../../src/live/acts.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { enliven } from "../../src/studio/alive.ts";
import { kit } from "./kit.ts";

test("eyes lead the head, turn smoothly and release the target", () => {
  const a = createActing(), p = neutral();
  a.look_left();
  const early = a.step(p, .1);
  expect(early.ParamEyeBallX).toBeLessThan(-.35);
  expect(Math.abs(early.ParamAngleX)).toBeLessThan(2);
  for (let i=0;i<6;i++) a.step(p,.1);
  a.look_right();
  expect(a.step(p,.016).ParamAngleX).toBeLessThan(-4);
  for (let i=0;i<6;i++) a.step(p,.1);
  expect(a.step(p,.1).ParamAngleX).toBeGreaterThan(4);
  for (let i=0;i<40;i++) a.step(p,.1);
  expect(a.step(p,.1)).toEqual(p);
});
test("listening keeps the mouth and blink, respects tracking and sleep", () => {
  const a = createActing(), p = {...neutral(), ParamEyeLOpen:0, ParamMouthOpenY:.7};
  a.listen();
  for (let i=0;i<5;i++) a.step(p,.1);
  const q = a.step(p,.1);
  expect(q.ParamEyeLOpen).toBe(0);
  expect(q.ParamMouthOpenY).toBe(.7);
  expect(q.ParamBrowLY).toBeGreaterThan(.1);
  expect(a.step(p,.1,true)).toEqual(p);
  a.sleep(true); a.nod(); a.sleep(false);
  expect(a.step(p,.1)).toEqual(p);
});
test("each idle has its own tilt with the same random input", () => {
  const tilts = [undefined, { tilt: 0.48, tempo: 0.9, dwell: 1.12 }, { tilt: 1.35, tempo: 1.18, dwell: 0.78 }, { tilt: 0.76, tempo: 0.74, dwell: 1.35 }].map((pace) => {
    const life = createLife(() => 0.5, pace);
    for (let i = 0; i < 20; i++) life.step(neutral(), 0.05, false);
    return life.step(neutral(), 0.05, false).ParamAngleZ;
  });
  expect(new Set(tilts).size).toBe(4);
});
test("the pace is kept in the character, and a wrong one is refused", () => {
  const model = kit(), paced = (pace: unknown) => ({ ...model, rig: { ...model.rig, alive: { ...model.rig.alive, pace } } });
  expect(() => checkModel(paced({ tilt: 0.5, tempo: 0.9, dwell: 1.1 }))).not.toThrow();
  for (const wrong of [{ tilt: 1, tempo: 0, dwell: 1 }, { tilt: 1, tempo: 1 }, { tilt: 9, tempo: 1, dwell: 1 }, [1, 1, 1], "slow"]) expect(() => checkModel(paced(wrong))).toThrow();
  expect(enliven(paced({ tilt: 0.5, tempo: 0.9, dwell: 1.1 }) as Model, { stands: true }).rig.alive?.pace).toEqual({ tilt: 0.5, tempo: 0.9, dwell: 1.1 });
});
test("conversation commands reach the shared parser", () => {
  for(const name of ["listen","nod","look_left","look_right","look_camera"]) expect(readAct({do:name})).toEqual({do:name});
});

test("listening softens with a frown and nods once before releasing", () => {
  const a = createActing(), b = createActing(), p = neutral();
  a.listen(); b.listen();
  for (let i=0;i<9;i++) {
    a.step(p,.1);
    b.step({...p,ParamMouthFrown:1},.1);
  }
  const open = a.step(p,.1), sad = b.step({...p,ParamMouthFrown:1},.1);
  expect(open.ParamAngleY).toBeLessThan(-4);
  expect(sad.ParamAngleZ).toBeLessThan(open.ParamAngleZ * .3);
  for(let i=0;i<55;i++) a.step(p,.1);
  expect(a.step(p,.1)).toEqual(p);
});
