import { useEffect, useRef, useState } from "react";
import type { ClientMessage, LiveMessage, Source } from "../src/live/messages.ts";
import { openSocket, type Socket } from "./live.ts";
import { store, stored } from "./storage.ts";
import { useWebcam, type Camera } from "./webcam.ts";
import { words } from "./words.ts";

export type Status = Extract<LiveMessage, { type: "status" }>;
export type Tracking = {
  /** Whether real key presses move the hands. Null where that is not possible. */
  keys: Extract<LiveMessage, { type: "keys" }> | null;
  /** The same for the real mouse. */
  mouse: Extract<LiveMessage, { type: "mouse" }> | null;
  /** Whether expressions come by themselves. Remembered. */
  feeling: Extract<LiveMessage, { type: "feeling" }> | null;
  setFeeling(on: boolean, ease: number): void;
  status: Status | null; connected: boolean; camera: Camera;
  /** Whether the body is followed, or will be once something follows the face. Remembered, but it never turns the webcam on by itself. */
  follow: boolean;
  setFollow(on: boolean): void;
  /** Whether arms and hands are followed along with the body. Remembered. */
  arms: boolean;
  setArms(on: boolean): void;
  use(source: Source, phoneIp?: string): void;
  /** Only the body, leaving the face to whatever follows it. */
  useBody(): void;
  stop(): void;
  send(msg: ClientMessage): void;
};

/** The connection and the webcam together. `onMessage` also gets the faces and bodies this page's own webcam sees. */
export function useTracking<M extends { type: string } = never>(onMessage: (msg: LiveMessage | M) => void = () => {}): Tracking {
  const socket = useRef<Socket | null>(null), listener = useRef(onMessage);
  /** What this page's webcam is for, and what it asked the studio for without an answer yet. */
  const wants = useRef({ face: false, body: false, arms: stored("followArms") !== "no" }), asked = useRef({ face: false, body: false });
  const [status, setStatus] = useState<Status | null>(null), [connected, setConnected] = useState(false);
  const [keys, setKeys] = useState<Tracking["keys"]>(null), [mouse, setMouse] = useState<Tracking["mouse"]>(null);
  const [feeling, setFeelingState] = useState<Tracking["feeling"]>(null);
  const [follow, setFollow] = useState(() => stored("followBody") === "yes"), [arms, setArms] = useState(wants.current.arms);
  listener.current = onMessage;
  const own = (type: "face" | "body") => (frame: any) => {
    listener.current({ type, frame });
    socket.current?.send({ type, frame });
  };
  const camera = useWebcam({ face: own("face"), body: own("body") }), { want } = camera;
  const drop = (kind: "face" | "body") => {
    wants.current[kind] = asked.current[kind] = false;
    want(wants.current);
    listener.current({ type: kind, frame: null });
  };
  const followArms = (on: boolean) => { wants.current.arms = on; setArms(on); want(wants.current); };
  // The switch may be in another window than the webcam.
  useEffect(() => {
    const changed = (e: StorageEvent) => { if (e.key === "followArms") followArms(e.newValue !== "no"); };
    addEventListener("storage", changed);
    return () => removeEventListener("storage", changed);
  }, [want]);
  useEffect(() => {
    const s = (socket.current = openSocket<M>((message) => {
      const msg = message as LiveMessage;
      if (msg.type === "status") {
        setStatus(msg);
        // Another page took over, or tracking was turned off somewhere else.
        for (const [kind, mine] of [["face", msg.mine], ["body", msg.bodyMine]] as const) {
          if (mine) asked.current[kind] = false;
          else if (wants.current[kind] && !asked.current[kind]) drop(kind);
        }
      }
      if (msg.type === "keys") setKeys(msg);
      else if (msg.type === "mouse") setMouse(msg);
      else if (msg.type === "feeling") setFeelingState(msg);
      // Not kept in the page's state, which would draw everything again for every key.
      else if (msg.type === "tap") dispatchEvent(new CustomEvent("tap", { detail: msg.hand }));
      else if (msg.type === "moved") dispatchEvent(new CustomEvent("tap", { detail: msg.left || msg.right ? "click" : "move" }));
      listener.current(msg);
    }, (yes) => {
      setConnected(yes);
      if (yes && stored("feels") === "yes") s.send({ type: "feel", on: true, ease: Number(stored("feelsEase") || 0.5) });
      // The studio was restarted while this page's webcam was on: carry on.
      asked.current = { face: yes && wants.current.face, body: yes && wants.current.body };
      if (asked.current.face) s.send({ type: "source", source: "webcam" });
      if (asked.current.body) s.send({ type: "follow-body", on: true });
    }));
    return () => s.close();
  }, [want]);

  // Until the studio answers, a status that is already on its way says nothing about what is asked for here.
  const startBody = () => {
    wants.current.body = asked.current.body = true;
    want(wants.current, true);
    socket.current?.send({ type: "follow-body", on: true });
  };
  const stopBody = () => {
    drop("body");
    socket.current?.send({ type: "follow-body", on: false });
  };
  // After a reload the face may go on without a body, and then the box must not claim otherwise.
  const following = (status?.body ?? "off") !== "off" || wants.current.body || (follow && (status?.source ?? "off") === "off");
  const remember = (on: boolean) => { store("followBody", on ? "yes" : "no"); setFollow(on); };
  return {
    keys, mouse, feeling, status, connected, camera, follow: following, arms,
    setFeeling(on, ease) {
      store("feels", on ? "yes" : "no");
      store("feelsEase", String(ease));
      socket.current?.send({ type: "feel", on, ease });
    },
    setArms(on) { store("followArms", on ? "yes" : "no"); followArms(on); },
    send: (msg) => socket.current?.send(msg),
    setFollow(on) {
      remember(on);
      if (!on) stopBody();
      else if (status && status.source !== "off") startBody();
    },
    use(source, phoneIp) {
      wants.current.face = asked.current.face = source === "webcam";
      if (source === "off") stopBody();
      listener.current({ type: "face", frame: null });
      socket.current?.send({ type: "source", source, phoneIp });
      // The webcam that was turned on last follows everything. Next to the iPhone, another window may go on following the body.
      if (follow && (source === "webcam" || (source === "iphone" && (wants.current.body || !status || status.body === "off")))) startBody();
      else want(wants.current, source === "webcam");
    },
    useBody() { remember(true); startBody(); },
    stop() {
      if (wants.current.face) socket.current?.send({ type: "source", source: "off" });
      if (wants.current.body) socket.current?.send({ type: "follow-body", on: false });
      drop("face");
      drop("body");
    },
  };
}

