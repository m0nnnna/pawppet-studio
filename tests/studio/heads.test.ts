import { expect, test } from "vitest";
import { checkModel, type Model, type Part } from "../../src/model/format.ts";
import { bareNeck, comesRound, depth, drawnAside, headTurns, lift, lower, levelTurns, roundTrip, roundTurns } from "../../src/studio/heads.ts";
import { kit } from "../model/kit.ts";

const HEAD = ["back_hair", "front_hair", "face", "eye_white", "iris", "lash", "brow", "ear", "mouth", "neck"];
/** Turned drawings that move the head sideways by `dx`, and tip it over by `roll` degrees, the face by `more` on top. */
function turned(p: Part, dx: number, roll: number, more: number): number[] {
  const face = !["back_hair", "front_hair", "ear", "neck"].includes(p.role), a = ((roll + (face ? more : 0)) * Math.PI) / 180, v = p.mesh.vertices, out: number[] = [];
  for (let i = 0; i < v.length; i += 2) {
    if (p.role === "neck") { out.push(0, 0); continue; }
    const x = v[i] - 200, y = v[i + 1] - 145; out.push(x * Math.cos(a) - y * Math.sin(a) - x + dx * (face ? 2 : 1), x * Math.sin(a) + y * Math.cos(a) - y);
  }
  return out;
}
function leaning(): Model {
  const m = kit();
  for (const p of m.parts) if (HEAD.includes(p.role)) p.turned = { left: { offsets: turned(p, -6, 0, 0), file: `parts/${p.id}-left.png` }, right: { offsets: turned(p, 2, -2, -2) }, up: { offsets: turned(p, 0, 0, 0) }, down: { offsets: turned(p, 0, 0, 0) } };
  return checkModel(m);
}

test("it measures how far each turn tips the head over, and how far the head goes along", () => {
  const { left, right } = headTurns(leaning())!;
  expect(left.eyes).toBeCloseTo(0, 0); expect(right.eyes).toBeCloseTo(-4, 0); expect(right.head).toBeCloseTo(-2, 0);
  expect(left.along).toBeCloseTo(-6 / 120, 2); expect(right.along).toBeLessThan(0.02);
  expect(headTurns(kit())).toBe(null);
});

test("a levelled turn keeps eyes and ears straight, and goes as far to one side as to the other", () => {
  const { left, right } = headTurns(checkModel(levelTurns(leaning())))!;
  for (const side of [left, right]) { expect(Math.abs(side.eyes)).toBeLessThan(0.6); expect(Math.abs(side.head)).toBeLessThan(0.4); }
  expect(right.along).toBeCloseTo(-left.along, 2); expect(right.along).toBeGreaterThan(0.05);
});

test("the neck stays in its collar while its top goes along with the head", () => {
  const m = levelTurns(leaning()), neck = m.parts.find((p) => p.id === "neck")!, v = neck.mesh.vertices, by = neck.turned!.right!.offsets;
  for (let i = 0; i < v.length; i += 2) { if (v[i + 1] >= 240) expect(Math.abs(by[i])).toBeLessThan(0.01); if (v[i + 1] === 190) expect(by[i]).toBeGreaterThan(3); }
});

test("nothing else changes: the pictures, looking up and down, and a turn that is good already", () => {
  const before = leaning(), after = levelTurns(before), eye = (m: Model) => m.parts.find((p) => p.id === "iris_img_left")!;
  expect(eye(after).turned!.left!.file).toBe("parts/iris_img_left-left.png");
  expect(eye(after).turned!.up).toEqual(eye(before).turned!.up);
  const again = headTurns(levelTurns(after))!, once = headTurns(after)!;
  expect(again.right.along).toBeCloseTo(once.right.along, 3); expect(before).toEqual(leaning());
});

/** The same head with bumps in every turned drawing, going further down than up. */
function bumpy(): Model {
  const m = leaning(); let n = 1;
  const bump = () => { n = (n * 16807) % 2147483647; return (n / 2147483647 - 0.5) * 16; };
  for (const p of m.parts) if (p.turned) for (const [side, dy] of [["left", 0], ["right", 0], ["up", -4], ["down", 14]] as const) {
    const t = p.turned[side]!; p.turned[side] = { file: `parts/${p.id}-${side}.png`, offsets: t.offsets.map((v, i) => v + (i % 2 && p.role !== "neck" ? dy : 0) + bump()) };
  }
  return checkModel(m);
}

test("going round in a circle, no part of a smoothed head stretches or folds over", () => {
  expect(roundTrip(bumpy()).stretch).toBeGreaterThan(0.5);
  const { stretch, folds } = roundTrip(checkModel(roundTurns(bumpy())));
  expect(folds).toBe(0); expect(stretch).toBeLessThan(0.1);
});

