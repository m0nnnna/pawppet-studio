import { expect, test } from "vitest";
import { createReactions } from "../../src/model/reactions.ts";
import { neutral } from "../../src/model/params.ts";
import { deform, still } from "../../src/model/deform.ts";
import { kit } from "./kit.ts";

const face = { yaw:0, pitch:0, roll:0, at:0, shapes:{ mouthSmileLeft:0.9, mouthStretchLeft:.8, mouthStretchRight:.8 } };
function run(hz:number, mirror=false) {
  const react=createReactions(), p={...neutral(),ParamMouthForm:.65,ParamEyeBallX:.8,ParamBreath:1};
  const next=()=>react.step(p,1/hz,face,null,mirror);
  for(let i=1;i<hz;i++) next();
  return next();
}
test("one-sided smiles mirror correctly, lip stretch remains independent of smile",()=>{
  const a=run(60), b=run(60,true);
  expect(a.detail.smirk).toBeGreaterThan(.6);
  expect(a.detail.smirk).toBeCloseTo(-b.detail.smirk);
  expect(a.detail.stretch).toBeGreaterThan(.4);
  expect(a.pose.ParamMouthForm).toBe(.65);
  expect(a.pose.ParamEyeBallX).toBe(.8);
  expect(a.pose.ParamEarL).toBeGreaterThan(a.pose.ParamEarR);
});
test("reaction timing is stable and neutral calibration removes the resting smile",()=>{
  expect(run(30).detail.pupil).toBeCloseTo(run(120).detail.pupil,2);
  const r=createReactions().step(neutral(),.1,face,face,false);
  expect(r.detail.smirk).toBe(0);
  expect(r.detail.stretch).toBe(0);
});
test("pupil motion leaves the rim and mouth corners leave the nose alone",()=>{
  const m=kit(),p=neutral(),a=deform(m,p),b=deform(m,p,{...still,detail:{pupil:1,smirk:1,stretch:.8}});
  for(const id of ["iris_img_left","mouth_nose"]){
    const i=a.findIndex(d=>d.id===id);
    expect(b[i].vertices).not.toEqual(a[i].vertices);
    expect(b[i].vertices.slice(0,2)).toEqual(a[i].vertices.slice(0,2));
  }
});

test("a visible face overrides idle gaze immediately", () => {
  const r = createReactions(), p = neutral();
  for (let i = 0; i < 12; i++) r.step(p,1/60,null,null,false,true);
  expect(r.step(p,1/60,null,null,false,true).pose.ParamEyeBallX).toBeGreaterThan(0);
  expect(r.step(p,1/60,face,null,false,true).pose.ParamEyeBallX).toBe(0);
});

test("a fully folded mouth line stays hidden under a stretched open mouth", () => {
  const m = kit(), p = { ...neutral(), ParamMouthOpenY: .8 };
  const nose = (detail?: { pupil:number; smirk:number; stretch:number }) =>
    deform(m,p,{ ...still,detail }).find(d => d.id === "mouth_nose")!.vertices;
  expect(nose({pupil:0, smirk:1, stretch:1})).toEqual(nose());
});
