import { existsSync } from "node:fs";
import { copyFile, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { maskArea, maskFromAlpha, pixelsOf, resizeTo, type Rgba } from "../images.ts";
import { LARGE } from "../maker/cost.ts";
import { Budget, estimateCall, LimitError, spend, withBudget } from "../maker/budget.ts";
import type { Settings } from "../maker/config.ts";
import { behindOf, changePrompt, drawingPrompt, type Findings } from "../maker/pipeline/parts.ts";
import type { Run, RunEvent } from "../maker/pipeline/run.ts";
import { estimateStep, EXTRA_STEPS, MAKE_STEPS, REDO_STEPS, REDONE_WITH, requireFace, stepAngles, stepArms, stepCalls, stepDrawing, stepFill, stepHands, stepSplit, stepStates, type MakeStep, type RedoStep } from "../maker/pipeline/steps.ts";
import type { ImageProvider } from "../maker/provider/types.ts";
import { checkFindings, READ_USD, type SheetReader } from "../maker/reader.ts";
import { checkModel, checkTracking, type Model, type Tracking } from "../model/format.ts";
import { clampPose, PARAM_IDS, PARAMS, type ParamId, type Pose } from "../model/params.ts";
import { armsOf, requireArms, requireHands } from "./arms.ts";
import { importInBackground } from "./background.ts";
import { Characters, type By, type Character, type Job } from "./characters.ts";
import { oneAtATime, writeWhole } from "../files.ts";
import { createOutfits } from "../live/outfits.ts";
import { createProps } from "../live/props.ts";
import { checkFinish } from "./finish.ts";
import { inspect, pair, preview, type Preview } from "./preview.ts";
import { recoverModels, replaceModel } from "./import.ts";
import type { ServerMessage } from "./messages.ts";
import { loadTextures } from "./render.ts";
import { SettingsFile, type StudioSettings } from "./settings.ts";

export type Progress = { step: RedoStep | "rig"; done: number; total: number; state: "waiting" | "working" | "done" | "failed" };
/** A character as the pages and agents see it. */
export type View = Character & {
  spentUsd: number;
  /** Its arms are parts that can move. */
  arms: boolean;
  /** Its hands have more shapes than the relaxed one. */
  hands: boolean;
  /** Things to look at, in plain words. */
  warnings: string[];
  /** Dollars. `make` is what is still missing, and `parts` only the first half of that. */
  prices: { read: number; draw: number; parts: number; make: number; redo: Record<RedoStep, number> };
  progress: Progress[];
  /** Finished pictures below the character's folder, with a mark that changes when the picture does. */
  files: string[];
};
/** The price the person or agent was shown. */
export type Paid = { agreedUsd: number };

export type Deps = {
  outDir: string; modelsDir: string;
  /** Both throw a plain message when there is no key. */
  provider: () => ImageProvider; reader: () => SheetReader;
  tell: (msg: ServerMessage) => void;
};
export type Commands = Awaited<ReturnType<typeof createCommands>>;

/** Pictures of a character that may be looked at. */
export const PICTURE = /^(?:refs|drawings|parts|states|angles|hands)\/[\w-]+\.png$/;
const MOST_USD = 100;
/** The steps that can be paid for first, to look at the parts before the rest is made. */
const PARTS: MakeStep[] = ["split", "fill"];
/** As long as the layers Google sends back at 1K. A picture also stays under the size it charges more for. */
const LONG_SIDE = 1152;
const REDONE: Record<RedoStep, string> = { hands: "Hand shapes", arms: "Arms", split: "Parts", fill: "Hidden areas", states: "Expressions", angles: "Head turns" };
const MAKER: Settings = { provider: "gemini", model: "", size: "1K", outDir: "", jobsDir: "", agentTimeoutMs: 0, parallel: 4, yes: true, force: false };
const dollars = (usd: number) => `$${usd.toFixed(2)}`;

function money(usd: unknown, what: string): number {
  if (typeof usd !== "number" || !(usd >= 0 && usd <= MOST_USD)) throw new Error(`${what} has to be between $0 and $${MOST_USD}`);
  return usd;
}

function checkPose(pose: Partial<Pose>): Pose {
  for (const [id, value] of Object.entries(pose)) {
    if (!(id in PARAMS)) throw new Error(`There is no "${id}". You can set: ${PARAM_IDS.join(", ")}`);
    if (!Number.isFinite(value)) throw new Error(`${id} needs a number, like ${PARAMS[id as ParamId].max}`);
  }
  return clampPose(pose);
}

/** Log entries that matter to whoever looks at the character, from the latest time something was made. */
function warningsIn(events: RunEvent[]): string[] {
  const latest = events.slice(events.findLastIndex((e) => e.event === "started") + 1);
  return [...new Set(latest.filter((e) => e.warn).flatMap((e) => {
    if (e.event === "opaque_layer" && String(e.label).startsWith("drawing")) return ["The background of the drawing is not see-through. Draw it again."];
    if (e.event === "layer_count") return ["Google sent a different number of parts than asked for. Check that every part looks right."];
    if (e.event === "empty_layer") return [`One part came back empty: ${String(e.part).replaceAll("_", " ")}.`];
    if (e.event === "import_warning") return [String(e.message)];
    return [];
  }))];
}

/** Everything that can be done to characters. The pages and the agents both go through here. */
export async function createCommands({ outDir, modelsDir, provider, reader, tell }: Deps) {
  await recoverModels(modelsDir);
  const all = new Characters(outDir, modelsDir), file = new SettingsFile(outDir);
  await all.recover();
  for (const c of await all.list()) {
    if (c.job?.state === "running") await all.update(c.id, (x) => { x.job = { ...x.job!, state: "stopped", why: "The studio was closed while working." }; });
    // Google may charge for pictures that were still on their way. One damaged character should not keep the studio from starting.
    await (async () => {
      const { ledger } = await all.run(c.id);
      await ledger.entries();
      for (const { label, usd, by } of await ledger.leftOpen()) {
        if (by === "agent") await file.update((s) => { s.agentSpentUsd += usd; });
        await ledger.record({ label: `${label} (cut off)`, provider: "gemini", images: 0, costUsd: usd, at: new Date().toISOString() });
        await ledger.close(label);
      }
    })().catch(() => {});
  }

  let settings = await file.get();
  const agents = new Budget(() => settings.agentLimitUsd, settings.agentSpentUsd);
  const limits = new Map<string, number>(), working = new Set<Promise<void>>(), telling = oneAtATime();

  const isExtra = (s: RedoStep): s is (typeof EXTRA_STEPS)[number] => (EXTRA_STEPS as readonly string[]).includes(s);
  /** Which of the added steps this character has. */
  const extras = (run: Run) => ({ arms: stepCalls("arms", "").every((c) => run.isDone(c.label)), hands: stepCalls("hands", "").every((c) => run.isDone(c.label)) });

  const left = (run: Run, step: RedoStep, f: Findings) => stepCalls(step, behindOf(f), f.screen?.what).filter((c) => !run.isDone(c.label));

  async function view(c: Character): Promise<View> {
    const run = await all.run(c.id), f = c.findings ?? { looks: "", items: [], animalEars: false, tail: false, wings: false }, behind = behindOf(f), front = f.screen?.what;
    const files: string[] = [];
    for (const folder of ["drawings", "parts", "states", "angles", "hands"])
      for (const name of (await readdir(join(run.dir, folder)).catch(() => [])).filter((n) => /^[\w-]+\.png$/.test(n)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }))) {
        const at = await stat(join(run.dir, folder, name)).catch(() => null);
        if (at) files.push(`${folder}/${name}?v=${Math.round(at.mtimeMs)}`);
      }
    const making = c.job?.what === "make" || c.job?.what === "redo" ? c.job.state : null;
    const { arms, hands } = extras(run), steps = REDO_STEPS.filter((s) => !isExtra(s) || { arms, hands }[s] || c.job?.[s]);
    let reached = false;
    const at = (complete: boolean): Progress["state"] => {
      if (complete) return "done";
      const first = !reached;
      reached = true;
      return !first || !making || making === "stopped" ? "waiting" : making === "running" ? "working" : "failed";
    };
    const progress: Progress[] = steps.map((step) => {
      const total = stepCalls(step, behind, front).length, done = total - left(run, step, f).length;
      return { step, done, total, state: at(done === total) };
    });
    const rigged = c.stage === "done" && !making, large = (await pixelsOf(join(run.dir, "sheet.png"))) > LARGE;
    progress.push({ step: "rig", done: Number(rigged), total: 1, state: at(rigged) });
    return {
      ...c, arms, hands,
      spentUsd: await run.ledger.totalUsd(),
      warnings: warningsIn(await run.events()),
      prices: {
        read: READ_USD, draw: estimateStep("drawing", { behind }),
        parts: PARTS.reduce((sum, step) => sum + estimateStep(step, { behind, front, large, done: run.isDone }), 0),
        make: steps.reduce((sum, step) => sum + estimateStep(step, { behind, front, large, done: run.isDone }), 0),
        redo: Object.fromEntries(REDO_STEPS.map((step) => [step, REDONE_WITH[step].filter((s) => !isExtra(s) || s === step || { arms, hands }[s]).reduce((sum, s) => sum + estimateStep(s, { behind, front, large }), 0)])) as Record<RedoStep, number>,
      },
      progress, files,
    };
  }
  const get = async (id: string) => view(await all.get(id));
  /** In order, so that nobody sees the work going backwards. */
  const show = (id: string) => telling(async () => tell({ type: "character", view: await get(id) })).catch(() => {});
  async function changed(c: Character): Promise<View> {
    void show(c.id);
    return view(c);
  }

  const refsOf = (run: Run, c: Character): Promise<Rgba[]> => Promise.all(c.pictures.map((n) => run.read(`refs/${n}.png`)));
  const idleOnly = (c: Character) => { if (c.job?.state === "running") throw new Error("This character is already being worked on."); };
  const beforeMaking = (c: Character) => {
    idleOnly(c);
    if (c.stage === "making" || c.stage === "done") throw new Error("The flat drawing can no longer be changed for this character. Make a new character instead.");
  };

  /** Why work ended early, for the person or agent who started it. */
  function reason(e: Error, by: By, id: string): Pick<Job, "state" | "why"> {
    const cause = e.cause instanceof Error ? e.cause : e;
    if (!(cause instanceof LimitError)) return { state: "failed", why: cause.message };
    // Not what is left: that was counted while other pictures were still on their way.
    const next = `does not cover the next picture, about ${dollars(cause.needUsd)}.`;
    return { state: "stopped", why: by === "agent" && cause.budget === agents
      ? `What agents may spend ${next} The person can raise that in the studio.`
      : `This character's ${dollars(limits.get(id)!)} limit ${next} Raise the limit to go on.` };
  }

  /**
   * Check a paid piece of work, mark it as running, and do it in the background. `check` sees the character as it is
   * at that moment and gives the job, so two presses cannot both get through.
   */
  async function start(
    id: string, by: By, { agreedUsd }: Paid, check: (c: Character, run: Run) => Job, price: (v: View) => number,
    work: (c: Character, run: Run, p: ImageProvider, read: (pictures: Rgba[]) => Promise<Findings>) => Promise<void>,
  ): Promise<View> {
    const images = provider(), sheets = reader(), run = await all.run(id);
    const claimed = await all.update(id, async (c) => {
      idleOnly(c);
      const job = check(c, run), usd = price(await view(c));
      if (by === "agent" && usd > agents.leftUsd + 1e-9)
        throw new Error(`This costs about ${dollars(usd)}, and agents have ${dollars(agents.leftUsd)} left to spend. The person can raise that in the studio.`);
      if (typeof agreedUsd !== "number" || !(agreedUsd >= usd - 0.005)) throw new Error(`The price is now about ${dollars(usd)}. Please check it again.`);
      if (job.what === "redo") await all.savingModel(() => all.pin(c));
      c.job = job;
    });
    limits.set(id, claimed.limitUsd);

    const budgets = [new Budget(() => limits.get(id)!, await run.ledger.totalUsd()), ...(by === "agent" ? [agents] : [])];
    const record = (label: string, images: number, costUsd: number) => run.ledger.record({ label, provider: "gemini", images, costUsd, at: new Date().toISOString() });
    const uncertain = (label: string, usd: number) => record(`${label} (no usable answer)`, 0, usd);
    const open = (label: string, usd: number) => run.ledger.open({ label, usd, by });
    const settled = async <T>(label: string, paid: Promise<T>): Promise<T> => {
      try { return await paid; } catch (e) {
        await run.ledger.close(label);
        throw e;
      } finally {
        if (by === "agent") settings = await file.update((s) => { s.agentSpentUsd = agents.spentUsd; });
      }
    };
    const limited = withBudget({ name: images.name, generate: async (req) => { await open(req.label, estimateCall(req)); return images.generate(req); } }, budgets, uncertain);
    const read = async (pictures: Rgba[]) => {
      const { findings, costUsd } = await settled("read", spend(budgets, READ_USD, "read", uncertain, async () => { await open("read", READ_USD); return sheets.read(pictures); }));
      await record("read", 0, costUsd);
      return findings;
    };
    run.confirm = async () => true;
    const mark = run.markDone.bind(run);
    run.markDone = async (m) => { await mark(m); void show(id); };

    const job = work(claimed, run, { name: limited.name, generate: (req) => settled(req.label, limited.generate(req)) }, read)
      .then(() => all.update(id, (c) => { c.job = null; }), (e: Error) => all.update(id, (c) => { c.job = { ...c.job!, ...reason(e, by, id) }; }))
      .then(() => show(id), () => {});
    working.add(job);
    void job.finally(() => working.delete(job));
    return changed(claimed);
  }

  /** Everything still missing after the flat drawing, and then the rig. */
  async function finish(c: Character, run: Run, p: ImageProvider): Promise<void> {
    const f = c.findings!;
    await stepSplit(run, p, MAKER, behindOf(f), false, f.screen?.what);
    await requireFace(run);
    await stepFill(run, p, MAKER);
    if (c.job!.parts) return;
    await stepStates(run, p, MAKER, f.mouth, Boolean(f.screen));
    await stepAngles(run, p, MAKER, await refsOf(run, c), f.screen?.side);
    if (c.job!.arms) {
      await stepArms(run, p, MAKER);
      await requireArms(run);
    }
    if (c.job!.hands) {
      const { hand, joints } = (await armsOf(run))!.img_left;
      await stepHands(run, p, MAKER, hand, joints.wrist);
      await requireHands(run);
    }
    // From here on the model folder with this name is this character's own, also after a crash.
    await all.update(c.id, (x) => {
      if (!x.ours && existsSync(join(modelsDir, x.name))) throw new Error(`Another character called "${x.name}" was added in the meantime. Rename its folder in models, then try again.`);
      x.ours = true;
    });
    const old = c.versions.length ? await openModel(c.name).then((m) => m.model, () => null) : null; // only for the name of the version
    const had: Partial<Record<RedoStep, boolean>> = { arms: Boolean(old?.rig.arms), hands: Boolean(old?.parts.some((x) => x.role === "hand" && x.state !== "relaxed")) };
    const { warnings } = await importInBackground(run.dir, modelsDir, { name: c.name, ears: f.animalEars ? "front" : "behind", ...(f.screen && { screen: f.screen.side }), replace: true, leave: true });
    await all.savingModel(() => replaceModel(modelsDir, c.name));
    for (const message of warnings) await run.log({ event: "import_warning", warn: true, message });
    const { what, step } = c.job!;
    await all.keepVersion(c.id, what !== "redo" ? "Made" : isExtra(step!) && !had[step] ? `${REDONE[step]} added` : `${REDONE[step!]} made again`);
    await all.update(c.id, (x) => { x.stage = "done"; });
    tell({ type: "models" });
    tell({ type: "model", name: c.name, pictures: true });
  }

  async function openModel(name: string): Promise<{ dir: string; model: Model }> {
    const dir = join(modelsDir, name);
    if (!/^[\w-]+$/.test(name) || !existsSync(join(dir, "model.json"))) throw new Error("There is no such character");
    return { dir, model: checkModel(JSON.parse(await readFile(join(dir, "model.json"), "utf8"))) };
  }
  const models = async () => (await readdir(modelsDir).catch(() => [])).filter((n) => /^[\w-]+$/.test(n) && existsSync(join(modelsDir, n, "model.json"))).sort();

  return {
    models,
    // One damaged character should not hide the others.
    list: async () => ({ characters: (await Promise.all((await all.list()).map((c) => view(c).catch(() => null)))).filter((v) => v !== null), models: await models() }),
    get,
    create: async (name: string) => changed(await all.create(name)),
    addPicture: async (id: string, picture: Buffer) => {
      beforeMaking(await all.get(id));
      return changed(await all.addPicture(id, picture));
    },
    removePicture: async (id: string, n: number) => {
      beforeMaking(await all.get(id));
      return changed(await all.removePicture(id, n));
    },

    /** Let Google list what the pictures show. */
    read: (id: string, by: By, paid: Paid) => start(id, by, paid, (c) => {
      beforeMaking(c);
      if (!c.pictures.length) throw new Error("Add a picture of the character first");
      return { what: "read", by, state: "running" };
    }, (v) => v.prices.read, async (c, run, _p, read) => {
      const findings = await read(await refsOf(run, c));
      await all.update(id, (x) => {
        // Only the person says what stands in front, so reading does not take it away.
        x.findings = { ...findings, ...(x.findings?.screen && { screen: x.findings.screen }) };
        if (x.stage === "sheet") x.stage = "findings";
      });
    }),
    setFindings: async (id: string, f: Findings) => changed(await all.update(id, (c) => {
      beforeMaking(c);
      c.findings = checkFindings(f);
      if (c.stage === "sheet") c.stage = "findings";
    })),

    /** Make a flat drawing from the pictures, or change an earlier one. */
    draw: (id: string, by: By, { change, from, ...paid }: Paid & { change?: string; from?: number }) => start(id, by, paid, (c) => {
      beforeMaking(c);
      if (!c.pictures.length) throw new Error("Add a picture of the character first");
      if (!c.findings) throw new Error("Describe the character first, or let Google read the sheet");
      if (change !== undefined && (typeof change !== "string" || !change.trim() || change.length > 500)) throw new Error("Say what to change, in up to 500 characters");
      if (change !== undefined && !c.drawings.some((d) => d.n === (from ?? c.drawings.at(-1)?.n))) throw new Error("There is no such drawing to change");
      return { what: "draw", by, state: "running" };
    }, (v) => v.prices.draw, async (c, run, p) => {
      const n = (c.drawings.at(-1)?.n ?? 0) + 1, base = change === undefined ? undefined : await run.read(`drawings/${from ?? n - 1}.png`);
      await run.log({ event: "started" });
      await stepDrawing(run, p, MAKER, n, change === undefined ? drawingPrompt(c.findings!) : changePrompt(change), await refsOf(run, c), base);
      await all.update(id, (x) => {
        x.drawings.push({ n, ...(change !== undefined && { change: change.trim() }) });
        x.stage = "drawing";
      });
    }),
    /** Take a finished picture as the drawing, as it is. */
    usePicture: async (id: string, n: number) => {
      const run = await all.run(id);
      return changed(await all.update(id, async (c) => {
        beforeMaking(c);
        if (!c.pictures.includes(n)) throw new Error("There is no such picture");
        if (!c.findings) throw new Error("Describe the character first, or let Google read the sheet");
        const img = await run.read(`refs/${n}.png`), { width, height } = img, size = Math.min(1, LONG_SIDE / Math.max(width, height), Math.sqrt(LARGE / (width * height)));
        if (maskArea(maskFromAlpha(img, 10)) > 0.95 * width * height) throw new Error("This picture has no see-through background, so the background would become part of the character. Let Google make a flat drawing from it instead.");
        if (Math.min(width, height) < 64 || maskArea(maskFromAlpha(img, 128)) < 0.02 * width * height) throw new Error("There is next to nothing to see on this picture. Please choose another one.");
        const at = (c.drawings.at(-1)?.n ?? 0) + 1;
        await run.write(`drawings/${at}.png`, await resizeTo(img, Math.floor(width * size + 1e-6), Math.floor(height * size + 1e-6)));
        c.drawings.push({ n: at });
        c.stage = "drawing";
      }));
    },
    accept: async (id: string, by: By, n: number) => {
      if (by === "agent" && settings.acceptMyself) throw new Error("The person accepts the drawing in the studio. Ask them to look at it there.");
      const { dir } = await all.run(id);
      return changed(await all.update(id, async (c) => {
        beforeMaking(c);
        if (!c.drawings.some((d) => d.n === n)) throw new Error("There is no such drawing");
        await copyFile(join(dir, `drawings/${n}.png`), join(dir, "sheet.png"));
        c.accepted = n;
      }));
    },

    /** Make everything that is still missing: at first all of it, later what a stop or a failure left open. */
    make: (id: string, by: By, { parts, ...paid }: Paid & { /** Stop when the parts are there. */ parts?: boolean }) => start(id, by, paid, (c) => {
      if (c.stage === "done" && !c.job) throw new Error("This character is finished. You can make one step again.");
      if (c.accepted === null) throw new Error("Accept a flat drawing first");
      const again = c.job?.what === "redo" ? c.job : null;
      if (parts && again) throw new Error("This character already has its parts");
      if (c.stage !== "done") c.stage = "making";
      return { what: again ? "redo" : "make", ...(again && { step: again.step, ...(again.arms && { arms: true as const }), ...(again.hands && { hands: true as const }) }), ...(parts && { parts: true as const }), by, state: "running" };
    }, (v) => (parts ? v.prices.parts : v.prices.make), finish),
    redo: (id: string, by: By, { step, ...paid }: Paid & { step: RedoStep }) => start(id, by, paid, (c, run) => {
      if (!REDO_STEPS.includes(step)) throw new Error(`You can make again: ${REDO_STEPS.join(", ")}`);
      if (c.stage !== "done") throw new Error("This character is not finished yet");
      if (c.job) throw new Error("Finish or undo the last change first");
      if (isExtra(step) && c.findings?.screen) throw new Error("The arms of a character at a screen cannot be made separate parts yet");
      const has = extras(run);
      if (step === "hands" && !has.arms) throw new Error("Add arms first. Hand shapes need arms to hold them.");
      return { what: "redo", step, ...((step === "arms" || has.arms) && { arms: true as const }), ...((step === "hands" || has.hands) && { hands: true as const }), by, state: "running" };
    }, (v) => v.prices.redo[step], async (c, run, p) => {
      await run.log({ event: "started" });
      // The version that is being replaced has copies of all this.
      await run.reset((m) => REDONE_WITH[step].includes(m.step as RedoStep));
      await finish(c, run, p);
    }),

    undo: (id: string) => go(id, (c) => {
      const at = c.versions.findIndex((v) => v.n === c.version);
      // After a change that did not finish, going back means dropping it.
      const to = c.job?.what === "redo" ? at : at - 1;
      if (to < 0) throw new Error("There is nothing to undo");
      return c.versions[to].n;
    }),
    redoUndone: (id: string) => go(id, (c) => {
      const next = c.versions[c.versions.findIndex((v) => v.n === c.version) + 1];
      if (!next || c.job) throw new Error("There is nothing to bring back");
      return next.n;
    }),

    /** Only for the person. */
    setLimit: async (id: string, usd: number) => {
      const c = await all.update(id, (x) => { x.limitUsd = money(usd, "The limit"); });
      limits.set(id, c.limitUsd);
      return changed(c);
    },
    settings: async (): Promise<StudioSettings> => ({ ...settings }),
    /** Only for the person. */
    changeSettings: async ({ agentLimitUsd, acceptMyself }: Partial<StudioSettings>): Promise<StudioSettings> => {
      if (agentLimitUsd !== undefined) money(agentLimitUsd, "The limit for agents");
      if (acceptMyself !== undefined && typeof acceptMyself !== "boolean") throw new Error("Accepting drawings yourself is either on or off");
      settings = await file.update((s) => {
        if (agentLimitUsd !== undefined) s.agentLimitUsd = agentLimitUsd;
        if (acceptMyself !== undefined) s.acceptMyself = acceptMyself;
      });
      return { ...settings };
    },

    ...createProps(openModel, all.savingModel, tell),
    ...createOutfits(openModel, all.savingModel, tell),
    /** What is left out stays as it is. */
    setTracking: (name: string, change: Partial<Tracking>): Promise<Tracking> => all.savingModel(async () => {
      const { dir, model } = await openModel(name);
      const next = checkTracking({ ...model.tracking, ...change });
      if (change.gain && Object.keys(change.gain).length) next.gain = { ...model.tracking.gain, ...change.gain };
      model.tracking = next;
      await writeWhole(join(dir, "model.json"), JSON.stringify(model));
      tell({ type: "model", name });
      return model.tracking;
    }),
    /** One picture of a character being made, such as `drawings/1.png`. */
    picture: async (id: string, file: string): Promise<Buffer> => {
      const { dir } = await all.run((await all.get(id)).id);
      const png = PICTURE.test(file) ? await readFile(join(dir, file)).catch(() => null) : null;
      if (!png) throw new Error(`There is no picture "${file}"`);
      return png;
    },
    inspect: async (name: string) => inspect((await openModel(name)).model),
    quality: async (name: string) => {
      const { dir, model } = await openModel(name);
      const findings = await checkFinish(model, m => loadTextures(dir,m));
      return { passed: findings.length === 0, findings };
    },
    preview: async (name: string, pose: Partial<Pose>, options: Preview = {}, animate = false) =>
      preview(await openModel(name),checkPose(pose),options,animate),
    compare: async (name: string, pose: Partial<Pose>, options: Preview, snapshot?: string, other?: string) => {
      if (!!snapshot === !!other) throw new Error("Give one snapshot ID or one other character.");
      const left = snapshot ? await all.snapshots.open(name,snapshot) : await openModel(other!);
      const base = checkPose(pose);
      return pair(await preview(left,base,options),await preview(await openModel(name),base,options));
    },
    snapshot: (name: string) => all.savingModel(async () => {
      await openModel(name);
      return all.snapshots.save(name);
    }),
    snapshots: (name: string) => all.snapshots.list(name),
    restore: async (name: string, id: string) => {
      const saved = await all.restore(name,id);
      tell({ type: "models" });
      tell({ type: "model", name, pictures: true });
      return saved;
    },
    physics: (name: string, change: Partial<Model["rig"]["swing"]>) => all.savingModel(async () => {
      const { dir, model } = await openModel(name);
      if (!Object.keys(change).length) throw new Error("Choose hair, behind, soft, reactions or followThrough.");
      const before = await all.snapshots.save(name);
      model.rig.swing = { ...model.rig.swing, ...change };
      await writeWhole(join(dir,"model.json"),JSON.stringify(checkModel(model)));
      tell({type:"model",name});
      return { physics:model.rig.swing, previous:before.id };
    }),
    /** Show a pose on open pages, or let the character go again. */
    pose: async (name: string, pose: Partial<Pose> | null): Promise<void> => {
      await openModel(name);
      tell({ type: "pose", name, pose: pose && checkPose(pose) });
    },

    /** Resolves when nothing is being worked on. */
    idle: async (): Promise<void> => {
      while (working.size) await Promise.all(working);
      await telling(async () => {});
    },
  };

  async function go(id: string, choose: (c: Character) => number): Promise<View> {
    const c = await all.useVersion(id, choose);
    tell({ type: "model", name: c.name, pictures: true });
    return changed(c);
  }
}
