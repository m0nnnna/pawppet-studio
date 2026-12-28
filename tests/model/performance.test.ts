import { test, expect } from "vitest";
import { createArms } from "../../src/model/arm-tracking.ts";
import { createSpeech } from "../../src/model/speech.ts";
import { deform } from "../../src/model/deform.ts";
import { neutral } from "../../src/model/params.ts";
import { armed, kit } from "./kit.ts";

test("an unseen arm retains its own idle bend even when the other is tracked", () => {
  const base = { ...neutral(), ParamArmLB: 3, ParamArmRB: -4 }, arms = createArms(), rig = armed().rig.arms;
  const step = () => arms.step({ arms: { left: { upper: 70, fore: 120, reach: 1 } } }, rig, true, .5, 1/60, base);
  for (let i = 0; i < 60; i++) step();
  const pose = { ...base, ...step().pose };
  expect(pose.ParamArmLB).toBe(3);
  expect(pose.ParamArmRB).not.toBe(-4);
});

test("puffing cheeks moves the lower face without moving the eyes or chin", () => {
  const m = kit(), a = deform(m,neutral()), b = deform(m,{...neutral(), ParamCheek:1});
  const face = m.parts.findIndex(p=>p.role==="face");
  expect(b[face].vertices).not.toEqual(a[face].vertices);
  expect(b[face].vertices.at(-1)).toEqual(a[face].vertices.at(-1));
  expect(b.filter((_,i)=>i!==face)).toEqual(a.filter((_,i)=>i!==face));
});

test("pressed lips close faster than a brief dip in speech", () => {
  for (const hz of [30,60,120]) {
    const s = createSpeech();
    for(let i=0;i<hz;i++) s.step({...neutral(),ParamMouthOpenY:.7},1/hz);
    let p=neutral();
    for(let i=0;i<hz/10;i++) p=s.step({...neutral(),ParamMouthOpenY:.14},1/hz,1);
    expect(p.ParamMouthOpenY).toBeLessThan(.1);
  }
});
