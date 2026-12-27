import { type ChildProcess, spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Heard } from "./messages.ts";
import type { Permission } from "./permission.ts";

/** How often to look for devices that were plugged in, or came back from a switch between computers. */
const LOOK_AGAIN = 2000;
export type Listening = { close(): void; allow(): void };
export type Where = { dir?: string; list?: () => Promise<string>; every?: number; permit?: () => Promise<void> };

/** One thing that happened on a device: what kind, which key or direction, and how much. */
export type Happened = (type: number, code: number, value: number) => void;
/** Cuts what a device sends into the things that happened. It may arrive in pieces. */
export function createEvents(on: Happened): (chunk: Buffer) => void {
  const SIZE = 24;
  let rest: Buffer = Buffer.alloc(0);
  return (chunk) => {
    const all = Buffer.concat([rest, chunk]);
    let at = 0;
    for (; at + SIZE <= all.length; at += SIZE) on(all.readUInt16LE(at + 16), all.readUInt16LE(at + 18), all.readInt32LE(at + 20));
    rest = Buffer.from(all.subarray(at));
  };
}

/** The devices in Linux's own list whose lines `is` accepts. `has` tells whether a line such as KEY has this number. */
export function devicesIn(list: string, is: (has: (line: string, code: number) => boolean) => boolean): string[] {
  return list.split(/\n\s*\n/).flatMap((device) => {
    const event = /^H: Handlers=.*\b(event\d+)\b/m.exec(device)?.[1];
    const has = (line: string, code: number) => {
      const word = new RegExp(`^B: ${line}=(.*)$`, "m").exec(device)?.[1].trim().split(/\s+/).at(-1 - Math.floor(code / 64));
      return !!word && ((BigInt(`0x${word}`) >> BigInt(code % 64)) & 1n) === 1n;
    };
    return event && is(has) ? [event] : [];
  });
}

/** Linux shows its own password window for this. Nothing here ever sees the password. */
const askFor = ({ steps }: Permission) => new Promise<void>((done, fail) => {
  spawn("pkexec", ["/bin/sh", "-c", steps], { stdio: "ignore" }).on("error", fail).on("close", (code) => (code === 0 ? done() : fail(new Error(`pkexec ended with ${code}`))));
});

/**
 * Listens to every device that `find` picks from Linux's list, until it is closed. `say` hears whether that works: "blocked" when it may not read one of them,
 * even if it can read another, "asking" and "refused" once `allow` was used, and "none" while none is connected. `allow` asks the person for a lasting permission.
 * Every device is read by a small program of its own, because waiting for it would hold up everything else.
 */
export function watchDevices(
  { find, permission, heard, gone = () => {} }: { find: (list: string) => string[]; permission: Permission; heard: Happened; /** One of them went away. */ gone?: () => void },
  say: (state: Heard) => void,
  { dir = "/dev/input", list = () => readFile("/proc/bus/input/devices", "utf8"), every = LOOK_AGAIN, permit = () => askFor(permission) }: Where = {},
): Listening {
  const open = new Map<string, ChildProcess>();
  let closed = false, asking = false, refused = false, turn = 0, said: Heard | null = null, timer: ReturnType<typeof setTimeout>;
  const read = (name: string) => {
    const reader = spawn("cat", [join(dir, name)], { stdio: ["ignore", "pipe", "ignore"] });
    open.set(name, reader);
    reader.stdout!.on("data", createEvents((...what) => { if (!closed) heard(...what); }));
    const ended = () => {
      if (open.get(name) !== reader) return;
      open.delete(name);
      if (!closed) gone();
    };
    reader.on("error", ended).on("close", ended);
  };
  const look = async () => {
    const mine = ++turn, found = await list().then(find, () => []);
    const may = await Promise.all(found.map((name) => open.has(name) || access(join(dir, name), constants.R_OK).then(() => true, () => false)));
    if (closed || mine !== turn) return;
    found.forEach((name, i) => { if (may[i] && !open.has(name)) read(name); });
    const now = !found.length ? "none" : may.every(Boolean) ? "on" : asking ? "asking" : refused ? "refused" : "blocked";
    if (now !== said) say((said = now));
    clearTimeout(timer);
    timer = setTimeout(look, every);
  };
  void look();
  return {
    close() {
      closed = true;
      clearTimeout(timer);
      for (const reader of open.values()) reader.kill();
      open.clear();
    },
    allow() {
      if (asking) return;
      asking = true;
      say((said = "asking"));
      void permit().then(() => { refused = false; }, () => { refused = true; }).then(() => { asking = false; if (!closed) void look(); });
    },
  };
}
