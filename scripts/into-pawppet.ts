/**
 * Puts characters from the studio into the Pawppet that is installed here, the way the app itself does it: the switches, own pictures and tracking settings in it stay.
 *   npx tsx scripts/into-pawppet.ts <name> [more names] [--into <another folder of characters>]
 * The characters that were there are first copied to `out/`.
 */
import { cpSync, existsSync, readdirSync, readlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { packCharacter } from "../src/live/character-file.ts";
import { createLibrary } from "../viewer/library.ts";

const args = process.argv.slice(2), at = args.indexOf("--into"), home = join(homedir(), ".config/Pawppet/characters"), dir = at < 0 ? home : args[at + 1];
const names = at < 0 ? args : args.slice(0, at);
if (!names.length || !dir) throw new Error("Which character? For example: npx tsx scripts/into-pawppet.ts <name>");
const program = (pid: string) => { try { return readlinkSync(`/proc/${pid}/exe`); } catch { return ""; } };
const running = () => readdirSync("/proc").some((pid) => /^\d+$/.test(pid) && program(pid).startsWith("/opt/Pawppet/"));
if (dir === home && running()) throw new Error("Pawppet is open. Close it first, then run this again.");
const files = await Promise.all(names.map((n) => packCharacter(join("models", n))));
if (existsSync(dir)) {
  const backup = join("out", `backup-pawppet-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}`);
  cpSync(dir, backup, { recursive: true });
  console.log(`What was there is in ${backup}`);
}
const library = await createLibrary(dir);
for (const file of files) { const { name, replaced } = await library.add(file); console.log(`${name} is ${replaced ? "updated" : "added"}`); }
