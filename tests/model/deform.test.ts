import { expect, test } from "vitest";
import { deform, pickMouth, type Swing } from "../../src/model/deform.ts";
import type { Model } from "../../src/model/format.ts";
import { neutral, type Pose } from "../../src/model/params.ts";
import { kit } from "./kit.ts";

const model = kit();
const pose = (p: Partial<Pose>): Pose => ({ ...neutral(), ...p });
const at = (p: Partial<Pose>, m: Model = model, swing?: Swing) => {
  const drawn = deform(m, pose(p), swing);
  return {
    drawn,
    part: (id: string) => drawn.find((d) => d.id === id)!,
    /** How far the vertex that rests nearest to x, y has moved. */
    moved(id: string, x: number, y: number): [number, number] {
      const i = m.parts.findIndex((p) => p.id === id), rest = m.parts[i].mesh.vertices, now = drawn[i].vertices;
      let best = 0, near = Infinity;
      for (let k = 0; k < rest.length; k += 2) {
        const d = (rest[k] - x) ** 2 + (rest[k + 1] - y) ** 2;
        if (d < near) [near, best] = [d, k];
      }
      return [now[best] - rest[best], now[best + 1] - rest[best + 1]];
    },
    shown: () => drawn.filter((d) => d.opacity).map((d) => d.id),
  };
};
const height = (v: Float32Array) => {
  const ys = v.filter((_, i) => i % 2 === 1);
  return Math.max(...ys) - Math.min(...ys);
};

test("the neutral pose changes nothing and hides every state", () => {
  const { drawn, shown } = at({});
  drawn.forEach((d, i) => d.vertices.forEach((v, k) => expect(v).toBeCloseTo(model.parts[i].mesh.vertices[k], 3)));
  expect(shown().filter((id) => /closed|smile|mouth_[^n]/.test(id))).toEqual([]);
});

test("turning moves the nose further than the edge of the face", () => {
  const t = at({ ParamAngleX: 30 });
  const nose = t.moved("mouth_nose", 200, 172)[0], edge = t.moved("face_base", 260, 145)[0];
  expect(nose).toBeGreaterThan(8);
  expect(nose).toBeGreaterThan(edge + 3);
});

/** How much each stretch of a part's mesh got wider or narrower along x (0) or y (1). */
function scales(id: string, p: Partial<Pose>, axis: 0 | 1): number[] {
  const i = model.parts.findIndex((q) => q.id === id), rest = model.parts[i].mesh.vertices, now = at(p).drawn[i].vertices, out: number[] = [];
  for (let k = 0; k < rest.length; k += 2)
    for (let m = k + 2; m < rest.length; m += 2) {
      const apart = rest[m + axis] - rest[k + axis];
      if (rest[m + 1 - axis] !== rest[k + 1 - axis] || apart <= 0) continue;
      out.push((now[m + axis] - now[k + axis]) / apart);
      break;
    }
  return out;
}
const HEAD = model.parts.filter((p) => !["body", "behind_body", "neck"].includes(p.role)).map((p) => p.id);

test("turning or nodding never stretches any part of the head", () => {
  for (const id of HEAD)
    for (const d of [-30, 30]) {
      expect(Math.max(...scales(id, { ParamAngleX: d }, 0)), `${id} at X ${d}`).toBeLessThan(1.03);
      expect(Math.max(...scales(id, { ParamAngleY: d }, 1)), `${id} at Y ${d}`).toBeLessThan(1.03);
    }
});

test("eyes, brows, mouth and ears keep their shape while they slide across the face", () => {
  for (const id of ["lash_img_left", "brow_img_right", "mouth_nose", "ear_img_left", "eye_closed_img_right"]) {
    const s = scales(id, { ParamAngleX: 30 }, 0);
    expect(Math.max(...s) - Math.min(...s), id).toBeLessThan(0.01);
  }
});

