import type { Box, Model, Part, Turned } from "./format.ts";
import { gridMesh } from "./mesh.ts";

type Point = [number, number];
/** In canvas pixels and degrees, around the middle of the prop as it was drawn. */
export type Place = { x: number; y: number; size: number; angle: number };
export const DRAWN: Place = { x: 0, y: 0, size: 1, angle: 0 };
/** Hair above `edge`, the lower edge of the hat from left to right, is tucked in toward the point `inside`. */
export type Hat = { edge: Point[]; inside: Point };
export const FOLLOWS = ["head", "body", "scene"] as const;
/** Something the character wears or has with it. The parts that name it in `prop` are its drawings. */
export type Prop = {
  id: string; label: string; on: boolean;
  /** What it moves along with. On the scene it stays put. */
  follows: (typeof FOLLOWS)[number];
  /** Parts that are not shown while it is on, such as ears under a cap. */
  hides?: string[];
  hat?: Hat;
  place?: Place;
  /** A picture that somebody added, and may remove. */
  own?: true;
};
export type PropChange = Partial<Pick<Prop, "on" | "label" | "follows" | "place">>;

const MOST = 20, FAR = 16384;
const isObject = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (...v: unknown[]) => v.every((n) => typeof n === "number" && Number.isFinite(n));
const point = (v: unknown): v is Point => Array.isArray(v) && v.length === 2 && finite(...v);
const placeOk = (p: unknown) => isObject(p) && finite(p.x, p.y, p.size, p.angle) && Math.abs(p.x) <= FAR && Math.abs(p.y) <= FAR && p.size >= 0.05 && p.size <= 20 && Math.abs(p.angle) <= 180;
const hatOk = (h: unknown) => isObject(h) && point(h.inside) && Array.isArray(h.edge) && h.edge.length > 1 && h.edge.every(point) && h.edge.every((p: Point, i: number) => !i || p[0] > h.edge[i - 1][0]);

/** Throws with a plain reason when a list of props cannot be used with these parts. */
export function checkProps(props: unknown, parts: { id: string; prop?: unknown }[]): void {
  if (props !== undefined && (!Array.isArray(props) || props.length > MOST)) throw new Error("The model's props are broken");
  const known = new Set<string>(), ids = new Set(parts.map((p) => p.id));
  for (const p of (props ?? []) as unknown[]) {
    if (!isObject(p) || typeof p.id !== "string" || !/^[\w-]{1,40}$/.test(p.id) || known.has(p.id)) throw new Error("The model has props without a name of their own");
    known.add(p.id);
    if (typeof p.label !== "string" || !/^\S.{0,29}$/.test(p.label) || typeof p.on !== "boolean" || !FOLLOWS.includes(p.follows) || (p.place !== undefined && !placeOk(p.place))
      || (p.hides !== undefined && !(Array.isArray(p.hides) && p.hides.every((id: unknown) => ids.has(id as string)))) || (p.hat !== undefined && !hatOk(p.hat)) || (p.own !== undefined && p.own !== true))
      throw new Error(`The prop "${p.id}" is broken`);
  }
  for (const p of parts) if (p.prop !== undefined && !known.has(p.prop as string)) throw new Error(`Part "${p.id}" belongs to a prop that does not exist`);
}

function find(model: Model, id: string): Prop {
  const prop = model.props?.find((p) => p.id === id);
  if (!prop) throw new Error(`This character has no prop "${id}"`);
  return prop;
}

/** Switch a prop on or off, or put it somewhere else. Only one hat fits on a head. */
export function changeProp(model: Model, id: string, { on, label, follows, place }: PropChange): Model {
  const old = find(model, id), given = Object.fromEntries(Object.entries({ on, label, follows, place }).filter(([, v]) => v !== undefined));
  const next = { ...old, ...given } as Prop;
  const props = model.props!.map((p) => (p === old ? next : next.hat && next.on && p.hat && p.on ? { ...p, on: false } : p));
  checkProps(props, model.parts);
  return { ...model, props };
}

