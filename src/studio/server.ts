import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { answerActs, createActs } from "../live/acts.ts";
import { createHub } from "../live/hub.ts";
import { keyboardHere } from "../live/keyboard.ts";
import { mouseHere } from "../live/mouse.ts";
import { answerOutfits } from "../live/outfits.ts";
import { answerProps } from "../live/props.ts";
import { TRACKERS } from "../live/trackers.ts";
import { answers, bodyOf, bytesOf, createSite, HEADERS, hostsOf, HttpError, trusted } from "../live/web.ts";
import { viewerStamp } from "../../viewer/check.ts";
import { READ_USD } from "../maker/reader.ts";
import { checkModel, type Tracking } from "../model/format.ts";
import { createChat } from "./chat.ts";
import { createCommands, PICTURE, type Commands, type View } from "./commands.ts";
import { deliver } from "./deliver.ts";
import type { Google } from "./google.ts";
import { lockFolder } from "./lock.ts";
import { mcpHandler } from "./mcp.ts";

const FOLDER = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");
const WASM = join(FOLDER, "node_modules/@mediapipe/tasks-vision/wasm");
const PICTURE_BYTES = 20 * 1024 * 1024;

/** A command that says no has a reason to show. */
const asked = <T>(work: Promise<T>, status = 409): Promise<T> => work.catch((e: Error) => { throw new HttpError(status, e.message); });

