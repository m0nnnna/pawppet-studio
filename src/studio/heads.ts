import type { Charm, Model, Part } from "../model/format.ts";
import { deform } from "../model/deform.ts";
import { neutral } from "../model/params.ts";

/** A turned head has to go along at least this far, as a share of its width. Less looks like a face that slides around on it. */
const ALONG = 0.055;
const SIDES = ["left", "right"] as const;
type Side = (typeof SIDES)[number];
/** `eyes` and `head` are how far this turn tips them over, in degrees, clockwise. `along` is how far the hair goes sideways, as a share of the head's width. */
export type Turn = { eyes: number; head: number; along: number };

const isHead = (p: Part) => p.turned?.left && p.turned.right && p.role !== "neck";
const isTop = (p: Part) => ["back_hair", "front_hair", "ear"].includes(p.role);
/** The layers inside an ear lean by themselves, and the far side of the hair goes the other way. Neither says how the head tips. */
const LEANS = /^ear_.*_(more|tuft|flap)$|^hair_rear$|^rear_volume$/;
const degrees = 180 / Math.PI;

function measure({ parts, rig }: Model, side: Side): Turn | null {
  const top = parts.filter((p) => isHead(p) && isTop(p) && !LEANS.test(p.id)), eye = (which: string) => parts.find((p) => isHead(p) && p.role === "eye_white" && p.side === which), eyes = [eye("img_left"), eye("img_right")];
  if (!top.length || !eyes[0] || !eyes[1]) return null;
  const middle = (all: Part[], turned: boolean) => {
    let x = 0, y = 0, n = 0;
    for (const p of all) for (let i = 0; i < p.mesh.vertices.length; i += 2, n++) { const by = turned ? p.turned![side]!.offsets : null; x += p.mesh.vertices[i] + (by?.[i] ?? 0); y += p.mesh.vertices[i + 1] + (by?.[i + 1] ?? 0); }
    return [x / n, y / n];
  };
  const [ax, ay] = middle(top, false), [bx, by] = middle(top, true); let sin = 0, cos = 0;
  for (const p of top) for (let i = 0; i < p.mesh.vertices.length; i += 2) {
    const o = p.turned![side]!.offsets, x = p.mesh.vertices[i] - ax, y = p.mesh.vertices[i + 1] - ay, u = p.mesh.vertices[i] + o[i] - bx, v = p.mesh.vertices[i + 1] + o[i + 1] - by;
    sin += x * v - y * u; cos += x * u + y * v;
  }
  const slant = (turned: boolean) => { const [l, r] = eyes.map((e) => middle([e!], turned)); return Math.atan2(r[1] - l[1], r[0] - l[0]) * degrees; };
  return { eyes: slant(true) - slant(false), head: Math.atan2(sin, cos) * degrees, along: (bx - ax) / (rig.head.rx * 2) };
}

/** How level the drawn turns to both sides are, or null for a head without them. Left and right are as you see them. */
export function headTurns(model: Model): Record<Side, Turn> | null {
  const left = measure(model, "left"), right = measure(model, "right");
  return left && right && { left, right };
}

/** Take the lean out of the turns to both sides, and let the whole head go equally far to each. The drawings stay as they are, only their places change. */
export function levelTurns(model: Model): Model {
  if (!headTurns(model)) return model;
  const { head: { cx, cy, rx, ry }, neckPivot: [, collar] } = model.rig;
  const change = (m: Model, side: Side, how: (p: Part, x: number, y: number, x0: number, y0: number) => [number, number]): Model => ({ ...m, parts: m.parts.map((p) => {
    const was = p.turned?.[side]; if (!was || !p.turned!.left || !p.turned!.right) return p;
    const v = p.mesh.vertices, offsets: number[] = [];
    for (let i = 0; i < v.length; i += 2) { const [x, y] = how(p, v[i] + was.offsets[i], v[i + 1] + was.offsets[i + 1], v[i], v[i + 1]); offsets.push(Math.round((x - v[i]) * 100) / 100, Math.round((y - v[i + 1]) * 100) / 100); }
    return { ...p, turned: { ...p.turned, [side]: { ...was, offsets } } };
  }) });
  let next = model;
  for (const side of SIDES) {
    const { eyes, head, along } = measure(next, side)!, a = -head / degrees, slope = Math.tan((head - eyes) / degrees), mx = cx + along * rx * 2;
    next = change(next, side, (p, x, y) => {
      if (p.role === "neck") return [x, y];
      const dx = x - mx, dy = y - cy, tx = mx + dx * Math.cos(a) - dy * Math.sin(a), ty = cy + dx * Math.sin(a) + dy * Math.cos(a);
      // The face can lean more than the head around it.
      return [tx, isTop(p) ? ty : ty + slope * (tx - mx)];
    });
  }
  const now = headTurns(next)!, goal = Math.max(ALONG, Math.abs(now.left.along), Math.abs(now.right.along));
  for (const side of SIDES) {
    const by = ((side === "left" ? -goal : goal) - now[side].along) * rx * 2;
    next = change(next, side, (p, x, y, _, y0) => { const t = Math.min(1, Math.max(0, (y0 - collar) / (ry * 0.3))); return [x + by * (p.role === "neck" ? 1 - t * t * (3 - 2 * t) : 1), y]; });
  }
  return next;
}

