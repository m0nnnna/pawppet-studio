import { wearing } from "../model/outfits.ts";
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { loadRgba, saveRgba } from "../images.ts";
import { checkModel, type Model } from "../model/format.ts";
import { neutral, PARAM_IDS, PARAMS, type ParamId } from "../model/params.ts";
import { googleFrom } from "./google.ts";
import { enliven } from "./alive.ts";
import { missingJoints } from "../model/joints.ts";
import { deepFolder } from "./deepen.ts";
import { layered, nodAgain } from "./depth.ts";
import { bareNeck, headTurns, levelTurns, lower, roundTrip, roundTurns, type Painted } from "./heads.ts";
import { checkFinish } from "./finish.ts";
import { cutPieces } from "./pieces.ts";
import { importRun } from "./import.ts";
import { runStdio } from "./mcp.ts";
import { aliveShots, poseSheet } from "./poses.ts";
import { loadTextures, renderPose } from "./render.ts";
import { startServer } from "./server.ts";
import { type Tracker, TRACKERS } from "../live/trackers.ts";
import { fetchTracker } from "./setup.ts";

const HELP = `Usage: npm run studio -- <command>

  start [--port 4310]
        Open the studio and the player for OBS. "npm start" builds the pages first.
  setup
        Download Google's face, body and hand tracking files (18 MB), needed for the webcam only.
  mcp [--port 4310]
        For agents that start their own tools: passes them on to the running studio.
  import <run> --name <name> [--ears front|behind]
        Turn a finished run from out/ into a model. Animal ears usually go in front of the hair.
  pose <model> [ParamAngleX=30 ...] [--out file.png]
        Draw the model in one pose.
  pose <model> --sheet [--whole] [--out file.png]
        Draw many poses side by side, to judge the rig.
  pose <model> --expressions [--out file.png]
        Draw its expressions and how far its charms swing, the whole picture each time.
  alive <model> [settings.json]
        Make it move by itself, with its own charms and expressions. Without a file, show what it has now. See docs/alive.md.
  head <model> [--layers [--clip <lock>:x,y,w,h]] [--level] [--round] [--deep] [--lower 10]
        Say how far the head tips over when it turns to a side. --level takes that out, and lets it go equally far to both. Free.
        --layers gives it the turn that every new character gets: it goes round like a ball, animal ears open and close in layers,
        hair goes behind the jaw and the mouth is not too wide. --clip lifts a hair clip off the lock it is painted on, so that
        the next lock does not cover it in a turn.
        --round makes the whole head turn as one solid thing, in every direction, from one drawing.
        --deep does that too, tips the head further up and down, lets the chest turn after it, and the chin go along with the mouth.
        --lower sets the head that many pixels lower on the body, for a neck that is too long. "--lower 50,8" also sets it 8 to the right. Again goes lower still, and "--lower=-8" goes 8 up.
  finish <model>
        Say what is not good enough yet: soft drawings, eyes, hair, head turns, neck and joints, in everything it can wear. Changes nothing. Free.
  pieces <model>
        Say which joints are missing, in its usual clothes and in every outfit.
  pieces <model> <recipe.json> [--outfit <id>] [--out look.png]
        Cut its usual clothes, or an outfit, in pieces with a shoulder, elbow and wrist. See docs/manuals/pieces.md.
        With --out, draw it before, after, and with its joints bent both ways, also when it is refused.
  do prop <id> [on|off] [--for 30]      put a prop on or take it off, for a while with --for (seconds)
  do outfit <id> [on|off] [--for 60]    change clothes. "off" is what it usually wears
  do expression <id> [on|off] [--for 8]
  do pose <id> [on|off] [--for 20]      rest an arm in one of its poses, such as "head"
  do listen | do nod | do look_left | do look_right | do look_camera
  do wag | do startle | do vape | do sleep [on|off]
        Ask the character in the running studio for something, for a keyboard shortcut or a stream deck button.
  alive <model> --at x,y
        Name the parts drawn at that spot, to find what a charm hangs on.`;

