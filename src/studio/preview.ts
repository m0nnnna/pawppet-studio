import { createActing, type Cue } from "../model/acting.ts";
import sharp from "sharp";
import { deform, still, type Swing } from "../model/deform.ts";
import type { Model, Side } from "../model/format.ts";
import { createHolding } from "../model/holding.ts";
import { createMoods, expressionsOf } from "../model/moods.ts";
import { changeOutfit, wearing } from "../model/outfits.ts";
import { besideScreen, type Pose } from "../model/params.ts";
import { createReactions } from "../model/reactions.ts";
import { createSwing } from "../model/physics.ts";
import { loadTextures, renderParts } from "./render.ts";

export type Preview = {
  cue?: Cue; expression?: string; seconds?: number; outfit?: string | null; hold?: string;
  hands?: Partial<Record<Side,string>>; physics?: Partial<Model["rig"]["swing"]>;
};

export function inspect(model: Model) {
  const { name, canvas, tracking, parts, rig, outfits, props, outfit } = model;
  const label = ({id,label}: {id:string; label:string}) => ({id,label});
  return {
    name, canvas, tracking, parts: parts.length, physics: { ...rig.swing, followThrough: rig.swing.followThrough ?? rig.alive?.acts ?? false, reactions: rig.swing.reactions ?? rig.alive?.acts ?? false }, outfit: outfit ?? null,
    expressions: expressionsOf(model).map(label), outfits: outfits?.map(label) ?? [],
    props: props?.map(p => ({ ...label(p), on:p.on })) ?? [], poses: rig.holds?.map(label) ?? [],
    hands: parts.filter(p => p.role === "hand").map(p => ({side:p.side,shape:p.state})),
    features: { arms: !!rig.arms, speech: !!rig.speaks, lids: !!rig.lids, mouse: !!rig.mouse, vape: !!rig.vape, screen: rig.screen ?? null },
  };
}

/** Use the same springs, overlays, desk limits and hand shapes as the player, without broadcasting. */
export async function preview(source: {dir:string;model:Model}, base: Pose, options: Preview, animate = false) {
  const { dir, model } = source, { expression, outfit, hands, hold, physics } = options;
  const worn = wearing(outfit === undefined ? model : changeOutfit(model,outfit));
  const m = { ...worn, rig: { ...worn.rig, swing: { ...worn.rig.swing, ...physics } } };
  const look = expressionsOf(m).find(e => e.id === expression) ?? null;
  if (expression !== undefined && !look) throw new Error("Unknown expression. Check inspect_model.");
  if (hold !== undefined && !m.rig.holds?.some(h => h.id === hold)) throw new Error("Unknown arm pose.");
  for (const [side,state] of Object.entries(hands ?? {}))
    if (!m.parts.some(p => p.role === "hand" && p.side === side && p.state === state)) throw new Error(`No ${state} hand at ${side}`);
  const textures = await loadTextures(dir,m), moods = createMoods(), swing = createSwing(), reactions = createReactions(), resting = createHolding(() => 0.5);
  const acting = createActing();
  if (options.cue) {
    if (hold) throw new Error("Release the arm pose before a conversation cue.");
    acting[options.cue]();
  }
  resting.choose(hold ?? null);
  const duration = options.seconds ?? (animate ? 2 : options.cue === "nod" ? .26 : options.cue ? .6 : 3);
  const steps = Math.max(1,Math.ceil(duration*60)), dt = duration/steps;
  const every = animate ? Math.max(1,Math.ceil(steps/24)) : steps;
  const scale = animate ? Math.min(1,480/Math.max(m.canvas.width,m.canvas.height)) : 1;
  const width = Math.max(1, Math.round(m.canvas.width*scale)), height = Math.max(1, Math.round(m.canvas.height*scale));
  const small: Model = scale === 1 ? m : { ...m, canvas:{width,height}, parts: m.parts.map(p => !p.shade ? p :
    { ...p, shade: { ...p.shade, by:[p.shade.by[0]*scale,p.shade.by[1]*scale] } }) };
  const frames: Buffer[] = [];
  for (let i=0; i<=steps; i++) {
    const elapsed = i ? dt : 0;
    const shaped = moods.step(base,look,elapsed,m.rig.alive?.acts);
    const held = resting.step(acting.step(shaped,elapsed),m.rig.holds,undefined,m.tracking.mirror,elapsed);
    const enabled = m.rig.swing.reactions ?? m.rig.alive?.acts ?? false;
    const response = enabled ? reactions.step(held.pose,elapsed,null,null,false) : null;
    const pose = besideScreen(response?.pose ?? held.pose,m.rig.screen);
    const motion: Swing = animate ? swing.step(pose,elapsed,0,m.rig.swing.soft,enabled,m.rig.swing.followThrough ?? m.rig.alive?.acts ?? false) : still;
    if (i !== steps && (!animate || i % every !== 0)) continue;
    const drawn = deform(m,pose,{ ...motion, detail: response?.detail, looks:moods.shares(), hold:held.hold },hands);
    const scaled = scale === 1 ? drawn : drawn.map(part => ({ ...part, vertices: part.vertices.map(v => v * scale) }));
    const img = renderParts(small,textures,scaled);
    const bytes = Buffer.from(img.data);
    if (!animate) return sharp(bytes,{ raw:{width,height,channels:4} }).png().toBuffer();
    frames.push(bytes);
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  const delay = Math.max(20,Math.round(duration*1000/(frames.length-1)));
  return sharp(Buffer.concat(frames),{raw:{width,height:height*frames.length,pageHeight:height,channels:4}})
    .webp({loop:0,delay,quality:90}).toBuffer();
}

export async function pair(left: Buffer, right: Buffer) {
  const tile = (buf:Buffer) => sharp(buf).resize(660,660,{fit:"contain",background:"#eceaf5"}).png().toBuffer();
  return sharp({create:{width:1328,height:660,channels:3,background:"#332940"}})
    .composite([{input:await tile(left),left:0,top:0},{input:await tile(right),left:668,top:0}]).png().toBuffer();
}
