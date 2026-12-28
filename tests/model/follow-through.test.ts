import { expect, test } from "vitest";
import { createSwing } from "../../src/model/physics.ts";
import { createStanding } from "../../src/model/standing.ts";
import { neutral } from "../../src/model/params.ts";

function run(hz:number, enabled:boolean) {
  const s = createSwing(), p = neutral();
  return Array.from({length:hz*5}, (_,i) => {
    const t=i/hz, k=t<1 ? Math.sin(Math.PI*t)**2 : 0;
    return s.step({...p,ParamBodyAngleX:6*k, ParamBodyAngleY:5*k},1/hz,0,true,false,enabled);
  });
}
test("leaning moves hair and the hem trails the waist before settling",()=>{
  const a=run(60,true), b=run(60,false);
  expect(a[20].tips).not.toEqual(b[20].tips);
  expect(a[20].loose!.hem![0]).not.toBeCloseTo(a[20].loose!.cloth[0],2);
  expect(a.at(-1)!.loose!.hem![0]).toBeCloseTo(0,2);
  expect(b[20].loose!.hem).toBeUndefined();
});
test("hem motion is consistent across frame rates",()=>{
  expect(run(30,true)[15].loose!.hem![0]).toBeCloseTo(run(120,true)[60].loose!.hem![0],1);
});
test("the torso prepares for a step but never steers a tracked body",()=>{
  const a=createStanding(()=>.4), b=createStanding(()=>.4);
  let max=0;
  for(let i=0;i<600;i++){
    const tracked=i>=300;
    const x=a.step(neutral(),1/60,{tracked,followThrough:true}), y=b.step(neutral(),1/60,{tracked});
    if(i>350) expect(x).toEqual(y);
    max=Math.max(max,Math.abs(x.ParamBodyAngleZ-y.ParamBodyAngleZ));
  }
  expect(max).toBeGreaterThan(.2);
});
