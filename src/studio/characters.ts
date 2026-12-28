import { constants, existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { Findings } from "../maker/pipeline/parts.ts";
import { Run } from "../maker/pipeline/run.ts";
import type { RedoStep } from "../maker/pipeline/steps.ts";
import { oneAtATime, writeWhole } from "../files.ts";
import { replaceModel, swapIn } from "./import.ts";
import { Snapshots, verifyModel } from "./snapshots.ts";

export type Stage = "sheet" | "findings" | "drawing" | "making" | "done";
export type By = "person" | "agent";
export type Job = { what: "read" | "draw" | "make" | "redo"; step?: RedoStep; /** The work includes moving arms, and hand shapes. */ arms?: true; hands?: true; /** Only the parts, for now. */ parts?: true; by: By; state: "running" | "stopped" | "failed"; why?: string };

/** A character made in the studio, from its reference sheet to its finished versions. */
export type Character = {
  format: 1;
  /** The name of its folder in out/. */
  id: string;
  name: string;
  stage: Stage;
  /** Numbers of the pictures in refs/. */
  pictures: number[];
  findings: Findings | null;
  drawings: { n: number; change?: string }[];
  accepted: number | null;
  limitUsd: number;
  job: Job | null;
  versions: { n: number; what: string; at: string; snapshot?: string }[];
  version: number | null;
  /** The model folder with this name was made from this character. */
  ours?: boolean;
  /** Set while an earlier version is being put back. */
  restoring?: number;
};

/** What a version holds. Google's own answers, the costs and the log belong to all versions. */
const DERIVED = ["parts", "filled", "sides", "states", "angles", "hands", "masks", "extras", "done", "sheet.png"];
export const MAX_BYTES = 20 * 1024 * 1024;
const MAX_PICTURES = 6, MAX_PIXELS = 50_000_000, LONG_SIDE = 2048;

/** Check a picture, turn it upright and shrink it. */
export async function readPicture(file: Buffer): Promise<Buffer> {
  if (file.length > MAX_BYTES) throw new Error("That picture is larger than 20 MB");
  const info = file.length ? await sharp(file, { limitInputPixels: false }).metadata().catch(() => null) : null;
  if (!info || !["png", "jpeg", "webp"].includes(info.format ?? "")) throw new Error("That is not a picture the studio can read. Use PNG, JPEG or WebP.");
  if (info.width! * info.height! > MAX_PIXELS) throw new Error("That picture has more than 50 megapixels");
  return sharp(file).rotate().toColourspace("srgb").resize({ width: LONG_SIDE, height: LONG_SIDE, fit: "inside", withoutEnlargement: true }).png().toBuffer()
    .catch(() => { throw new Error("That picture is damaged"); });
}

// Copies share their disk space with the original where the file system can do that.
const copy = (from: string, to: string) => cp(from, to, { recursive: true, mode: constants.COPYFILE_FICLONE });

export class Characters {
  readonly snapshots: Snapshots;
  private outDir: string;
  private modelsDir: string;
  private creating = oneAtATime();
  /** Changes to files in models/ take turns, or one would undo the other. */
  readonly savingModel = oneAtATime();
  private queues = new Map<string, ReturnType<typeof oneAtATime>>();
  constructor(outDir: string, modelsDir: string) {
    this.snapshots = new Snapshots(outDir, modelsDir);
    this.outDir = outDir;
    this.modelsDir = modelsDir;
  }

  private queue(id: string) {
    if (!this.queues.has(id)) this.queues.set(id, oneAtATime());
    return this.queues.get(id)!;
  }
  private file = (id: string) => join(this.outDir, id, "character.json");
  private save = (c: Character) => writeWhole(this.file(c.id), JSON.stringify(c, null, 2));

  async list(): Promise<Character[]> {
    const folders = (await readdir(this.outDir).catch(() => [])).filter((id) => /^[\w-]+$/.test(id) && existsSync(this.file(id))).sort();
    // One damaged file should not hide all other characters.
    return (await Promise.all(folders.map((id) => this.get(id).catch(() => null)))).filter((c) => c !== null);
  }

  async get(id: string): Promise<Character> {
    if (!/^[\w-]+$/.test(id) || !existsSync(this.file(id))) throw new Error("There is no such character");
    return JSON.parse(await readFile(this.file(id), "utf8"));
  }

  run = (id: string): Promise<Run> => Run.open(this.outDir, id).then((run) => { run.quiet = true; return run; });

  create(name: string): Promise<Character> {
    return this.creating(async () => {
      if (!/^[\w-]{1,40}$/.test(name)) throw new Error("A name can only have letters, numbers, - and _, up to 40 of them");
      const taken = [...(await readdir(this.modelsDir).catch(() => [])), ...(await this.list()).map((c) => c.name)];
      if (taken.some((t) => t.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a character called "${name}". Pick another name.`);
      const run = await Run.open(this.outDir);
      const c: Character = {
        format: 1, id: run.id, name, stage: "sheet", pictures: [], findings: null, drawings: [], accepted: null, limitUsd: 5, job: null, versions: [], version: null,
      };
      await this.save(c);
      return c;
    });
  }

  /** Change a character. When `change` throws, nothing is written. */
  update(id: string, change: (c: Character) => void | Promise<void>): Promise<Character> {
    return this.queue(id)(async () => {
      const c = await this.get(id);
      await change(c);
      await this.save(c);
      return c;
    });
  }

  async addPicture(id: string, file: Buffer): Promise<Character> {
    const png = await readPicture(file);
    return this.update(id, async (c) => {
      if (c.pictures.length >= MAX_PICTURES) throw new Error(`A character can have ${MAX_PICTURES} pictures at most`);
      const n = Math.max(0, ...c.pictures) + 1, refs = join(this.outDir, id, "refs");
      await mkdir(refs, { recursive: true });
      await writeFile(join(refs, `${n}.png`), png);
      c.pictures.push(n);
    });
  }

  async removePicture(id: string, n: number): Promise<Character> {
    return this.update(id, async (c) => {
      if (!c.pictures.includes(n)) throw new Error("There is no such picture");
      c.pictures = c.pictures.filter((p) => p !== n);
    });
  }

  /** The saved build may predate later hand edits. Pin the actual folder to the current version. */
  async pin(c: Character) {
    const current = c.versions.find(v => v.n === c.version);
    if (current && existsSync(join(this.modelsDir,c.name,"model.json")))
      current.snapshot = (await this.snapshots.save(c.name)).id;
  }

  /** A restore cannot share the staging folder with an ongoing rebuild. */
  async restore(name: string, id: string) {
    const owner = (await this.list()).find(c => c.name === name);
    const run = () => this.savingModel(() => this.snapshots.restore(name,id));
    if (!owner) return run();
    return this.queue(owner.id)(async () => {
      const current = await this.get(owner.id);
      if (current.job || current.restoring) throw new Error("Finish or undo the current job first.");
      return run();
    });
  }

  /** Remember how the character is now. Versions that were undone make way. */
  keepVersion(id: string, what: string): Promise<Character> {
    return this.update(id, async (c) => {
      const dir = join(this.outDir, id), all = join(dir, "versions");
      const n = Math.max(0, ...(await readdir(all).catch(() => [])).map(Number).filter(Number.isInteger)) + 1, to = join(all, String(n));
      await mkdir(join(to, "run"), { recursive: true });
      for (const name of DERIVED) if (existsSync(join(dir, name))) await copy(join(dir, name), join(to, "run", name));
      await copy(join(this.modelsDir, c.name), join(to, "model"));
      const at = c.versions.findIndex((v) => v.n === c.version);
      c.versions = [...c.versions.slice(0, at + 1), { n, what, at: new Date().toISOString() }];
      c.version = n;
    });
  }

  /**
   * Go to another version. `choose` sees the character as it is at that moment, and nobody else can change it before the
   * other version is in place. The model keeps the tracking settings it has now.
   */
  useVersion(id: string, choose: (c: Character) => number): Promise<Character> {
    return this.queue(id)(() => this.savingModel(async () => {
      const c = await this.get(id);
      if (c.job?.state === "running") throw new Error("This character is already being worked on.");
      const n = choose(c);
      const target = c.versions.find(v => v.n === n);
      if (!target) throw new Error("There is no such version");
      if (c.restoring && c.restoring !== n) throw new Error("Restart the studio to finish restoring first.");
      if (!c.restoring) await this.pin(c);
      const dir = join(this.outDir, id), from = join(dir, "versions", String(n));
      const source = target.snapshot ? (await this.snapshots.open(c.name,target.snapshot)).dir : join(from,"model");
      const fresh = join(this.modelsDir, `.new-${c.name}`);
      await rm(fresh, { recursive: true, force: true });
      await copy(source,fresh);
      const restored = await verifyModel(fresh);
      // Do not merge the older version's expressions or props over hand-edited artwork.
      const current = join(this.modelsDir,c.name,"model.json");
      if (target.snapshot && existsSync(current)) {
        const tracking = JSON.parse(await readFile(current,"utf8")).tracking;
        if (JSON.stringify(restored.tracking) !== JSON.stringify(tracking)) {
          restored.tracking = tracking;
          await writeWhole(join(fresh,"model.json"), JSON.stringify(restored));
          await verifyModel(fresh);
        }
      }
      // Persist both the outgoing snapshot and the target before touching the run.
      c.restoring = n;
      await this.save(c);
      for (const name of DERIVED) {
        await rm(join(dir, name), { recursive: true, force: true });
        if (existsSync(join(from, "run", name))) await copy(join(from, "run", name), join(dir, name));
      }
      if (target.snapshot) await swapIn(this.modelsDir,c.name);
      else await replaceModel(this.modelsDir,c.name);
      c.version = n;
      c.job = null;
      delete c.restoring;
      await this.save(c);
      return c;
    }));
  }

  /** Finish what a crash cut off. */
  async recover(): Promise<void> {
    for (const c of await this.list()) if (c.restoring) await this.useVersion(c.id, () => c.restoring!);
  }
}
