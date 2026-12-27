import { rm, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { writeWhole } from "../files.ts";
import type { Model } from "../model/format.ts";
import { addPicture, changeProp, removeProp, type Prop, type PropChange } from "../model/props.ts";
import { pngSize } from "./character-file.ts";
import { bodyOf, bytesOf, HttpError } from "./web.ts";

/** Pages make a picture this small before they send it. */
const SIDE = 2048, BYTES = 16 * 1024 * 1024;

/** What can be done to the props of the character with this name. Each gives the props it has then. */
export type PropStore = {
  changeProp(name: string, id: string, change: PropChange): Promise<Prop[]>;
  addProp(name: string, label: string, picture: Buffer): Promise<{ id: string; props: Prop[] }>;
  removeProp(name: string, id: string): Promise<Prop[]>;
};
type Told = { type: "props"; name: string; props: Prop[] } | { type: "model"; name: string };

/** `open` gives a character and its folder, and `turns` keeps two changes to one file apart. */
export function createProps(open: (name: string) => Promise<{ dir: string; model: Model }>, turns: <T>(work: () => Promise<T>) => Promise<T>, tell: (msg: Told) => void): PropStore {
  const save = (dir: string, model: Model) => writeWhole(join(dir, "model.json"), JSON.stringify(model));
  return {
    changeProp: (name, id, change) => turns(async () => {
      const { dir, model } = await open(name), next = changeProp(model, id, change), props = next.props!;
      await save(dir, next);
      tell({ type: "props", name, props });
      return props;
    }),
    addProp: (name, label, picture) => turns(async () => {
      const size = pngSize(picture);
      if (!size || size.some((n) => n < 1 || n > SIDE)) throw new Error(`This picture cannot be used. It has to be a PNG of up to ${SIDE} pixels on each side.`);
      // A name that was never used before, because pages remember pictures by it.
      const { dir, model } = await open(name), made = addPicture(model, label, ...size, `own_${Date.now().toString(36)}`), props = made.model.props!;
      await writeFile(join(dir, made.file), picture);
      await save(dir, made.model);
      tell({ type: "model", name });
      return { id: made.prop.id, props };
    }),
    removeProp: (name, id) => turns(async () => {
      const { dir, model } = await open(name), next = removeProp(model, id), props = next.model.props!;
      await save(dir, next.model);
      for (const file of next.files) await rm(join(dir, file), { force: true }).catch(() => {});
      tell({ type: "model", name });
      return props;
    }),
  };
}

/** Answers what the pages ask about props, or gives null when the request is about something else. */
export async function answerProps(req: IncomingMessage, store: PropStore): Promise<object | null> {
  const url = new URL(req.url ?? "/", "http://localhost"), [, name, id] = /^\/api\/models\/([\w-]+)\/props(?:\/([\w-]+))?$/.exec(url.pathname) ?? [];
  const no = (e: Error): never => { throw e instanceof HttpError ? e : new HttpError(400, e.message); };
  if (!name) return null;
  if (req.method === "PATCH" && id) return store.changeProp(name, id, await bodyOf(req)).catch(no);
  if (req.method === "DELETE" && id) return store.removeProp(name, id).catch(no);
  if (req.method === "POST" && !id) {
    if (!/^image\/png(;|$)/.test(req.headers["content-type"] ?? "")) throw new HttpError(415, "Send a PNG picture");
    return store.addProp(name, url.searchParams.get("label") ?? "", await bytesOf(req, BYTES, "That picture is too large")).catch(no);
  }
  return null;
}
