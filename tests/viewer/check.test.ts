import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { checkApp, makerTexts, privateWords } from "../../viewer/check.ts";

const CLEAN: Record<string, string> = {
  "main.cjs": "start()", "package.json": "{}", "THIRD-PARTY.txt": "react: MIT", "web/index.html": "<html>", "web/assets/index-ab_C1.js": "page()", "web/assets/index-x.css": "a{}",
  "trackers/face_landmarker.task": "f", "trackers/pose_landmarker.task": "p", "trackers/hand_landmarker.task": "h",
  "wasm/vision_wasm_internal.js": "HOME=/home/web_user", "wasm/vision_wasm_internal.wasm": "w",
};
const SOURCES = ["viewer/main.ts", "src/live/hub.ts", "src/model/deform.ts", "src/files.ts", "web/Player.tsx", "web/Expressions.tsx", "web/Props.tsx", "web/viewer/Viewer.tsx", "node_modules/react/index.js", "node_modules/@mediapipe/tasks-vision/vision_bundle.mjs"];
async function app(more: Record<string, string> = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "vtv-app-"));
  for (const [file, text] of Object.entries({ ...CLEAN, ...more })) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), text);
  }
  return dir;
}

test("a clean app passes", async () => {
  expect(await checkApp(await app(), SOURCES)).toEqual([]);
});

test.each(["src/studio/commands.ts", "src/maker/reader.ts", "src/images.ts", "web/Studio.tsx", "web/characters.tsx", "web/create.css", "scripts/pretend.ts", "node_modules/sharp/lib/index.js", "node_modules/@google/genai/dist/index.mjs", "../elsewhere.ts"])(
  "%s may not be part of it", async (source) => {
    expect(await checkApp(await app(), [...SOURCES, source])).toEqual([expect.stringContaining(source)]);
  });

test.each(["models/Robin/model.json", "Robin.vtuber", "web/assets/index.js.map", ".env", "src/studio/server.ts", "web/assets/sheet.png"])(
  "%s may not be in it", async (file) => {
    expect(await checkApp(await app({ [file]: "x" }), SOURCES)).toEqual([expect.stringContaining(file)]);
  });

test.each(["generativelanguage.googleapis.com", "GEMINI_API_KEY", "agreedUsd", "@modelcontextprotocol/server", "@google/genai", `${process.cwd()}/web`])(
  "the text %s may not be in it", async (text) => {
    expect(await checkApp(await app({ "main.cjs": `x("${text}")` }), SOURCES)).toEqual([expect.stringContaining("main.cjs")]);
  });

test("nor may any sentence of the maker, and its sentences are really found", async () => {
  const texts = await makerTexts();
  expect(texts.length).toBeGreaterThan(100);
  expect(texts.some((t) => /drawing|picture/.test(t))).toBe(true);
  expect(await checkApp(await app({ "web/assets/index-ab_C1.js": `const p = "${texts[50]}"` }), SOURCES, texts)).toEqual([expect.stringContaining("index-ab_C1.js")]);
});

test("a file that is missing is noticed too", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vtv-app-"));
  expect((await checkApp(dir, SOURCES)).join()).toContain("trackers/face_landmarker.task");
});

test("names of characters and of the owner may not be in it, except as part of another word", async () => {
  expect(await checkApp(await app({ "main.cjs": "luminosity Ashen" }), SOURCES, [], ["lumi", "Ash"])).toEqual([]);
  expect(await checkApp(await app({ "main.cjs": "x='ash'" }), SOURCES, [], ["lumi", "Ash"])).toEqual([expect.stringContaining("Ash")]);
  for (const word of await privateWords()) expect(word.length).toBeGreaterThan(2);
});