const LOOKS = ["left", "right", "up", "down"] as const;
type Look = (typeof LOOKS)[number];
/** Whether a part has paint at a point. Without pictures everything counts. */
export type Painted = (part: Part, x: number, y: number) => boolean;
/** How far the head turns to a side, and up or down, when it goes as far as it can. */
const TURNS = [25, 17].map((d) => d / degrees);
/**
 * How far in front of the neck each layer is, in half widths of the head, and how steeply it falls away toward the sides. The back of the hair is behind it, so it
 * goes the other way. Fringe, skin and eyes are equally far in front, or the face would slide around under the hair. Steeper than this stretches the near cheek over 10%.
 */
const LAYERS = { back: [-0.28, 0], hair: [0.65, 0.4], face: [0.65, 0.4], eyes: [0.65, 0.4], mouth: [0.69, 0.4] } as const;
type Layer = keyof typeof LAYERS;
/**
 * Up and down the head tips on top of the neck, so the middle of the face goes furthest, and chin and crown stay near their places. A chin that goes up as far as the
 * eyes leaves a long bare neck. These are the same two numbers for that, and they are the same for all that is in front, or the face would slide.
 */
const TIPS = { back: [-0.15, 0], front: [0.4, 0.28] } as const;
/**
 * The same for a head with `rig.depth.head`, which tips further. How far things go up or down in a full tip, in half widths of the head: most at the eyes, and less below and above
 * them, by `below` and `above` for every half width further. What opens up, below the eyes when it looks up and above them when it looks down, may only open a little, or it stretches.
 * What closes may close more, and that is what shows. Looking up starts from the `chin`, which has to stay near the collar. `across`: less at the sides, so the line of the eyes curves.
 */
const DEEP = { eyes: -0.2, round: 0.3, up: { chin: 0.09, below: 0.088, above: 0.18 }, down: { most: 0.23, below: 0.12, above: 0.075 }, across: 0.075, back: 0.08 } as const;
/** How gently it falls away around the middle, to a side and up or down. */
const ROUND = [0.4, 0.6];
const layerOf = (p: Part): Layer =>
  p.role === "back_hair" ? "back" : p.role === "front_hair" || p.role === "ear" ? "hair" : p.role === "face" || p.role === "shade" || p.role === "plain" ? "face" : p.role === "mouth" || p.role === "mouth_state" ? "mouth" : "eyes";
const shape = (layer: Layer, axis: number) => (axis ? TIPS[layer === "back" ? "back" : "front"] : LAYERS[layer]);
/** How far in front of what it turns on a point is. */
const front = (layer: Layer, t: number, axis: number) => shape(layer, axis)[0] - shape(layer, axis)[1] * (Math.hypot(t, ROUND[axis]) - ROUND[axis]);
const slope = (layer: Layer, t: number, axis: number) => (-shape(layer, axis)[1] * t) / Math.hypot(t, ROUND[axis]);
/**
 * A face that is drawn looking aside has its features on one side of the head, from this share of half its width on. When it turns back, toward you, the far cheek opens up
 * and the nose comes to the middle. So there the layers in front are round about the middle of the head, not of the features: they fall away by this much, and the nose is this far in front.
 */