test("the whole head travels with a turn, and the far eye gets narrower than the near one", () => {
  const t = at({ ParamAngleX: 30 });
  expect(t.moved("face_base", 140, 145)[0]).toBeGreaterThan(3);
  expect(t.moved("face_base", 260, 145)[0]).toBeGreaterThan(-3);
  expect(scales("lash_img_right", { ParamAngleX: 30 }, 0)[0]).toBeLessThan(scales("lash_img_left", { ParamAngleX: 30 }, 0)[0] - 0.1);
  const eye = Math.max(...t.part("lash_img_right").vertices.filter((_, i) => i % 2 === 0));
  const face = Math.max(...t.part("face_base").vertices.filter((_, i) => i % 2 === 0));
  expect(eye).toBeLessThan(face);
});

test("animal ears stay planted on the hair", () => {
  const t = at({ ParamAngleX: 30, ParamAngleY: 20 });
  const ear = t.moved("ear_img_left", 155, 62), hair = t.moved("front_hair", 155, 62);
  expect(Math.hypot(ear[0] - hair[0], ear[1] - hair[1])).toBeLessThan(2);
});

test("a closed eye stays exactly over the open one it replaces", () => {
  const t = at({ ParamAngleX: 30, ParamAngleY: -30 });
  const a = t.moved("eye_closed_img_left", 172, 147), b = t.moved("lash_img_left", 172, 146);
  expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1);
});

test("near parts move further than far ones", () => {
  const t = at({ ParamAngleX: 30 });
  const face = t.moved("face_base", 200, 145)[0];
  expect(t.moved("front_hair", 200, 145)[0]).toBeGreaterThan(face + 1);
  expect(t.moved("back_hair", 200, 145)[0]).toBeLessThan(face - 3);
});

test("looking up raises the face, and tilting tips the top toward image right", () => {
  expect(at({ ParamAngleY: 30 }).moved("mouth_nose", 200, 172)[1]).toBeLessThan(-3);
  expect(at({ ParamAngleZ: 30 }).moved("face_base", 200, 70)[0]).toBeGreaterThan(10);
});

test("opposite turns mirror each other on a symmetric head", () => {
  const right = at({ ParamAngleX: 25, ParamAngleZ: 10 }), left = at({ ParamAngleX: -25, ParamAngleZ: -10 });
  for (const [x, y] of [[140, 145], [200, 145], [230, 100]]) {
    const a = right.moved("face_base", x, y), b = left.moved("face_base", 400 - x, y);
    expect(a[0]).toBeCloseTo(-b[0], 2);
    expect(a[1]).toBeCloseTo(b[1], 2);
  }
});

test("the bottom edge of the body never lifts", () => {
  for (const x of [-10, 10]) for (const z of [-10, 10]) for (const x0 of [100, 200, 300])
    expect(at({ ParamBodyAngleX: x, ParamBodyAngleY: x, ParamBodyAngleZ: z, ParamBreath: 1 }).moved("torso", x0, 520)[1]).toBeCloseTo(0, 3);
});

test("breathing lifts the shoulders and the head together", () => {
  const t = at({ ParamBreath: 1 });
  expect(t.moved("torso", 200, 250)[1]).toBeLessThan(-0.5);
  expect(Math.abs(t.moved("torso", 200, 250)[1] - t.moved("face_base", 200, 220)[1])).toBeLessThan(1);
});

test("the body curves as it leans: the hips go a little the other way, and the shoulder on that side drops", () => {
  const t = at({ ParamBodyAngleX: 10 });
  expect(t.moved("torso", 200, 250)[0]).toBeGreaterThan(5);
  expect(t.moved("torso", 200, 440)[0]).toBeLessThan(-0.5);
  expect(t.moved("torso", 300, 270)[1]).toBeGreaterThan(t.moved("torso", 100, 270)[1] + 3);
  expect(t.moved("torso", 200, 520)[0]).toBeCloseTo(0, 3);
});

test("arms swing by themselves, from the shoulder down, and the chest does not", () => {
  const t = at({}, model, { hair: [0, 0, 0], behind: 0, arms: 1 });
  expect(t.moved("torso", 300, 500)[0]).toBeGreaterThan(5);
  expect(t.moved("torso", 100, 500)[0]).toBeGreaterThan(5);
  expect(Math.abs(t.moved("torso", 300, 250)[0])).toBeLessThan(0.5);
  expect(Math.abs(t.moved("torso", 200, 500)[0])).toBeLessThan(0.5);
  expect(t.moved("neck", 200, 200)[0]).toBeCloseTo(0, 3);
});

