import { createSocket } from "node:dgram";
import { isIPv4 } from "node:net";
import { isShape, type FaceFrame } from "../model/tracking.ts";

/** iFacialMocap uses this port on the phone and on the computer. */
const PORT = 49983;
const HELLO = "iFacialMocap_sahuasouryya9218sauhuiayeta91555dy3719|sendDataVersion=v2";

/** Read one iFacialMocap packet, version 1 (`name-value`) or 2 (`name&value`). Anything unreadable is skipped. */
export function parsePacket(text: string, at: number): FaceFrame | null {
  const [values, pose = ""] = text.split("=");
  const frame: FaceFrame = { shapes: {}, yaw: 0, pitch: 0, roll: 0, at };
  let found = false;
  for (const item of values.split("|")) {
    const m = /^\s*([A-Za-z]+)(_[LR])?\s*[&-]\s*(\d+(?:\.\d+)?)\s*$/.exec(item);
    if (!m) continue;
    const name = m[1] + (m[2] === "_L" ? "Left" : m[2] === "_R" ? "Right" : "");
    if (!isShape(name)) continue;
    frame.shapes[name] = Math.min(1, Number(m[3]) / 100);
    found = true;
  }
  const head = /head#([^|]*)/.exec(pose)?.[1].split(",").slice(0, 3).map((v) => (v.trim() ? Number(v) : NaN));
  if (head?.length === 3 && head.every(Number.isFinite)) {
    // The app reports Unity's angles, where looking up and turning to one's own left are negative.
    [frame.pitch, frame.yaw, frame.roll] = [-head[0], -head[1], head[2]];
    found = true;
  }
  return found ? frame : null;
}

type Listeners = { frame(f: FaceFrame | null): void; status(s: "waiting" | "live"): void; error?(message: string): void };

/** Ask a phone running iFacialMocap for its tracking, and keep asking whenever it goes quiet. */
export function connectPhone(
  ip: string, on: Listeners, { port = PORT, bind = PORT, retryMs = 2000, silenceMs = 1000 }: { port?: number; bind?: number; retryMs?: number; silenceMs?: number } = {},
): { close(): void } {
  if (!isIPv4(ip)) throw new Error("Enter the IP address that iFacialMocap shows on the phone, like 192.168.1.20");
  const socket = createSocket("udp4");
  let live = false, last = 0, closed = false;
  const hello = () => { if (!live) socket.send(HELLO, port, ip, () => {}); }; // the phone may not be there yet
  const timers: NodeJS.Timeout[] = [];
  const close = () => {
    if (closed) return;
    closed = true;
    timers.forEach(clearInterval);
    socket.close();
  };
  socket.on("error", (e: NodeJS.ErrnoException) => {
    close();
    on.error?.(e.code === "EADDRINUSE" ? `Port ${bind} is already in use. Close other apps that receive iFacialMocap, such as VTube Studio.` : `Could not listen for the phone: ${e.message}`);
  });
  socket.on("message", (data, from) => {
    if (closed || from.address !== ip) return;
    const frame = parsePacket(data.toString("utf8"), Date.now());
    if (!frame) return;
    last = performance.now();
    if (!live) {
      live = true;
      on.status("live");
    }
    on.frame(frame);
  });
  socket.bind(bind, () => {
    if (closed) return;
    on.status("waiting");
    hello();
    timers.push(setInterval(hello, retryMs), setInterval(() => {
      if (!live || performance.now() - last < silenceMs) return;
      live = false;
      on.frame(null);
      on.status("waiting");
      hello();
    }, silenceMs / 4));
  });
  return { close };
}