const ASIDE = 0.2, BACK = { front: 0.65, falls: 0.8, nose: 0.81 };
/** Where the head sits around its features: their middle, how they lean, and `on`, which gives a point in half widths of the head along and across that lean. */
function features(model: Model) {
  const seen = model.parts.filter((p) => LOOKS.every((l) => p.turned?.[l]) && !p.state && !p.look), middle = ({ box }: Part) => [box.x + box.w / 2, box.y + box.h / 2];
  const eyes = ["img_left", "img_right"].map((side) => seen.find((p) => p.role === "eye_white" && p.side === side)), mouth = seen.find((p) => p.role === "mouth");
  if (!eyes[0] || !eyes[1] || !mouth) return null;
  // Someone who looks down at a desk holds the head at a slant, so it turns along the line of the eyes.
  const [l, r, m] = [eyes[0], eyes[1], mouth].map(middle), slant = Math.atan2(r[1] - l[1], r[0] - l[0]), c = Math.cos(slant), s = Math.sin(slant), { head } = model.rig, { rx } = head;
  const cx = (l[0] + r[0] + m[0]) / 3, cy = (l[1] + r[1] + m[1]) / 3, on = (x: number, y: number) => { const dx = (x - cx) / rx, dy = (y - cy) / rx; return [dx * c + dy * s, dy * c - dx * s]; };
  return { l, r, m, slant, c, s, on, aside: on(head.cx, head.cy)[0] };
}
/** The side a face is drawn looking to, or null for one that looks at you. */
export function drawnAside(model: Model): Side | null { const aside = features(model)?.aside ?? 0; return Math.abs(aside) < ASIDE ? null : aside > 0 ? "left" : "right"; }

/**
 * Let the head turn as one solid thing on a still neck. Each point has a depth, and goes where turning a round head takes it: the side that turns away gets
 * narrower, the chin swings along, and the back of the hair goes the other way. Eyes, ears and mouths turn as flat things on that head, so they never bend.
 * Only the drawing from the front is shown: two turned drawings on top of each other show double on a diagonal.
 */
export function roundTurns(model: Model): Model {
  const all = model.parts.filter((p) => LOOKS.every((l) => p.turned?.[l])), middle = ({ box }: Part) => [box.x + box.w / 2, box.y + box.h / 2], face = features(model);
  if (!face || !all.some(isTop)) return model;
  const { l, r, m, slant, c, s, on, aside } = face, { head: { rx, ry }, mouthLine: line, mouthMiddle } = model.rig, drawn = drawnAside(model), back = drawn && (drawn === "left" ? "right" : "left");
  const deeper = model.rig.depth?.head ?? 0, chin = on(model.rig.head.cx, model.rig.head.cy + ry)[1];
  /** How far in front a layer is, and how steep, when the face turns back toward you. */
  const deep = (layer: Layer, t: number) => { const far = Math.hypot(t - aside, ROUND[0]); return [(layer === "mouth" ? BACK.nose : BACK.front) - BACK.falls * (far - ROUND[0]), (-BACK.falls * (t - aside)) / far]; };
  /** A mouth is drawn level, also on a face that leans. As the face comes round, it gets in line with the eyes. A nose in the same picture stays. */
  const inLine = (p: Part, x: number, y: number) => {
    if (line === undefined) return 0;
    const nose = p.role === "mouth", dx = x - (mouthMiddle?.[nose ? 0 : 1] ?? middle(p)[0]), k = nose ? Math.min(1, Math.max(0, (0.085 - (line - y) / ry) / 0.075)) : 1, most = 0.14 * rx;
    return (nose ? Math.min(most, Math.max(-most, dx)) : dx) * Math.tan(slant) * k * k * (3 - 2 * k);
  };
  const parts = model.parts.map((p) => {
    if (!all.includes(p)) return p;
    const v = p.mesh.vertices, layer = layerOf(p), flat = layer === "mouth" ? m : layer === "eyes" ? (p.side === "img_left" ? l : p.side === "img_right" ? r : null) : p.role === "ear" ? middle(p) : null, held = flat && on(flat[0], flat[1]);
    return { ...p, turned: Object.fromEntries(LOOKS.map((look) => {
      const axis = look === "left" || look === "right" ? 0 : 1, sin = Math.sin(TURNS[axis]) * (look === "left" || look === "up" ? -1 : 1), less = axis ? 0 : Math.cos(TURNS[0]) - 1, offsets = v.map(() => 0);
      if (p.role !== "neck") for (let i = 0; i < v.length; i += 2) {
        const at = on(v[i], v[i + 1]), from = held ?? at;
        const [depth, steep] = look === back && layer !== "back" ? deep(layer, from[axis]) : [front(layer, from[axis], axis), slope(layer, from[axis], axis)];
        if (axis && deeper) {
          const [t, u] = from, a = Math.hypot(t, ROUND[1]), far = (v: number) => Math.hypot(v - DEEP.eyes, DEEP.round) - DEEP.round, falls = DEEP[look as "up" | "down"][u < DEEP.eyes ? "above" : "below"];
          const most = look === "up" ? DEEP.up.chin + DEEP.up.below * far(chin) : DEEP.down.most, steepness = (falls * (u - DEEP.eyes)) / Math.hypot(u - DEEP.eyes, DEEP.round);
          const goes = layer === "back" ? -DEEP.back : most - falls * far(u) - DEEP.across * (a - ROUND[1]) - steepness * (at[1] - u) * (p.role === "ear" ? 0.3 : 1) - ((DEEP.across * t) / a) * (at[0] - t);
          const down = rx * (deeper * (look === "up" ? -1 : 1) * goes + (1 - deeper) * sin * (depth + steep * (at[1] - u)));
          offsets[i] = Math.round(-s * down * 100) / 100 + 0; offsets[i + 1] = Math.round(c * down * 100) / 100 + 0;
          continue;
        }
        const by = rx * (from[axis] * less + sin * depth + (at[axis] - from[axis]) * (less + sin * steep));
        offsets[i] = Math.round(by * (axis ? -s : c) * 100) / 100 + 0; offsets[i + 1] = Math.round(by * (axis ? c : s) * 100) / 100 + 0;
        if (look === back && layer === "mouth") offsets[i + 1] = Math.round((offsets[i + 1] + inLine(p, v[i], v[i + 1])) * 100) / 100;
      }
      return [look, { offsets }];
    })) };
  });
  return { ...model, parts };
}

