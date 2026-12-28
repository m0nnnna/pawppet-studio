import { EventEmitter } from "node:events";
import type { WebSocket } from "ws";
import { expect, test, vi } from "vitest";
import { createHub } from "../../src/live/hub.ts";
import type { Heard, Moved, LiveMessage } from "../../src/live/messages.ts";

function page() {
  const got: LiveMessage[] = [], ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, send: (t: string) => got.push(JSON.parse(t)), terminate() {} });
  const last = <T extends LiveMessage["type"]>(type: T) => got.findLast((m) => m.type === type) as Extract<LiveMessage, { type: T }> | undefined;
  return { ws: ws as unknown as WebSocket, last, say: (m: unknown) => ws.emit("message", JSON.stringify(m)), leave: () => ws.emit("close") };
}
const frame = { shapes: { jawOpen: 0.5 }, yaw: 1, pitch: 2, roll: 3, at: 4 };

test("one page's webcam drives the others, until that page goes away", () => {
  const hub = createHub(), camera = page(), player = page();
  hub.join(camera.ws);
  hub.join(player.ws);
  camera.say({ type: "source", source: "webcam" });
  expect([camera.last("status")!.mine, player.last("status")!.mine]).toEqual([true, false]);
  camera.say({ type: "face", frame });
  expect(player.last("face")!.frame).toMatchObject({ yaw: 1, shapes: { jawOpen: 0.5 } });
  player.say({ type: "face", frame: { ...frame, yaw: 9 } });
  expect(camera.last("face")?.frame ?? null).toBeNull();
  camera.leave();
  expect(player.last("face")!.frame).toBeNull();
  hub.close();
});

test("the chosen expression reaches every page, also one that opens later, and can be taken off", () => {
  const hub = createHub(), studio = page(), player = page(), late = page();
  hub.join(studio.ws);
  hub.join(player.ws);
  expect(player.last("mood")!.mood).toBeNull();
  studio.say({ type: "mood", mood: "happy" });
  expect([studio.last("mood")!.mood, player.last("mood")!.mood]).toEqual(["happy", "happy"]);
  studio.say({ type: "mood", mood: "not a name" });
  expect(player.last("mood")!.mood).toBe("happy");
  hub.join(late.ws);
  expect(late.last("mood")!.mood).toBe("happy");
  late.say({ type: "mood", mood: null });
  expect(studio.last("mood")!.mood).toBeNull();
  hub.close();
});

test("key presses reach every page only while the switch is on, as a hand and nothing else", () => {
  let tap: (hand: "left" | "right") => void = () => {}, say: (s: Heard) => void = () => {}, listening = 0, allowed = 0;
  const hub = createHub((t, s) => { [tap, say] = [t, s]; listening++; return { close: () => void listening--, allow: () => void allowed++ }; }), studio = page(), player = page();
  hub.join(studio.ws);
  hub.join(player.ws);
  expect([studio.last("keys")!.state, listening]).toEqual(["off", 0]);
  // Nobody is asked for a permission while it is off.
  studio.say({ type: "allow-keys" });
  expect(allowed).toBe(0);
  studio.say({ type: "follow-keys", on: true });
  studio.say({ type: "follow-keys", on: true });
  expect(listening).toBe(1);
  say("blocked");
  expect(player.last("keys")).toEqual({ type: "keys", state: "blocked" });
  // Switching it on is the answer, so the password is asked for right away. But only once.
  expect(allowed).toBe(1);
  say("refused");
  say("blocked");
  expect(allowed).toBe(1);
  studio.say({ type: "allow-keys" });
  expect(allowed).toBe(2);
  // A keyboard that is gone for a moment does not switch it off.
  say("none");
  expect([player.last("keys")!.state, listening]).toEqual(["none", 1]);
  say("on");
  tap("left");
  expect(player.last("tap")).toEqual({ type: "tap", hand: "left" });
  studio.say({ type: "follow-keys", on: false });
  expect([player.last("keys")!.state, listening]).toEqual(["off", 0]);
  // What was still on its way no longer counts.
  tap("right");
  say("on");
  expect([player.last("tap")!.hand, player.last("keys")!.state]).toEqual(["left", "off"]);
  studio.say({ type: "follow-keys", on: true });
  hub.close();
  expect(listening).toBe(0);
});

test("without a keyboard to listen to, as on Windows, nothing can switch it on", () => {
  const hub = createHub(), player = page();
  hub.join(player.ws);
  player.say({ type: "follow-keys", on: true });
  player.say({ type: "allow-keys" });
  expect(player.last("keys")).toBeUndefined();
  hub.close();
});

test("the mouse has its own switch and its own permission, and only movement and buttons are passed on", () => {
  let moved: (m: Moved) => void = () => {}, say: (s: Heard) => void = () => {}, mice = 0, keyboards = 0, allowed = 0;
  const hub = createHub(() => { keyboards++; return { close: () => void keyboards--, allow() {} }; }, (m, s) => { [moved, say] = [m, s]; mice++; return { close: () => void mice--, allow: () => void allowed++ }; }), studio = page(), player = page();
  hub.join(studio.ws);
  hub.join(player.ws);
  expect([player.last("mouse"), mice]).toEqual([{ type: "mouse", state: "off" }, 0]);
  studio.say({ type: "follow-mouse", on: true });
  expect([mice, keyboards, player.last("keys")!.state]).toEqual([1, 0, "off"]);
  say("blocked");
  expect([player.last("mouse")!.state, allowed]).toEqual(["blocked", 1]);
  studio.say({ type: "allow-mouse" });
  expect(allowed).toBe(2);
  say("on");
  moved({ x: 3, y: -2, left: true, right: false });
  expect(player.last("moved")).toEqual({ type: "moved", x: 3, y: -2, left: true, right: false });
  studio.say({ type: "follow-mouse", on: false });
  moved({ x: 9, y: 9, left: false, right: false });
  expect([player.last("moved")!.x, player.last("mouse")!.state, mice]).toEqual([3, "off", 0]);
  hub.close();
});

