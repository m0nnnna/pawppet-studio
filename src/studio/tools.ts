import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { readFile, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import * as z from "zod/v4";
import { REDO_STEPS } from "../maker/pipeline/steps.ts";
import { readAct, type Acts } from "../live/acts.ts";
import { CUES, ACTS } from "../model/acting.ts";
import { PARAMS } from "../model/params.ts";
import { MAX_BYTES, readPicture } from "./characters.ts";
import type { Commands, View } from "./commands.ts";

export type Call = (tool: string, args: any) => Promise<CallToolResult>;

const id = z.string().describe("The character's id, from list_characters");
const name = z.string().describe("The name of a finished character");
const agreedUsd = z.number().describe("The price in dollars you agree to, as get_character shows it now");
const pose = z.record(z.string(), z.number()).describe(`Numbers by setting; what is left out stays neutral. ${Object.entries(PARAMS).map(([p, r]) => `${p} ${r.min}..${r.max}`).join(", ")}. L is the character's own left side.`);
const PAID = "Costs the person money: read the price from get_character first and pass it as agreedUsd. It starts the work and answers at once; ask get_character how it is going until job is null.";

const physics = z.object({ followThrough:z.boolean().optional().describe("Body weight shifts, hair and fabric movement"), reactions:z.boolean().optional().describe("Expressive eyes, ears, mouth, breathing and tail"), hair:z.number().min(0).max(2).optional(), behind:z.number().min(0).max(2).optional(), soft:z.boolean().optional() });
const preview = {
  name, cue:z.enum(CUES).optional().describe("Try a conversational gesture privately. Left and right are screen directions."), pose:pose.optional(), expression:z.string().optional(), hold:z.string().optional(),
  hands:z.object({img_left:z.string().optional(),img_right:z.string().optional()}).optional(),
  outfit:z.string().nullable().optional().describe("Omit for current clothes, null for usual clothes"),
  physics:physics.optional(), seconds:z.number().min(0).max(5).optional(),
};
const switchable = {
  name, id:z.string().min(1).describe("ID from inspect_model"), on:z.boolean(),
  seconds:z.number().positive().max(3600).optional().describe("Temporary duration when switching on"),
};
const snapshot = z.string().regex(/^[a-f0-9]{64}$/).describe("Snapshot ID from list_snapshots for this character");
const shared = "Shared across live pages including OBS. The name checks availability, it does not isolate the action.";
const TOOLS: Record<string, { about: string; input: z.ZodRawShape }> = {
  list_characters: { about: "List all characters: the ones being made, the finished models, and how much agents may still spend.", input: {} },
  get_character: { about: "Everything about one character being made: its stage, what was found on the sheet, prices, money spent, progress, problems, versions and pictures.", input: { id } },
  create_character: {
    about: "Start a new character from pictures of its reference sheet on this computer. Free. Next: read_sheet, or set_findings if you can describe it yourself.",
    input: { name: z.string().describe("Letters, numbers, - and _"), pictures: z.array(z.string()).min(1).max(6).describe("Whole paths of PNG, JPEG or WebP files") },
  },
  read_sheet: { about: `Let Google list the looks and items on the sheet. ${PAID}`, input: { id, agreedUsd } },
  set_findings: {
    about: "Write down or correct what the sheet shows. Free. The flat drawing follows it, so name colours and which side uneven details are on.",
    input: { id, looks: z.string(), items: z.array(z.string()), animalEars: z.boolean(), tail: z.boolean(), wings: z.boolean(), mouth: z.string().optional().describe("What shows when the mouth is open, such as fangs"), screen: z.object({ what: z.string(), side: z.enum(["left", "right"]) }).optional().describe("Something that stands still in front, such as the computer monitor, that the character looks at instead of the viewer, and the side of the picture it is on") },
  },
  draw: {
    about: `Make a flat drawing of the character from its sheet, or change an earlier one. Compare it with the sheet using get_picture. ${PAID}`,
    input: { id, agreedUsd, change: z.string().max(500).optional().describe("What to change, for example: bow on the other side"), from: z.number().int().optional().describe("Which drawing to change; the latest if left out") },
  },
  accept_drawing: { about: "Choose the flat drawing that everything else is made from. Often only the person may do this, in the studio.", input: { id, drawing: z.number().int() } },
  make: { about: `Make everything after the accepted drawing: parts, expressions, head turns and the rig. Also goes on after a stop or a failure. ${PAID}`, input: { id, agreedUsd } },
  redo_step: { about: `Make one step of a finished character again. The version before it is kept. ${PAID}`, input: { id, step: z.enum(REDO_STEPS as [string, ...string[]]).describe("split: parts, and what is built on them. fill: hidden areas. states: expressions. angles: head turns. arms: adds arms that can move, or makes them again. hands: hand shapes, for a character with arms."), agreedUsd } },
  undo: { about: "Go back to the version before this one. Free, but money that was spent stays spent.", input: { id } },
  redo: { about: "Bring back the version that was last undone. Free.", input: { id } },
  get_picture: { about: "Look at one picture of a character: refs/1.png is its sheet, the others are in the files list of get_character.", input: { id, picture: z.string().describe("For example drawings/1.png or parts/ears.png") } },
  inspect_model: { about:"List the model’s expressions, hand shapes, arm poses, outfits, props, tracking and physics settings.", input:{name} },
  check_model_quality: { about:"Run the studio finish checks on all outfits. Returns findings with repair guides. Changes nothing.", input:{name} },
  get_preview: { about:"Private PNG preview with optional expression, time, outfit, hands, arm pose and physics. No live changes.", input:preview },
  preview_animation: { about:"Private animated WebP of an expression or arm pose, 2 seconds by default. No live changes.", input:{...preview,seconds:z.number().min(0.3).max(5).optional()} },
  compare_models: { about:"Side by side PNG. On the left give a snapshot or another model, on the right is the named model. Same pose for both.", input:{...preview,snapshot:snapshot.optional(),other:name.optional()} },
  snapshot_model: { about:"Save a private copy of the entire model folder. Identical copies share one ID.", input:{name} },
  list_snapshots: { about:"List the saved copies of this model, newest first.", input:{name} },
  restore_snapshot: { about:"Replace this model, including its tracking and wardrobe, from a saved copy. First saves the current model. Changes OBS.", input:{name,snapshot} },
  adjust_physics: { about:"Save hair swing, tail swing (behind) or soft hair. Takes a snapshot first. Changes OBS.", input:{name,...physics.shape} },
  set_expression: { about:"Switch a named expression on or off. "+shared, input:switchable },
  set_hand_pose: { about:"Switch a drawn arm pose on or off, such as head. "+shared, input:switchable },
  set_prop: { about:"Put on or remove a prop for this model. Changes OBS.", input:switchable },
  set_outfit: { about:"Wear an outfit or return to usual clothes for this model. Changes OBS.", input:switchable },
  trigger_action: { about:"Listen with a nod, nod once, look left/right on screen or at camera, wag, startle, vape, sleep or wake. Tracking takes priority over conversation cues. "+shared, input:{name, action:z.enum([...ACTS,"sleep","wake"])} },
  pose_character: { about: "Hold a finished character in a pose on the person's open studio page. Pass null to let it follow the face again. OBS is not affected.", input: { name, pose: pose.nullable() } },
  set_tracking: {
    about: "Change how a finished character follows the face. What is left out stays as it is. This also changes what OBS shows.",
    input: { name, mirror: z.boolean().optional().describe("Move like a mirror"), smoothing: z.number().min(0).max(1).optional(), gain: z.record(z.string(), z.number()).optional().describe("Merge strengths by setting name, 1 is normal. An empty object resets all gains") },
  },
};

export function addTools(server: McpServer, call: Call): void {
  for (const [tool, { about, input }] of Object.entries(TOOLS))
    server.registerTool(tool, { description: about, inputSchema: z.object(input) }, (args: unknown) => call(tool, args));
}

const text = (data: unknown): CallToolResult => ({ content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data) }] });
const image = (png: Buffer, mimeType = "image/png"): CallToolResult => ({ content: [{ type: "image", data: png.toString("base64"), mimeType }] });
export const refusal = (why: string): CallToolResult => ({ ...text(why), isError: true });

