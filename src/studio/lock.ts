import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { join } from "node:path";

type Holder = { pid: number; port: number };

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // The program is there, but belongs to somebody else.
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

const answers = (port: number) => new Promise<boolean>((done) => {
  const socket = connect({ port, host: "127.0.0.1", timeout: 1000 });
  const end = (yes: boolean) => { socket.destroy(); done(yes); };
  socket.once("connect", () => end(true)).once("error", () => end(false)).once("timeout", () => end(false));
});

/**
 * Let only one studio work in a folder. A second one would take the first one's work for abandoned, and pay for it again.
 * `port` is the one this studio already has. What a crashed studio left behind does not count.
 */
export async function lockFolder(outDir: string, port: number): Promise<() => Promise<void>> {
  const path = join(outDir, "studio.lock"), mine = JSON.stringify({ pid: process.pid, port } satisfies Holder);
  await mkdir(outDir, { recursive: true });
  for (let first = true; ; first = false) {
    try {
      await writeFile(path, mine, { flag: "wx" });
      return async () => { if ((await readFile(path, "utf8").catch(() => "")) === mine) await rm(path, { force: true }); };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || !first) throw e;
    }
    let other: Holder | null = null;
    try { other = JSON.parse(await readFile(path, "utf8")); } catch { /* cut off by a crash */ }
    if (other && other.port !== port && alive(other.pid) && (await answers(other.port)))
      throw new Error(`The studio is already running for this folder, at http://127.0.0.1:${other.port}. Use that one, or close it first.`);
    await rm(path, { force: true });
  }
}
