import { execFileSync } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { createTaps, handOf, keyboardsIn, watchKeyboards } from "../../src/live/keyboard.ts";
import { KEYBOARD } from "../../src/live/permission.ts";
import type { Heard } from "../../src/live/messages.ts";
import { until } from "../studio/http.ts";

const LIST = `I: Bus=0019 Vendor=0000 Product=0005 Version=0000
N: Name="Power Button"
H: Handlers=kbd event2
B: KEY=8000 10000000000000 0

I: Bus=0011 Vendor=0001 Product=0001 Version=ab83
N: Name="AT Translated Set 2 keyboard"
H: Handlers=sysrq kbd event3 leds
B: KEY=402000000 3803078f800d001 feffffdfffefffff fffffffffffffffe

I: Bus=0018 Vendor=04f3 Product=3244 Version=0100
N: Name="Touchpad"
H: Handlers=mouse1 event5
B: KEY=e520 10000 0 0 0 0
`;
/** What Linux writes for one key: when, what kind, which key, and whether it went down, stayed down or came up. */
const event = (type: number, code: number, value: number) => { const b = Buffer.alloc(24); b.writeUInt16LE(type, 16); b.writeUInt16LE(code, 18); b.writeInt32LE(value, 20); return b; };
const [A, L, SPACE] = [30, 38, 57], folders: string[] = [];
afterEach(async () => { for (const f of folders.splice(0)) await rm(f, { recursive: true, force: true }); });
const folder = async () => { const f = await mkdtemp(join(tmpdir(), "keys-")); folders.push(f); return f; };

test("only real keyboards are listened to, not mice or power buttons", () => {
  expect(keyboardsIn(LIST)).toEqual(["event3"]);
  expect(keyboardsIn("")).toEqual([]);
});

test("the second device of a keyboard, without all of the keys, is not waited for", async () => {
  const dir = await folder(), said: Heard[] = [];
  const list = `${LIST}
N: Name="A keyboard's second device"
H: Handlers=kbd event20
B: KEY=7 ff80000000000454 80b0ffcd01cfffff febffbffdffffffe
`;
  expect(keyboardsIn(list)).toEqual(["event3"]);
  await writeFile(join(dir, "event3"), "");
  await writeFile(join(dir, "event20"), "");
  await chmod(join(dir, "event20"), 0);
  const listening = watchKeyboards(() => {}, (s) => said.push(s), { dir, list: async () => list, every: 5000 });
  await until(() => said.length === 1);
  expect(said).toEqual(["on"]);
  listening.close();
});

test("the left half of the keyboard is one hand and the right half the other", () => {
  for (const left of [1, 2, 6, 15, 16, 20, 30, 34, 42, 44, 48]) expect(handOf(left)).toBe("left");
  // In a game the right hand is on the mouse, and jumping must not call it back.
  expect(handOf(SPACE)).toBe("left");
  for (const right of [7, 11, 14, 21, 28, 35, 38, 49, 54, 103, 108]) expect(handOf(right)).toBe("right");
  for (const none of [0, 113, 116, 272, 9999]) expect(handOf(none)).toBeNull();
});

test("one press is one tap, however long the key is held, also when it arrives in pieces", () => {
  const got: unknown[][] = [], feed = createTaps((...all) => got.push(all));
  const all = Buffer.concat([event(4, 4, 30), event(1, A, 1), event(0, 0, 0), event(1, A, 2), event(1, A, 2), event(1, A, 0), event(1, L, 1), event(1, 116, 1)]);
  for (let i = 0; i < all.length; i += 7) feed(all.subarray(i, i + 7));
  // The hand, and nothing that would tell which key it was.
  expect(got).toEqual([["left"], ["right"]]);
});

const TWO = `${LIST}
I: Bus=0003 Vendor=1532 Product=0257 Version=0111
N: Name="A keyboard behind a switch"
H: Handlers=sysrq kbd leds event9
B: KEY=1000000000007 ff9f207ac14057ff febeffdfffefffff fffffffffffffffe
`;

