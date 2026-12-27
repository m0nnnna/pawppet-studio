import { expect, test } from "vitest";
import { deform, still, type Swing } from "../../src/model/deform.ts";
import { checkModel, type Model, type Part } from "../../src/model/format.ts";
import { gridMesh } from "../../src/model/mesh.ts";
import { keepOutfits, type Outfit, picturesOf, wearing } from "../../src/model/outfits.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { createSwing } from "../../src/model/physics.ts";
import { kit } from "./kit.ts";

const piece = (id: string, box: Part["box"], moves?: Part["moves"]): Part => ({ id, file: `parts/${id}.png`, role: "body", box, depth: 0, mesh: gridMesh(box, 10), ...(moves && { moves }) });
const SKIRT = piece("skirt", { x: 120, y: 400, w: 160, h: 100 }, { cloth: { from: 400, to: 500, spring: 0, far: 20, ripple: 2 } });
const ARM = piece("arm", { x: 100, y: 280, w: 30, h: 120 }, { limb: { side: 0, joints: [{ at: [115, 280], bend: 0 }, { at: [115, 340], bend: 1, soft: 20 }] } });
const HAND = piece("hand", { x: 100, y: 400, w: 30, h: 40 }, { limb: { side: 0, joints: [{ at: [115, 280], bend: 0 }, { at: [115, 340], bend: 1, soft: 20 }, { at: [115, 400], bend: 3, soft: 0 }] } });
const DRESS: Outfit = { id: "dress", label: "Dress", parts: { torso: { file: "parts/dress.png" } }, cuts: { torso: [piece("legs", { x: 150, y: 480, w: 100, h: 40 }), SKIRT, ARM, HAND] } };
const model = (outfit: Partial<Outfit> = {}, on = true): Model => checkModel({ ...kit(), outfits: [{ ...DRESS, ...outfit }], ...(on && { outfit: "dress" }) });
const at = (m: Model, id: string, swing: Partial<Swing> = {}, pose: Partial<Pose> = {}) => deform(m, { ...neutral(), ...pose }, { ...still, ...swing }).find((d) => d.id === id)!.vertices;
const none = { cloth: [0, 0, 0, 0], limbs: [[0, 0, 0, 0], [0, 0, 0, 0]] as [number[], number[]] };

test("an outfit can come in pieces, which take the place of the part they were cut from", () => {
  const ids = kit().parts.map((p) => p.id), worn = wearing(model()).parts.map((p) => p.id), where = ids.indexOf("torso");
  expect(worn).toEqual([...ids.slice(0, where), "legs", "skirt", "arm", "hand", ...ids.slice(where + 1)]);
  expect(wearing(model({}, false)).parts.map((p) => p.id)).toEqual(ids);
  expect(picturesOf(DRESS)).toEqual(expect.arrayContaining(["parts/dress.png", "parts/skirt.png", "parts/hand.png"]));
});

test("cloth hangs still at its band and swings at its hem", () => {
  const worn = wearing(model()), v = SKIRT.mesh.vertices, rest = at(worn, "skirt", { loose: none }), now = at(worn, "skirt", { loose: { ...none, cloth: [1, 0, 0, 0] } });
  for (let i = 0; i < v.length; i += 2) {
    if (v[i + 1] === 400) expect(now[i] - rest[i]).toBeCloseTo(0, 3);
    if (v[i + 1] === 500) expect(now[i] - rest[i]).toBeCloseTo(20, 0);
  }
  expect([...at(worn, "legs", { loose: { ...none, cloth: [1, 1, 1, 1] } })]).toEqual([...at(worn, "legs", { loose: none })]);
});

test("a hand follows its arm and turns at its own wrist, and nothing gets longer", () => {
  const worn = wearing(model()), bent = { ...none, limbs: [[10, 15, 0, 25], [0, 0, 0, 0]] as [number[], number[]] }, arm = at(worn, "arm", { loose: bent }), hand = at(worn, "hand", { loose: bent });
  const find = (p: Part, x: number, y: number) => { const v = p.mesh.vertices; let best = 0; for (let i = 0; i < v.length; i += 2) if (Math.hypot(v[i] - x, v[i + 1] - y) < Math.hypot(v[best] - x, v[best + 1] - y)) best = i; return best; };
  // The end of the arm and the wrist of the hand are one spot.
  const a = find(ARM, 110, 400), h = find(HAND, 110, 400);
  expect(ARM.mesh.vertices[a + 1]).toBe(400);
  expect(Math.hypot(arm[a] - hand[h], arm[a + 1] - hand[h + 1])).toBeLessThan(4);
  const v = HAND.mesh.vertices, far = v.length - 2;
  expect(Math.hypot(hand[far] - hand[0], hand[far + 1] - hand[1])).toBeCloseTo(Math.hypot(v[far] - v[0], v[far + 1] - v[1]), 2);
  const straight = at(worn, "hand", { loose: { ...none, limbs: [[10, 15, 0, 0], [0, 0, 0, 0]] } });
  expect(Math.hypot(straight[far] - hand[far], straight[far + 1] - hand[far + 1])).toBeGreaterThan(8);
});