test("a smoothed head uses one drawing all the way round, so nothing shows double", () => {
  for (const p of roundTurns(bumpy()).parts) for (const t of Object.values(p.turned ?? {})) expect(t!.file).toBeUndefined();
});

test("the circle is even: as far up as down, as far left as right, and still level", () => {
  const m = roundTurns(bumpy()), { left, right } = headTurns(m)!, { reach } = roundTrip(m);
  expect(reach.left).toBeCloseTo(reach.right, 0); expect(reach.up).toBeGreaterThan(4);
  // On a round head the mouth, below the middle, goes further up than down, and the eyes the other way. The face as a whole goes equally far.
  const goes = (side: "up" | "down") => { const by = [["eye_white", "img_left"], ["eye_white", "img_right"], ["mouth", undefined]].map(([role, which]) => { const o = m.parts.find((p) => p.role === role && p.side === which)!.turned![side]!.offsets.filter((_, i) => i % 2); return o.reduce((a, b) => a + b, 0) / o.length; }); return Math.abs(by[0] + by[1] + by[2]) / 3; };
  expect(goes("up")).toBeCloseTo(goes("down"), 0);
  for (const t of [left, right]) expect(Math.abs(t.eyes)).toBeLessThan(0.6);
  // Nothing tips over: going sideways, no bit of the head goes up or down.
  for (const p of m.parts) for (const side of ["left", "right"] as const) for (const [i, by] of (p.turned?.[side]?.offsets ?? []).entries()) if (i % 2) expect(Math.abs(by)).toBe(0);
});

/** How a layer moves in a full turn, at the point of it that is nearest to x, y. */
function moved(m: Model, role: string, side: "left" | "right" | "up" | "down", x: number, y: number): [number, number] {
  let best = Infinity, by: [number, number] = [0, 0];
  for (const p of m.parts) if (p.role === role && p.turned) for (let i = 0; i < p.mesh.vertices.length; i += 2) { const d = Math.hypot(p.mesh.vertices[i] - x, p.mesh.vertices[i + 1] - y); if (d < best) { best = d; by = [p.turned[side]!.offsets[i], p.turned[side]!.offsets[i + 1]]; } }
  return by;
}

test("the whole head turns on a still neck: chin, fringe and ears go along with the eyes, and the back of the hair goes the other way", () => {
  const m = roundTurns(bumpy()), { cx, cy, rx, ry } = m.rig.head;
  for (const [side, way] of [["left", -1], ["right", 1]] as const) {
    const at = (role: string, x: number, y: number) => moved(m, role, side, x, y)[0] * way, eyes = at("eye_white", cx, cy);
    expect(eyes).toBeGreaterThan(0.2 * rx);
    expect(at("face", cx, cy + ry)).toBeGreaterThan(eyes * 0.6);
    expect(at("front_hair", cx, cy)).toBeGreaterThan(eyes * 0.85);
    expect(at("back_hair", cx, cy)).toBeLessThan(0);
  }
  for (const p of m.parts) if (p.role === "neck") for (const t of Object.values(p.turned!)) expect(Math.max(...t!.offsets.map(Math.abs))).toBe(0);
  expect(roundTrip(m).neck).toBeLessThan(0.5);
});

test("the side that turns away gets narrower, and the side that comes nearer does not", () => {
  const m = roundTurns(bumpy());
  const wide = (role: string, eye: string, side: "left" | "right") => {
    const p = m.parts.find((q) => q.role === role && q.side === eye)!, xs = p.mesh.vertices.filter((_, i) => i % 2 === 0), to = xs.map((x, i) => x + p.turned![side]!.offsets[i * 2]);
    return (Math.max(...to) - Math.min(...to)) / (Math.max(...xs) - Math.min(...xs));
  };
  for (const role of ["eye_white", "ear"]) {
    expect(wide(role, "img_left", "left")).toBeLessThan(0.88); expect(wide(role, "img_right", "right")).toBeLessThan(0.88);
    expect(wide(role, "img_right", "left")).toBeGreaterThan(0.95); expect(wide(role, "img_left", "right")).toBeGreaterThan(0.95);
  }
});

test("looking up, the head tips back: the chin stays near the collar, so the neck does not get longer", () => {
  const m = roundTurns(bumpy()), { cx, cy, rx, ry } = m.rig.head, up = (role: string, y: number) => -moved(m, role, "up", cx, y)[1];
  expect(up("face", cy + ry)).toBeGreaterThan(0); expect(up("face", cy + ry)).toBeLessThan(0.09 * rx);
  // The middle of the face goes further than the chin and the crown: that is what tips it.
  expect(up("eye_white", cy)).toBeGreaterThan(up("face", cy + ry) * 1.3); expect(up("eye_white", cy)).toBeGreaterThan(up("front_hair", cy - ry) * 1.3);
  expect(lift(m)!).toBeLessThan(0.09); expect(lift(kit())).toBe(null);
  const far = bumpy(); for (const p of far.parts) if (p.turned && p.role === "face") p.turned.up = { offsets: p.mesh.vertices.map((_, i) => (i % 2 ? -0.25 * rx : 0)) };
  expect(lift(far)!).toBeCloseTo(0.25, 2);
});

