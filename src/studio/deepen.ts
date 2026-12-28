import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { saveRgba } from "../images.ts";
import { checkModel, type Model } from "../model/format.ts";
import { piecesOf } from "../model/outfits.ts";
import type { Box } from "../model/format.ts";
import { deepHead, liftClip, newFiles } from "./depth.ts";
import { loadTextures } from "./render.ts";

/** Give the character in this folder the turn that every new one gets, after lifting these clips off their locks. Its old drawings stay in the folder. */
export async function deepFolder(dir: string, clips: { lock: string; box: Box }[] = []): Promise<Model> {
  const file = join(dir, "model.json"), model = checkModel(JSON.parse(await readFile(file, "utf8")));
  const pictures = await loadTextures(dir, { ...model, parts: [...model.parts, ...(model.outfits ?? []).flatMap(piecesOf)] });
  const ready = clips.reduce((m, { lock, box }) => liftClip(m.model, m.pictures, lock, box), { model, pictures });
  const deep = deepHead(ready.model, ready.pictures), next = checkModel(deep.model);
  for (const [name, picture] of newFiles(next, pictures, deep.pictures)) await saveRgba(picture, join(dir, name));
  await writeFile(file, JSON.stringify(next));
  return next;
}