test("sleep reaches every page, also one that opens later, and a returning face wakes him", () => {
  vi.useFakeTimers({ toFake: ["performance", "setInterval", "clearInterval"] });
  const hub = createHub(), camera = page(), player = page(), late = page();
  hub.join(camera.ws);
  hub.join(player.ws);
  expect(player.last("sleep")).toEqual({ type: "sleep", on: false });
  camera.say({ type: "source", source: "webcam" });
  camera.say({ type: "face", frame });
  camera.say({ type: "sleep", on: true });
  hub.join(late.ws);
  expect([player.last("sleep")!.on, late.last("sleep")!.on]).toEqual([true, true]);
  const watch = (seconds: number, seen: boolean) => { for (let i = 0; i < seconds * 10; i++) { vi.advanceTimersByTime(100); camera.say({ type: "face", frame: seen ? frame : null }); } };
  // Still in the chair after pressing the button.
  watch(5, true);
  expect(player.last("sleep")!.on).toBe(true);
  watch(10, false);
  // Somebody walks past.
  watch(0.5, true);
  expect(player.last("sleep")!.on).toBe(true);
  watch(3, false);
  watch(2.5, true);
  expect(player.last("sleep")!.on).toBe(false);
  hub.close();
  vi.useRealTimers();
});

test("a wag, a noise and a beat are passed on, and nothing else", () => {
  const hub = createHub(), studio = page(), player = page();
  hub.join(studio.ws);
  hub.join(player.ws);
  studio.say({ type: "act", what: "wag" });
  expect(player.last("act")).toEqual({ type: "act", what: "wag" });
  studio.say({ type: "act", what: "explode" });
  expect(player.last("act")!.what).toBe("wag");
  studio.say({ type: "beat", seconds: 0.5 });
  expect(player.last("beat")).toEqual({ type: "beat", seconds: 0.5 });
  studio.say({ type: "beat", seconds: "fast" });
  studio.say({ type: "beat", seconds: 90 });
  expect(player.last("beat")!.seconds).toBe(0.5);
  hub.close();
});

test("a held pose reaches every page, also one that opens later", () => {
  const hub = createHub(), studio = page(), player = page(), late = page();
  hub.join(studio.ws);
  hub.join(player.ws);
  studio.say({ type: "hold", hold: "head" });
  expect(player.last("hold")!.hold).toBe("head");
  studio.say({ type: "hold", hold: "not a name" });
  hub.join(late.ws);
  expect(late.last("hold")!.hold).toBe("head");
  studio.say({ type: "hold", hold: null });
  expect(player.last("hold")!.hold).toBeNull();
  hub.close();
});

test("expressions come by themselves only when switched on, and every page hears the same", () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
  try {
    const hub = createHub(), camera = page(), player = page();
    hub.join(camera.ws);
    hub.join(player.ws);
    camera.say({ type: "source", source: "webcam" });
    const show = (shapes: object, seconds: number) => { for (let i = 0; i < seconds * 30; i++) { vi.advanceTimersByTime(33); camera.say({ type: "face", frame: { ...frame, yaw: 0, pitch: 0, shapes } }); } };
    const smile = { mouthSmileLeft: 0.7, mouthSmileRight: 0.7 };
    show({}, 1);
    show(smile, 2);
    expect(player.last("feeling")).toEqual({ type: "feeling", on: false, ease: 0.5, feeling: null });
    show({}, 1);
    player.say({ type: "feel", on: true, ease: 0.6 });
    show(smile, 2);
    expect([camera.last("feeling"), player.last("feeling")]).toEqual(Array(2).fill({ type: "feeling", on: true, ease: 0.6, feeling: "smile" }));
    const late = page();
    hub.join(late.ws);
    expect(late.last("feeling")!.feeling).toBe("smile");
    // The buttons stay as they are: a feeling is not a choice.
    expect(player.last("mood")!.mood).toBeNull();
    // A face that is gone for a moment keeps it, and one that stays away does not.
    camera.say({ type: "face", frame: null });
    vi.advanceTimersByTime(300);
    expect(player.last("feeling")!.feeling).toBe("smile");
    vi.advanceTimersByTime(1500);
    expect(player.last("feeling")!.feeling).toBeNull();
    show(smile, 2);
    player.say({ type: "feel", on: false });
    expect(camera.last("feeling")).toMatchObject({ on: false, feeling: null });
    player.say({ type: "feel", on: true, ease: 7 });
    expect(camera.last("feeling")!.ease).toBe(1);
    show(smile, 2);
    hub.live.sleep(true);
    expect(player.last("feeling")!.feeling).toBeNull();
    hub.close();
  } finally { vi.useRealTimers(); }
});