/** A picture of this many pixels as a new prop, on top of everything and in the middle of the head. */
export function addPicture(model: Model, name: string, width: number, height: number, start = "own"): { model: Model; prop: Prop; file: string } {
  const props = model.props ?? [], { cx, cy, rx, ry } = model.rig.head;
  if (props.length >= MOST) throw new Error(`A character can have up to ${MOST} props. Remove one first.`);
  let n = 1;
  while (props.some((p) => p.id === `${start}_${n}`) || model.parts.some((p) => p.id === `${start}_${n}`)) n++;
  const id = `${start}_${n}`, file = `parts/${id}.png`, scale = Math.min((1.5 * rx) / width, (1.5 * ry) / height), w = Math.max(1, width * scale), h = Math.max(1, height * scale);
  const box: Box = { x: cx - w / 2, y: cy - h / 2, w, h };
  const prop: Prop = { id, label: name.replace(/\.\w{1,5}\s*$/, "").replace(/[\s_]+/g, " ").trim().slice(0, 30).trim() || "Picture", on: true, follows: "head", own: true };
  const part: Part = { id, file, role: "plain", box, depth: 0.18, mesh: gridMesh(box, Math.max(w, h) / 6), prop: id };
  return { model: { ...model, parts: [...model.parts, part], props: [...props, prop] }, prop, file };
}

/** Gives the pictures that are no longer needed as well. */
export function removeProp(model: Model, id: string): { model: Model; files: string[] } {
  const prop = find(model, id), mine = model.parts.filter((p) => p.prop === id);
  if (!prop.own) throw new Error(`"${prop.label}" belongs to the character. You can switch it off.`);
  return { model: { ...model, parts: model.parts.filter((p) => p.prop !== id), props: model.props!.filter((p) => p !== prop) }, files: mine.map((p) => p.file) };
}

/**
 * The character made again, or its newer file, with the props the old one had: what both have keeps its place and switch, and the rest moves over.
 * `all` false: only pictures that somebody added. `files` are the pictures that have to come along.
 */
export function keepProps(next: Model, old: Model, all = true): { model: Model; files: string[] } {
  if (!old.props?.length) return { model: next, files: [] };
  const props = (next.props ?? []).map((p) => {
    const before = old.props!.find((o) => o.id === p.id);
    return before ? { ...p, on: before.on, ...(before.place && { place: before.place }) } : p;
  });
  const taken = new Set([...props.map((p) => p.id), ...next.parts.map((p) => p.id)]);
  const moved = old.props.filter((p) => (all || p.own) && !taken.has(p.id)).slice(0, MOST - props.length);
  const parts = old.parts.filter((p) => moved.some((m) => m.id === p.prop) && !taken.has(p.id)), ids = new Set([...next.parts, ...parts].map((p) => p.id));
  if (!props.length && !moved.length) return { model: next, files: [] };
  return {
    model: { ...next, parts: [...next.parts, ...parts], props: [...props, ...moved.map((p) => ({ ...p, ...(p.hides && { hides: p.hides.filter((id) => ids.has(id)) }) }))] },
    files: parts.map((p) => p.file),
  };
}

/** Hats are round, so in a turn they get narrower by this much at most. */
const LEAST_HAT = 0.1;

type Offsets = { offsets: number[] };
export type Fit = { place: (x: number, y: number) => Point; turned: Map<string, Partial<Record<Turned, Offsets>>>; tuck: ((x: number, y: number) => Point) | null };
const fits = new WeakMap<Prop, Fit>();

/** Three numbers that give `values` best from 1, u and v, where `weights` say how much each counts. */
function plane(points: [number, number][], values: number[], weights: number[]): [number, number, number] {
  const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  points.forEach(([u, v], i) => {
    const row = [1, u, v, values[i]];
    for (let a = 0; a < 3; a++) for (let b = 0; b < 4; b++) m[a][b] += weights[i] * row[a] * row[b];
  });
  // With too few points around it, it only shifts.
  for (const a of [1, 2]) m[a][a] += 1e-6 * m[0][0] + 1e-12;
  if (!m[0][0]) return [0, 0, 0];
  for (let i = 0; i < 3; i++) for (let r = 0; r < 3; r++) if (r !== i) {
    const f = m[r][i] / m[i][i];
    for (let k = i; k < 4; k++) m[r][k] -= f * m[i][k];
  }
  return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
}