test("an arm is carried by its shoulder when the body leans, and keeps its shape", () => {
  const worn = wearing(model()), v = ARM.mesh.vertices, now = at(worn, "arm", { loose: none }, { ParamBodyAngleZ: 8 }), last = v.length - 2;
  expect(Math.hypot(now[last] - now[0], now[last + 1] - now[1])).toBeCloseTo(Math.hypot(v[last] - v[0], v[last + 1] - v[1]), 2);
  expect(Math.abs(now[0] - v[0])).toBeGreaterThan(5);
});

test("a bare arm goes along with the chest where they meet, and hangs freely further down", () => {
  const swung = { loose: { ...none, limbs: [[12, 8, 0, 0], [0, 0, 0, 0]] as [number[], number[]] } }, lean = { ParamBodyAngleZ: 8 };
  const chest = piece("chest", ARM.box), [shoulder, elbow] = ARM.moves!.limb!.joints, held = { ...ARM, moves: { limb: { side: 0 as const, joints: [{ ...shoulder, soft: 40 }, elbow] } } };
  const seen = (arm: Part, id: string) => at(wearing(model({ cuts: { torso: [chest, arm] } })), id, swung, lean), v = ARM.mesh.vertices, body = seen(ARM, "chest"), stiff = seen(ARM, "arm"), soft = seen(held, "arm");
  let apart = 0;
  for (let i = 0; i < v.length; i += 2) {
    const gap = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1]);
    if (v[i + 1] === 280) { expect(gap(soft, body)).toBeLessThan(0.01); apart = Math.max(apart, gap(stiff, body)); }
    if (v[i + 1] >= 320) expect(gap(soft, stiff)).toBeLessThan(0.01);
  }
  expect(apart).toBeGreaterThan(1);
});

test("everything loose trails behind a shift of weight, the hand last, and settles without twitching", () => {
  const FPS = 60;
  const run = (lean: number) => { const swing = createSwing(); return Array.from({ length: 8 * FPS }, (_, i) => {
    const t = Math.min(1, Math.max(0, i / FPS - 1)), z = lean * t * t * (3 - 2 * t);
    return structuredClone(swing.step({ ...neutral(), ParamBodyAngleZ: z, ParamBodyAngleX: z }, 1 / FPS).loose!);
  }); };
  // The arms also drift by themselves, so what the shift does is the difference with standing still.
  const seen = run(5), alone = run(0), due = seen.map((s, i) => ({ cloth: s.cloth, limbs: s.limbs.map((l, k) => l.map((v, j) => v - alone[i].limbs[k][j])) as [number[], number[]] }));
  const peak = (pick: (s: (typeof seen)[0]) => number) => { let best = 0; due.slice(0, 3 * FPS).forEach((s, i) => { if (Math.abs(pick(s)) > Math.abs(pick(due[best]))) best = i; }); return best; };
  expect(seen[peak((s) => s.cloth[0])].cloth[0]).toBeLessThan(-0.2); // to the right, so it stays behind on the left
  expect(peak((s) => s.limbs[0][3])).toBeGreaterThan(peak((s) => s.limbs[0][0]));
  for (const pick of [(s: (typeof seen)[0]) => s.cloth[0] * 15, (s: (typeof seen)[0]) => s.limbs[0][0], (s: (typeof seen)[0]) => s.limbs[1][3]])
    for (let i = 1; i < seen.length; i++) expect(Math.abs(pick(seen[i]) - pick(seen[i - 1])) * FPS).toBeLessThan(60);
  expect(Math.abs(seen.at(-1)!.cloth[0])).toBeLessThan(0.05);
});

test.each<[string, Partial<Outfit>]>([
  ["a part that does not exist", { cuts: { cape: [SKIRT] } }],
  ["the name of another part", { cuts: { torso: [{ ...SKIRT, id: "neck" }] } }],
  ["one name twice", { cuts: { torso: [SKIRT, SKIRT] } }],
  ["no pieces", { cuts: { torso: [] } }],
  ["an unsafe picture", { cuts: { torso: [{ ...SKIRT, file: "../x.png" }] } }],
  ["cloth without a length", { cuts: { torso: [{ ...SKIRT, moves: { cloth: { from: 5, to: 5, spring: 0, far: 1 } } }] } }],
  ["an arm without joints", { cuts: { torso: [{ ...ARM, moves: { limb: { side: 0, joints: [] } } }] } }],
])("pieces with %s are refused", (_, wrong) => expect(() => model(wrong)).toThrow(/outfit "dress"/));

test("a charm can hang on a piece, and pieces come along when a character is made again", () => {
  const charm = { parts: ["skirt"], from: [200, 420] as [number, number], to: [200, 450] as [number, number], width: 10 };
  expect(() => model({ charms: [charm] })).not.toThrow();
  const kept = keepOutfits(kit(), model(), true, checkModel);
  expect(kept.model.outfits![0].cuts!.torso.length).toBe(4);
  expect(kept.files).toContain("parts/skirt.png");
});
