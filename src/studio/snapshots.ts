import { createHash } from "node:crypto";
import { constants, existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { checkModel } from "../model/format.ts";
import { pictures, pngSize } from "../live/character-file.ts";
import { swapIn } from "./import.ts";

const valid = /^[a-f0-9]{64}$/;
const copy = (from: string, to: string) => cp(from, to, { recursive: true, mode: constants.COPYFILE_FICLONE });

/** Include extra artwork and source files, even when the rig doesn't reference them yet. */
async function fingerprint(dir: string) {
  const hash = createHash("sha256");
  const walk = async (folder: string): Promise<void> => {
    const files = await readdir(join(dir, folder), { withFileTypes: true });
    for (const entry of files.sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const file = join(folder, entry.name);
      if (entry.isDirectory()) { await walk(file); continue; }
      if (!entry.isFile()) throw new Error("Only regular files can be saved in a model snapshot.");
      const bytes = await readFile(join(dir, file));
      hash.update(JSON.stringify([file, bytes.length])).update(bytes);
    }
  };
  await walk("");
  return hash.digest("hex");
}

export async function verifyModel(dir: string) {
  const model = checkModel(JSON.parse(await readFile(join(dir,"model.json"), "utf8")));
  for (const file of pictures(model)) {
    if (!/^parts\/[\w-]+\.png$/.test(file) || !pngSize(await readFile(join(dir,file))))
      throw new Error(`Cannot use the damaged picture ${file}`);
  }
  return model;
}

/** Called under Characters.savingModel for writes. Never overwrite an existing snapshot. */
export class Snapshots {
  constructor(private outDir: string, private modelsDir: string) {}

  private folder(name: string) {
    if (!/^[\w-]+$/.test(name)) throw new Error("Invalid character name");
    return join(this.outDir, ".snapshots", name);
  }

  async list(name: string) {
    const dir = this.folder(name);
    if (!existsSync(dir)) return [];
    const entries = await Promise.all((await readdir(dir)).filter(id => valid.test(id)).map(async id =>
      ({ id, at: (await stat(join(dir,id))).mtime.toISOString() })));
    return entries.sort((a,b) => b.at.localeCompare(a.at));
  }

  async open(name: string, id: string) {
    if (!valid.test(id)) throw new Error("Invalid snapshot ID");
    const dir = join(this.folder(name),id);
    if (!existsSync(dir)) throw new Error("No such snapshot for this character");
    if (await fingerprint(dir) !== id) throw new Error("The snapshot has changed. Restore stopped.");
    return { dir, model: await verifyModel(dir) };
  }

  async save(name: string, rescue = false) {
    const folder = this.folder(name), source = join(this.modelsDir,name);
    const id = await fingerprint(source), dest = join(folder,id);
    if (existsSync(dest)) { await this.open(name,id); return { id }; }
    await mkdir(folder,{ recursive:true });
    const temp = await mkdtemp(join(folder,".saving-"));
    try {
      await copy(source,temp);
      if (await fingerprint(temp) !== id) throw new Error("The character changed while being saved. Try again.");
      try {
        await verifyModel(temp);
      } catch (error) {
        if (!rescue) throw error;
        // Keep the broken folder for manual recovery without offering it as a valid backup.
        const damaged = `.damaged-${id}`, path = join(folder, damaged);
        if (!existsSync(path)) await rename(temp, path);
        else if (await fingerprint(path) !== id) throw error;
        return { id: damaged };
      }
      await rename(temp,dest);
    } finally { await rm(temp,{ recursive:true, force:true }); }
    return { id };
  }

  async restore(name: string, id: string) {
    const { dir } = await this.open(name,id);
    const previous = existsSync(join(this.modelsDir,name)) ? await this.save(name,true) : { id: null };
    if (previous.id !== id) {
      const fresh = join(this.modelsDir,`.new-${name}`);
      await rm(fresh,{recursive:true,force:true});
      await copy(dir,fresh);
      if (await fingerprint(fresh) !== id) throw new Error("Snapshot copy failed verification");
      await swapIn(this.modelsDir,name);
    }
    return { id, previous: previous.id };
  }
}