test("the neck joins the head and the body", () => {
  const t = at({ ParamAngleX: 30, ParamAngleZ: 30, ParamBodyAngleZ: 5 });
  // Its top is hidden under the chin. It leans with the head, but in a turn it lags, or it would leave the collar.
  const tilted = at({ ParamAngleZ: 30 }), a = tilted.moved("neck", 200, 190), b = tilted.moved("face_base", 200, 190);
  expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1);
  const turned = at({ ParamAngleX: 30 }), share = turned.moved("neck", 200, 190)[0] / turned.moved("face_base", 200, 190)[0];
  expect(share).toBeGreaterThan(0.2);
  expect(share).toBeLessThan(0.6);
  const bottom = t.moved("neck", 200, 260), chest = t.moved("torso", 200, 260);
  expect(Math.hypot(bottom[0] - chest[0], bottom[1] - chest[1])).toBeLessThan(0.5);
});

test("closing one eye leaves the other alone", () => {
  const { shown } = at({ ParamEyeLOpen: 0 }); // the character's own left is on image right
  expect(shown()).toContain("eye_closed_img_right");
  expect(shown()).not.toContain("lash_img_right");
  expect(shown()).toEqual(expect.arrayContaining(["lash_img_left", "iris_img_left", "eye_white_img_left"]));
  expect(shown()).not.toContain("eye_closed_img_left");
});

test("a smiling eye closes into its own drawing", () => {
  expect(at({ ParamEyeROpen: 0, ParamEyeRSmile: 1 }).shown()).toContain("eye_smile_img_left");
});

test("a half-open eye is lower, not hidden", () => {
  const t = at({ ParamEyeROpen: 0.5 });
  expect(height(t.part("eye_white_img_left").vertices)).toBeCloseTo(16 * 0.625, 1);
  expect(t.shown()).toContain("iris_img_left");
});

test("an eye without a closed drawing squashes shut", () => {
  const bare = kit(["eye_closed_img_left", "eye_smile_img_left"]);
  const t = at({ ParamEyeROpen: 0 }, bare);
  expect(t.shown()).toContain("lash_img_left");
  expect(height(t.part("lash_img_left").vertices)).toBeLessThan(3);
});

const bounds = (v: Float32Array) => {
  const xs = v.filter((_, i) => i % 2 === 0), ys = v.filter((_, i) => i % 2 === 1);
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};

test("a smile grows with the smiling and never gets as wide as it was drawn", () => {
  const smile = (form: number) => { const t = at({ ParamMouthForm: form }); return t.shown().includes("mouth_smile") ? bounds(t.part("mouth_smile").vertices) : null; };
  expect(smile(0.1)).toBeNull();
  let before = smile(0.25)!;
  expect(before.w).toBeLessThan(36 * 0.6);
  for (const form of [0.4, 0.6, 0.8, 1]) {
    const now = smile(form)!;
    expect(now.w).toBeGreaterThan(before.w);
    expect(now.h).toBeGreaterThan(before.h);
    before = now;
  }
  expect(before.w).toBeLessThan(36 * 0.85);
});

test("a frown bends the ends of the closed mouth down and leaves the nose alone", () => {
  const t = at({ ParamMouthFrown: 1 });
  expect(t.moved("mouth_nose", 192, 193)[1]).toBeGreaterThan(t.moved("mouth_nose", 200, 193)[1] + 1);
  expect(Math.abs(t.moved("mouth_nose", 192, 172)[1])).toBeLessThan(0.3);
});

test("wide eyes are taller with a smaller iris", () => {
  const t = at({ ParamEyeROpen: 1.5 });
  expect(height(t.part("eye_white_img_left").vertices)).toBeGreaterThan(16 * 1.25);
  expect(bounds(t.part("iris_img_left").vertices).w).toBeLessThan(20);
  expect(height(t.part("eye_white_img_right").vertices)).toBeCloseTo(16, 1);
});

test("angry lids slant down toward the nose, and sad ones the other way", () => {
  // The top edge of the lash on image left: its inner end is on the right.
  const slant = (form: number) => { const t = at({ ParamBrowRForm: form }); return t.moved("lash_img_left", 191, 136)[1] - t.moved("lash_img_left", 153, 136)[1]; };
  expect(slant(-1)).toBeGreaterThan(3);
  expect(slant(1)).toBeLessThan(-1);
  expect(slant(0)).toBeCloseTo(0);
});