type Line = { text: string; tone: "live" | "wait" | "bad" | "off" };
/** What to say about the face, and about the body when there is something to add. */
export function describe({ status, connected, camera }: Pick<Tracking, "status" | "connected"> & { camera: Pick<Camera, "state" | "error" | "bodyError"> }): Line & { body: Line | null } {
  const say = (text: string, tone: Line["tone"], body: Line | null = null) => ({ text, tone, body });
  if (!connected) return say(words.gone, "bad");
  if (camera.error) return say(camera.error, "bad");
  const starting = camera.state === "starting", bodyDevice = status?.bodyMine ? "Webcam" : "Webcam in another window";
  let body: Line | null = null;
  if (camera.bodyError) body = { text: camera.bodyError, tone: "bad" };
  else if (status?.body === "live") body = { text: `${bodyDevice}: following your body`, tone: "live" };
  else if (status?.body === "waiting") body = { text: status.bodyMine && starting ? "Starting the webcam for your body…" : `${bodyDevice}: looking for your shoulders`, tone: "wait" };
  if (status?.detail) return say(status.detail, "bad", body);
  if (!status || status.source === "off") return say(body ? "Nothing follows your face" : "Tracking is off", "off", body);
  const device = status.source === "iphone" ? "iPhone" : status.mine ? "Webcam" : "Webcam in another window", rate = status.fps ? `, ${status.fps} per second` : "";
  if (status.state === "live") {
    if (body?.tone === "live" && device === bodyDevice) return say(`${device}: following your face and body${rate}`, "live");
    return say(`${device}: following your face${rate}`, "live", body);
  }
  if (status.source === "iphone") return say("Waiting for the iPhone. Open iFacialMocap on it, on the same WiFi.", "wait", body);
  if (status.mine && starting) return say("Starting the webcam…", "wait");
  return say(`${device}: no face in view`, "wait", body);
}
