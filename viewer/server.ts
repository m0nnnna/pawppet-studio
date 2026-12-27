import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { MAX_PACKED } from "../src/live/character-file.ts";
import { answerActs, createActs } from "../src/live/acts.ts";
import { createHub, type Keyboard, type Mouse } from "../src/live/hub.ts";
import { keyboardHere } from "../src/live/keyboard.ts";
import { mouseHere } from "../src/live/mouse.ts";
import { answerOutfits } from "../src/live/outfits.ts";
import { answerProps } from "../src/live/props.ts";
import { TRACKERS } from "../src/live/trackers.ts";
import { answers, bodyOf, bytesOf, createSite, hostsOf, HttpError, trusted } from "../src/live/web.ts";
import { checkModel } from "../src/model/format.ts";
import { createLibrary } from "./library.ts";

/** OBS remembers its address, so it stays the same. The studio uses 4310. */
export const PORT = 4311;

export type Viewer = { url: string; /** Keep the character in this file and show it. */ add(bytes: Uint8Array): Promise<string>; close(): Promise<void> };

/** Shows characters and passes on what tracks the face. Only this computer can reach it, and only its own pages may use it. */
export async function startViewer(
  { port = PORT, dir, webDir, trackerDir, wasmDir, keyboard = keyboardHere, mouse = mouseHere }: { port?: number; keyboard?: Keyboard; mouse?: Mouse; dir: string; webDir: string; trackerDir: string; wasmDir: string },
): Promise<Viewer> {
  const hub = createHub(keyboard, mouse), library = await createLibrary(dir, hub.broadcast);
  const open = async (name: string) => { if (!(await library.list()).includes(name)) throw new Error(`There is no character called "${name}"`); return checkModel(JSON.parse(await readFile(join(dir, name, "model.json"), "utf8"))); };
  const acts = createActs({ names: () => library.list(), open, changeProp: library.changeProp, wear: library.wear }, hub.live);
  let hosts: string[] = [];
  const refuse = (status: number) => (e: Error): never => { throw new HttpError(status, e.message); };
  const add = async (bytes: Uint8Array) => {
    const { name, replaced } = await library.add(bytes);
    if (replaced) hub.broadcast({ type: "model", name, pictures: true });
    hub.broadcast({ type: "added", name });
    return name;
  };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const { json, file } = answers(res);
    if (!trusted(req, hosts)) throw new HttpError(403, "Only the app's own pages can use this");
    const path = (req.url ?? "/").split("?")[0], { method } = req;
    let m: RegExpExecArray | null;
    if (method === "POST" && path === "/api/models") return json({ name: await add(await bytesOf(req, MAX_PACKED, "This file is too large to be a character.")).catch((e) => e instanceof HttpError ? refuse(e.status)(e) : refuse(422)(e)) });
    if (method === "DELETE" && (m = /^\/api\/models\/([\w-]+)$/.exec(path))) {
      await library.remove(m[1]).catch(refuse(404));
      hub.broadcast({ type: "models" });
      return json({});
    }
    if (method === "PATCH" && (m = /^\/api\/models\/([\w-]+)\/tracking$/.exec(path))) {
      const tracking = await library.setTracking(m[1], await bodyOf(req)).catch((e) => refuse(e instanceof HttpError ? e.status : 400)(e));
      hub.broadcast({ type: "model", name: m[1] });
      return json(tracking);
    }
    const done = await answerActs(req, acts);
    if (done) return json(done);
    const props = await answerProps(req, library) ?? await answerOutfits(req, library);
    if (props) return json(props);
    if (method !== "GET" && method !== "HEAD") throw new HttpError(405, "Not allowed");
    if (path === "/" || /^\/player\/[\w-]+$/.test(path)) return file(join(webDir, "index.html"));
    if (path === "/api/models") return json(await library.list());
    if (path === "/api/setup") return json(Object.fromEntries([["webcam", TRACKERS.face], ["body", TRACKERS.body], ["hands", TRACKERS.hand]].map(([k, t]) => [k, existsSync(join(trackerDir, (t as { file: string }).file))])));
    if ((m = /^\/models\/([\w-]+)\/(model\.json|parts\/[\w-]+\.png)$/.exec(path))) return file(join(dir, m[1], m[2]));
    if ((m = /^\/assets\/([\w-]+(?:\.[\w-]+)+)$/.exec(path))) return file(join(webDir, "assets", m[1]));
    if ((m = /^\/vendor\/wasm\/([\w-]+\.(?:js|wasm))$/.exec(path))) return file(join(wasmDir, m[1]));
    for (const t of Object.values(TRACKERS)) if (path === `/vendor/${t.file}`) return file(join(trackerDir, t.file));
    throw new HttpError(404, "Not found");
  }

  const http = createSite(handle, () => hosts, hub);
  try {
    await new Promise<void>((done, fail) => { http.once("error", fail).listen(port, "127.0.0.1", done); });
  } catch (e) {
    hub.close();
    throw ["EADDRINUSE", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "") ? new Error(`The app needs port ${port} on this computer, but another program is using it. Close that program or restart the computer, then open the app again.`) : e;
  }
  const actual = (http.address() as AddressInfo).port;
  hosts = hostsOf(actual);
  return {
    url: `http://127.0.0.1:${actual}`, add,
    async close() {
      acts.close();
      hub.close();
      http.closeAllConnections();
      await new Promise<void>((done) => http.close(() => done()));
    },
  };
}
