import { piecesOf } from "../model/outfits.ts";
import type { Model, Rig } from "../model/format.ts";
import { gridMesh } from "../model/mesh.ts";

/** A small thing swings inside a large part, so the mesh around it has to be this fine. */
const FINE = 12;

/** The model, moving by itself, with its own expressions if it brings any. Charms on parts it does not have are left out. */
export function enliven(model: Model, { charms, expressions, typing, stands, acts, pace = model.rig.alive?.pace }: NonNullable<Rig["alive"]>): Model {
  const ids = new Set([...model.parts, ...piecesOf(model)].map((p) => p.id));
  const kept = charms?.map((c) => ({ ...c, parts: c.parts.filter((id) => ids.has(id)) })).filter((c) => c.parts.length);
  const parts = model.parts.map((p) => (!p.turned && kept?.some((c) => c.parts.includes(p.id)) ? { ...p, mesh: gridMesh(p.box, FINE) } : p));
  return { ...model, parts, rig: { ...model.rig, alive: { ...(kept && { charms: kept }), ...(expressions && { expressions }), ...(typing !== undefined && { typing }), ...(stands !== undefined && { stands }), ...(acts !== undefined && { acts }), ...(pace && { pace }) } } };
}
