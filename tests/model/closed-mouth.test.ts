import { expect, test } from "vitest";
import { deform } from "../../src/model/deform.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { kit } from "./kit.ts";

/** Half the width of the closed mouth's line, and where the top of its part (the nose) is. */
function line(pose: Partial<Pose>) {
  const m = kit(), part = m.parts.find((p) => p.role === "mouth")!, v = part.mesh.vertices, d = deform(m, { ...neutral(), ...pose }).find((p) => p.id === part.id)!.vertices;
  const middle = part.box.x + part.box.w / 2, y = m.rig.mouthLine!;
  let half = 0, nose = 0;
  for (let i = 0; i < v.length; i += 2) {
    if (Math.abs(v[i + 1] - y) < 3) half = Math.max(half, Math.abs(d[i] - middle));
    if (v[i + 1] === part.box.y) nose = Math.max(nose, Math.hypot(d[i] - v[i], d[i + 1] - v[i + 1]));
  }
  return { half, nose };
}

test("the closed mouth draws in under the drawing that takes its place, so its corners do not stick out", () => {
  const rest = line({}).half;
  for (const pose of [{ ParamMouthForm: 0.5 }, { ParamMouthForm: 1 }, { ParamMouthOpenY: 0.25 }, { ParamMouthOpenY: 0.8 }]) expect(line(pose).half, JSON.stringify(pose)).toBeLessThan(rest * 0.5);
  expect(line({ ParamMouthForm: 0.1 }).half).toBeGreaterThan(rest * 0.95); // no other drawing yet
  expect(line({ ParamMouthOpenY: 0.12 }).half).toBeGreaterThan(rest * 0.7); // it does not jump
  expect(line({ ParamMouthOpenY: 0.8 }).nose).toBeLessThan(0.5);
});

/** How far the closed line reaches up and down, and how far the drawing above it moves. Heights are shares of the head's. */
function drawn(pose: Partial<Pose>, ink = 0.04, nose = 0.14) {
  const m = kit(), part = m.parts.find((p) => p.role === "mouth")!, y = m.rig.mouthLine!, { ry } = m.rig.head, x = part.box.x + part.box.w * 0.3;
  const at = [-ink, 0, ink, -nose].map((h) => y + h * ry), mesh = { vertices: at.flatMap((v) => [x, v]), uvs: at.flatMap(() => [0, 0]), triangles: [0, 1, 2] };
  const v = deform({ ...m, parts: m.parts.map((p) => (p === part ? { ...p, mesh } : p)) }, { ...neutral(), ...pose }).find((p) => p.id === part.id)!.vertices;
  return { thick: Math.max(v[1], v[3], v[5]) - Math.min(v[1], v[3], v[5]), nose: Math.hypot(v[6] - x, v[7] - at[3]) };
}

test("the closed line is gone as soon as another mouth is there, so no bits of it show around a mouth that has just opened", () => {
  const rest = drawn({}).thick;
  expect(drawn({ ParamMouthOpenY: 0.09 }).thick).toBeCloseTo(rest, 3);
  for (const pose of [{ ParamMouthOpenY: 0.11 }, { ParamMouthOpenY: 0.2 }, { ParamMouthOpenY: 1 }, { ParamMouthOpenY: 0.12, ParamMouthForm: 1 }, { ParamMouthOpenY: 0.12, ParamMouthForm: -1 }, { ParamMouthOpenY: 0.12, ParamMouthFrown: 1 }, { ParamMouthForm: 0.22 }, { ParamMouthForm: 1 }]) {
    expect(drawn(pose).thick, JSON.stringify(pose)).toBeLessThan(rest * 0.02);
    expect(drawn(pose).nose, JSON.stringify(pose)).toBeLessThan(0.05); // the tip of the nose is not pulled down
  }
});