const ON_HEAD = new Set<Part["role"]>(["face", "eye_white", "iris", "shine", "shade", "lash", "brow", "mouth", "eye_state", "mouth_state", "front_hair", "back_hair", "ear"]);
type Spot = [number, number];

/** Set the head somewhere else on the body, with all that is on it, such as lower on a neck that is too long. Neck, body and desk stay. Give it in canvas pixels. */
export function lower(model: Model, [dx, dy]: Spot): Model {
  const { rig, props } = model, to = ([x, y]: Spot): Spot => [x + dx, y + dy], shift = (v: number[]) => v.map((n, i) => n + (i % 2 ? dy : dx));
  const worn = new Set((props ?? []).filter((p) => p.follows === "head").map((p) => p.id)), ids = new Set<string>();
  const onHead = (p: Part) => (p.prop !== undefined ? worn.has(p.prop) : p.vapour !== undefined || p.pops === true || ON_HEAD.has(p.role) || (p.turned !== undefined && p.role !== "neck"));
  for (const p of model.parts) if (onHead(p)) ids.add(p.id);
  // A hand that rests at the head follows it from its elbow, which stays on the desk.
  const resting = rig.holds?.filter((h) => h.when === "head") ?? [];
  const follow = (id: string, mesh: Part["mesh"], bent?: Spot): Part["mesh"] => {
    const hold = resting.find((h) => h.arm === id); if (!hold) return mesh;
    const [ex, ey] = bent ?? hold.elbow, ux = hold.wrist[0] - ex, uy = hold.wrist[1] - ey, v = mesh.vertices, vertices: number[] = [];
    for (let i = 0; i < v.length; i += 2) { const share = Math.min(1, Math.max(0, ((v[i] - ex) * ux + (v[i + 1] - ey) * uy) / (ux * ux + uy * uy))); vertices.push(v[i] + dx * share, v[i + 1] + dy * share); }
    return { ...mesh, vertices };
  };
  const charms = (all: Charm[]) => all.map((c) => (c.parts.every((id) => ids.has(id)) ? { ...c, from: to(c.from), to: to(c.to) } : c));
  const { head, mouthLine, alive, vape, holds } = rig;
  return {
    ...model,
    parts: model.parts.map((p) => (!ids.has(p.id) ? { ...p, mesh: follow(p.id, p.mesh) } : {
      ...p, box: { ...p.box, x: p.box.x + dx, y: p.box.y + dy }, mesh: { ...p.mesh, vertices: shift(p.mesh.vertices) }, ...(p.lock && { lock: { ...p.lock, root: to(p.lock.root), tip: to(p.lock.tip) } }),
    })),
    rig: {
      ...rig, head: { ...head, cx: head.cx + dx, cy: head.cy + dy }, ...(mouthLine !== undefined && { mouthLine: mouthLine + dy }),
      ...(rig.mouthMiddle && { mouthMiddle: [rig.mouthMiddle[0] + dx, rig.mouthMiddle[1] + dx] as Spot }), ...(rig.laughs !== undefined && { laughs: rig.laughs + dx }),
      ...(rig.mouthSizes && { mouthSizes: Object.fromEntries(Object.entries(rig.mouthSizes).map(([state, [x, w, h]]) => [state, [x + dx, w, h] as [number, number, number]])) }),
      ...(alive?.charms && { alive: { ...alive, charms: charms(alive.charms) } }), ...(vape && { vape: { ...vape, mouth: to(vape.mouth) } }),
      ...(holds && { holds: holds.map((h) => (resting.includes(h) ? { ...h, wrist: to(h.wrist) } : h)) }),
    },
    ...(props && { props: props.map((p) => (worn.has(p.id) && p.hat ? { ...p, hat: { ...p.hat, edge: p.hat.edge.map(to), inside: to(p.hat.inside) } } : p)) }),
    ...(model.outfits && { outfits: model.outfits.map((o) => ({
      ...o, ...(o.charms && { charms: charms(o.charms) }),
      parts: Object.fromEntries(Object.entries(o.parts).map(([id, c]) => {
        if (!ids.has(id)) return [id, c.mesh ? { ...c, mesh: follow(id, c.mesh, c.elbow) } : c];
        return [id, { ...c, ...(c.box && { box: { ...c.box, x: c.box.x + dx, y: c.box.y + dy } }), ...(c.mesh && { mesh: { ...c.mesh, vertices: shift(c.mesh.vertices) } }) }];
      })),
    })) }),
  };
}

