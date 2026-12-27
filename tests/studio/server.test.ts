import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { kit } from "../model/kit.ts";
import { main } from "../../src/studio/cli.ts";
import { googleFrom } from "../../src/studio/google.ts";
import type { ServerMessage } from "../../src/studio/messages.ts";
import { startServer } from "../../src/studio/server.ts";
import { type Ask, askAt, type Page, pageAt, until } from "./http.ts";

let root: string, server: Awaited<ReturnType<typeof startServer>>, port: number;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "vts-server-"));
  await mkdir(join(root, "models/kit/parts"), { recursive: true });
  await mkdir(join(root, "dist/assets"), { recursive: true });
  await writeFile(join(root, "package.json"), "secret");
  await writeFile(join(root, "dist/index.html"), "<title>studio</title>");
  await writeFile(join(root, "dist/assets/app.js"), "1");
  await writeFile(join(root, "models/kit/model.json"), JSON.stringify(kit()));
  await writeFile(join(root, "models/kit/parts/torso.png"), "png");
  server = await startServer({ port: 0, google: googleFrom(root, {}), outDir: join(root, "out"), modelsDir: join(root, "models"), webDir: join(root, "dist"), vendorDir: join(root, "vendor") });
  port = Number(new URL(server.url).port);
});
afterAll(() => server.close());

