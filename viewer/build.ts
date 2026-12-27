/** Makes Pawppet, the app that only plays finished characters. `--installers` also makes both installers, and looks inside them. */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import react from "@vitejs/plugin-react";
import { build as bundle } from "esbuild";
import sharp from "sharp";
import { build as buildPage, type Plugin } from "vite";
import { TRACKERS } from "../src/live/trackers.ts";
import { checkApp, FOLDER, filesIn, makerTexts, PACKAGES, privateWords, viewerStamp } from "./check.ts";

const at = (...path: string[]) => join(FOLDER, ...path), OUT = at("dist-viewer"), APP = join(OUT, "app");
const info = JSON.parse(readFileSync(at("viewer/app.json"), "utf8")), DONE = at("releases", info.version);

/** Everything that went into the page, workers included. */
function collector(into: Set<string>): Plugin {
  return { name: "collect", generateBundle() { for (const id of this.getModuleIds()) if (!id.startsWith("\0")) into.add(relative(FOLDER, id.split("?")[0]).split(sep).join("/")); } };
}

async function thirdParty(): Promise<string> {
  const parts = ["This app contains work by others, under these licences.\n\nElectron and Chromium: see LICENSE.electron.txt and LICENSES.chromium.html next to the app.\n\nThe face, body and hand tracking models are by Google, under the Apache License 2.0, which is included below with MediaPipe.\n"];
  for (const name of PACKAGES) {
    const dir = at("node_modules", name), { version } = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
    const texts = (await readdir(dir)).filter((f) => /^(licen[cs]e|notice)/i.test(f)).sort();
    if (!texts.length) throw new Error(`${name} has no licence file`);
    parts.push(`${"=".repeat(80)}\n${name} ${version}\n${"=".repeat(80)}\n\n${(await Promise.all(texts.map((f) => readFile(join(dir, f), "utf8")))).join("\n\n")}`);
  }
  return parts.join("\n\n");
}

async function buildApp(): Promise<string[]> {
  await rm(APP, { recursive: true, force: true });
  for (const d of ["web", "trackers", "wasm"]) await mkdir(join(APP, d), { recursive: true });
  const sources = new Set<string>();
  const [main] = await Promise.all([
    bundle({ entryPoints: [at("viewer/main.ts")], outfile: join(APP, "main.cjs"), absWorkingDir: FOLDER, bundle: true, platform: "node", format: "cjs", target: "node24", minify: true, metafile: true, legalComments: "none", external: ["electron", "bufferutil", "utf-8-validate"] }),
    buildPage({ configFile: false, logLevel: "warn", root: at("web/viewer"), plugins: [react(), collector(sources)], worker: { plugins: () => [collector(sources)] }, build: { outDir: join(APP, "web"), emptyOutDir: true, sourcemap: false, chunkSizeWarningLimit: 800 } }),
  ]);
  for (const s of Object.keys(main.metafile.inputs)) sources.add(s);
  for (const t of Object.values(TRACKERS)) {
    if (!existsSync(at("vendor", t.file))) throw new Error(`vendor/${t.file} is missing. Run "npm run setup" first.`);
    await cp(at("vendor", t.file), join(APP, "trackers", t.file));
  }
  for (const f of ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]) await cp(at("node_modules/@mediapipe/tasks-vision/wasm", f), join(APP, "wasm", f));
  await writeFile(join(APP, "THIRD-PARTY.txt"), await thirdParty());
  await writeFile(join(APP, "package.json"), JSON.stringify(info));
  return [...sources].sort();
}

function run(command: string, args: string[]): void {
  const { status, error } = spawnSync(command, args, { stdio: ["ignore", "ignore", "inherit"] });
  if (error || status) throw new Error(`${command} did not work: ${error?.message ?? `it ended with ${status}`}`);
}

