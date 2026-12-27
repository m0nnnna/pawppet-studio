import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { View } from "../../src/studio/commands.ts";
import { googleFrom } from "../../src/studio/google.ts";
import type { ServerMessage } from "../../src/studio/messages.ts";
import { startServer } from "../../src/studio/server.ts";
import { type Ask, askAt, pageAt, until } from "./http.ts";
import { FOUND, pictureFile, PretendProvider, PretendReader } from "./pretend.ts";

const KEY = "AIza-very-secret";
let root: string, server: Awaited<ReturnType<typeof startServer>>, port: number, provider: PretendProvider, heard: string[];
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "vts-routes-"));
  await writeFile(join(root, ".env"), `GEMINI_API_KEY=${KEY}\n`);
  provider = new PretendProvider();
  heard = [];
  const google = { ...googleFrom(root, {}), provider: () => provider, reader: () => new PretendReader() };
  server = await startServer({ port: 0, google, outDir: join(root, "out"), modelsDir: join(root, "models"), webDir: join(root, "dist"), vendorDir: join(root, "vendor") });
  port = Number(new URL(server.url).port);
});
afterEach(async () => {
  await server.commands.idle();
  await server.close();
  expect(heard.join("\n")).not.toContain(KEY);
});

const ask = async (path: string, opts?: Ask) => {
  const answer = await askAt(port, path, opts);
  heard.push(answer.text);
  return answer;
};
const send = (path: string, body: unknown, method = "POST") => ask(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const ok = async (answer: ReturnType<typeof ask>): Promise<View> => {
  const { status, text } = await answer;
  expect(status, text).toBe(200);
  return JSON.parse(text);
};
const picture = (id: string, body: Buffer, type = "image/png") => ask(`/api/characters/${id}/pictures`, { method: "POST", headers: { "Content-Type": type }, body });

test("a character can be made from start to end, and open pages see it happen", async () => {
  const page = await pageAt(port), views = () => page.messages.filter((m): m is ServerMessage & { type: "character" } => m.type === "character").map((m) => m.view);
  const idle = (stage: string) => until(() => { const v = views().at(-1); return v?.stage === stage && !v.job; });
  let v = await ok(send("/api/characters", { name: "fox" }));
  const at = `/api/characters/${v.id}`;
  v = await ok(picture(v.id, await pictureFile()));
  expect(await ask(`/characters/${v.id}/refs/1.png`)).toMatchObject({ status: 200, type: "image/png" });
  await ok(send(`${at}/read`, { agreedUsd: v.prices.read }));
  await idle("findings");
  await ok(send(`${at}/findings`, { ...FOUND, looks: "blue hair, ünïcode" }));
  await ok(send(`${at}/draw`, { agreedUsd: v.prices.draw }));
  await idle("drawing");
  expect(provider.calls[0].prompt).toContain("blue hair, ünïcode");
  v = await ok(send(`${at}/accept`, { n: 1 }));
  await ok(send(`${at}/make`, { agreedUsd: v.prices.make }));
  await idle("done");
  v = await ok(ask(at));
  expect(v).toMatchObject({ stage: "done", version: 1 });
  for (const file of v.files) expect((await ask(`/characters/${v.id}/${file}`)).status, file).toBe(200);
  expect(JSON.parse((await ask("/api/models")).text)).toEqual(["fox"]);
  expect(JSON.parse((await ask("/api/characters")).text)).toMatchObject({ models: ["fox"], characters: [{ name: "fox" }] });
  expect(page.messages).toContainEqual({ type: "models" });

  await ok(send(`${at}/redo`, { agreedUsd: v.prices.redo.angles, step: "angles" }));
  await until(() => views().at(-1)?.version === 2 && !views().at(-1)?.job);
  expect(await ok(send(`${at}/undo`, {}))).toMatchObject({ version: 1 });
  expect(await ok(send(`${at}/redo-undone`, {}))).toMatchObject({ version: 2 });
  heard.push(JSON.stringify(page.messages));
  page.close();
});

test("refusals come with a plain reason", async () => {
  const v = await ok(send("/api/characters", { name: "fox" })), at = `/api/characters/${v.id}`;
  expect(await send("/api/characters", { name: "FOX" })).toMatchObject({ status: 409, text: expect.stringMatching(/already/) });
  expect(await send(`${at}/draw`, { agreedUsd: 9 })).toMatchObject({ status: 409, text: "Add a picture of the character first" });
  expect(await picture(v.id, Buffer.from("hello"))).toMatchObject({ status: 409, text: expect.stringMatching(/PNG, JPEG or WebP/) });
  expect(await ask("/api/characters/nope")).toMatchObject({ status: 404 });
  expect(await send("/api/characters/nope/undo", {})).toMatchObject({ status: 409, text: "There is no such character" });
  expect((await send(`${at}/explode`, {})).status).toBe(404);
  for (const body of [null, [], "text", 3]) expect((await send(`${at}/limit`, body)).status).toBe(400);
  expect((await send(`${at}/limit`, { usd: "lots" })).status).toBe(409);
  expect(await ok(send(`${at}/limit`, { usd: 3 }))).toMatchObject({ limitUsd: 3 });
  await ok(picture(v.id, await pictureFile()));
  expect(await ok(send(`${at}/remove-picture`, { n: 1 }))).toMatchObject({ pictures: [] });
});

test("other websites and other kinds of data are refused", async () => {
  const v = await ok(send("/api/characters", { name: "fox" })), at = `/api/characters/${v.id}`, json = { "Content-Type": "application/json" };
  const routes: [string, string][] = [["GET", "/api/characters"], ["POST", "/api/characters"], ["GET", at], ["POST", `${at}/pictures`], ["POST", `${at}/make`], ["POST", `${at}/limit`], ["GET", "/api/settings"], ["PATCH", "/api/settings"], ["GET", `/characters/${v.id}/refs/1.png`]];
  for (const [method, path] of routes)
    for (const bad of [{ Origin: "https://evil.example" }, { Host: "evil.example" }] as Record<string, string>[]) expect((await ask(path, { method, headers: { ...json, ...bad }, body: method === "GET" ? undefined : "{}" })).status, `${method} ${path}`).toBe(403);
  for (const type of ["text/plain", "application/x-www-form-urlencoded", "text/plain; application/json"])
    for (const [method, path] of [["POST", "/api/characters"], ["POST", `${at}/limit`], ["PATCH", "/api/settings"]]) expect((await ask(path, { method, headers: { "Content-Type": type }, body: "{}" })).status).toBe(415);
  expect((await picture(v.id, await pictureFile(), "text/plain")).status).toBe(415);
  expect((await ask(at, { method: "DELETE" })).status).toBe(405);
});

test("too much data is refused, and the reason arrives", async () => {
  const v = await ok(send("/api/characters", { name: "fox" }));
  expect((await send(`/api/characters/${v.id}/findings`, { looks: "x".repeat(70_000) })).status).toBe(413);
  expect(await picture(v.id, Buffer.alloc(21 * 1024 * 1024))).toMatchObject({ status: 413, text: expect.stringMatching(/20 MB/) });
});

test("only pictures can be read from a character's folder", async () => {
  const v = await ok(send("/api/characters", { name: "fox" })), dir = join(root, "out", v.id);
  await mkdir(join(dir, "raw"), { recursive: true });
  await writeFile(join(dir, "raw/a.png"), "secret");
  await writeFile(join(dir, "ledger.json"), "secret");
  for (const path of ["ledger.json", "raw/a.png", "character.json", "paid/a.png", "refs/..%2fledger.json", "refs/../ledger.json", "..%2f..%2f.env", "refs/%2e%2e/raw/a.png", "versions/1/run/parts/a.png"])
    expect(await ask(`/characters/${v.id}/${path}`), path).toMatchObject({ status: 404, text: expect.not.stringContaining("secret") });
});

test("agent settings can be changed", async () => {
  expect(JSON.parse((await ask("/api/settings")).text)).toEqual({ agentLimitUsd: 0, agentSpentUsd: 0, acceptMyself: true });
  await ok(send("/api/settings", { agentLimitUsd: 2, acceptMyself: false, agentSpentUsd: -50 }, "PATCH"));
  expect(JSON.parse((await ask("/api/settings")).text)).toEqual({ agentLimitUsd: 2, agentSpentUsd: 0, acceptMyself: false });
  expect((await send("/api/settings", { agentLimitUsd: -1 }, "PATCH")).status).toBe(409);
});

test("models that are being put in place are not listed", async () => {
  for (const name of [".new-x", ".old-x", "real"]) {
    await mkdir(join(root, "models", name), { recursive: true });
    await writeFile(join(root, "models", name, "model.json"), "{}");
  }
  expect(JSON.parse((await ask("/api/models")).text)).toEqual(["real"]);
});

test("the key is looked up again each time, and its absence is explained", async () => {
  expect(JSON.parse((await ask("/api/setup")).text)).toMatchObject({ key: true });
  const empty = await mkdtemp(join(tmpdir(), "vts-key-")), google = googleFrom(empty, {});
  expect(google.ready()).toBe(false);
  expect(() => google.provider()).toThrow(/Gemini key.*\.env/);
  expect(() => google.reader()).toThrow(/Gemini key.*\.env/);
  await writeFile(join(empty, ".env"), "GEMINI_API_KEY=abc");
  expect(google.ready()).toBe(true);
  expect(google.provider().name).toBe("gemini");
});

test("a second studio on the same port leaves the first one's work alone", async () => {
  const v = await ok(send("/api/characters", { name: "fox" }));
  await ok(picture(v.id, await pictureFile()));
  await ok(send(`/api/characters/${v.id}/findings`, FOUND));
  let open = () => {};
  provider.gate = new Promise((done) => { open = done; });
  await ok(send(`/api/characters/${v.id}/draw`, { agreedUsd: v.prices.draw }));
  await expect(startServer({ port, google: googleFrom(root, {}), outDir: join(root, "out"), modelsDir: join(root, "models"), webDir: join(root, "dist"), vendorDir: join(root, "vendor") })).rejects.toThrow(/EADDRINUSE/);
  expect((await ok(ask(`/api/characters/${v.id}`))).job).toMatchObject({ state: "running" });
  open();
});

test("a second studio on the same folder is refused, also on another port", async () => {
  const again = () => startServer({ port: 0, google: googleFrom(root, {}), outDir: join(root, "out"), modelsDir: join(root, "models"), webDir: join(root, "dist"), vendorDir: join(root, "vendor") });
  const v = await ok(send("/api/characters", { name: "fox" }));
  await ok(picture(v.id, await pictureFile()));
  await ok(send(`/api/characters/${v.id}/findings`, FOUND));
  let open = () => {};
  provider.gate = new Promise((done) => { open = done; });
  await ok(send(`/api/characters/${v.id}/draw`, { agreedUsd: v.prices.draw }));
  await expect(again()).rejects.toThrow(`already running for this folder, at http://127.0.0.1:${port}`);
  expect((await ok(ask(`/api/characters/${v.id}`))).job).toMatchObject({ state: "running" });
  open();
  await server.commands.idle();
  await server.close();
  server = await again();
  port = Number(new URL(server.url).port);
});

test("a studio that crashed does not keep the next one out", async () => {
  await server.close();
  await mkdir(join(root, "out"), { recursive: true });
  const gone = spawnSync(process.execPath, ["-e", ""]).pid;
  for (const left of [JSON.stringify({ pid: gone, port }), JSON.stringify({ pid: process.pid, port: 1 }), "{cut o"]) {
    await writeFile(join(root, "out/studio.lock"), left);
    server = await startServer({ port: 0, google: googleFrom(root, {}), outDir: join(root, "out"), modelsDir: join(root, "models"), webDir: join(root, "dist"), vendorDir: join(root, "vendor") });
    port = Number(new URL(server.url).port);
    expect((await ask("/api/characters")).status).toBe(200);
    await server.close();
  }
  server = await startServer({ port: 0, google: googleFrom(root, {}), outDir: join(root, "out"), modelsDir: join(root, "models"), webDir: join(root, "dist"), vendorDir: join(root, "vendor") });
});