const ask = (path: string, opts?: Ask) => askAt(port, path, opts), page = (origin?: string) => pageAt(port, origin);
const body = { x: 0.1, y: -1.5, width: 0.35, tilt: 2, turn: 3, at: 4 };
const last = <T extends ServerMessage["type"]>(p: Page, type: T) => p.messages.findLast((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;
const frame = { shapes: { jawOpen: 0.5 }, yaw: 1, pitch: 2, roll: 3, at: 4 };

test("serves the app, the models and their pictures", async () => {
  expect(JSON.parse((await ask("/api/models")).text)).toEqual(["kit"]);
  expect(JSON.parse((await ask("/models/kit/model.json")).text).name).toBe("kit");
  expect(await ask("/models/kit/parts/torso.png")).toMatchObject({ status: 200, text: "png", type: "image/png" });
  for (const path of ["/", "/player/kit?scale=2", "/tracker", "/new", "/new/20261221-000000"]) expect((await ask(path)).text).toContain("studio");
  expect((await ask("/assets/app.js")).type).toMatch(/javascript/);
  expect(JSON.parse((await ask("/api/setup")).text)).toEqual({ webcam: false, body: false, hands: false, key: false, readUsd: 0.05, folder: process.cwd() });
});

test("paths cannot escape the models folder", async () => {
  for (const path of ["/models/../package.json", "/models/%2e%2e/package.json", "/models/kit/parts/..%2f..%2f..%2f..%2fpackage.json", "/assets/..%2f..%2fpackage.json", "/models/kit/source/ledger.json", "/models/%E0%A4%A", "//models"]) {
    const { status, text } = await ask(path);
    expect(status, path).toBe(404);
    expect(text).not.toContain("secret");
  }
});

test("a request with a foreign Host is refused", async () => {
  expect((await ask("/api/models", { headers: { Host: "evil.example" } })).status).toBe(403);
  expect((await ask("/api/models", { headers: { Host: `localhost:${port}` } })).status).toBe(200);
});

test("a WebSocket from another website is refused", async () => {
  const p = await page("https://evil.example");
  await until(() => p.closed);
  expect(p.messages).toEqual([]);
});

test("a refused connection that breaks off does not take the studio down", async () => {
  const crashes: unknown[] = [], crash = (e: unknown) => crashes.push(e);
  process.on("uncaughtException", crash);
  try {
    for (let i = 0; i < 40; i++) await new Promise<void>((done) => {
      const s = connect(port, "127.0.0.1", () => {
        s.write(`GET /live HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: https://evil.example\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n` + "x".repeat(i * 500));
        setTimeout(() => { s.resetAndDestroy(); done(); }, i % 4);
      });
      s.on("error", () => {});
    });
    await new Promise((r) => setTimeout(r, 100));
  } finally { process.off("uncaughtException", crash); }
  expect(crashes).toEqual([]);
  expect((await ask("/api/models")).status).toBe(200);
});

test("changing settings works from here and is refused from another website", async () => {
  const body = JSON.stringify({ mirror: false, smoothing: 0.2, gain: {} }), patch = (origin: string, b = body) =>
    ask("/api/models/kit/tracking", { method: "PATCH", headers: { Origin: origin, "Content-Type": "application/json" }, body: b });
  const saved = async () => JSON.parse(await readFile(join(root, "models/kit/model.json"), "utf8")).tracking;
  expect((await patch("https://evil.example")).status).toBe(403);
  expect((await patch(server.url, '{"mirror":1}')).status).toBe(400);
  expect((await saved()).mirror).toBe(true);
  const p = await page(server.url);
  expect((await patch(server.url)).status).toBe(200);
  expect((await saved()).mirror).toBe(false);
  await until(() => p.messages.some((m) => m.type === "model" && m.name === "kit"));
  p.close();
});

test("a face frame from one page reaches the others but not the sender, and only while the webcam is on", async () => {
  const [camera, player] = [await page(server.url), await page(server.url)], faces = (p: Page) => p.messages.filter((m) => m.type === "face");
  camera.send({ type: "face", frame });
  camera.send("not json");
  camera.send({ type: "source", source: "webcam" });
  camera.send({ type: "face", frame });
  await until(() => faces(player).length > 0);
  expect(faces(player)[0]).toEqual({ type: "face", frame });
  expect(faces(camera).filter((m) => m.type === "face" && m.frame)).toEqual([]);
  await until(() => player.messages.some((m) => m.type === "status" && m.state === "live"));
  camera.close(); // the camera page is gone: everybody hears that the face is lost
  await until(() => faces(player).some((m) => m.type === "face" && m.frame === null));
  player.send({ type: "source", source: "off" });
  await until(() => player.messages.some((m) => m.type === "status" && m.source === "off" && m.state === "off"));
  player.close();
});

test("only the page that turned the webcam on drives the model, and it hears when another takes over", async () => {
  const [first, second] = [await page(server.url), await page(server.url)];
  const mine = (p: Page) => { const m = p.messages.findLast((m) => m.type === "status"); return m?.type === "status" && m.mine; };
  first.send({ type: "source", source: "webcam" });
  await until(() => mine(first) === true && mine(second) === false);
  second.send({ type: "face", frame: { ...frame, yaw: 9 } });
  second.send({ type: "source", source: "webcam" });
  await until(() => mine(first) === false && mine(second) === true);
  first.send({ type: "face", frame: { ...frame, yaw: 8 } });
  second.send({ type: "face", frame });
  await until(() => first.messages.some((m) => m.type === "face" && m.frame?.yaw === 1));
  expect([...first.messages, ...second.messages].some((m) => m.type === "face" && (m.frame?.yaw ?? 1) !== 1)).toBe(false);
  second.send({ type: "source", source: "off" });
  await until(() => mine(second) === false);
  first.close();
  second.close();
});

test("setting neutral reaches every page, also one opened later", async () => {
  const camera = await page(server.url);
  camera.send({ type: "source", source: "webcam" });
  camera.send({ type: "face", frame });
  camera.send({ type: "neutral" });
  await until(() => camera.messages.some((m) => m.type === "zero" && m.frame?.yaw === 1));
  const late = await page(server.url);
  await until(() => late.messages.some((m) => m.type === "zero" && m.frame?.yaw === 1));
  // The next camera sits somewhere else, so it starts fresh.
  camera.send({ type: "source", source: "off" });
  await until(() => late.messages.findLast((m) => m.type === "zero")?.frame === null);
  camera.close();
  late.close();
});

test("a face and a body can come from two places, and changing the face leaves the body alone", async () => {
  const [face, shoulders, player] = [await page(server.url), await page(server.url), await page(server.url)];
  face.send({ type: "source", source: "webcam" });
  shoulders.send({ type: "follow-body", on: true });
  await until(() => last(shoulders, "status")?.bodyMine === true && last(player, "status")?.body === "waiting");
  expect(last(face, "status")).toMatchObject({ mine: true, bodyMine: false });
  face.send({ type: "face", frame });
  shoulders.send({ type: "body", frame: body });
  await until(() => last(player, "face")?.frame?.yaw === 1 && last(player, "body")?.frame?.tilt === 2);
  await until(() => last(player, "status")?.state === "live" && last(player, "status")?.body === "live");
  expect(last(shoulders, "body")?.frame ?? null).toBeNull(); // it has seen that one already
  face.send({ type: "source", source: "off" });
  await until(() => last(player, "status")?.source === "off");
  expect(last(player, "status")).toMatchObject({ state: "off", body: "live" });
  shoulders.send({ type: "follow-body", on: false });
  await until(() => last(player, "status")?.body === "off" && last(player, "body")?.frame === null);
  for (const p of [face, shoulders, player]) p.close();
});

test("only the page that follows the body last may send one, and only sound numbers", async () => {
  const [first, second, player] = [await page(server.url), await page(server.url), await page(server.url)];
  first.send({ type: "body", frame: { ...body, tilt: 7 } });
  first.send({ type: "follow-body", on: true });
  await until(() => last(first, "status")?.bodyMine === true);
  second.send({ type: "follow-body", on: true });
  await until(() => last(first, "status")?.bodyMine === false && last(second, "status")?.bodyMine === true);
  first.send({ type: "body", frame: { ...body, tilt: 8 } });
  second.send({ type: "body", frame: { ...body, tilt: "9" } });
  second.send({ type: "body", frame: body });
  await until(() => last(player, "body")?.frame?.tilt === 2);
  expect(player.messages.some((m) => m.type === "body" && m.frame && m.frame.tilt !== 2)).toBe(false);
  second.close(); // nobody is left to send, so the switch goes off
  await until(() => last(player, "body")?.frame === null && last(player, "status")?.body === "off");
  first.close();
  player.close();
});

test("a body page that falls silent counts as lost, and comes back", async () => {
  const [p, player] = [await page(server.url), await page(server.url)];
  p.send({ type: "follow-body", on: true });
  p.send({ type: "body", frame: body });
  await until(() => last(player, "status")?.body === "live");
  await until(() => last(player, "status")?.body === "waiting" && last(player, "body")?.frame === null);
  p.send({ type: "body", frame: body });
  await until(() => last(player, "status")?.body === "live");
  p.close();
  player.close();
});

test("neutral takes the face and the body, or whichever is there", async () => {
  const p = await page(server.url);
  p.send({ type: "follow-body", on: true });
  p.send({ type: "body", frame: body });
  p.send({ type: "neutral" });
  await until(() => last(p, "body-zero")?.frame?.tilt === 2);
  expect(last(p, "zero")?.frame).toBeNull();
  p.send({ type: "source", source: "webcam" });
  p.send({ type: "face", frame });
  p.send({ type: "body", frame: { ...body, tilt: 5 } });
  p.send({ type: "neutral" });
  await until(() => last(p, "zero")?.frame?.yaw === 1 && last(p, "body-zero")?.frame?.tilt === 5);
  const late = await page(server.url);
  await until(() => last(late, "body-zero")?.frame?.tilt === 5 && last(late, "status")?.body === "live");
  p.send({ type: "source", source: "off" });
  await until(() => last(late, "zero")?.frame === null);
  expect(last(late, "body-zero")?.frame?.tilt).toBe(5); // the same webcam still watches the body
  p.close();
  late.close();
});

test("without a neutral, the first steady second becomes one", async () => {
  const p = await page(server.url);
  p.send({ type: "follow-body", on: true });
  const sending = setInterval(() => p.send({ type: "body", frame: body }), 50);
  try { await until(() => Math.abs((last(p, "body-zero")?.frame?.tilt ?? 0) - 2) < 0.01); } finally { clearInterval(sending); }
  p.close();
});

test("a bad phone address is explained", async () => {
  const p = await page(server.url);
  p.send({ type: "source", source: "iphone", phoneIp: "my phone" });
  await until(() => p.messages.some((m) => m.type === "status" && /IP address/.test(m.detail ?? "")));
  p.close();
});

test("listens on this computer only", () => expect(new URL(server.url).hostname).toBe("127.0.0.1"));

test("a shortcut on the computer can put on a hat, make him wag and let him sleep", async () => {
  const hat = { ...kit(), name: "hatter", props: [{ id: "santa", label: "Santa hat", on: false, follows: "head" as const }] };
  await mkdir(join(root, "models/hatter/parts"), { recursive: true });
  await writeFile(join(root, "models/hatter/model.json"), JSON.stringify(hat));
  const p = await page(), said: string[] = [], run = (...args: string[]) => main(["do", ...args, "--port", String(port)], { cwd: root, say: (l) => said.push(l) });
  await run("prop", "santa");
  await until(() => last(p, "props")?.props[0].on === true);
  await run("prop", "santa", "off");
  await until(() => last(p, "props")?.props[0].on === false);
  await run("wag");
  await run("sleep", "on");
  await until(() => last(p, "sleep")?.on === true);
  expect(last(p, "act")).toEqual({ type: "act", what: "wag" });
  await run("expression", "happy", "--for", "0.2");
  await until(() => last(p, "mood")?.mood === "happy");
  await until(() => last(p, "mood")?.mood === null);
  await expect(run("prop", "crown")).rejects.toThrow("crown");
  await expect(run("dance")).rejects.toThrow("It can do");
  await expect(main(["do", "wag", "--port", "1"], { cwd: root, say: () => {} })).rejects.toThrow("not running");
  await run("sleep", "off");
  p.close();
});

test("the page that measures hits opens", async () => {
  expect((await ask("/vape-test")).text).toContain("studio");
});

test("another website cannot use it, and the chat starts switched off", async () => {
  const json = { "Content-Type": "application/json" };
  expect((await ask("/api/do", { method: "POST", headers: { ...json, Origin: "http://evil.example" }, body: '{"do":"wag"}' })).status).toBe(403);
  expect(JSON.parse((await ask("/api/chat")).text)).toMatchObject({ state: "off" });
  expect((await ask("/api/chat", { method: "POST", headers: json, body: '{"channel":"not a channel","name":"kit"}' })).status).toBe(400);
});
