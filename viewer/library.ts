import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { oneAtATime, writeWhole } from "../src/files.ts";
import { openCharacter } from "../src/live/character-file.ts";
import { createOutfits, type OutfitStore } from "../src/live/outfits.ts";
import { createProps, type PropStore } from "../src/live/props.ts";
import { checkModel, checkTracking, type Tracking } from "../src/model/format.ts";
import { keepOutfits } from "../src/model/outfits.ts";
import { keepProps } from "../src/model/props.ts";

export type Library = {
  list(): Promise<string[]>;
  /** Keep the character in this file, in the place of an older one with the same name. Gives its name. */
  add(bytes: Uint8Array): Promise<{ name: string; replaced: boolean }>;
  remove(name: string): Promise<void>;
  setTracking(name: string, change: Partial<Tracking>): Promise<Tracking>;
} & PropStore & OutfitStore;

/** Windows does not let go of a folder while one of its files is being read. */
async function move(from: string, to: string): Promise<void> {
  for (let tries = 0; ; tries++) {
    try { return await rename(from, to); } catch (e) {
      if (tries === 20 || !["EPERM", "EBUSY", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

/** The characters this person has, each in a folder of its own. */
export async function createLibrary(dir: string, tell: Parameters<typeof createProps>[2] = () => {}): Promise<Library> {
  const queue = oneAtATime(), all = { recursive: true, force: true, maxRetries: 5 } as const;
  const list = async () => (await readdir(dir)).filter((n) => /^[\w-]+$/.test(n)).sort((a, b) => a.localeCompare(b, "en"));
  const find = async (name: string) => {
    const found = (await list()).find((n) => n === name);
    if (!found) throw new Error(`There is no character called "${name}".`);
    return join(dir, found);
  };

  await mkdir(dir, { recursive: true });
  // It may have been stopped in the middle of replacing one.
  const had = await list();
  for (const left of await readdir(dir)) {
    if (left.startsWith(".new-")) await rm(join(dir, left), all);
    if (!left.startsWith(".old-")) continue;
    const name = left.slice(5);
    if (had.some((n) => n.toLowerCase() === name.toLowerCase())) await rm(join(dir, left), all);
    else await move(join(dir, left), join(dir, name));
  }

  const opened = async (name: string) => { const at = await find(name); return { dir: at, model: checkModel(JSON.parse(await readFile(join(at, "model.json"), "utf8"))) }; };

  return {
    list,
    add: (bytes) => queue(async () => {
      const { model: given, files } = openCharacter(bytes), { name } = given;
      let model = given;
      const before = (await list()).find((n) => n.toLowerCase() === name.toLowerCase());
      if (before) {
        const old = await readFile(join(dir, before, "model.json"), "utf8").then((t) => checkModel(JSON.parse(t))).catch(() => null);
        if (old) {
          model = keepOutfits({ ...model, tracking: old.tracking }, old, false).model;
          const kept = keepProps(model, old, false);
          // Without one of the added pictures the character itself still has to open.
          const added = await Promise.all(kept.files.map(async (f) => [f, new Uint8Array(await readFile(join(dir, before, f)))] as const)).catch(() => null);
          if (added) model = kept.model;
          for (const [f, data] of added ?? []) files.set(f, data);
        }
      }
      const fresh = join(dir, `.new-${name}`), old = join(dir, `.old-${before}`);
      try {
        await rm(fresh, all);
        await mkdir(join(fresh, "parts"), { recursive: true });
        for (const [file, data] of files) await writeFile(join(fresh, file), data);
        await writeFile(join(fresh, "model.json"), JSON.stringify(model));
        if (before) {
          await rm(old, all);
          await move(join(dir, before), old);
        }
        await move(fresh, join(dir, name)).catch(async (e) => {
          if (before) await move(old, join(dir, before));
          throw e;
        });
      } catch (e) {
        await rm(fresh, all).catch(() => {});
        throw (e as NodeJS.ErrnoException).code === "ENOSPC" ? new Error("There is not enough free space on this computer for this character.") : e;
      }
      if (before) await rm(old, all).catch(() => {}); // cleared up at the next start
      return { name, replaced: before !== undefined };
    }),
    ...createProps(opened, queue, tell),
    ...createOutfits(opened, queue, tell),
    remove: (name) => queue(async () => rm(await find(name), all)),
    setTracking: (name, change) => queue(async () => {
      const path = join(await find(name), "model.json"), model = checkModel(JSON.parse(await readFile(path, "utf8")));
      model.tracking = checkTracking({ ...model.tracking, ...change });
      await writeWhole(path, JSON.stringify(model));
      return model.tracking;
    }),
  };
}