/** How a prop sits on this character. Worked out once for each place it is put. */
export function fitOf(model: Model, prop: Prop): Fit {
  const known = fits.get(prop);
  if (known) return known;
  const mine = model.parts.filter((p) => p.prop === prop.id), { cx, cy, rx, ry } = model.rig.head;
  const left = Math.min(...mine.map((p) => p.box.x)), right = Math.max(...mine.map((p) => p.box.x + p.box.w)), top = Math.min(...mine.map((p) => p.box.y)), bottom = Math.max(...mine.map((p) => p.box.y + p.box.h));
  const { x: dx, y: dy, size, angle } = prop.place ?? DRAWN, mx = (left + right) / 2, my = (top + bottom) / 2, c = size * Math.cos((angle * Math.PI) / 180), s = size * Math.sin((angle * Math.PI) / 180);
  const place = prop.place ? (x: number, y: number): Point => [mx + dx + (x - mx) * c - (y - my) * s, my + dy + (x - mx) * s + (y - my) * c] : (x: number, y: number): Point => [x, y];

  const turned: Fit["turned"] = new Map();
  // A hat goes along with the hair in front, because in a turn the back of it goes the other way. Anything else goes along with what is under it.
  const under = prop.follows !== "head" ? [] : model.parts.filter((p) => !p.prop && p.turned && (prop.hat ? ["front_hair"] : ["front_hair", "face", "eye_white", "lash", "brow", "mouth"]).includes(p.role) && !prop.hides?.includes(p.id));
  if (under.length) {
    const reach = Math.max(0.5 * rx, (Math.max(right - left, bottom - top) * size) / 2), [hx, hy] = place(mx, my), points: [number, number][] = [], weights: number[] = [];
    for (const p of under) for (let i = 0; i < p.mesh.vertices.length; i += 2) {
      const [x, y] = [p.mesh.vertices[i], p.mesh.vertices[i + 1]];
      points.push([(x - cx) / rx, (y - cy) / ry]);
      weights.push(Math.exp(-(((x - hx) ** 2 + (y - hy) ** 2) / reach ** 2)));
    }
    for (const side of ["left", "right", "up", "down"] as const) {
      if (!under.every((p) => p.turned![side])) continue;
      const moved = [0, 1].map((k) => {
        const by = plane(points, under.flatMap((p) => p.turned![side]!.offsets.filter((_, i) => i % 2 === k)), weights), half = [rx, ry][k], squeezed = prop.hat ? -LEAST_HAT - by[k + 1] / half : 0;
        // Its middle still goes where the hair under it goes.
        if (squeezed > 0) { by[k + 1] += squeezed * half; by[0] -= squeezed * (k ? hy - cy : hx - cx); }
        return by;
      });
      for (const part of mine) {
        const v = part.mesh.vertices, offsets: number[] = [];
        for (let i = 0; i < v.length; i += 2) {
          const [x, y] = place(v[i], v[i + 1]);
          for (const [a, b, d] of moved) offsets.push(a + (b * (x - cx)) / rx + (d * (y - cy)) / ry);
        }
        turned.set(part.id, { ...turned.get(part.id), [side]: { offsets } });
      }
    }
  }

  let tuck: Fit["tuck"] = null;
  if (prop.hat) {
    const edge = prop.hat.edge.map(([x, y]) => place(x, y)).sort((a, b) => a[0] - b[0]), [ix, iy] = place(...prop.hat.inside);
    const height = (x: number) => {
      const i = edge.findIndex((p) => p[0] >= x);
      if (i <= 0) return edge[i ? edge.length - 1 : 0][1];
      const [[ax, ay], [bx, by]] = [edge[i - 1], edge[i]];
      return ay + ((by - ay) * (x - ax)) / (bx - ax || 1);
    };
    tuck = (x, y) => {
      const t = Math.min(1, Math.max(0, (height(x) - y - 0.02 * ry) / (0.2 * ry))), beside = Math.max(edge[0][0] - x, x - edge.at(-1)![0], 0) / (0.12 * rx);
      const in_ = 0.45 * t * t * (3 - 2 * t) * Math.max(0, 1 - beside);
      return [x + (ix - x) * in_, y + (iy - y) * in_];
    };
  }
  const fit = { place, turned, tuck };
  fits.set(prop, fit);
  return fit;
}
