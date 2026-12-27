import { expect, test } from "vitest";
import { deform, still } from "../../src/model/deform.ts";
import { checkModel, type Model } from "../../src/model/format.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { changeOutfit, keepOutfits, type Outfit, wearing } from "../../src/model/outfits.ts";
import { neutral } from "../../src/model/params.ts";
import { kit } from "./kit.ts";

const box = { x: 90, y: 240, w: 220, h: 280 };
const SANTA: Outfit = { id: "santa", label: "Santa", parts: { torso: { file: "parts/torso_santa.png", box, mesh: gridMesh(box, 20) } }, hides: ["neck"] };
const closet = (more: Partial<Model> = {}): Model => checkModel({ ...kit(), outfits: [SANTA], ...more });

test("an outfit gives parts other pictures, and leaves out what it hides", () => {
  const worn = wearing(closet({ outfit: "santa" })), torso = worn.parts.find((p) => p.id === "torso")!;
  expect(torso).toMatchObject({ file: "parts/torso_santa.png", role: "body", box });
  expect(worn.parts.some((p) => p.id === "neck")).toBe(false);
  expect(deform(worn, neutral()).map((d) => d.id)).toEqual(worn.parts.map((p) => p.id));
});

test("without an outfit on, the character is as it was", () => {
  const model = closet();
  expect(wearing(model)).toBe(model);
});

test("charms of an outfit take the place of the usual ones", () => {
  const charm = (x: number) => ({ from: [x, 260], to: [x, 300], width: 10, parts: ["torso"] }) as never;
  const model = closet({ outfit: "santa", outfits: [{ ...SANTA, charms: [charm(200)] }] });
  model.rig.alive = { charms: [charm(150)], typing: false };
  expect(wearing(model).rig.alive).toEqual({ charms: [charm(200)], typing: false });
  expect(model.rig.alive.charms).toEqual([charm(150)]);
});

test("one outfit is worn at a time, and it can come off", () => {
  const model = closet({ outfits: [SANTA, { ...SANTA, id: "suit", label: "Suit" }] }), one = changeOutfit(model, "santa"), other = changeOutfit(one, "suit");
  expect([one.outfit, other.outfit]).toEqual(["santa", "suit"]);
  expect("outfit" in changeOutfit(other, null)).toBe(false);
  expect(() => changeOutfit(model, "dress")).toThrow('no outfit "dress"');
});

test.each<[string, unknown, RegExp]>([
  ["a part that does not exist", { ...SANTA, parts: { cape: SANTA.parts.torso } }, /outfit "santa"/],
  ["a bad file name", { ...SANTA, parts: { torso: { file: "../x.png" } } }, /outfit "santa".*bad file name/],
  ["a mesh that does not fit the drawn turns", { ...SANTA, parts: { front_hair: { mesh: gridMesh(box, 50) } } }, /outfit "santa".*drawn turn/],
  ["something an outfit may not change", { ...SANTA, parts: { torso: { role: "face" } } }, /outfit "santa"/],
  ["a hidden part that does not exist", { ...SANTA, hides: ["cape"] }, /outfit "santa"/],
  ["no label", { ...SANTA, label: "" }, /outfit "santa"/],
])("an outfit with %s is refused", (_, outfit, why) => {
  const model = kit(), hair = model.parts.find((p) => p.id === "front_hair")!;
  hair.turned = { left: { offsets: hair.mesh.vertices.map(() => 1) } };
  expect(() => checkModel({ ...model, outfits: [outfit] })).toThrow(why);
});

test("two outfits with one name, or wearing one that is not there, are refused", () => {
  expect(() => checkModel({ ...kit(), outfits: [SANTA, SANTA] })).toThrow(/outfits/);
  expect(() => checkModel({ ...kit(), outfits: [SANTA], outfit: "suit" })).toThrow(/outfit/);
  expect(() => checkModel({ ...kit(), outfit: "santa" })).toThrow(/outfit/);
});

test("a character that is made again keeps the outfits that still fit", () => {
  const old = closet({ outfit: "santa", outfits: [SANTA, { id: "paws", label: "Paws", parts: { ear_img_left: { file: "parts/paw.png" } } }] });
  const { model, files } = keepOutfits(kit(["ear_img_left"]), old);
  expect([model.outfit, model.outfits!.map((o) => o.id), files]).toEqual(["santa", ["santa"], ["parts/torso_santa.png"]]);
  expect(checkModel(model)).toBe(model);
  expect(keepOutfits(kit(), kit()).files).toEqual([]);
});