/** How much neck is bare below the chin when it looks straight ahead, in half widths of the head. Null when nobody said where the shoulders begin. */
export const bareNeck = ({ rig: { shoulders, head: { cy, rx, ry } } }: Model): number | null => (shoulders === undefined ? null : (shoulders - cy - ry) / rx);

/** How far the chin goes up when the head looks up, in half widths of the head. That much longer the neck gets. Null for a head without turns. */
export function lift(model: Model): number | null {
  const face = model.parts.find((p) => p.role === "face" && !p.prop && p.turned?.up); if (!face) return null;
  const v = face.mesh.vertices, by = face.turned!.up!.offsets, { cx, cy, rx, ry } = model.rig.head; let best = Infinity, up = 0;
  for (let i = 0; i < v.length; i += 2) { const far = Math.hypot(v[i] - cx, v[i + 1] - cy - ry); if (far < best) { best = far; up = -by[i + 1]; } }
  return up / rx;
}

/**
 * How much narrower the ear and eye on the far side get than those on the near side, in a full turn. At 0 the head does not turn: its face only slides around.
 * Null for a head without turns.
 */
export function depth(model: Model): number | null {
  const all: number[] = [], wide = (p: Part, side?: Side) => { let least = Infinity, most = -Infinity; for (let i = 0; i < p.mesh.vertices.length; i += 2) { const x = p.mesh.vertices[i] + (side ? p.turned![side]!.offsets[i] : 0); least = Math.min(least, x); most = Math.max(most, x); } return most - least; };
  for (const role of ["ear", "eye_white"]) {
    const [l, r] = ["img_left", "img_right"].map((which) => model.parts.find((p) => p.role === role && p.side === which && isHead(p) && !p.look)); if (!l || !r) continue;
    if (role === "ear" && model.parts.some((p) => p.id === `${l.id}_flap`)) continue; // the layers of such an ear are stiff, and slide over each other instead
    const share = (p: Part, side: Side) => wide(p, side) / wide(p);
    all.push(1 - share(l, "left") / share(r, "left"), 1 - share(r, "right") / share(l, "right"));
  }
  return all.length ? all.reduce((a, b) => a + b, 0) / all.length : null;
}

