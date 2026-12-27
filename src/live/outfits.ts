import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { writeWhole } from "../files.ts";
import type { Model } from "../model/format.ts";
import { changeOutfit } from "../model/outfits.ts";
import { bodyOf, HttpError } from "./web.ts";

export type OutfitStore = {
  /** Change the clothes of the character with this name. Null is what it usually wears. */
  wear(name: string, outfit: string | null): Promise<void>;
};

/** `open` gives a character and its folder, and `turns` keeps two changes to one file apart. */
export function createOutfits(open: (name: string) => Promise<{ dir: string; model: Model }>, turns: <T>(work: () => Promise<T>) => Promise<T>, tell: (msg: { type: "model"; name: string }) => void): OutfitStore {
  return {
    wear: (name, outfit) => turns(async () => {
      const { dir, model } = await open(name);
      await writeWhole(join(dir, "model.json"), JSON.stringify(changeOutfit(model, outfit)));
      tell({ type: "model", name });
    }),
  };
}

/** PATCH /api/models/<name>/outfit, or null when the request is about something else. */
export async function answerOutfits(req: IncomingMessage, store: OutfitStore): Promise<object | null> {
  const [, name] = /^\/api\/models\/([\w-]+)\/outfit$/.exec((req.url ?? "").split("?")[0]) ?? [];
  if (!name || req.method !== "PATCH") return null;
  const { outfit } = await bodyOf(req);
  if (outfit !== null && typeof outfit !== "string") throw new HttpError(400, "Say which outfit");
  await store.wear(name, outfit).catch((e: Error) => { throw e instanceof HttpError ? e : new HttpError(400, e.message); });
  return { outfit };
}