test("ears fold outward and down, perk up, and stay rooted in the hair", () => {
  // The character's own left ear is on image right.
  const down = at({ ParamEarL: -1 }), up = at({ ParamEarL: 1 });
  expect(down.moved("ear_img_right", 265, 40)[0]).toBeGreaterThan(5);
  expect(down.moved("ear_img_right", 265, 40)[1]).toBeGreaterThan(5);
  expect(up.moved("ear_img_right", 265, 40)[0]).toBeLessThan(-2);
  expect(Math.hypot(...down.moved("ear_img_right", 225, 85))).toBeLessThan(0.5);
  expect(down.moved("ear_img_left", 135, 40)).toEqual([0, 0]);
});

test("the gaze moves the irises, not the eye whites", () => {
  const t = at({ ParamEyeBallX: 1, ParamEyeBallY: 1 });
  expect(t.moved("iris_img_left", 172, 148)[0]).toBeCloseTo(34 * 0.22, 1);
  expect(t.moved("iris_img_left", 172, 148)[1]).toBeCloseTo(-34 * 0.12, 1);
  expect(t.moved("eye_white_img_left", 172, 148)).toEqual([0, 0].map(() => expect.closeTo(0, 2)));
});

test("brows rise, and their form tips the inner end", () => {
  expect(at({ ParamBrowRY: 1 }).moved("brow_img_left", 170, 124)[1]).toBeLessThan(-3);
  const t = at({ ParamBrowRForm: 1, ParamBrowLForm: 1 });
  expect(t.moved("brow_img_left", 189, 124)[1]).toBeLessThan(t.moved("brow_img_left", 155, 124)[1] - 1);
  expect(t.moved("brow_img_right", 211, 124)[1]).toBeLessThan(t.moved("brow_img_right", 245, 124)[1] - 1);
});

test.each([[0, 0, null], [0, 1, "smile"], [0.3, 1, "i"], [0.3, -1, "u"], [0.3, 0, "e"], [0.05, 0, null], [0.6, 0, "e"], [0.7, -1, "o"], [0.9, 0, "open"]])(
  "mouth %s open with form %s is %s", (open, form, want) => {
    expect(pickMouth(open, form)).toBe(want);
    expect(at({ ParamMouthOpenY: open, ParamMouthForm: form }).shown().filter((id) => /^mouth_[^n]/.test(id))).toEqual(want ? [`mouth_${want}`] : []);
  });

test("the mouth opens gradually out of its closed line, without jumping in size or place", () => {
  const box = (open: number, form = 0) => {
    const d = at({ ParamMouthOpenY: open, ParamMouthForm: form }).drawn.find((p) => p.opacity && /^mouth_[^n]/.test(p.id))!;
    const xs = d.vertices.filter((_, i) => i % 2 === 0), ys = d.vertices.filter((_, i) => i % 2 === 1);
    return { id: d.id, w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), top: Math.min(...ys), bottom: Math.max(...ys) };
  };
  const line = kit().rig.mouthLine!, first = box(0.11);
  expect(first.h).toBeLessThan(2);
  expect(first.top).toBeLessThanOrEqual(line);
  expect(first.bottom).toBeGreaterThanOrEqual(line);
  for (const form of [0, 1, -1])
    for (let open = 0.12, before = box(0.11, form); open <= 1; open += 0.01) {
      const now = box(open, form);
      // The same drawing only ever grows, and by a little at a time.
      if (now.id === before.id) expect(now.h, `${open}`).toBeGreaterThanOrEqual(before.h - 0.01);
      if (now.id === before.id) expect(now.h - before.h, `${open}`).toBeLessThan(1);
      before = now;
    }
  expect(box(1)).toMatchObject({ id: "mouth_open", w: expect.closeTo(36, 1), h: expect.closeTo(24, 1) });
});

test("a missing mouth falls back to the nearest drawing there is", () => {
  expect(at({ ParamMouthOpenY: 0.9 }, kit(["mouth_open"])).shown()).toContain("mouth_a");
});

