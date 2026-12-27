import type { Charm, Model, Part, Reach, Rig, Swung } from "./format.ts";

/** How a part looks in an outfit. What is left out stays as it is. */
export type Clothes = Partial<Pick<Part, "file" | "box" | "mesh" | "typing" | "turned">> & Bends;
/**
 * Where an arm bends in these clothes, as in the rig: `still` for one that goes to the mouse, `takes` for the one on the keys, `elbow` and `starts`
 * for one that rests in a pose. Bare arms join at the elbow, sleeves hide it.
 */
type Bends = Partial<Pick<Reach, "still"> & Pick<Swung, "elbow" | "starts"> & { takes: number }>;
/** Other clothes. The parts stay the same, so whatever moves them works in every outfit. */
export type Outfit = {
  id: string; label: string;
  parts: Record<string, Clothes>;
  /** Parts that come in pieces in this outfit, back to front, each moving by itself. */
  cuts?: Record<string, Part[]>;
  /** Parts that are not there in this outfit. */
  hides?: string[];
  /** What dangles in this outfit, instead of the usual charms. */
  charms?: Charm[];
};

const MOST = 20, MAY = ["file", "box", "mesh", "typing", "turned"];
const isObject = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);

const split = ({ still, takes, elbow, starts, ...looks }: Clothes): { looks: Partial<Part>; bends: Bends } => ({ looks, bends: { still, takes, elbow, starts } });
type Cuts = Record<string, Part[]>;
const cutsOk = (cuts: unknown, known: Map<string, Part>) => cuts === undefined || (isObject(cuts) && Object.entries(cuts).every(([id, all]) => known.has(id) && Array.isArray(all) && all.length > 0
  && all.every((p) => isObject(p) && typeof p.id === "string" && /^[\w-]{1,60}$/.test(p.id))));
/** Throws when the usual clothes came in pieces that do not fit. */
export function checkCuts(cuts: unknown, parts: Part[], check: (part: unknown) => void): void {
  if (!cutsOk(cuts, new Map(parts.map((p) => [p.id, p])))) throw new Error("The model's pieces are broken");
  const names = new Set(parts.map((p) => p.id));
  for (const piece of piecesOf({ cuts: cuts as Cuts })) {
    if (names.has(piece.id)) throw new Error(`The model has two parts called "${piece.id}"`);
    names.add(piece.id); check(piece);
  }
}
export const piecesOf = ({ cuts }: Pick<Outfit, "cuts">): Part[] => Object.values(cuts ?? {}).flat();
/** Which of these an arm has a use for. */
const uses = ({ mouse, holds = [] }: Rig, id: string): string[] => [
  ...(mouse && [mouse.typing.part, mouse.holding.part].includes(id) ? ["still"] : []), ...(mouse?.typing.part === id ? ["takes"] : []),
  ...(holds.some((h) => h.arm === id || h.second?.arm === id) ? ["elbow", "starts"] : []),
];
/** The rig with its arms bending where these clothes say. */
function bend(rig: Rig, parts: Outfit["parts"]): Rig {
  const { mouse, holds } = rig, of = (id: string): Clothes => (Object.hasOwn(parts, id) ? parts[id] : {});
  const reach = (r: Reach): Reach => ({ ...r, still: of(r.part).still ?? r.still });
  const swung = <S extends Swung>(s: S): S => { const { elbow = s.elbow, starts = s.starts } = of(s.arm); return { ...s, elbow, ...(starts && { starts }) }; };
  const takes = mouse && (of(mouse.typing.part).takes ?? mouse.takes);
  return {
    ...rig, ...(mouse && { mouse: { ...mouse, typing: reach(mouse.typing), holding: reach(mouse.holding), ...(takes !== undefined && { takes }) } }),
    ...(holds && { holds: holds.map((h) => ({ ...swung(h), ...(h.second && { second: swung(h.second) }) })) }),
  };
}

