import { expect, test } from "vitest";
import { deform, still } from "../../src/model/deform.ts";
import { checkModel, TURNS, type Model, type Part } from "../../src/model/format.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { addPicture, changeProp, keepProps, removeProp, type Prop } from "../../src/model/props.ts";
import { kit } from "./kit.ts";

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const worn = (id: string, prop: string, b: ReturnType<typeof box>, more: Partial<Part> = {}): Part => ({ id, prop, file: `parts/${id}.png`, role: "plain", box: b, depth: 0.18, mesh: gridMesh(b, 20), ...more });
const CAP: Prop = { id: "cap", label: "Cap", on: true, follows: "head", hides: ["ear_img_left", "ear_img_right"], hat: { edge: [[130, 110], [200, 125], [270, 110]], inside: [200, 80] } };
function dressed(prop: Partial<Prop> = {}, more: Prop[] = []): Model {
  const model = kit();
  model.parts.push(worn("cap", "cap", box(130, 30, 140, 90)), ...more.map((p) => worn(p.id, p.id, box(180, 130, 40, 20))));
  return checkModel({ ...model, props: [{ ...CAP, ...prop }, ...more] });
}
/** Drawn turns in which the whole head shifts, and grows by a tenth. */
function turning(model: Model): Model {
  const shift = { left: [-20, 0], right: [20, 0], up: [0, -10], down: [0, 10] };
  for (const p of model.parts) if (!p.prop && !["body", "behind_body", "neck"].includes(p.role))
    p.turned = Object.fromEntries(TURNS.map((side) => [side, { offsets: p.mesh.vertices.map((v, i) => shift[side][i % 2] + 0.1 * (v - [200, 145][i % 2])) }]));
  return model;
}
const pose = (more: Partial<Pose>): Pose => ({ ...neutral(), ...more });
const seen = (model: Model, p = neutral()) => Object.fromEntries(deform(model, p).map((d) => [d.id, d.opacity]));
/** Where a point of a part's mesh goes. */
function goes(model: Model, id: string, [x, y]: number[], p: Pose = neutral()): number[] {
  const i = model.parts.findIndex((q) => q.id === id), v = model.parts[i].mesh.vertices, at = deform(model, p, still)[i].vertices;
  let best = 0;
  for (let k = 0; k < v.length; k += 2) if (Math.hypot(v[k] - x, v[k + 1] - y) < Math.hypot(v[best] - x, v[best + 1] - y)) best = k;
  return [at[best], at[best + 1], v[best], v[best + 1]];
}

test("a prop shows only while it is on, and then hides what it covers", () => {
  expect(seen(dressed())).toMatchObject({ cap: 1, ear_img_left: 0, ear_img_right: 0, front_hair: 1 });
  expect(seen(dressed({ on: false }))).toMatchObject({ cap: 0, ear_img_left: 1, ear_img_right: 1, front_hair: 1 });
});

test("without a prop that is on, nothing moves differently", () => {
  const p = pose({ ParamAngleX: 20, ParamAngleY: -10 }), plain = deform(turning(kit()), p), off = deform(turning(dressed({ on: false })), p);
  plain.forEach((d, i) => expect(off[i].vertices, d.id).toEqual(d.vertices));
});

test("a hat tucks in the hair above its edge, and leaves the hair below it", () => {
  const on = dressed(), off = dressed({ on: false });
  const [x, y, x0, y0] = goes(on, "front_hair", [130, 50]);
  expect(Math.hypot(x - 200, y - 80)).toBeLessThan(0.7 * Math.hypot(x0 - 200, y0 - 80));
  expect(goes(on, "front_hair", [200, 180])).toEqual(goes(off, "front_hair", [200, 180]));
  expect(goes(on, "face_base", [200, 80])).toEqual(goes(off, "face_base", [200, 80]));
});

