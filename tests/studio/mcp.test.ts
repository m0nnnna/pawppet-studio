import sharp from "sharp";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { decodeImage } from "../../src/images.ts";
import type { View } from "../../src/studio/commands.ts";
import { googleFrom } from "../../src/studio/google.ts";
import { startServer } from "../../src/studio/server.ts";
import { H, W } from "./fixture.ts";
import { askAt, pageAt } from "./http.ts";
import { FOUND, pictureFile, PretendProvider, PretendReader } from "./pretend.ts";

const TOOLS = ["accept_drawing", "create_character", "draw", "get_character", "get_picture", "get_preview", "list_characters", "make", "pose_character", "read_sheet", "redo", "redo_step", "set_findings", "set_tracking", "undo",
  "inspect_model", "check_model_quality", "set_expression", "set_prop", "set_outfit", "set_hand_pose", "trigger_action", "adjust_physics",
  "snapshot_model", "list_snapshots", "restore_snapshot", "compare_models", "preview_animation"].sort();
let root: string, server: Awaited<ReturnType<typeof startServer>>, port: number, provider: PretendProvider, agent: Client, sheet: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "vts-mcp-"));
  await writeFile((sheet = join(root, "sheet.png")), await pictureFile());
  provider = new PretendProvider();
  server = await startServer({ port: 0, google: { ...googleFrom(root, {}), provider: () => provider, reader: () => new PretendReader() }, outDir: join(root, "out"), modelsDir: join(root, "models"), webDir: join(root, "dist"), vendorDir: join(root, "vendor") });
  port = Number(new URL(server.url).port);
  agent = new Client({ name: "test", version: "1" });
  await agent.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`)));
});
afterEach(async () => {
  await agent.close();
  await server.commands.idle();
  await server.close();
});

type Content = { type: string; text?: string; data?: string; mimeType?: string }[];
const use = async (name: string, args: Record<string, unknown> = {}, who = agent) => {
  const { content, isError } = await who.callTool({ name, arguments: args });
  const [first] = content as Content;
  return { failed: isError === true, text: first.text ?? "", first };
};
const view = async (name: string, args: Record<string, unknown> = {}): Promise<View> => {
  const { failed, text } = await use(name, args);
  expect(failed, text).toBe(false);
  return JSON.parse(text);
};

test("agents get exactly these tools, and none of them raises a limit", async () => {
  const { tools } = await agent.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual(TOOLS);
  for (const t of tools) expect(t.description!.length, t.name).toBeGreaterThan(20);
  expect(JSON.stringify(tools.map((t) => t.inputSchema))).not.toMatch(/limit|acceptMyself/i);
  for (const t of tools.filter((t) => ["read_sheet", "draw", "make", "redo_step"].includes(t.name))) {
    expect(t.inputSchema.required, t.name).toContain("agreedUsd");
    expect(t.description).toMatch(/get_character/);
  }
});

test("an agent that is allowed to can make a character while the person watches", async () => {
  await server.commands.changeSettings({ agentLimitUsd: 20, acceptMyself: false });
  const page = await pageAt(port);
  let v = await view("create_character", { name: "fox", pictures: [sheet] });
  const { id } = v;
  expect(v).toMatchObject({ name: "fox", pictures: [1] });
  await view("read_sheet", { id, agreedUsd: v.prices.read });
  await server.commands.idle();
  await view("set_findings", { id, ...FOUND, looks: "blue hair" });
  await view("draw", { id, agreedUsd: v.prices.draw });
  await server.commands.idle();
  await view("draw", { id, agreedUsd: v.prices.draw, change: "longer hair", from: 1 });
  await server.commands.idle();
  const drawing = await use("get_picture", { id, picture: "drawings/2.png" });
  expect(drawing.first).toMatchObject({ type: "image", mimeType: "image/png" });
  v = await view("accept_drawing", { id, drawing: 2 });
  await view("make", { id, agreedUsd: v.prices.make });
  await server.commands.idle();
  v = await view("get_character", { id });
  expect(v).toMatchObject({ stage: "done", version: 1 });
  await view("redo_step", { id, step: "angles", agreedUsd: v.prices.redo.angles });
  await server.commands.idle();
  expect(await view("undo", { id })).toMatchObject({ version: 1 });
  expect(await view("redo", { id })).toMatchObject({ version: 2 });

  const info = JSON.parse((await use("inspect_model", { name: "fox" })).text);
  expect(info.expressions.map((e: { id: string }) => e.id)).toContain("happy");
  const preview = await use("get_preview", { name: "fox", expression: "happy" });
  expect(preview.first.type).toBe("image");
  expect((await use("get_preview", { name: "fox", expression: "unknown" })).failed).toBe(true);
  const clip = await use("preview_animation", { name: "fox", expression: "happy" });
  expect(clip.first.mimeType, clip.text).toBe("image/webp");
  expect((await sharp(Buffer.from(clip.first.data!, "base64")).metadata()).pages).toBeGreaterThan(1);
  expect((await use("check_model_quality", { name: "fox" })).failed).toBe(false);
  const snap = JSON.parse((await use("snapshot_model", {name:"fox"})).text);
  const backupURL = "/api/models/fox/snapshots";
  expect(JSON.parse((await askAt(port, backupURL)).text)).toContainEqual(expect.objectContaining({ id: snap.id }));
  expect((await use("adjust_physics", { name:"fox", hair:1.3 })).failed).toBe(false);
  expect((await use("compare_models", { name:"fox", snapshot:snap.id })).first.type).toBe("image");
  expect((await use("restore_snapshot", {name:"fox",snapshot:"../bad"})).failed).toBe(true);
  expect((await use("restore_snapshot", {name:"fox",snapshot:snap.id})).failed).toBe(false);
  expect(JSON.parse((await use("list_snapshots", {name:"fox"})).text).length).toBeGreaterThan(1);
  const post = { method: "POST", headers: { "Content-Type": "application/json" } };
  expect(JSON.parse((await askAt(port, backupURL, { ...post, body: "{}" })).text).id).toEqual(snap.id);
  expect((await askAt(port, backupURL+"/restore", { ...post, body: JSON.stringify(snap) })).status).toBe(200);
  expect((await use("set_expression", {name:"fox",id:"happy",on:true})).failed).toBe(false);
  expect((await use("set_expression", {name:"fox",id:"invalid",on:true})).failed).toBe(true);
  expect((await use("trigger_action", {name:"fox",action:"wag"})).failed).toBe(false);
  for (const what of ["listen","nod","look_camera","look_left","look_right"]) {
    expect((await use("trigger_action", {name:"fox",action:what})).failed).toBe(false);
    expect(page.messages).toContainEqual({type:"act",what});
  }
  expect((await use("set_hand_pose", {name:"fox",id:"head",on:true})).failed).toBe(true);
  expect((await use("set_prop", {name:"fox",id:"unknown",on:true})).failed).toBe(true);
  expect((await use("set_outfit", {name:"fox",id:"unknown",on:true})).failed).toBe(true);
  expect(page.messages).toContainEqual({type:"mood",mood:"happy"});
  const { first } = await use("get_preview", { name: "fox", pose: { ParamAngleX: 20 } });
  expect(await decodeImage(Buffer.from(first.data!, "base64"))).toMatchObject({ width: W, height: H });
  expect((await use("pose_character", { name: "fox", pose: { ParamMouthOpenY: 1 } })).failed).toBe(false);
  expect((await use("set_tracking", { name: "fox", smoothing: 0.25 })).text).toContain('"mirror":true');
  expect((await use("pose_character", { name: "fox", pose: null })).failed).toBe(false);
  expect(JSON.parse((await use("list_characters")).text)).toMatchObject({ models: ["fox"], characters: [{ id, name: "fox", stage: "done" }], agentsMaySpendUsd: expect.any(Number) });
  expect(page.messages.some((m) => m.type === "character" && m.view.stage === "done")).toBe(true);
  expect(page.messages).toContainEqual({ type: "pose", name: "fox", pose: expect.objectContaining({ ParamMouthOpenY: 1 }) });
  page.close();
});

test("without the person's permission an agent spends nothing and accepts nothing", async () => {
  const { id, prices } = await view("create_character", { name: "fox", pictures: [sheet] });
  await view("set_findings", { id, ...FOUND });
  for (const [tool, more] of [["read_sheet", {}], ["draw", {}]] as const) {
    const said = await use(tool, { id, agreedUsd: 9, ...more });
    expect(said).toMatchObject({ failed: true, text: expect.stringMatching(/The person can raise that in the studio/) });
  }
  expect(provider.calls).toHaveLength(0);
  await server.commands.draw(id, "person", { agreedUsd: prices.draw });
  await server.commands.idle();
  expect(await use("accept_drawing", { id, drawing: 1 })).toMatchObject({ failed: true, text: expect.stringMatching(/person accepts the drawing/) });
});

test("bad pictures and names are refused before a character is started", async () => {
  await writeFile(join(root, "notes.txt"), "hello");
  for (const [pictures, why] of [[[join(root, "none.png")], /no picture at/i], [[join(root, "notes.txt")], /PNG, JPEG or WebP/], [["sheet.png"], /whole path/i], [[root], /no picture at/i], [[], /./]] as const)
    expect(await use("create_character", { name: "fox", pictures })).toMatchObject({ failed: true, text: expect.stringMatching(why) });
  expect((await server.commands.list()).characters).toEqual([]);
  const { id } = await view("create_character", { name: "fox", pictures: [sheet] });
  for (const picture of ["character.json", "../../sheet.png", "raw/a.png", "refs/9.png"]) expect((await use("get_picture", { id, picture })).failed).toBe(true);
});

test("other websites cannot use the agent's door", async () => {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }), headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  expect((await askAt(port, "/mcp", { method: "POST", headers: { ...headers, Origin: "https://evil.example" }, body })).status).toBe(403);
  expect((await askAt(port, "/mcp", { method: "POST", headers: { ...headers, Host: "evil.example" }, body })).status).toBe(403);
});

test("the small program passes everything on, and explains when the studio is not running", async () => {
  const start = async (to: number) => {
    const client = new Client({ name: "test", version: "1" }), odd: Error[] = [];
    client.onerror = (e) => odd.push(e); // anything on stdout that is not the protocol ends up here
    await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "src/studio/cli.ts", "mcp", "--port", String(to)], cwd: process.cwd(), stderr: "ignore" }));
    return { client, odd };
  };
  const [on, off] = await Promise.all([start(port), start(9)]);
  try {
    expect((await on.client.listTools()).tools.map((t) => t.name).sort()).toEqual(TOOLS);
    expect(JSON.parse((await use("create_character", { name: "fox", pictures: [sheet] }, on.client)).text)).toMatchObject({ name: "fox" });
    expect((await server.commands.list()).characters).toHaveLength(1);
    expect(await use("undo", { id: "nope" }, on.client)).toMatchObject({ failed: true, text: "There is no such character" });
    expect(await use("list_characters", {}, off.client)).toMatchObject({ failed: true, text: "Start the studio first with npm start." });
    expect([...on.odd, ...off.odd]).toEqual([]);
  } finally { await Promise.all([on.client.close(), off.client.close()]); }
});

test("the studio can list the same backups as agents and refuses an unknown one", async () => {
  const path = "/api/models/fox/snapshots";
  expect((await askAt(port,path)).status).toBe(200);
  expect(JSON.parse((await askAt(port,path)).text)).toEqual([]);
  expect((await askAt(port,path+"/restore",{ method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:"../oops"}) })).status).toBe(409);
});