/** Throws with a plain reason when these outfits do not fit the character. `check` looks at one part, `charmOk` at one charm, and `bendsOk` at how the arms bend. */
export function checkOutfits(outfits: unknown, worn: unknown, parts: Part[], check: (part: unknown) => void, charmOk: (c: unknown, pieces: string[]) => boolean, rig: Rig, bendsOk: (rig: Rig) => boolean): void {
  if (outfits !== undefined && (!Array.isArray(outfits) || outfits.length > MOST)) throw new Error("The model's outfits are broken");
  const known = new Set<unknown>(), byId = new Map(parts.map((p) => [p.id, p]));
  for (const o of (outfits ?? []) as unknown[]) {
    if (!isObject(o) || typeof o.id !== "string" || !/^[\w-]{1,40}$/.test(o.id) || known.has(o.id)) throw new Error("The model has outfits without a name of their own");
    known.add(o.id);
    const broken = (why = "") => new Error(`The outfit "${o.id}" is broken${why && `. ${why}`}`);
    if (typeof o.label !== "string" || !/^\S.{0,29}$/.test(o.label) || !isObject(o.parts) || !cutsOk(o.cuts, byId)
      || (o.hides !== undefined && !(Array.isArray(o.hides) && o.hides.every((id) => byId.has(id))))
      || (o.charms !== undefined && !(Array.isArray(o.charms) && o.charms.every((c) => charmOk(c, piecesOf(o as Outfit).map((p) => p.id)))))) throw broken();
    for (const [id, clothes] of Object.entries(o.parts)) {
      const part = byId.get(id);
      if (!part || !isObject(clothes)) throw broken(`It cannot change "${id}" like that`);
      const { looks, bends } = split(clothes), may = uses(rig, id);
      if (Object.entries(bends).some(([k, v]) => v !== undefined && !may.includes(k)) || !bendsOk(bend(rig, { [id]: clothes })) || Object.keys(looks).some((k) => !MAY.includes(k))) throw broken(`It cannot change "${id}" like that`);
      try { check({ ...part, ...looks }); } catch (e) { throw broken((e as Error).message); }
    }
    const names = new Set(byId.keys());
    for (const piece of piecesOf(o as Outfit)) {
      if (names.has(piece.id)) throw broken(`It has two parts called "${piece.id}"`);
      names.add(piece.id);
      try { check(piece); } catch (e) { throw broken((e as Error).message); }
    }
  }
  if (worn !== undefined && !known.has(worn)) throw new Error("The model wears an outfit that it does not have");
}

/** The character in what it wears now, ready to be moved and drawn. Only for that: saving it would lose its usual clothes. */
export function wearing(model: Model): Model {
  const outfit = model.outfits?.find((o) => o.id === model.outfit);
  if (!outfit) return model.cuts ? { ...model, parts: model.parts.flatMap((p) => (Object.hasOwn(model.cuts!, p.id) ? model.cuts![p.id] : [p])) } : model;
  const { parts, hides = [], charms } = outfit, { alive } = model.rig;
  // The usual clothes' pieces only where this outfit has nothing of its own.
  const cuts: Cuts = { ...Object.fromEntries(Object.entries(model.cuts ?? {}).filter(([id]) => !Object.hasOwn(parts, id))), ...outfit.cuts };
  const dress = (part: Part): Part => (Object.hasOwn(parts, part.id) ? { ...part, ...split(parts[part.id]).looks } : part);
  return {
    ...model,
    parts: model.parts.filter((p) => !hides.includes(p.id)).flatMap((p) => (Object.hasOwn(cuts, p.id) ? cuts[p.id] : [dress(p)])),
    rig: { ...bend(model.rig, parts), ...(charms && alive && { alive: { ...alive, charms } }) },
  };
}

/** Put this outfit on, or the usual clothes with null. */
export function changeOutfit(model: Model, id: string | null): Model {
  const { outfit, ...bare } = model;
  if (id === null) return bare;
  if (!model.outfits?.some((o) => o.id === id)) throw new Error(`This character has no outfit "${id}"`);
  return { ...bare, outfit: id };
}

/** Every picture an outfit needs. */
export const picturesOf = (outfit: Outfit): string[] => [...Object.values(outfit.parts), ...piecesOf(outfit)].flatMap((c) => [c.file, ...Object.values(c.turned ?? {}).map((t) => t.file)]).filter((f) => f !== undefined);

/**
 * The character made again, or its newer file, in what the old one wore. With `all`, outfits that only the old one had come along if they
 * still fit. `files` are the pictures that have to come too.
 */
export function keepOutfits(next: Model, old: Model, all = true, fits: (model: Model) => unknown = () => {}): { model: Model; files: string[] } {
  const ids = new Set(next.parts.map((p) => p.id)), had = next.outfits ?? [];
  const moved = !all ? [] : (old.outfits ?? []).filter((o) => {
    if (had.some((h) => h.id === o.id) || [...Object.keys(o.parts), ...Object.keys(o.cuts ?? {}), ...(o.hides ?? [])].some((id) => !ids.has(id))) return false;
    try { fits({ ...next, outfits: [o], outfit: undefined }); return true; } catch { return false; }
  }).slice(0, MOST - had.length);
  const outfits = [...had, ...moved];
  if (!outfits.length) return { model: next, files: [] };
  const { outfit, ...bare } = next, worn = outfits.some((o) => o.id === old.outfit) ? old.outfit : undefined;
  return { model: { ...bare, outfits, ...(worn && { outfit: worn }) }, files: [...new Set(moved.flatMap(picturesOf))] };
}