/** How much further the nose goes than the far cheek when a face that is drawn looking aside turns back toward you, in half widths of the head. At 0 it only slides along. Null for a face that looks at you. */
export function comesRound(model: Model): number | null {
  const drawn = drawnAside(model), face = model.parts.find((p) => p.role === "face" && isHead(p) && !p.look), mouth = model.parts.find((p) => p.role === "mouth" && isHead(p) && !p.look); if (!drawn || !face || !mouth) return null;
  const { cx, cy, rx } = model.rig.head, way = drawn === "left" ? 1 : -1, goes = (p: Part, x: number, y: number) => { let best = Infinity, by = 0; for (let i = 0; i < p.mesh.vertices.length; i += 2) { const far = Math.hypot(p.mesh.vertices[i] - x, p.mesh.vertices[i + 1] - y); if (far < best) { best = far; by = p.turned![way > 0 ? "right" : "left"]!.offsets[i]; } } return by * way; };
  return (goes(mouth, mouth.box.x + mouth.box.w / 2, mouth.box.y + mouth.box.h / 2) - goes(face, cx - way * 0.9 * rx, cy)) / rx;
}

/** Send the head round once, as when setting up Face ID. `stretch` is the worst of any painted bit of hair or face, `opens` is that while a face that is drawn looking aside turns back toward you, `folds` counts bits turned inside out, `neck` is how far any of the neck moves, and `reach` how far the nose goes, in pixels. */
export function roundTrip(model: Model, painted: Painted = () => true): { stretch: number; opens: number; where: string; folds: number; neck: number; reach: Record<Look, number> } {
  const at = (x: number, y: number) => new Map(deform(model, { ...neutral(), ParamAngleX: x, ParamAngleY: y }).map((d) => [d.id, d.vertices]));
  const rest = at(0, 0), parts = model.parts.filter((p) => isHead(p) && !p.state && !p.look), necks = model.parts.filter((p) => p.role === "neck"); let stretch = 0, opens = 0, where = "", folds = 0, neck = 0; const drawn = drawnAside(model);
  for (let step = 0; step < 24; step++) {
    const angle = (step / 24) * 2 * Math.PI, back = drawn !== null && Math.cos(angle) * (drawn === "left" ? 1 : -1) > 1e-6, now = at(30 * Math.cos(angle), 30 * Math.sin(angle));
    for (const p of necks) { const v = rest.get(p.id)!, w = now.get(p.id)!; for (let i = 0; i < v.length; i++) neck = Math.max(neck, Math.abs(w[i] - v[i])); }
    for (const p of parts) {
      const v = rest.get(p.id)!, w = now.get(p.id)!, t = p.mesh.triangles, m = p.mesh.vertices;
      for (let i = 0; i < t.length; i += 3) {
        const [a, b, c] = [t[i] * 2, t[i + 1] * 2, t[i + 2] * 2];
        if (![a, b, c].every((k) => painted(p, m[k], m[k + 1]))) continue;
        const [e, f, g, h] = [v[b] - v[a], v[b + 1] - v[a + 1], v[c] - v[a], v[c + 1] - v[a + 1]], [q, r, s, u] = [w[b] - w[a], w[b + 1] - w[a + 1], w[c] - w[a], w[c + 1] - w[a + 1]], d = e * h - f * g;
        if (Math.abs(d) < 1e-6) continue;
        const k = [(q * h - s * f) / d, (s * e - q * g) / d, (r * h - u * f) / d, (u * e - r * g) / d], det = k[0] * k[3] - k[1] * k[2], sum = k.reduce((n, x) => n + x * x, 0);
        const most = Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * det * det))) / 2);
        if (det <= 0) folds++;
        if (back) opens = Math.max(opens, most - 1);
        else if (most - 1 > stretch) { stretch = most - 1; where = p.id; }
      }
    }
  }
  const nose = model.parts.find((p) => p.role === "mouth" && !p.look) ?? parts[0], mid = (v: ArrayLike<number>, axis: number) => { let s = 0; for (let i = axis; i < v.length; i += 2) s += v[i]; return s / (v.length / 2); };
  const far = (x: number, y: number, axis: number) => Math.abs(mid(at(x, y).get(nose.id)!, axis) - mid(rest.get(nose.id)!, axis));
  return { stretch, opens, where, folds, neck, reach: { left: far(-30, 0, 0), right: far(30, 0, 0), up: far(0, 30, 1), down: far(0, -30, 1) } };
}