/** The studio's own web server. Only this computer can reach it, and only its own pages may use it. */
export async function startServer(
  { port, google, outDir, modelsDir, webDir, vendorDir, releasesDir = join(FOLDER, "releases"), deliveriesDir = join(FOLDER, "deliveries") }: { port: number; google: Google; outDir: string; modelsDir: string; webDir: string; vendorDir: string; releasesDir?: string; deliveriesDir?: string },
): Promise<{ url: string; commands: Commands; close(): Promise<void> }> {
  let commands: Commands, agents: ReturnType<typeof mcpHandler> | null = null, unlock = async () => {};
  let hosts: string[] = [];

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const { json, file } = answers(res);
    if (!trusted(req, hosts)) throw new HttpError(403, "Only the studio's own pages can use this");
    const path = (req.url ?? "/").split("?")[0];
    let m: RegExpExecArray | null;
    if (path === "/mcp") return agents!.handle(req, res, req.method === "POST" ? await bodyOf(req) : undefined);
    if (req.method === "PATCH" && (m = /^\/api\/models\/([\w-]+)\/tracking$/.exec(path))) {
      const tracking = await bodyOf(req);
      if (!(await commands.models()).includes(m[1])) throw new HttpError(404, "No such model");
      return json(await asked(commands.setTracking(m[1], tracking as Tracking), 400));
    }
    if ((m = /^\/api\/models\/([\w-]+)\/snapshots(\/restore)?$/.exec(path))) {
      if (req.method === "GET" && !m[2]) return json(await asked(commands.snapshots(m[1])));
      if (req.method === "POST") {
        if (!m[2]) return json(await asked(commands.snapshot(m[1])));
        const { id } = await bodyOf(req);
        if (typeof id !== "string") throw new HttpError(400,"Choose a saved copy.");
        return json(await asked(commands.restore(m[1],id)));
      }
      throw new HttpError(405,"Not allowed");
    }
    const done = await answerActs(req, acts);
    if (done) return json(done);
    if (req.method === "POST" && path === "/api/chat") { const { channel, name } = await bodyOf(req); return json(await asked(chat.follow(channel === null ? null : String(channel ?? ""), String(name ?? "")), 400)); }
    if (req.method === "GET" && path === "/api/chat") return json(chat.state());
    const props = await answerProps(req, commands) ?? await answerOutfits(req, commands);
    if (props) return json(props);
    if (req.method === "POST" && (m = /^\/api\/models\/([\w-]+)\/deliver$/.exec(path))) return json(await asked(deliver({ name: m[1], modelsDir, releasesDir, outDir: deliveriesDir, stamp: await viewerStamp() })));
    if (req.method === "PATCH" && path === "/api/settings") return json(await asked(commands.changeSettings(await bodyOf(req))));
    if (req.method === "POST" && path === "/api/characters") return json(await asked(commands.create((await bodyOf(req)).name)));
    if (req.method === "POST" && (m = /^\/api\/characters\/([\w-]+)\/([a-z-]+)$/.exec(path))) {
      if (m[2] === "pictures") {
        if (!/^image\//.test(req.headers["content-type"] ?? "")) throw new HttpError(415, "Send a picture");
        return json(await asked(commands.addPicture(m[1], await bytesOf(req, PICTURE_BYTES, "That picture is larger than 20 MB"))));
      }
      if (!Object.hasOwn(actions, m[2])) throw new HttpError(404, "Not found");
      return json(await asked(actions[m[2]](m[1], await bodyOf(req))));
    }
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Not allowed");
    if (path === "/api/models") return json(await commands.models());
    if (path === "/api/characters") return json(await commands.list());
    if ((m = /^\/api\/characters\/([\w-]+)$/.exec(path))) return json(await asked(commands.get(m[1]), 404));
    if (path === "/api/settings") return json(await commands.settings());
    if ((m = /^\/characters\/([\w-]+)\/(.+)$/.exec(path)) && PICTURE.test(m[2])) return file(join(outDir, m[1], m[2]));
    if (path === "/api/setup") return json({ webcam: existsSync(join(vendorDir, TRACKERS.face.file)), body: existsSync(join(vendorDir, TRACKERS.body.file)), hands: existsSync(join(vendorDir, TRACKERS.hand.file)), key: google.ready(), readUsd: READ_USD, folder: FOLDER });
    if ((m = /^\/models\/([\w-]+)\/(model\.json|parts\/[\w-]+\.png)$/.exec(path))) return file(join(modelsDir, m[1], m[2]));
    if ((m = /^\/assets\/([\w-]+(?:\.[\w-]+)+)$/.exec(path))) return file(join(webDir, "assets", m[1]));
    if ((m = /^\/vendor\/wasm\/([\w-]+\.(?:js|wasm))$/.exec(path))) return file(join(WASM, m[1]));
    for (const t of Object.values(TRACKERS)) if (path === `/vendor/${t.file}`) return file(join(vendorDir, t.file));
    if (/^\/(tracker|vape-test|player\/[\w-]+|new(\/[\w-]+)?)?$/.test(path)) return file(join(webDir, "index.html"));
    throw new HttpError(404, "Not found");
  }

  /** What a person can do with a character. Everything is checked again by the command itself. */
  const actions: Record<string, (id: string, body: any) => Promise<View>> = {
    read: (id, b) => commands.read(id, "person", b),
    findings: (id, b) => commands.setFindings(id, b),
    draw: (id, b) => commands.draw(id, "person", b),
    "use-picture": (id, b) => commands.usePicture(id, b.n),
    accept: (id, b) => commands.accept(id, "person", b.n),
    make: (id, b) => commands.make(id, "person", b),
    redo: (id, b) => commands.redo(id, "person", b),
    undo: (id) => commands.undo(id),
    "redo-undone": (id) => commands.redoUndone(id),
    limit: (id, b) => commands.setLimit(id, b.usd),
    "remove-picture": (id, b) => commands.removePicture(id, b.n),
  };

  const hub = createHub(keyboardHere, mouseHere), open = async (name: string) => {
    if (!(await commands.models()).includes(name)) throw new Error(`There is no character called "${name}"`);
    return checkModel(JSON.parse(await readFile(join(modelsDir, name, "model.json"), "utf8")));
  };
  const acts = createActs({ names: () => commands.models(), open, changeProp: (...change) => commands.changeProp(...change), wear: (...change) => commands.wear(...change) }, hub.live);
  const chat = createChat({ open, run: acts.run, tell: (state) => hub.broadcast({ type: "chat", ...state }) }), http = createSite(handle, () => hosts, hub);
  const close = async () => {
    await agents?.close();
    chat.close();
    acts.close();
    hub.close();
    http.closeAllConnections();
    await new Promise<void>((done) => http.close(() => done()));
    await unlock();
  };

  await new Promise<void>((done, fail) => { http.once("error", fail).listen(port, "127.0.0.1", done); });
  // Only now, so that a second studio on the same port never takes the first one's work for abandoned.
  const actual = (http.address() as AddressInfo).port;
  try {
    unlock = await lockFolder(outDir, actual);
    commands = await createCommands({ outDir, modelsDir, provider: google.provider, reader: google.reader, tell: hub.broadcast });
    agents = mcpHandler(commands, acts);
  } catch (e) {
    await close();
    throw e;
  }
  hosts = hostsOf(actual);
  return { url: `http://127.0.0.1:${actual}`, commands, close };
}