test("a head set lower takes everything on it along, and leaves the neck, the body and the desk where they are", () => {
  const m = leaning(), hat = { ...m.parts.find((p) => p.id === "front_hair")!, id: "cap", role: "plain" as const, turned: undefined, prop: "cap" };
  m.parts.push(hat, { ...hat, id: "sign", prop: "sign" }); m.parts.find((p) => p.id === "front_hair")!.lock = { root: [200, 60], tip: [180, 180], spring: 0 };
  m.props = [{ id: "cap", label: "Cap", on: false, follows: "head", hat: { edge: [[140, 90], [260, 90]], inside: [200, 70] } }, { id: "sign", label: "Sign", on: false, follows: "body" }];
  m.rig.alive = { charms: [{ parts: ["front_hair"], from: [140, 60], to: [140, 80], width: 8 }, { parts: ["torso"], from: [200, 300], to: [200, 320], width: 8 }] };
  const before = checkModel(m), after = checkModel(lower(before, [3, 12])), at = (one: Model, id: string) => { const p = one.parts.find((q) => q.id === id)!; return [p.box.x, p.box.y, ...p.mesh.vertices]; };
  for (const p of before.parts) {
    const goes = !["neck", "torso", "behind_body", "sign"].includes(p.id);
    expect(at(after, p.id), p.id).toEqual(at(before, p.id).map((v, i) => (goes ? v + (i % 2 ? 12 : 3) : v)));
    expect(after.parts.find((q) => q.id === p.id)!.turned, p.id).toEqual(p.turned);
  }
  expect(after.rig.head).toEqual({ cx: 203, cy: 157, rx: 60, ry: 75 }); expect(after.rig.mouthLine).toBe(205); expect(after.rig.neckPivot).toEqual(before.rig.neckPivot);
  expect(after.parts.find((p) => p.id === "front_hair")!.lock).toEqual({ root: [203, 72], tip: [183, 192], spring: 0 });
  expect(after.props![0].hat).toEqual({ edge: [[143, 102], [263, 102]], inside: [203, 82] });
  expect(after.rig.alive!.charms!.map((c) => c.from)).toEqual([[143, 72], [200, 300]]);
  expect(before.rig.head.cy).toBe(145);
});

test("the bare neck gets shorter when the head is set lower, and it needs a line at the shoulders to be known", () => {
  const m = leaning(); expect(bareNeck(m)).toBe(null); m.rig.shoulders = 244;
  expect(bareNeck(m)).toBeCloseTo(0.4, 5); expect(bareNeck(lower(m, [0, 18]))).toBeCloseTo(0.1, 5);
});

test("it tells a head that turns from a face that slides around on it", () => {
  const slid = bumpy();
  for (const p of slid.parts) if (p.turned) for (const [side, x, y] of [["left", -20, 0], ["right", 20, 0], ["up", 0, -14], ["down", 0, 14]] as const) p.turned[side] = { offsets: p.mesh.vertices.map((_, i) => (["back_hair", "front_hair", "ear", "neck"].includes(p.role) ? 0 : i % 2 ? y : x)) };
  expect(depth(slid)!).toBeCloseTo(0, 2);
  expect(depth(roundTurns(bumpy()))!).toBeGreaterThan(0.15);
  expect(depth(kit())).toBe(null);
});

test("an eye, its lid and its closed drawing stay together, and so do all the mouths", () => {
  const m = roundTurns(bumpy());
  for (const side of ["left", "right", "up", "down"] as const) for (const which of ["img_left", "img_right"]) {
    // Each of them is the same slope through the same point, so one line fits all.
    const axis = side === "left" || side === "right" ? 0 : 1, points = m.parts.filter((p) => p.side === which && ["eye_white", "iris", "lash"].includes(p.role)).flatMap((p) => p.mesh.vertices.flatMap((_, i) => (i % 2 ? [] : [[p.mesh.vertices[i + axis], p.turned![side]!.offsets[i + axis]]])));
    const [a, b] = [points.reduce((x, y) => (y[0] < x[0] ? y : x)), points.reduce((x, y) => (y[0] > x[0] ? y : x))];
    for (const [at, by] of points) expect(by).toBeCloseTo(a[1] + ((b[1] - a[1]) * (at - a[0])) / (b[0] - a[0]), 1);
  }
});

