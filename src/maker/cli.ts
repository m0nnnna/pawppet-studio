import { existsSync, realpathSync } from "node:fs";
import { rm, rmdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadSettings, type Settings } from "./config.ts";
import { loadRgba } from "../images.ts";
import { askYesNo, confirmSpend, Run, type RunOptions } from "./pipeline/run.ts";
import { stepAngles, stepFill, stepSheet, stepSmalls, stepSplit, stepStates, type StepResult } from "./pipeline/steps.ts";
import { AgentJobProvider } from "./provider/agent.ts";
import { GeminiProvider } from "./provider/gemini.ts";
import type { ImageProvider } from "./provider/types.ts";
import { writeReport } from "./report.ts";

const COMMANDS = ["sheet", "split", "smalls", "fill", "states", "angles", "report", "all"];
const USAGE = `Usage: npm run spike -- <command> [options]
Commands: ${COMMANDS.join(", ")}
  --prompt "..."          who the character is
  --ref <file>            reference image, can be repeated
  --accessories "a, b"    items to cut out separately
  --behind tail           something behind the body to split off (tail, wings)
  --run <id>              continue an earlier run (the folder name in out/)
  --provider gemini|agent who makes the images (default gemini)
  --size 1K|2K            image size (default 1K)
  --yes                   don't ask before paid steps
  --force                 redo finished steps
  --agent-timeout <min>   how long to wait for an agent (default 30)`;

type Deps = {
  cwd: string;
  env: NodeJS.ProcessEnv;
  provider?: ImageProvider;
  ask?: (question: string) => Promise<boolean>;
  say?: (message: string) => void;
};

export async function main(argv: string[], deps: Deps): Promise<void> {
  const { cwd, ask = askYesNo, say = console.log } = deps;
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      prompt: { type: "string" }, ref: { type: "string", multiple: true }, accessories: { type: "string" }, behind: { type: "string" }, run: { type: "string" },
      provider: { type: "string" }, size: { type: "string" }, "agent-timeout": { type: "string" },
      yes: { type: "boolean" }, force: { type: "boolean" }, help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return say(USAGE);
  const [command] = positionals;
  if (positionals.length !== 1 || !COMMANDS.includes(command)) throw new Error(`Pick one command.\n${USAGE}`);

  const outDir = join(cwd, "out");
  const startsRun = command === "sheet" || command === "all";
  if (!startsRun && !values.run) throw new Error(`"${command}" needs --run <id>, the name of a folder in out/`);
  if (command === "report") return say(`Report: ${await writeReport(await Run.open(outDir, values.run))}`);

  // Check everything that can be checked before creating a run or spending anything.
  const existing = values.run === undefined ? null : await Run.open(outDir, values.run);
  const options: RunOptions = { ...(await existing?.options()) };
  for (const key of ["provider", "size", "prompt", "accessories", "behind"] as const) if (values[key] !== undefined) options[key] = values[key];
  if (values.ref) options.ref = values.ref.map((file) => resolve(cwd, file));
  const settings: Settings = { ...loadSettings({ ...values, ...options }, deps.env, cwd), outDir, jobsDir: join(cwd, "jobs") };
  const needsSheet = startsRun && (!existing?.isDone("sheet") || settings.force);
  const needsAngles = command === "angles" || (command === "all" && !["left", "right", "up", "down"].every((a) => existing?.isDone(`angle-${a}`)));
  const refs = await Promise.all(
    // The sheet cannot be drawn without its references. The turned heads can, if one has been moved since.
    (needsSheet ? (options.ref ?? []) : needsAngles ? (options.ref ?? []).filter((path) => values.ref || existsSync(path)) : []).map(async (path) => {
      const file = basename(path);
      if (!existsSync(path)) throw new Error(`Reference image not found: ${file}`);
      return loadRgba(path).catch((e) => { throw new Error(`Could not read ${file}: ${e.message}`); });
    }),
  );
  const accessories = (options.accessories ?? "").split(",").map((a) => a.trim()).filter(Boolean);
  if (command === "smalls" && !accessories.length) throw new Error('"smalls" needs --accessories "earrings, hair clip"');
  if (needsSheet && !options.prompt?.trim() && !refs.length) throw new Error("Describe the character with --prompt, or give a picture with --ref");

  const provider = deps.provider ?? (settings.provider === "agent"
    ? new AgentJobProvider(settings.jobsDir, { timeoutMs: settings.agentTimeoutMs })
    : new GeminiProvider(settings.apiKey!, settings.model));
  const run = existing ?? (await Run.open(outDir));
  run.confirm = (usd, what, yes) => confirmSpend(usd, what, yes, ask);
  await run.saveOptions(options);
  say(`Run ${run.id} (${run.dir})`);
  if (settings.size === "2K" && settings.provider === "gemini")
    say("Note: 2K sheets are taller than 2048 px. Google may refuse masked edits (fill, states) at that size; nobody has tried it here yet. 1K is safe.");

  const steps: Record<string, () => Promise<StepResult>> = {
    sheet: () => stepSheet(run, provider, settings, options.prompt ?? "", refs),
    split: () => stepSplit(run, provider, settings, options.behind?.trim()),
    smalls: () => stepSmalls(run, provider, settings, accessories),
    fill: () => stepFill(run, provider, settings),
    states: () => stepStates(run, provider, settings),
    angles: () => stepAngles(run, provider, settings, refs),
  };
  for (const name of command === "all" ? Object.keys(steps) : [command]) {
    if ((await steps[name]()) === "declined") {
      say(`Stopped before "${name}", nothing was spent on it.`);
      if (!existing && name === "sheet") {
        await rm(join(run.dir, "options.json"));
        await rmdir(run.dir);
      }
      return;
    }
    if (command === "all" && name === "sheet" && !settings.yes) {
      say(`Sheet: ${join(run.dir, "sheet.png")}`);
      if (!(await ask("Split this sheet into parts?")))
        return say(`Stopped. For a new drawing: npm run spike -- sheet --run ${run.id} --force --prompt "..."\nTo go on with this one: npm run spike -- all --run ${run.id}`);
    }
  }
  if (command === "all") say(`Report: ${await writeReport(run)}\nSpent about $${(await run.ledger.totalUsd()).toFixed(2)}`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2), { cwd: process.cwd(), env: process.env }).catch((e) => {
    console.error(`\n${e.message}`);
    process.exitCode = 1;
  });