export type Deps = { cwd: string; say: (line: string) => void };

const folders = async (dir: string): Promise<string[]> =>
  (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => d.name).sort();

function portFrom(text = "4310"): number {
  const port = Number(text);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("--port must be a number from 1 to 65535");
  return port;
}

async function pick(kind: string, dir: string, name: string | undefined): Promise<string> {
  const known = await folders(dir);
  if (name && known.includes(name)) return join(dir, name);
  const list = known.length ? `There is: ${known.join(", ")}` : `There are none in ${dir} yet`;
  throw new Error(`${name ? `No ${kind} called "${name}"` : `Which ${kind}?`} ${list}.`);
}

export async function openModel(modelsDir: string, name: string | undefined): Promise<{ dir: string; model: Model }> {
  const dir = await pick("model", modelsDir, name);
  return { dir, model: checkModel(JSON.parse(await readFile(join(dir, "model.json"), "utf8"))) };
}

export async function main(argv: string[], { cwd, say }: Deps): Promise<void> {
  const { positionals: [command, target, ...rest], values } = parseArgs({
    args: argv, allowPositionals: true,
    options: { name: { type: "string" }, ears: { type: "string" }, out: { type: "string" }, sheet: { type: "boolean" }, whole: { type: "boolean" }, expressions: { type: "boolean" }, at: { type: "string" }, level: { type: "boolean" }, round: { type: "boolean" }, deep: { type: "boolean" }, layers: { type: "boolean" }, clip: { type: "string", multiple: true }, lower: { type: "string" }, outfit: { type: "string" }, port: { type: "string" }, for: { type: "string" } },
  });
  const models = join(cwd, "models");
  if (command === "import") {
    const run = await pick("run", join(cwd, "out"), target);
    if (!values.name) throw new Error("Give the model a name with --name");
    if (values.ears !== undefined && values.ears !== "front" && values.ears !== "behind") throw new Error("--ears must be front or behind");
    const { dir, model, warnings } = await importRun(run, models, { name: values.name, ears: values.ears });
    for (const w of warnings) say(`! ${w}`);
    say(`${model.name}: ${model.parts.length} parts, in ${dir}`);
    say(`To see what it still needs: npm run studio -- finish ${model.name}`);
  } else if (command === "pose") {
    const { dir, model: whole } = await openModel(models, target), model = wearing(whole);
    const textures = await loadTextures(dir, model);
    const out = resolve(cwd, values.out ?? `${model.name}-${values.sheet ? "poses" : values.expressions ? "expressions" : "pose"}.png`);
    if (values.expressions) await writeFile(out, await poseSheet(model, textures, true, aliveShots(model)));
    else if (values.sheet) await writeFile(out, await poseSheet(model, textures, values.whole));
    else {
      const pose = neutral();
      for (const setting of rest) {
        const [id, value] = setting.split("=") as [ParamId, string | undefined];
        if (!(id in PARAMS)) throw new Error(`There is no "${id}". You can set: ${PARAM_IDS.join(", ")}`);
        if (!value || !Number.isFinite(Number(value))) throw new Error(`${id} needs a number, like ${id}=${PARAMS[id].max}`);
        pose[id] = Number(value);
      }
      await saveRgba(renderPose(model, textures, pose), out);
    }
    say(`Saved ${out}`);
  } else if (command === "alive") {
    const { dir, model } = await openModel(models, target);
    if (values.at !== undefined) {
      const [x, y] = values.at.split(",").map(Number), here: string[] = [];
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("--at needs a spot in the picture, like --at 704,622");
      for (const { id, file, box, role } of model.parts) {
        // Mouths and closed eyes come and go, so nothing can hang on them.
        if (role.endsWith("_state") || x < box.x || y < box.y || x >= box.x + box.w || y >= box.y + box.h) continue;
        const { width, height, data } = await loadRgba(join(dir, file));
        if (data[(Math.floor(((y - box.y) * height) / box.h) * width + Math.floor(((x - box.x) * width) / box.w)) * 4 + 3] > 128) here.unshift(id);
      }
      return say(here.length ? `At ${x},${y}, front to back: ${here.join(", ")}` : `Nothing is drawn at ${x},${y}`);
    }
    if (!rest[0]) return say(model.rig.alive ? JSON.stringify(model.rig.alive, null, 2) : `${model.name} is not switched on yet. Give it a settings file, as docs/alive.md describes.`);
    const settings = JSON.parse(await readFile(resolve(cwd, rest[0]), "utf8")), odd = Object.keys(settings).find((k) => !["charms", "expressions", "typing", "stands", "acts"].includes(k));
    if (odd) throw new Error(`${rest[0]} has "${odd}", which means nothing here. It can have "charms", "expressions", "typing", "stands" and "acts".`);
    // Checked as written, because a charm on a part that does not exist would otherwise just vanish.
    checkModel({ ...model, rig: { ...model.rig, alive: settings } });
    await writeFile(join(dir, "model.json"), JSON.stringify(checkModel(enliven(model, settings))));
    say(`${model.name} now moves by itself. Reload the studio page to see it.`);
  } else if (command === "head") {
    const clips = (values.clip ?? []).map((text) => {
      const [, lock, ...at] = /^([\w-]+):(\d+),(\d+),(\d+),(\d+)$/.exec(text) ?? [], [x, y, w, h] = at.map(Number);
      if (!lock || !values.layers) throw new Error('--clip goes with --layers and needs a lock and a box around the clip, like "hair_left_long:325,172,53,56"');
      return { lock, box: { x, y, w, h } };
    });
    if (values.layers && (values.level || values.round)) throw new Error("--layers works out the whole turn by itself, so leave --level and --round out");
    if (!values.layers && (values.level || values.round) && layered((await openModel(models, target)).model)) throw new Error(`${target} has the turn in layers, and --level or --round would take it apart. "--layers" works it out again`);
    if (values.layers) await deepFolder((await openModel(models, target)).dir, clips);
    const { dir, model: found } = await openModel(models, target), by = values.lower?.split(",").map(Number);
    if (by && (by.length > 2 || values.lower!.split(",").some((v) => !v.trim()) || by.some((v) => !Number.isFinite(v)))) throw new Error('--lower needs a number of pixels, such as "--lower 10"');
    const model = by ? checkModel(lower(found, [by[1] ?? 0, by[0]])) : found, bare = bareNeck(model);
    if (values.deep) model.rig.depth = { body: 1, head: 1, jaw: 1, ...model.rig.depth };
    if (by) { await writeFile(join(dir, "model.json"), JSON.stringify(model)); say(`The head sits ${Math.abs(by[0])} pixels ${by[0] < 0 ? "higher" : "lower"}.${bare === null ? "" : ` Bare neck: ${(bare * 100).toFixed(0)}% of half the head's width; up to ${model.rig.screen ? 8 : 18}% looks right.`}`); }
    const pictures = await loadTextures(dir, model);
    const painted: Painted = (p, x, y) => { const t = pictures.get(p.id); if (!t) return true; const px = Math.min(t.width - 1, Math.max(0, Math.round(((x - p.box.x) / p.box.w) * t.width))), py = Math.min(t.height - 1, Math.max(0, Math.round(((y - p.box.y) / p.box.h) * t.height))); return t.data[(py * t.width + px) * 4 + 3] > 40; };
    const next = values.deep && layered(model) ? checkModel(nodAgain(model)) : values.round || values.deep ? checkModel(roundTurns(model)) : values.level ? checkModel(levelTurns(model)) : model, turns = headTurns(next);
    if (!turns) throw new Error(`${model.name} has no drawn turns to both sides`);
    if (values.level || values.round || values.deep) await writeFile(join(dir, "model.json"), JSON.stringify(next));
    for (const [side, t] of Object.entries(turns)) say(`${side}: eyes tip over ${t.eyes.toFixed(1)} degrees, head ${t.head.toFixed(1)}, and it goes along ${Math.abs(t.along * 100).toFixed(1)}% of its width`);
    const { stretch, where, folds, neck, reach } = roundTrip(next, painted);
    say(`All the way round: stretches ${(stretch * 100).toFixed(0)}% at worst (${where}), folds over in ${folds} places, and the neck moves ${neck.toFixed(0)}. The nose goes ${(["left", "right", "up", "down"] as const).map((l) => `${reach[l].toFixed(0)} ${l}`).join(", ")}, in pixels.`);
  } else if (command === "pieces") {
    const { dir, model } = await openModel(models, target);
    if (rest[0]) {
      const path = resolve(cwd, rest[0]), { pieces } = await cutPieces(dir, dirname(path), JSON.parse(await readFile(path, "utf8")), values.outfit ?? null, values.out && resolve(cwd, values.out));
      say(`Cut in ${pieces} pieces. Every joint is there and nothing is missing.`);
    }
    const stiff = missingJoints(rest[0] ? (await openModel(models, target)).model : model);
    say(stiff.length ? stiff.map((o) => `${o.label}: no ${o.missing.join(", ")}`).join("\n") : `${model.name}: no joints are missing, in anything it wears.`);
  } else if (command === "finish") {
    const { dir, model } = await openModel(models, target), found = await checkFinish(model, (m) => loadTextures(dir, m));
    for (const { says, manual } of found) say(`- ${says}\n  How: ${manual}`);
    say(found.length ? `${model.name} is not finished yet: ${found.length} thing${found.length > 1 ? "s" : ""} to do.` : `${model.name} passes every check. Now watch it move: this cannot judge style, or how it feels.`);
  } else if (command === "do") {
    const id = target === "prop" || target === "outfit" || target === "expression" || target === "pose" ? rest.shift() : undefined, [how] = rest;
    if (how !== undefined && how !== "on" && how !== "off") throw new Error(`"${how}" has to be on or off`);
    const act = { do: target, ...(id && { id }), ...(how && { on: how === "on" }), ...(values.for !== undefined && { seconds: Number(values.for) }) }, port = portFrom(values.port);
    const answer = await fetch(`http://127.0.0.1:${port}/api/do`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(act) }).catch(() => { throw new Error(`The studio is not running on port ${port}`); });
    if (!answer.ok) throw new Error(await answer.text());
  } else if (command === "mcp") {
    // Nothing may be printed here: the agent reads what this program writes.
    runStdio(`http://127.0.0.1:${portFrom(values.port)}`);
  } else if (command === "start") {
    const port = portFrom(values.port), webDir = join(cwd, "dist");
    if (!existsSync(join(webDir, "index.html"))) throw new Error('The pages are not built yet. Use "npm start".');
    const { url, commands } = await startServer({ port, google: googleFrom(cwd), outDir: join(cwd, "out"), modelsDir: models, webDir, vendorDir: join(cwd, "vendor") }).catch((e: NodeJS.ErrnoException) => {
      throw e.code === "EADDRINUSE" ? new Error(`Port ${port} is in use. If that is the studio, open http://127.0.0.1:${port}. If it is another program, pick another port with --port.`) : e;
    });
    say(`Studio: ${url}`);
    for (const name of await commands.models()) say(`For OBS: ${url}/player/${name}`);
  } else if (command === "setup") {
    const failed: string[] = [];
    for (const which of Object.keys(TRACKERS) as Tracker[]) {
      try {
        say(`The ${which} tracking file ${(await fetchTracker(join(cwd, "vendor"), which)) === "saved" ? "was saved" : "is already here"}.`);
      } catch (e) { failed.push((e as Error).message); }
    }
    if (failed.length) throw new Error(failed.join("\n"));
    say("The webcam is ready to use.");
  } else throw new Error(HELP);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2), { cwd: process.cwd(), say: console.log }).catch((e: Error) => {
    console.error(e.message);
    process.exitCode = 1;
  });
