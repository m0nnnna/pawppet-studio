import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_PACKED } from "../src/live/character-file.ts";

/** Character files among what the app was started with, for instance by a double-click on one. Linux hands them over as file:// addresses. */
export function asked(args: string[], folder: string): string[] {
  return args.slice(1).filter((a) => /\.vtuber$/i.test(a) && !a.startsWith("-")).flatMap((a) => {
    if (/^file:/i.test(a)) try { return [fileURLToPath(a)]; } catch { return []; }
    return /^[a-z]{2,}:\/\//i.test(a) ? [] : [resolve(folder, a)];
  });
}

/** Read one, with a sentence for the person when that does not work. */
export async function readCharacterFile(path: string): Promise<Uint8Array> {
  const unread = (e: NodeJS.ErrnoException): never => { throw new Error(e.code === "ENOENT" ? "This file is not there any more." : "This file could not be read. Copy it to another folder and try again."); };
  const about = await stat(path).catch(unread);
  if (!about.isFile()) throw new Error("This is not a character file.");
  if (about.size > MAX_PACKED) throw new Error("This character file is too large to be a character.");
  return readFile(path).catch(unread);
}