test("a newer file of a character brings its own outfits, and the one that was worn stays on", () => {
  const { model, files } = keepOutfits(closet(), closet({ outfit: "santa" }), false);
  expect([model.outfit, files]).toEqual(["santa", []]);
  expect(keepOutfits(kit(), closet({ outfit: "santa" }), false).model.outfits).toBeUndefined();
});

test("an outfit can say where the arm on the mouse bends, so that a cuff keeps its shape", () => {
  const reach = (part: string) => ({ part, hand: [120, 420] as [number, number], still: [30, 60] as [number, number] }), model = kit();
  model.parts.push(...["keys_arm", "mouse_arm", "mouse"].map((id) => ({ ...model.parts.find((p) => p.id === "torso")!, id, file: `parts/${id}.png` })));
  model.rig.mouse = { alone: "mouse", covered: true, typing: reach("keys_arm"), holding: reach("mouse_arm"), buttons: [[110, 420], [130, 420]], width: 5, room: { left: 5, right: 5, up: 5, down: 5 } };
  const outfit: Outfit = { ...SANTA, parts: { mouse_arm: { file: "parts/bare.png", still: [50, 90] } } }, worn = wearing(checkModel({ ...model, outfits: [outfit], outfit: "santa" }));
  expect([worn.rig.mouse!.holding.still, worn.rig.mouse!.typing.still, model.rig.mouse.holding.still]).toEqual([[50, 90], [30, 60], [30, 60]]);
  expect("still" in worn.parts.find((p) => p.id === "mouse_arm")!).toBe(false);
  for (const still of [[90, 50], [1], "far"]) expect(() => checkModel({ ...model, outfits: [{ ...outfit, parts: { mouse_arm: { still } } }] })).toThrow(/outfit "santa"/);
  expect(() => checkModel({ ...model, outfits: [{ ...outfit, parts: { torso: { still: [50, 90] } } }] })).toThrow(/outfit "santa"/);
});

test("a bare arm can bend at an elbow of its own, and the arm on the keys can go most of the way to the mouse", () => {
  const model = kit(), torso = model.parts.find((p) => p.id === "torso")!, reach = (part: string) => ({ part, hand: [120, 420] as [number, number], still: [30, 60] as [number, number] });
  model.parts.push(...["keys_arm", "mouse_arm", "mouse", "near", "far"].map((id) => ({ ...torso, role: "prop" as const, id, file: `parts/${id}.png` })));
  model.rig.mouse = { alone: "mouse", typing: reach("keys_arm"), holding: reach("mouse_arm"), buttons: [[110, 420], [130, 420]], width: 5, room: { left: 5, right: 5, up: 5, down: 5 } };
  model.rig.holds = [{ id: "crossed", label: "Crossed", key: "c", shows: [], hides: [], arm: "near", elbow: [200, 400], wrist: [100, 400], from: [110, 420], starts: [190, 410], second: { arm: "far", elbow: [50, 380], wrist: [150, 370], from: [60, 400] } }];
  const put = (parts: Outfit["parts"]) => checkModel({ ...model, outfits: [{ ...SANTA, parts }], outfit: "santa" });
  const { holds, mouse } = wearing(put({ near: { elbow: [180, 390], starts: [170, 395] }, far: { elbow: [40, 385] }, keys_arm: { takes: 0.8 } })).rig;
  expect([holds![0].elbow, holds![0].starts, holds![0].second!.elbow, holds![0].wrist]).toEqual([[180, 390], [170, 395], [40, 385], [100, 400]]);
  expect([mouse!.takes, model.rig.mouse.takes, model.rig.holds[0].elbow]).toEqual([0.8, undefined, [200, 400]]);
  for (const parts of [{ torso: { elbow: [1, 2] } }, { near: { elbow: [100, 400] } }, { near: { elbow: "up" } }, { keys_arm: { takes: 2 } }, { near: { takes: 0.5 } }]) expect(() => put(parts as never)).toThrow(/outfit "santa"/);
  const seen = (m: typeof model, held: number) => deform(m, neutral(), { ...still, mouse: { held, x: 0, y: 0, press: [0, 0] } }).filter((d) => ["keys_arm", "mouse_arm"].includes(d.id) && d.opacity).map((d) => d.id);
  const late = wearing(put({ keys_arm: { takes: 0.8 } }));
  expect([seen(model, 0.6), seen(late, 0.6), seen(late, 0.9)]).toEqual([["mouse_arm"], ["keys_arm"], ["mouse_arm"]]);
});