test("a hat leaves what is beside it alone, such as a bow in the hair", () => {
  const narrow = { hat: { edge: [[160, 110], [270, 110]], inside: [200, 80] } } as Partial<Prop>;
  expect(goes(dressed(narrow), "front_hair", [130, 50])).toEqual(goes(dressed({ on: false }), "front_hair", [130, 50]));
  expect(goes(dressed(narrow), "front_hair", [200, 50])).not.toEqual(goes(dressed({ on: false }), "front_hair", [200, 50]));
});

test("on the head it follows a drawn turn as one stiff piece", () => {
  const model = turning(dressed()), p = pose({ ParamAngleX: 30 });
  for (const [x, y] of [[130, 30], [270, 30], [200, 120]]) {
    const [tx, ty, x0, y0] = goes(model, "cap", [x, y], p);
    expect(tx).toBeCloseTo(x0 + 20 + 0.1 * (x0 - 200), 0);
    expect(ty).toBeCloseTo(y0 + 0.1 * (y0 - 145), 0);
  }
});

test("in a real turn, where the back of the hair goes the other way, a hat goes along with the front and is not squeezed", () => {
  const model = turning(dressed());
  for (const p of model.parts) if (p.turned) for (const [side, way] of [["left", -1], ["right", 1]] as const)
    p.turned[side] = { offsets: p.mesh.vertices.map((v, i) => (i % 2 ? 0 : p.role === "back_hair" ? -20 * way : 20 * way - 0.3 * (v - 200))) };
  const at = (x: number) => goes(model, "cap", [x, 80], pose({ ParamAngleX: 30 })), [l, , l0] = at(130), [r, , r0] = at(270);
  expect((l + r) / 2 - (l0 + r0) / 2).toBeCloseTo(20, 0);
  expect((r - l) / (r0 - l0)).toBeCloseTo(0.9, 2);
});

test("without drawn turns it follows the calculated one", () => {
  const [x, , x0] = goes(dressed(), "cap", [200, 80], pose({ ParamAngleX: 30 }));
  expect(x - x0).toBeGreaterThan(5);
});

test("on the body it leaves the head alone, and one that stays put never moves", () => {
  const glasses = (follows: Prop["follows"]): Prop => ({ id: "it", label: "It", on: true, follows }), p = pose({ ParamAngleX: 30, ParamAngleZ: 20, ParamBodyAngleZ: 8 });
  const [hx] = goes(dressed({}, [glasses("body")]), "it", [200, 140], p), [bx, by] = goes(dressed({}, [glasses("body")]), "it", [200, 140], pose({ ParamBodyAngleZ: 8 }));
  expect(hx).toBeCloseTo(bx, 5);
  expect(Math.hypot(bx - 200, by - 140)).toBeGreaterThan(1);
  const [x, y, x0, y0] = goes(dressed({}, [glasses("scene")]), "it", [200, 140], p);
  expect([x, y]).toEqual([x0, y0]);
});

test("its place shifts, turns and resizes it around its own middle", () => {
  const it: Prop = { id: "it", label: "It", on: true, follows: "scene", place: { x: 10, y: -5, size: 2, angle: 90 } };
  const [x, y] = goes(dressed({}, [it]), "it", [220, 140]);
  expect(x).toBeCloseTo(210, 3);
  expect(y).toBeCloseTo(175, 3);
});

test("the tip of an ear in a hat twitches, and its base stays in the slit", () => {
  const model = dressed(), tip = worn("tip", "cap", box(135, 10, 30, 40), { role: "ear", side: "img_left" });
  model.parts.push(tip);
  const p = pose({ ParamEarR: -1 }), [x, y] = goes(model, "tip", [135, 10], p), [bx, by, x0, y0] = goes(model, "tip", [160, 50], p);
  expect(Math.hypot(x - 135, y - 10)).toBeGreaterThan(2);
  expect(Math.hypot(bx - x0, by - y0)).toBeLessThan(0.01);
});

test("switching one hat on takes the other off, but not the glasses", () => {
  const other: Prop = { ...CAP, id: "crown", label: "Crown", on: false }, glasses: Prop = { id: "glasses", label: "Glasses", on: true, follows: "head" };
  const { props } = changeProp(dressed({}, [other, glasses]), "crown", { on: true });
  expect(props!.map((p) => [p.id, p.on])).toEqual([["cap", false], ["crown", true], ["glasses", true]]);
});