/** The same head, drawn while it looks aside: all its features are to the left of the middle of the head, on a slant, and the mouth is level. */
function lookingAside(): Model {
  const m = bumpy(), features = ["eye_white", "iris", "lash", "brow", "mouth", "mouth_state", "eye_state"], { rx } = m.rig.head;
  for (const p of m.parts) if (features.includes(p.role)) {
    const dy = p.side === "img_right" ? -5 : p.side === "img_left" ? 5 : 0, v = p.mesh.vertices;
    p.box = { ...p.box, x: p.box.x - 0.35 * rx, y: p.box.y + dy }; p.mesh = { ...p.mesh, vertices: v.map((n, i) => (i % 2 ? n + dy : n - 0.35 * rx)) };
  }
  return checkModel(m);
}

test("a face that is drawn looking aside opens up when it turns back: the nose leaves the far cheek, and the near side gets narrower", () => {
  const m = roundTurns(lookingAside()), { cx, cy, rx } = m.rig.head, at = (role: string, side: "left" | "right", x: number) => moved(m, role, side, x, cy)[0];
  const cheek = at("face", "right", cx - 0.9 * rx), nose = at("mouth", "right", cx - 0.35 * rx), near = at("face", "right", cx + 0.9 * rx);
  expect(nose - cheek).toBeGreaterThan(0.12 * rx); expect(nose - near).toBeGreaterThan(0.05 * rx); expect(cheek).toBeGreaterThan(0);
  // Fringe and skin still go together, and nothing turns inside out.
  expect(at("front_hair", "right", cx)).toBeCloseTo(at("face", "right", cx), 0); expect(roundTrip(m).folds).toBe(0);
});

test("its other turns, and those of a face that looks at you, stay as they were", () => {
  expect(drawnAside(lookingAside())).toBe("left"); expect(drawnAside(bumpy())).toBe(null); expect(drawnAside(kit())).toBe(null);
  const aside = lookingAside(), centred = { ...aside, rig: { ...aside.rig, head: { ...aside.rig.head, cx: aside.rig.head.cx - 0.35 * aside.rig.head.rx } } }, a = roundTurns(aside), b = roundTurns(centred);
  for (const [i, p] of a.parts.entries()) for (const side of ["left", "up", "down"] as const) expect(p.turned?.[side]).toEqual(b.parts[i].turned?.[side]);
  expect(a.parts.find((p) => p.role === "face")!.turned!.right).not.toEqual(b.parts.find((p) => p.role === "face")!.turned!.right);
});

test("a level mouth on a leaning face gets in line with the eyes as the face comes round", () => {
  const m = roundTurns(lookingAside()), lean = (role: string, side: "right" | "left") => {
    const p = m.parts.find((q) => q.role === role)!, v = p.mesh.vertices, o = p.turned![side]!.offsets, line = m.rig.mouthLine!, low = v.flatMap((y, i) => (i % 2 && y >= line ? [i - 1] : []));
    const a = low.reduce((l, i) => (v[i] < v[l] ? i : l)), b = low.reduce((l, i) => (v[i] > v[l] && Math.abs(v[i + 1] - v[a + 1]) < 1 ? i : l), a);
    return Math.atan2(v[b + 1] + o[b + 1] - v[a + 1] - o[a + 1], v[b] + o[b] - v[a] - o[a]) * (180 / Math.PI);
  };
  expect(lean("mouth", "right")).toBeLessThan(-4); expect(Math.abs(lean("mouth", "left"))).toBeLessThan(2);
});

test("the far cheek of such a face may open up, but nothing may stretch that much in any other direction", () => {
  const { stretch, opens } = roundTrip(roundTurns(lookingAside()), (p) => p.role !== "mouth"); expect(stretch).toBeLessThan(0.1); expect(opens).toBeGreaterThan(0.1); expect(opens).toBeLessThan(0.3);
  expect(roundTrip(roundTurns(bumpy())).opens).toBe(0);
});

test("it measures whether such a face comes round, or only slides along with its nose at the far cheek", () => {
  const m = lookingAside(), slid = { ...m, parts: m.parts.map((p) => (p.turned && p.role !== "neck" ? { ...p, turned: { ...p.turned, right: { offsets: p.mesh.vertices.map((_, i) => (i % 2 ? 0 : 15)) } } } : p)) };
  expect(comesRound(roundTurns(m))!).toBeGreaterThan(0.12); expect(comesRound(slid)!).toBeCloseTo(0, 5); expect(comesRound(roundTurns(bumpy()))).toBe(null);
});

test("a head that moves takes the places of its mouth along", () => {
  const m = kit(), at = lower({ ...m, rig: { ...m.rig, mouthMiddle: [199, 201], laughs: 200, mouthSizes: { e: [200, 28, 15] } } }, [5, 9]).rig;
  expect([at.mouthMiddle, at.laughs, at.mouthSizes]).toEqual([[204, 206], 205, { e: [205, 28, 15] }]);
});