test("presses come from the device, and end when nobody listens any more", async () => {
  const dir = await folder(), taps: string[] = [], said: Heard[] = [];
  await writeFile(join(dir, "event3"), Buffer.concat([event(1, A, 1), event(1, L, 1)]));
  const listening = watchKeyboards((hand) => taps.push(hand), (s) => said.push(s), { dir, list: async () => LIST, every: 5000 });
  await until(() => taps.length === 2);
  expect(taps).toEqual(["left", "right"]);
  expect(said).toEqual(["on"]);
  listening.close();
});

test("one keyboard it may not read is enough to say so, also when it can read another", async () => {
  const dir = await folder(), said: Heard[] = [];
  await writeFile(join(dir, "event3"), "");
  await writeFile(join(dir, "event9"), "");
  await chmod(join(dir, "event9"), 0);
  let asked = 0;
  const listening = watchKeyboards(() => {}, (s) => said.push(s), { dir, list: async () => TWO, every: 5000, permit: async () => { asked++; await chmod(join(dir, "event9"), 0o600); } });
  await until(() => said.length === 1);
  expect(said).toEqual(["blocked"]);
  // Two clicks are one question.
  listening.allow();
  listening.allow();
  await until(() => said.at(-1) === "on");
  expect([said, asked]).toEqual([["blocked", "asking", "on"], 1]);
  listening.close();
});

test("when the permission is refused it says so, and can be asked again", async () => {
  const dir = await folder(), said: Heard[] = [];
  await writeFile(join(dir, "event3"), "");
  await chmod(join(dir, "event3"), 0);
  const listening = watchKeyboards(() => {}, (s) => said.push(s), { dir, list: async () => LIST, every: 20, permit: async () => { throw new Error("cancelled"); } });
  await until(() => said.length === 1);
  listening.allow();
  await until(() => said.at(-1) === "refused");
  // Looking again does not make it forget.
  await new Promise((r) => setTimeout(r, 100));
  expect(said).toEqual(["blocked", "asking", "refused"]);
  listening.allow();
  await until(() => said.length === 5);
  expect(said.slice(3)).toEqual(["asking", "refused"]);
  // Given in another way, such as with the command.
  await chmod(join(dir, "event3"), 0o600);
  await until(() => said.at(-1) === "on");
  listening.close();
});

test("the command for a terminal does the same as the button", () => {
  // A stand-in for sudo that shows what it was given.
  const shown = execFileSync("sh", ["-c", `sudo() { printf '%s\\n' "$@"; }; ${KEYBOARD.command}`], { encoding: "utf8" });
  expect(shown).toBe(`sh\n-c\n${KEYBOARD.steps}\n`);
});

test("a keyboard that goes away and comes back, as behind a switch, is picked up again", async () => {
  const dir = await folder(), taps: string[] = [], said: Heard[] = [];
  let list = LIST;
  await writeFile(join(dir, "event3"), event(1, A, 1));
  const listening = watchKeyboards((hand) => taps.push(hand), (s) => said.push(s), { dir, list: async () => list, every: 20 });
  await until(() => taps.length > 0);
  list = "";
  await until(() => said.at(-1) === "none");
  await writeFile(join(dir, "event9"), event(1, L, 1));
  list = TWO.replace(LIST, "");
  await until(() => taps.includes("right"));
  expect(said.at(-1)).toBe("on");
  listening.close();
});

test("the lasting permission is for keyboards only, and for whoever sits at the computer", () => {
  expect(KEYBOARD.rule).toContain('ENV{ID_INPUT_KEYBOARD}=="1"');
  expect(KEYBOARD.rule).toContain('TAG+="uaccess"');
  expect(KEYBOARD.rule).not.toMatch(/MODE|GROUP|OWNER/);
});
