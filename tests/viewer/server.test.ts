import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { startViewer } from "../../viewer/server.ts";
import { characterFile } from "../live/files.ts";
import { type Ask, askAt, pageAt, until } from "../studio/http.ts";

let root: string, viewer: Awaited<ReturnType<typeof startViewer>>, port: number;
const places = (dir: string) => ({ dir: join(dir, "characters"), webDir: join(dir, "web"), trackerDir: join(dir, "trackers"), wasmDir: join(dir, "wasm") });
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "vtv-server-"));
  for (const d of ["web/assets", "trackers", "wasm"]) await mkdir(join(root, d), { recursive: true });
  await writeFile(join(root, "web/index.html"), "<title>viewer</title>");
  await writeFile(join(root, "web/assets/app.js"), "1");
  await writeFile(join(root, "trackers/face_landmarker.task"), "face");
  await writeFile(join(root, "wasm/vision.wasm"), "wasm");
  viewer = await startViewer({ port: 0, ...places(root) });
  port = Number(new URL(viewer.url).port);
});
afterAll(() => viewer.close());
const ask = (path: string, opts?: Ask) => askAt(port, path, opts);
const give = (body: Uint8Array) => ask("/api/models", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: Buffer.from(body) });

test("a character file can be added, shown, set up and removed", async () => {
  const page = await pageAt(port);
  expect(await give(characterFile("Robin"))).toMatchObject({ status: 200, text: '{"name":"Robin"}' });
  await until(() => page.messages.some((m) => (m as { type: string }).type === "added"));
  expect((await ask("/api/models")).text).toBe('["Robin"]');
  expect(JSON.parse((await ask("/models/Robin/model.json")).text).name).toBe("Robin");
  expect(await ask("/models/Robin/parts/torso.png")).toMatchObject({ status: 200, type: "image/png" });
  expect((await ask("/player/Robin")).text).toBe("<title>viewer</title>");
  const settings = { mirror: false, smoothing: 0.25 };
  expect((await ask("/api/models/Robin/tracking", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) })).status).toBe(200);
  expect(JSON.parse((await ask("/models/Robin/model.json")).text).tracking).toMatchObject(settings);
  await until(() => page.messages.some((m) => m.type === "model"));
  // A newer file: open players have to fetch the pictures again.
  await give(characterFile("Robin", 5));
  await until(() => page.messages.some((m) => m.type === "model" && m.pictures === true));
  expect((await ask("/api/models/Robin", { method: "DELETE" })).status).toBe(200);
  expect((await ask("/api/models")).text).toBe("[]");
  expect((await ask("/models/Robin/model.json")).status).toBe(404);
  page.close();
});

test("a file that is no character is refused with a reason", async () => {
  expect(await give(Buffer.from("hello"))).toMatchObject({ status: 422, text: expect.stringMatching(/not a character file/) });
});

test("the pages, the trackers and what they need are there", async () => {
  expect(JSON.parse((await ask("/api/setup")).text)).toEqual({ webcam: true, body: false, hands: false });
  for (const path of ["/", "/?show=Robin", "/assets/app.js", "/vendor/face_landmarker.task", "/vendor/wasm/vision.wasm"]) expect((await ask(path)).status, path).toBe(200);
});

test.each(["/new", "/tracker", "/mcp", "/api/characters", "/api/settings", "/characters/x/sheet.png", "/models/../server.ts", "/models/x/source/ledger.json", "/assets/../index.html", "/vendor/other.task"])(
  "%s does not exist here", async (path) => {
    expect((await ask(path)).status).toBe(404);
    if (path !== "/") expect([404, 405]).toContain((await ask(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status);
  });

test("other sites and other names get nothing", async () => {
  expect((await ask("/", { headers: { Host: "evil.example" } })).status).toBe(403);
  expect((await ask("/api/models/Robin", { method: "DELETE", headers: { Origin: "https://evil.example" } })).status).toBe(403);
  expect((await pageAt(port, "https://evil.example")).closed).toBe(true);
});

test("when its address is taken or kept back by the system, it says so", async () => {
  await expect(startViewer({ ...places(root), port: 1 })).rejects.toThrow(/port 1 .*another program/);
  await expect(startViewer({ ...places(root), port })).rejects.toThrow(new RegExp(`${port}.*another program`));
});

test("typing along starts switched off, and a page can switch it on", async () => {
  let tap: (hand: "left" | "right") => void = () => {}, listening = 0;
  const app = await startViewer({ port: 0, ...places(await mkdtemp(join(tmpdir(), "vtv-keys-"))), mouse: undefined, keyboard: (t, say) => { tap = t; listening++; say("on"); return { close: () => void listening--, allow() {} }; } });
  const at = Number(new URL(app.url).port), page = await pageAt(at);
  await until(() => page.messages.some((m) => m.type === "keys"));
  expect([page.messages.findLast((m) => m.type === "keys"), listening]).toEqual([{ type: "keys", state: "off" }, 0]);
  page.send({ type: "follow-keys", on: true });
  await until(() => listening === 1);
  tap("right");
  await until(() => page.messages.some((m) => m.type === "tap"));
  page.close();
  await app.close();
  expect(listening).toBe(0);
});