/** Take a finished installer apart, and check what people really get. */
async function lookInside(installer: string, sources: string[], texts: string[]): Promise<string[]> {
  const dir = join(OUT, "inside", installer.endsWith(".deb") ? "ubuntu" : "windows");
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  if (installer.endsWith(".deb")) run("dpkg-deb", ["-R", installer, dir]);
  else {
    run("7z", ["x", "-y", `-o${dir}/setup`, installer]);
    run("7z", ["x", "-y", `-o${dir}/app`, join(dir, "setup/$PLUGINSDIR/app-64.7z")]);
  }
  const all = await filesIn(dir), resources = all.filter((f) => /\/resources\//.test(f)), asar = resources.filter((f) => f.endsWith("/app.asar"));
  if (asar.length !== 1) return ["There is no app in it"];
  const wrong = resources.filter((f) => !/\/(app\.asar|apparmor-profile|elevate\.exe|package-type)$/.test(f)).map((f) => `${f} does not belong in it`);
  const { extractAll } = await import("@electron/asar");
  extractAll(join(dir, asar[0]), join(dir, "asar"));
  for (const f of all.filter((f) => /(^DEBIAN\/|\.desktop$|\.xml$|\.ya?ml$)/.test(f))) {
    const text = await readFile(join(dir, f), "utf8");
    if (text.includes(FOLDER) || /@(?!localhost)[\w-]+\.\w+|github\.com/.test(text)) wrong.push(`${f} has personal details in it`);
  }
  return [...wrong, ...await checkApp(join(dir, "asar"), sources, texts, names)];
}

async function installers(sources: string[], texts: string[]): Promise<void> {
  const { build, Platform, Arch } = await import("electron-builder"), work = join(OUT, "installers");
  await rm(work, { recursive: true, force: true });
  await mkdir(join(OUT, "icons"), { recursive: true });
  await sharp(at("viewer/icon.svg"), { density: 144 }).resize(512, 512).png().toFile(join(OUT, "icons/icon.png"));
  const { version } = JSON.parse(await readFile(at("node_modules/electron/package.json"), "utf8"));
  await build({
    projectDir: OUT, publish: "never",
    targets: new Map([...Platform.LINUX.createTarget("deb", Arch.x64), ...Platform.WINDOWS.createTarget("nsis", Arch.x64)]),
    config: {
      appId: "app.pawppet", productName: info.productName, electronVersion: version, npmRebuild: false, electronLanguages: ["en-US"],
      directories: { app: APP, output: work, buildResources: join(OUT, "icons") }, // Without this it copies every library of the studio.
      files: ["**/*", "!**/node_modules/**"], asar: true, extraMetadata: { homepage: "http://localhost" },
      electronFuses: { runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false, onlyLoadAppFromAsar: true, enableEmbeddedAsarIntegrityValidation: true },
      fileAssociations: [{ ext: "vtuber", name: "VTuber character", mimeType: "application/x-vtuber-character" }],
      linux: { icon: join(OUT, "icons/icon.png"), executableName: info.name, category: "AudioVideo", maintainer: "Pawppet <viewer@localhost>", vendor: info.productName, synopsis: info.description },
      deb: { artifactName: "Pawppet-${version}-Ubuntu.deb" },
      win: { icon: join(OUT, "icons/icon.png"), verifyUpdateCodeSignature: false },
      nsis: { artifactName: "Pawppet-${version}-Windows-Setup.exe", oneClick: true, perMachine: false, differentialPackage: false },
    } as never,
  });
  const made = (await readdir(work)).filter((f) => /^Pawppet-.*\.(deb|exe)$/.test(f));
  if (made.length !== 2) throw new Error(`Expected two installers, and got: ${made.join(", ") || "none"}`);
  for (const f of made) complain(f, await lookInside(join(work, f), sources, texts));
  await rm(DONE, { recursive: true, force: true });
  await mkdir(DONE, { recursive: true });
  for (const f of made) await rename(join(work, f), join(DONE, f));
  await writeFile(join(DONE, "made-from.txt"), stamp);
  console.log(`Both installers are in releases/${info.version}: ${made.join(", ")}`);
}

function complain(what: string, wrong: string[]): void {
  if (wrong.length) throw new Error(`${what} may not be given to anyone:\n- ${wrong.join("\n- ")}`);
  console.log(`${what}: nothing of the maker in it`);
}

const stamp = await viewerStamp(), sources = await buildApp(), texts = await makerTexts(), names = await privateWords();
if (process.env.SHOW_SOURCES) console.log(sources.filter((s) => !s.startsWith("node_modules")).join("\n"));
complain("The app", await checkApp(APP, sources, texts, names));
if (process.argv.includes("--installers")) await installers(sources, texts);