test("a change is checked, and says why it cannot be", () => {
  const model = dressed();
  expect(changeProp(model, "cap", { place: { x: 5, y: 0, size: 1.2, angle: 10 } }).props![0].place).toEqual({ x: 5, y: 0, size: 1.2, angle: 10 });
  expect(() => changeProp(model, "hat", { on: true })).toThrow(/no prop/);
  for (const bad of [{ on: "yes" }, { follows: "tail" }, { place: { x: 0, y: 0, size: 0, angle: 0 } }, { place: { x: Infinity, y: 0, size: 1, angle: 0 } }, { label: "" }])
    expect(() => changeProp(model, "cap", bad as never), JSON.stringify(bad)).toThrow();
  expect(changeProp(model, "cap", { id: "x", own: true, hides: [] } as never).props![0]).toEqual(CAP);
});

test("an own picture becomes a prop on the head that can be removed again", () => {
  const { model, prop, file } = addPicture(dressed(), "  My party glasses.png ", 800, 400), part = model.parts.at(-1)!;
  expect(prop).toMatchObject({ label: "My party glasses", on: true, follows: "head", own: true });
  expect(part).toMatchObject({ prop: prop.id, file });
  expect(part.box.w / part.box.h).toBeCloseTo(2, 1);
  expect(part.box.w).toBeLessThanOrEqual(150);
  expect(checkModel(model)).toBe(model);
  const second = addPicture(model, "", 100, 900);
  expect(second.prop.id).not.toBe(prop.id);
  expect(second.prop.label).toBe("Picture");
  const removed = removeProp(second.model, prop.id);
  expect(removed.files).toEqual([file]);
  expect(removed.model.props!.map((p) => p.id)).toEqual(["cap", second.prop.id]);
  expect(removed.model.parts.some((p) => p.prop === prop.id)).toBe(false);
  expect(() => removeProp(model, "cap")).toThrow(/belongs to/);
});

test("there is a limit to how many", () => {
  let model = dressed();
  for (let i = 0; i < 19; i++) model = addPicture(model, "x", 10, 10).model;
  expect(() => addPicture(model, "x", 10, 10)).toThrow(/20/);
});

test("props move over to a character that was made again", () => {
  const had = addPicture(dressed({ on: false, place: { x: 3, y: 0, size: 1, angle: 0 } }), "Mug", 50, 50).model, fresh = kit(["ear_img_left"]);
  const all = keepProps(fresh, had);
  expect(checkModel(all.model).props!.map((p) => [p.id, p.on])).toEqual([["cap", false], ["own_1", true]]);
  expect(all.model.props![0].hides).toEqual(["ear_img_right"]);
  expect(all.files.sort()).toEqual(["parts/cap.png", "parts/own_1.png"]);
  // A newer file from the maker: its own props count, with this person's choices and pictures.
  const newer = keepProps(dressed({ label: "Better cap" }), had);
  expect(newer.model.props!.map((p) => [p.label, p.on, p.place?.x])).toEqual([["Better cap", false, 3], ["Mug", true, undefined]]);
  expect(newer.files).toEqual(["parts/own_1.png"]);
  expect(keepProps(fresh, kit())).toEqual({ model: fresh, files: [] });
});

test.each<[string, (m: any) => void]>([
  ["a part of a prop that is not there", (m) => { m.parts.at(-1).prop = "hat"; }],
  ["two props with one name", (m) => { m.props.push(m.props[0]); }],
  ["a prop that hides nothing real", (m) => { m.props[0].hides = ["wing"]; }],
  ["a hat without an edge", (m) => { m.props[0].hat.edge = [[1, 1]]; }],
  ["an edge that goes back", (m) => { m.props[0].hat.edge = [[9, 1], [1, 1]]; }],
  ["props that are no list", (m) => { m.props = {}; }],
])("%s is refused", (_, spoil) => {
  const model = structuredClone(dressed());
  spoil(model);
  expect(() => checkModel(model)).toThrow(/prop/);
});