test("no triangle flips over at any extreme pose", () => {
  const area = (v: ArrayLike<number>, [a, b, c]: number[]) =>
    (v[b * 2] - v[a * 2]) * (v[c * 2 + 1] - v[a * 2 + 1]) - (v[b * 2 + 1] - v[a * 2 + 1]) * (v[c * 2] - v[a * 2]);
  let flipped = 0;
  for (const x of [-30, 30]) for (const y of [-30, 30]) for (const z of [-30, 30]) for (const b of [-10, 10])
    at({ ParamAngleX: x, ParamAngleY: y, ParamAngleZ: z, ParamBodyAngleX: b, ParamBodyAngleZ: -b, ParamBreath: 1 }, model, { hair: [1, -1, 1], behind: 1, body: [b / 3, b / 3, -b / 3], arms: b / 7 })
      .drawn.forEach((d, i) => {
        const { triangles, vertices } = model.parts[i].mesh;
        for (let t = 0; t < triangles.length; t += 3) {
          const tri = triangles.slice(t, t + 3);
          if (area(vertices, tri) * area(d.vertices, tri) <= 0) flipped++;
        }
      });
  expect(flipped).toBe(0);
});

type Way = "left" | "right" | "up" | "down";
const WAYS: Record<Way, [number, number]> = { left: [-12, -2], right: [12, -2], up: [1, -9], down: [-1, 7] };
/** The kit with drawn turns: every head part goes 12 px sideways and 2 px up, or about straight up or down. */
const withDrawings = (sides: Way[] = ["left", "right"]): Model => {
  const model = kit();
  for (const p of model.parts)
    if (!["body", "behind_body"].includes(p.role))
      p.turned = Object.fromEntries(sides.map((side) =>
        [side, { offsets: p.mesh.vertices.map((_, i) => WAYS[side][i % 2]), ...(!p.state && { file: `parts/${p.id}-${side}.png` }) }]));
  return model;
};

test("a drawn turn is followed exactly, in proportion to the angle", () => {
  const model = withDrawings();
  for (const [angle, share] of [[-30, 1], [-15, 0.5]]) {
    const drawn = deform(model, { ...neutral(), ParamAngleX: angle });
    for (const [i, part] of model.parts.entries()) {
      const moves = part.turned ? [-12 * share, -2 * share] : [0, 0];
      // Below the chin the neck settles into the clothes instead.
      const exact = (k: number) => part.role !== "neck" || part.mesh.vertices[k - (k % 2) + 1] <= model.rig.head.cy + model.rig.head.ry;
      part.mesh.vertices.forEach((v, k) => { if (exact(k)) expect(drawn[i].vertices[k], part.id).toBeCloseTo(v + moves[k % 2], 2); });
    }
  }
});

test("the drawn side fades in around half way, and not on parts without a drawing", () => {
  const turn = (angle: number, id: string) => deform(withDrawings(), { ...neutral(), ParamAngleX: angle }).find((d) => d.id === id)!.turns;
  expect(turn(-30, "face_base")).toEqual([{ side: "left", amount: 1 }]);
  expect(turn(-15, "face_base")![0].amount).toBeCloseTo(0.5);
  expect(turn(-5, "face_base")).toBeUndefined();
  expect(turn(30, "face_base")).toEqual([{ side: "right", amount: 1 }]);
  expect(turn(-30, "mouth_a")).toBeUndefined();
  expect(turn(-30, "torso")).toBeUndefined();
});

test("with only one side drawn, the head turns the calculated way both times, so it never jumps", () => {
  for (const ParamAngleX of [25, -25]) {
    const pose = { ...neutral(), ParamAngleX, ParamAngleY: 10 };
    expect(deform(withDrawings(["left"]), pose)).toEqual(deform(kit(), pose));
  }
});