async function pictureAt(path: string): Promise<Buffer> {
  if (!isAbsolute(path)) throw new Error(`Give the whole path of the picture, not "${path}"`);
  const at = await stat(path).catch(() => null);
  if (!at?.isFile()) throw new Error(`There is no picture at ${path}`);
  if (at.size > MAX_BYTES) throw new Error("That picture is larger than 20 MB");
  const file = await readFile(path);
  await readPicture(file);
  return file;
}

/** The tools, acting on the studio as an agent: with its own spending limit and without the person's rights. */
export function runTool(commands: Commands, acts?: Acts): Call {
  const perform = async (kind: string, a: { name:string; id?:string; on?:boolean; seconds?:number }) => {
    if (!acts) return refusal("Live controls require the studio server.");
    const info = await commands.inspect(a.name);
    const choices = kind === "expression" ? info.expressions : kind === "pose" ? info.poses : null;
    if (choices && !choices.some(c => c.id === a.id)) return refusal("Unknown choice. Check inspect_model.");
    if (kind === "vape" && !info.features.vape) return refusal("This character has no vape.");
    if (a.seconds !== undefined && !a.on) return refusal("A duration only applies when switching on.");
    const action = kind === "wake" || kind === "sleep" ? { do:"sleep", on:kind === "sleep" } : { ...a, do:kind };
    await acts.run(readAct(action));
    return text({ ok:true, scope:kind === "outfit" || kind === "prop" ? a.name : "shared live session" });
  };
  const plain = (v: View) => text({ ...v, files: v.files.map((f) => f.split("?")[0]) });
  const run: Record<string, (a: any) => Promise<CallToolResult>> = {
    list_characters: async () => {
      const { characters, models } = await commands.list(), s = await commands.settings();
      return text({
        characters: characters.map((c) => ({ id: c.id, name: c.name, stage: c.stage, job: c.job, spentUsd: c.spentUsd })), models,
        agentsMaySpendUsd: Math.max(0, s.agentLimitUsd - s.agentSpentUsd), personAcceptsDrawings: s.acceptMyself,
      });
    },
    get_character: async (a) => plain(await commands.get(a.id)),
    create_character: async (a) => {
      // All pictures first, so that a wrong path does not leave half a character behind.
      const pictures = [];
      for (const path of a.pictures) pictures.push(await pictureAt(path));
      let v = await commands.create(a.name);
      for (const p of pictures) v = await commands.addPicture(v.id, p);
      return plain(v);
    },
    read_sheet: async (a) => plain(await commands.read(a.id, "agent", a)),
    set_findings: async ({ id, ...findings }) => plain(await commands.setFindings(id, findings)),
    draw: async (a) => plain(await commands.draw(a.id, "agent", a)),
    accept_drawing: async (a) => plain(await commands.accept(a.id, "agent", a.drawing)),
    make: async (a) => plain(await commands.make(a.id, "agent", a)),
    redo_step: async (a) => plain(await commands.redo(a.id, "agent", a)),
    undo: async (a) => plain(await commands.undo(a.id)),
    redo: async (a) => plain(await commands.redoUndone(a.id)),
    get_picture: async (a) => image(await commands.picture(a.id, a.picture)),
    inspect_model: async a => text(await commands.inspect(a.name)),
    check_model_quality: async a => text(await commands.quality(a.name)),
    get_preview: async a => image(await commands.preview(a.name,a.pose ?? {},a)),
    preview_animation: async a => image(await commands.preview(a.name,a.pose ?? {},a,true),"image/webp"),
    compare_models: async a => image(await commands.compare(a.name,a.pose ?? {},a,a.snapshot,a.other)),
    snapshot_model: async a => text(await commands.snapshot(a.name)),
    list_snapshots: async a => text(await commands.snapshots(a.name)),
    restore_snapshot: async a => text(await commands.restore(a.name,a.snapshot)),
    adjust_physics: async ({name,...settings}) => text(await commands.physics(name,settings)),
    set_expression: a => perform("expression",a),
    set_hand_pose: a => perform("pose",a),
    set_prop: a => perform("prop",a),
    set_outfit: a => perform("outfit",a),
    trigger_action: a => perform(a.action,a),
    pose_character: async (a) => {
      await commands.pose(a.name, a.pose);
      return text(a.pose ? "The character holds this pose on open studio pages." : "The character follows the face again.");
    },
    set_tracking: async ({ name, ...change }) => text(await commands.setTracking(name, change)),
  };
  return async (tool, args) => {
    try { return await run[tool](args); } catch (e) { return refusal((e as Error).message); }
  };
}
