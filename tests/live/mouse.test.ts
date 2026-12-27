import { execFileSync } from "node:child_process";
import { appendFile, chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { Moved, Heard } from "../../src/live/messages.ts";
import { miceIn, watchMice } from "../../src/live/mouse.ts";
import { MOUSE } from "../../src/live/permission.ts";
import { until } from "../studio/http.ts";

const LIST = `N: Name="AT Translated Set 2 keyboard"
H: Handlers=sysrq kbd event3 leds
B: KEY=6000000000000020 0 0 110500f02100007 ff803078f900d401

N: Name="Touchpad"
H: Handlers=mouse1 event5
B: KEY=e520 10000 0 0 0 0
B: ABS=2e0800000000003

N: Name="A gaming mouse"
H: Handlers=mouse2 event7
B: KEY=1f0000 0 0 0 0
B: REL=1943

N: Name="A remote control with a wheel"
H: Handlers=kbd event8
B: KEY=1f0000 0 0 0 0
B: REL=100
`;
const event = (type: number, code: number, value: number) => { const b = Buffer.alloc(24); b.writeUInt16LE(type, 16); b.writeUInt16LE(code, 18); b.writeInt32LE(value, 20); return b; };
const [LEFT, RIGHT, SIDE] = [0x110, 0x111, 0x113], folders: string[] = [];
afterEach(async () => { for (const f of folders.splice(0)) await rm(f, { recursive: true, force: true }); });
const start = async (sent: Buffer[], more: Partial<NonNullable<Parameters<typeof watchMice>[2]>> = {}) => {
  const dir = await mkdtemp(join(tmpdir(), "mouse-")), got: Moved[] = [], said: Heard[] = [];
  folders.push(dir);
  await writeFile(join(dir, "event7"), Buffer.concat(sent));
  return { dir, got, said, watch: watchMice((m) => got.push(m), (s) => said.push(s), { dir, list: async () => LIST, every: 5000, ...more }) };
};
const sum = (got: Moved[], k: "x" | "y") => got.reduce((s, m) => s + m[k], 0);

test("only what moves a pointer and can click is a mouse", () => {
  expect(miceIn(LIST)).toEqual(["event7"]);
  expect(miceIn("")).toEqual([]);
});

test("many small movements arrive together, with nothing that is not needed", async () => {
  const { got, said, watch } = await start(Array.from({ length: 300 }, () => [event(2, 0, 2), event(2, 1, -1), event(2, 8, 1), event(0, 0, 0)]).flat());
  await until(() => sum(got, "x") === 600);
  expect([sum(got, "y"), said, Object.keys(got[0]).sort()]).toEqual([-300, ["on"], ["left", "right", "x", "y"]]);
  expect(got.length).toBeLessThan(20);
  watch.close();
});

test("the two buttons arrive in order, also a very short click, and other buttons do not", async () => {
  const { got, watch } = await start([event(1, LEFT, 1), event(1, LEFT, 0), event(1, SIDE, 1), event(1, RIGHT, 1)]);
  await until(() => got.length >= 3);
  expect(got.slice(0, 3).map((m) => [m.left, m.right])).toEqual([[true, false], [false, false], [false, true]]);
  watch.close();
});

test("a mouse that is gone lets go of its buttons", async () => {
  const { got, watch } = await start([event(1, LEFT, 1)]);
  await until(() => got.at(-1)?.left === false);
  expect(got.map((m) => m.left)).toEqual([true, false]);
  watch.close();
});

test("nothing is passed on after it is closed", async () => {
  const { dir, got, watch } = await start([event(2, 0, 5)]);
  watch.close();
  await appendFile(join(dir, "event7"), event(1, LEFT, 1));
  await new Promise((r) => setTimeout(r, 100));
  expect(got).toEqual([]);
});

test("the permission is asked for mice alone, and the command does the same", async () => {
  const { dir, said, watch } = await start([], { permit: async () => { await chmod(join(dir, "event7"), 0o600); }, every: 20 });
  await until(() => said.length === 1);
  await chmod(join(dir, "event7"), 0);
  watch.close();
  const again = watchMice(() => {}, (s) => said.push(s), { dir, list: async () => LIST, every: 5000, permit: async () => { await chmod(join(dir, "event7"), 0o600); } });
  await until(() => said.at(-1) === "blocked");
  again.allow();
  await until(() => said.at(-1) === "on");
  again.close();
  expect(MOUSE.rule).toContain('ENV{ID_INPUT_MOUSE}=="1"');
  expect(MOUSE.rule).not.toMatch(/KEYBOARD|MODE|GROUP|OWNER/);
  expect(MOUSE.steps).not.toContain("typing-along");
  expect(execFileSync("sh", ["-c", `sudo() { printf '%s\\n' "$@"; }; ${MOUSE.command}`], { encoding: "utf8" })).toBe(`sh\n-c\n${MOUSE.steps}\n`);
});