test("drawn looks up and down are followed too, and add to a turn", () => {
  const all = withDrawings(["left", "right", "up", "down"]), face = all.parts.findIndex((p) => p.id === "face_base"), rest = all.parts[face].mesh.vertices;
  const go = (ParamAngleX: number, ParamAngleY: number) => deform(all, { ...neutral(), ParamAngleX, ParamAngleY })[face];
  const moves = (x: number, y: number) => { const v = go(x, y).vertices; return [v[0] - rest[0], v[1] - rest[1]].map((n) => Math.round(n * 100) / 100 + 0); };
  expect(moves(0, 30)).toEqual([1, -9]);
  expect(moves(0, -15)).toEqual([-0.5, 3.5]);
  expect(moves(30, 30)).toEqual([13, -11]);
  expect(go(0, 30).turns).toEqual([{ side: "up", amount: 1 }]);
  expect(go(-30, -30).turns).toEqual([{ side: "left", amount: 0.5 }, { side: "down", amount: 0.5 }]); // never more than the whole picture
});

test("with only one of up and down drawn, nodding stays calculated", () => {
  const pose = { ...neutral(), ParamAngleY: 20 };
  expect(deform(withDrawings(["left", "right", "up"]), pose)).toEqual(deform(withDrawings(), pose));
});

test("a drawn turn still nods and tilts", () => {
  const model = withDrawings(), face = model.parts.findIndex((p) => p.id === "face_base");
  const average = (pose: object, axis: 0 | 1) => {
    const v = deform(model, { ...neutral(), ...pose })[face].vertices.filter((_, i) => i % 2 === axis);
    return v.reduce((a, b) => a + b) / v.length;
  };
  expect(average({ ParamAngleX: -30, ParamAngleY: 30 }, 1)).toBeLessThan(average({ ParamAngleX: -30 }, 1) - 3);
  expect(average({ ParamAngleX: -30, ParamAngleZ: 30 }, 0)).toBeGreaterThan(average({ ParamAngleX: -30 }, 0) + 10);
});

test("with drawings, a nod moves everything on the head as one, without stretching it", () => {
  const model = withDrawings();
  for (const ParamAngleY of [30, -30]) {
    const drawn = deform(model, { ...neutral(), ParamAngleY });
    // Parts with a vertex in the same place must move it to the same place.
    const at = new Map<string, number[]>();
    for (const [i, part] of model.parts.entries()) {
      if (!part.turned || part.role === "neck") continue;
      const rest = part.mesh.vertices, now = drawn[i].vertices;
      for (let k = 0; k < rest.length; k += 2) {
        const key = `${rest[k].toFixed(2)},${rest[k + 1].toFixed(2)}`, seen = at.get(key);
        if (seen) expect(Math.hypot(seen[0] - now[k], seen[1] - now[k + 1]), part.id).toBeLessThan(0.01);
        else at.set(key, [now[k], now[k + 1]]);
      }
      const t = part.mesh.triangles;
      for (let k = 0; k < t.length; k += 3) {
        const [a, c] = [t[k], t[k + 2]];
        if (rest[a * 2] === rest[c * 2]) expect((now[c * 2 + 1] - now[a * 2 + 1]) / (rest[c * 2 + 1] - rest[a * 2 + 1]), part.id).toBeLessThan(1.05);
      }
    }
  }
});

test("a character can have its own limit on how far its eyes travel, so a pupil never hides", () => {
  const look = { ParamEyeBallX: 1, ParamEyeBallY: 1 }, far = at(look).moved("iris_img_left", 0, 0);
  const near = at(look, { ...model, rig: { ...model.rig, glance: [0.7, 0.5] } }).moved("iris_img_left", 0, 0);
  expect(near[0]).toBeCloseTo(far[0] * 0.7, 3);
  expect(near[1]).toBeCloseTo(far[1] * 0.5, 3);
});

test("a part that does not show is only worked out when someone asks for its shape", () => {
  const model = kit(), read = new Set<string>();
  const parts = model.parts.map((p) => ({ ...p, mesh: { ...p.mesh, get vertices() { read.add(p.id); return p.mesh.vertices; } } }));
  const turned = { ...neutral(), ParamAngleX: 20 }, drawn = deform({ ...model, parts }, turned), mouth = drawn.find((d) => d.id === "mouth_open")!;
  expect(mouth.opacity).toBe(0);
  expect(read).toContain("mouth_nose");
  expect(read).not.toContain("mouth_open");
  expect(mouth.vertices[0]).not.toBeCloseTo(model.parts.find((p) => p.id === "mouth_open")!.mesh.vertices[0], 1);
  expect(read).toContain("mouth_open");
});
