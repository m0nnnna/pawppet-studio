/** Proof that Pawppet has nothing of the studio in it. A release is only made when this finds nothing. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const FOLDER = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");

/** Everything the app may be built from. */
const PAGES = ["live.ts", "gl.ts", "tracking.ts", "webcam.ts", "body-worker.ts", "storage.ts", "sizing.ts", "words.ts", "Controls.tsx", "Copy.tsx", "busy.ts", "Break.tsx", "Moves.tsx", "Holds.tsx", "Outfits.tsx", "Expressions.tsx", "Props.tsx", "Player.tsx", "style.css"];
export const PACKAGES = ["react", "react-dom", "scheduler", "ws", "fflate", "@mediapipe/tasks-vision"];
const allowed = (source: string) => /^(viewer|src\/live|src\/model|web\/viewer)\/[\w.-]+$/.test(source) || source === "src/files.ts"
  || PAGES.some((p) => source === `web/${p}`) || PACKAGES.some((p) => source.startsWith(`node_modules/${p}/`));

const NEEDED = ["main.cjs", "package.json", "THIRD-PARTY.txt", "web/index.html", ...["face", "pose", "hand"].map((t) => `trackers/${t}_landmarker.task`), "wasm/vision_wasm_internal.js", "wasm/vision_wasm_internal.wasm"];
const expected = (file: string) => NEEDED.includes(file) || /^web\/assets\/[\w-]+\.(js|css)$/.test(file);

const WORDS = ["genai", "generativelanguage", "gemini", "agreedusd", "modelcontextprotocol", "ledger", FOLDER.toLowerCase(), homedir().toLowerCase()];

export async function filesIn(dir: string): Promise<string[]> {
  return (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => !f.isDirectory()).map((f) => relative(dir, join(f.parentPath, f.name)).split(sep).join("/")).sort();
}

const literals = (code: string): string[] => [...code.matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].flatMap((m) => (m[1] ?? m[2]).split(/\$\{[^}]*\}|\\n|\n/)).map((t) => t.trim()).filter((t) => t.length >= 40 && !/["\\]/.test(t));

/** Every longer sentence in the maker's code that the viewer's own code does not have as well. */
export async function makerTexts(): Promise<string[]> {
  const read = async (dir: string, pick: (f: string) => boolean) => (await Promise.all((await filesIn(join(FOLDER, dir))).filter((f) => /\.tsx?$/.test(f) && pick(`${dir}/${f}`)).map((f) => readFile(join(FOLDER, dir, f), "utf8")))).join("\n");
  const every = (await Promise.all(["src", "web", "viewer"].map((d) => read(d, allowed)))).join("\n");
  const maker = (await Promise.all(["src", "web"].map((d) => read(d, (f) => !allowed(f))))).join("\n");
  return [...new Set(literals(maker))].filter((t) => !every.includes(t));
}

/** Everything the app is made from, as one short text. It changes when any of it does. */
export async function viewerStamp(): Promise<string> {
  const hash = createHash("sha256");
  const files = (await Promise.all(["src", "web", "viewer"].map(async (d) => (await filesIn(join(FOLDER, d))).map((f) => `${d}/${f}`)))).flat().filter(allowed);
  for (const f of [...files, "package-lock.json"]) hash.update(`${f}\n`).update(await readFile(join(FOLDER, f)));
  return hash.digest("hex");
}

/** The owner's name and addresses, as git knows them, and the names of all characters here. */
export async function privateWords(): Promise<string[]> {
  const git = (...args: string[]) => new Promise<string>((done) => execFile("git", args, { cwd: FOLDER }, (e, out) => done(e ? "" : out.trim())));
  const remote = await git("remote", "get-url", "origin"), [, owner, repo] = /[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(remote) ?? [];
  return [remote, owner, repo, await git("config", "user.name"), await git("config", "user.email"), ...await readdir(join(FOLDER, "models")).catch(() => [])].filter((w) => w?.length > 2);
}
const whole = (word: string) => new RegExp(`(?<![A-Za-z0-9])${word.replace(/[^\w\s]/g, "\\$&")}(?![A-Za-z0-9])`, "i");

/** What is wrong with the app in this folder, built from these sources. Empty when nothing is. */
export async function checkApp(dir: string, sources: string[], texts: string[] = [], names: string[] = []): Promise<string[]> {
  const wrong = sources.filter((s) => !allowed(s)).map((s) => `It is built from ${s}, which is not on the list`);
  const files = await filesIn(dir);
  for (const file of NEEDED) if (!files.includes(file)) wrong.push(`${file} is missing`);
  for (const file of files) {
    if (!expected(file)) { wrong.push(`${file} does not belong in it`); continue; }
    if (!/\.(cjs|js|json|html|css|txt)$/.test(file)) continue;
    const text = await readFile(join(dir, file), "utf8"), lower = text.toLowerCase();
    const word = WORDS.find((w) => lower.includes(w)) ?? texts.find((t) => text.includes(t)) ?? names.find((n) => whole(n).test(text));
    if (word) wrong.push(`${file} contains "${word.slice(0, 60)}"`);
  }
  return wrong;
}
