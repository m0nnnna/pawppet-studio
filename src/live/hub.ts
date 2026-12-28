import type { WebSocket } from "ws";
import { ACTS } from "../model/acting.ts";
import { type BodyFrame, checkBody, createSettler } from "../model/body.ts";
import { createFeelings, type Feeling } from "../model/feelings.ts";
import { isMood } from "../model/moods.ts";
import { checkFrame, type FaceFrame } from "../model/tracking.ts";
import type { Live } from "./acts.ts";
import { connectPhone } from "./iphone.ts";
import type { Listening } from "./devices.ts";
import type { ClientMessage, Hand, Heard, LiveMessage, Moved, Source, State } from "./messages.ts";

/** A webcam page that says nothing for this long is gone or asleep. */
const SILENCE = 1000;
/** Asleep, he wakes when somebody who was gone this long is back in view for the second time. In milliseconds. */
const GONE = 3000, BACK = 2000;
/** A face that is gone this long feels nothing any more. */
const FADES = 1000;

export type Hub = { join(page: WebSocket): void; broadcast(msg: { type: string; [more: string]: unknown }): void; /** For what is asked from outside a page. */ live: Live; close(): void };

/** Starts listening to a real device, and says whether that works. */
type Device<T> = (heard: (what: T) => void, say: (state: Heard) => void) => Listening;
export type Keyboard = Device<Hand>;
export type Mouse = Device<Moved>;

/** The switch for one device. It is off until somebody switches it on, and only then does anything listen. */
function createSwitch<T>(device: Device<T>, tell: (state: "off" | "waiting" | Heard) => void, pass: (what: T) => void) {
  let listening: Listening | null = null;
  return {
    allow: () => listening?.allow(),
    close: () => listening?.close(),
    follow(on: boolean): void {
      if (on === (listening !== null)) return;
      listening?.close();
      listening = null;
      tell(on ? "waiting" : "off");
      if (!on) return;
      let mine = null as Listening | null, asked = false;
      // A device may answer before it is stored here.
      const current = () => mine === null || listening === mine;
      mine = device((what) => { if (current()) pass(what); }, (state) => {
        if (!current()) return;
        tell(state);
        // Switching it on was the yes, so there is no second question. After a no, only when somebody asks again.
        if (state === "blocked" && !asked) { asked = true; mine?.allow(); }
      });
      listening = mine;
    },
  };
}

/** Passes faces and bodies from whatever tracks them to every open page. Only with a `keyboard` can it pass on key presses, and only with a `mouse` its movement. */
export function createHub(keyboard?: Keyboard, mouse?: Mouse): Hub {
  const pages = new Set<WebSocket>();
  const broadcast = (msg: LiveMessage | { type: string }, except?: WebSocket) => {
    const text = JSON.stringify(msg);
    // A page that cannot keep up skips frames instead of falling further behind.
    for (const page of pages) if (page !== except && page.readyState === 1 && ((msg.type !== "face" && msg.type !== "body") || page.bufferedAmount < 65536)) page.send(text);
  };

  let source: Source = "off", state: State = "off", detail: string | undefined;
  let zero: FaceFrame | null = null, latest: FaceFrame | null = null;
  let phone: { close(): void } | null = null, camera: WebSocket | null = null, heard = 0, frames = 0, fps = 0;
  // The body has its own webcam page, so that it can go with the iPhone's face.
  let shoulders: WebSocket | null = null, bodyState: State = "off", bodyHeard = 0;
  let bodyZero: BodyFrame | null = null, latestBody: BodyFrame | null = null;
  let mood: string | null = null, hold: string | null = null, sleeping = false;
  // Read here and not in each page, so that the studio and OBS always show the same.
  const feelings = createFeelings();
  let feels = false, ease = 0.5, feeling: Feeling | null = null, read = 0;
  const feelingNow = (): LiveMessage => ({ type: "feeling", on: feels, ease, feeling });
  const feel = (next: Feeling | null) => { if (next !== feeling) { feeling = next; broadcast(feelingNow()); } };
  const calm = () => { feelings.reset(); feel(null); };
  // Who fell asleep in front of the camera has to leave first.
  const seen = { last: 0, since: 0, left: false };
  const settler = createSettler();
  // What a page that opens later has to hear about both.
  const devices = new Map<"keys" | "mouse", LiveMessage>(), tellOf = (type: "keys" | "mouse") => (state: "off" | "waiting" | Heard) => { const msg: LiveMessage = { type, state }; devices.set(type, msg); broadcast(msg); };
  if (keyboard) devices.set("keys", { type: "keys", state: "off" });
  if (mouse) devices.set("mouse", { type: "mouse", state: "off" });
  const typing = keyboard && createSwitch(keyboard, tellOf("keys"), (hand) => broadcast({ type: "tap", hand }));
  const mousing = mouse && createSwitch(mouse, tellOf("mouse"), (m) => broadcast({ type: "moved", ...m }));
  const status = (page: WebSocket): LiveMessage => ({ type: "status", source, state, fps, mine: page === camera, body: bodyState, bodyMine: page === shoulders, ...(detail && { detail }) });
  const tellStatus = () => { for (const page of pages) if (page.readyState === 1) page.send(JSON.stringify(status(page))); };
  const become = (next: typeof state, why?: string) => {
    if (next === state && why === detail) return;
    [state, detail] = [next, why];
    if (next !== "live") frames = fps = 0;
    tellStatus();
  };
  const live: Live = {
    mood: (id) => broadcast({ type: "mood", mood: (mood = id) }), moodNow: () => mood,
    hold: (id) => broadcast({ type: "hold", hold: (hold = id) }), holdNow: () => hold,
    sleep(on) {
      if (on && !sleeping) Object.assign(seen, { last: performance.now(), left: false });
      broadcast({ type: "sleep", on: (sleeping = on) });
      if (on) calm();
    },
    asleep: () => sleeping,
    act: (what) => broadcast({ type: "act", what }),
  };
  const noticed = () => {
    const now = performance.now(), away = now - seen.last;
    if (away > GONE) seen.left = true;
    if (away > SILENCE) seen.since = now;
    seen.last = now;
    if (seen.left && now - seen.since >= BACK) live.sleep(false);
  };
  const face = (frame: FaceFrame | null, from?: WebSocket) => {
    if (frame && sleeping) noticed();
    latest = frame;
    if (frame) frames++;
    // The usual face is learned all the time, so that it is known when this is switched on.
    if (frame && !sleeping) {
      const now = performance.now();
      const seen = feelings.step(frame, zero, (now - read) / 1000, ease);
      feel(feels ? seen : null);
      read = now;
    }
    broadcast({ type: "face", frame }, from);
  };
  const lost = () => {
    if (latest) face(null);
    become("waiting");
  };

  function use(next: Source, page: WebSocket, phoneIp = ""): void {
    phone?.close();
    phone = null;
    // Only one page at a time drives the model: the one that turned its webcam on last.
    camera = next === "webcam" ? page : null;
    if (next !== source && zero) broadcast({ type: "zero", frame: (zero = null) });
    source = next;
    if (latest) face(null);
    [state, detail, frames, fps] = [next === "off" ? "off" : "waiting", undefined, 0, 0];
    if (next === "iphone") {
      try {
        phone = connectPhone(phoneIp.trim(), { frame: (f) => face(f), status: (s) => become(s), error: (why) => become("off", why) });
      } catch (e) {
        [state, detail] = ["off", (e as Error).message];
      }
    }
    tellStatus();
  }

  const bodyIs = (next: State) => { if (next !== bodyState) { bodyState = next; tellStatus(); } };
  const body = (frame: BodyFrame | null, from?: WebSocket) => {
    if (!frame && !latestBody) return;
    latestBody = frame;
    broadcast({ type: "body", frame }, from);
    if (!frame) settler.reset();
    else if (!bodyZero && (bodyZero = settler.add(frame, performance.now()))) broadcast({ type: "body-zero", frame: bodyZero });
  };
  function followBody(page: WebSocket | null): void {
    // Another webcam sits somewhere else, so neutral starts over.
    if (page !== shoulders && bodyZero) broadcast({ type: "body-zero", frame: (bodyZero = null) });
    shoulders = page;
    settler.reset();
    body(null);
    bodyState = page ? "waiting" : "off";
    tellStatus();
  }

  const join = (page: WebSocket) => {
    pages.add(page);
    for (const msg of [status(page), { type: "zero", frame: zero }, { type: "body-zero", frame: bodyZero }, { type: "mood", mood }, feelingNow(), { type: "hold", hold }, { type: "sleep", on: sleeping }, ...devices.values()] satisfies LiveMessage[]) page.send(JSON.stringify(msg));
    page.on("error", () => page.terminate());
    page.on("close", () => {
      pages.delete(page);
      if (page === shoulders) followBody(null);
      if (page !== camera) return;
      camera = null;
      lost();
    });
    page.on("message", (data) => {
      let msg: ClientMessage;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (msg?.type === "source" && ["off", "webcam", "iphone"].includes(msg.source)) use(msg.source, page, String(msg.phoneIp ?? ""));
      else if (msg?.type === "mood" && (msg.mood === null || isMood(msg.mood))) live.mood(msg.mood);
      else if (msg?.type === "feel") {
        if (typeof msg.ease === "number" && Number.isFinite(msg.ease)) ease = Math.min(1, Math.max(0, msg.ease));
        feels = msg.on === true;
        if (!feels) feeling = null;
        broadcast(feelingNow());
      }
      else if (msg?.type === "hold" && (msg.hold === null || isMood(msg.hold))) live.hold(msg.hold);
      else if (msg?.type === "sleep") live.sleep(msg.on === true);
      else if (msg?.type === "act") { if (ACTS.includes(msg.what)) live.act(msg.what); }
      else if (msg?.type === "beat") { if (typeof msg.seconds === "number" && msg.seconds >= 0.25 && msg.seconds <= 2) broadcast({ type: "beat", seconds: msg.seconds }); }
      else if (msg?.type === "neutral") {
        if (latest) broadcast({ type: "zero", frame: (zero = latest) });
        if (latestBody) broadcast({ type: "body-zero", frame: (bodyZero = latestBody) });
      } else if (msg?.type === "follow-keys") typing?.follow(msg.on === true);
      else if (msg?.type === "allow-keys") typing?.allow();
      else if (msg?.type === "follow-mouse") mousing?.follow(msg.on === true);
      else if (msg?.type === "allow-mouse") mousing?.allow();
      else if (msg?.type === "follow-body") followBody(msg.on === true ? page : null);
      else if (msg?.type === "body" && page === shoulders) {
        const frame = checkBody(msg.frame);
        bodyHeard = performance.now();
        body(frame, page);
        bodyIs(frame ? "live" : "waiting");
      }
      else if (msg?.type === "face" && page === camera) {
        const frame = checkFrame(msg.frame);
        heard = performance.now();
        if (frame || latest) face(frame, page);
        become(frame ? "live" : "waiting");
      }
    });
  };

  const timers = [
    setInterval(() => {
      if (camera && state === "live" && performance.now() - heard > SILENCE) lost();
      if (!latest && read && performance.now() - read > FADES) { read = 0; calm(); }
      if (bodyState === "live" && performance.now() - bodyHeard > SILENCE) { body(null); bodyIs("waiting"); }
    }, SILENCE / 4),
    setInterval(() => {
      if (state !== "live") return;
      [fps, frames] = [frames, 0];
      tellStatus();
    }, 1000),
  ];
  return {
    join, live, broadcast: (msg) => broadcast(msg),
    close() {
      timers.forEach(clearInterval);
      phone?.close();
      typing?.close();
      mousing?.close();
      for (const page of pages) page.terminate();
    },
  };
}
