import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { LiveMessage, Source } from "../src/live/messages.ts";
import type { Model, Tracking as Settings } from "../src/model/format.ts";
import { changeProp, type PropChange } from "../src/model/props.ts";
import { KEYBOARD, MOUSE } from "../src/live/permission.ts";
import { roomAround } from "../src/model/room.ts";
import { Copy } from "./Copy.tsx";
import { createStage, type Stage } from "./live.ts";
import { drag, FITS, LARGEST, place, readView, SMALLEST, zoom, type View } from "./sizing.ts";
import { store, stored } from "./storage.ts";
import { describe, type Tracking } from "./tracking.ts";

/** A character on a canvas, with its settings. Pass it every live message with `hear`. */
export function useCharacter(name: string) {
  const canvas = useRef<HTMLCanvasElement>(null), stage = useRef<Stage | null>(null), latest = useRef(new Map<string, LiveMessage>());
  const [model, setModel] = useState<Model | null>(null), [settings, setSettings] = useState<Settings | null>(null), [error, setError] = useState("");
  const saving = useRef(0), unsaved = useRef<Partial<Settings> | null>(null), wearing = useRef(new Map<string, { change: PropChange; timer: number }>()), shown = useRef<Model | null>(null);
  useEffect(() => {
    setModel((shown.current = null));
    setSettings(null);
    setError("");
    unsaved.current = null;
    wearing.current = new Map();
    if (!name) return;
    let gone = false;
    createStage(canvas.current!, name, setError, () => gone, (changed) => {
      // They may have been changed elsewhere. What is being changed here right now comes first.
      if (gone) return;
      const saved = changed.tracking;
      setModel((shown.current = dressed(changed)));
      if (wearing.current.size) stage.current?.props(shown.current.props ?? []);
      setSettings({ ...saved, ...unsaved.current });
      if (unsaved.current) stage.current?.tracking({ ...saved, ...unsaved.current });
    }).then((made) => {
      if (!made) return;
      stage.current = made.stage;
      latest.current.forEach(made.stage.handle);
      setModel((shown.current = made.model));
      setSettings(made.model.tracking);
    }).catch((e: Error) => { if (!gone) setError(e.message); });
    return () => {
      gone = true;
      stage.current?.dispose();
      stage.current = null;
    };
  }, [name]);

  useEffect(() => {
    const c = canvas.current!;
    const watch = new ResizeObserver(() => {
      // Graphics cards have a limit, and a very large character looks sharp enough at this one.
      const sharp = Math.min(devicePixelRatio, 4096 / Math.max(1, c.clientWidth, c.clientHeight)), size = [Math.round(c.clientWidth * sharp), Math.round(c.clientHeight * sharp)] as const;
      if (stage.current) stage.current.fit(...size);
      else [c.width, c.height] = size;
    });
    watch.observe(c);
    return () => watch.disconnect();
  }, []);

  const change = (part: Partial<Settings>) => {
    const next = { ...settings!, ...part };
    setSettings(next);
    stage.current?.tracking(next);
    // Only what was changed here, so that nothing changed elsewhere is put back.
    const mine = unsaved.current = { ...unsaved.current, ...part };
    clearTimeout(saving.current);
    saving.current = window.setTimeout(() => {
      fetch(`/api/models/${name}/tracking`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(mine) })
        .then((r) => setError(r.ok ? "" : "The settings could not be saved."), () => setError("The settings could not be saved."))
        .finally(() => { if (unsaved.current === mine) unsaved.current = null; });
    }, 300);
  };
  /** The model with what was changed here and is not saved yet. */
  const dressed = (from: Model) => [...wearing.current].reduce((m, [id, { change }]) => { try { return changeProp(m, id, change); } catch { return m; } }, from);
  /** Put a prop on, take it off or move it: right away here, and a moment later for OBS and for good. */
  const wear = (id: string, part: PropChange) => {
    const next = changeProp(shown.current!, id, part), mine = { change: { ...wearing.current.get(id)?.change, ...part }, timer: 0 };
    stage.current?.props(next.props!);
    setModel((shown.current = next));
    clearTimeout(wearing.current.get(id)?.timer);
    wearing.current.set(id, mine);
    const wrong = () => setError("The props could not be saved.");
    mine.timer = window.setTimeout(() => {
      fetch(`/api/models/${name}/props/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(mine.change) })
        .then((r) => (r.ok ? setError("") : wrong()), wrong)
        .finally(() => { if (wearing.current.get(id) === mine) wearing.current.delete(id); });
    }, part.place ? 150 : 0);
  };
  const hear = (msg: LiveMessage) => {
    if (msg.type === "face" || msg.type === "zero" || msg.type === "body" || msg.type === "body-zero" || msg.type === "mood" || msg.type === "feeling" || msg.type === "sleep" || msg.type === "keys" || msg.type === "mouse") latest.current.set(msg.type, msg);
    stage.current?.handle(msg);
  };
  const sizing = useSizing(name, model, canvas);
  const picture = <canvas ref={canvas} style={sizing.style} />;
  return { picture, sizing, canvas, stage, model, settings, change, wear, hear, error, setError };
}

/** How large the character is in this window. The wheel changes it too, and dragging moves the character. Every character keeps its own. */
function useSizing(name: string, model: Model | null, canvas: RefObject<HTMLCanvasElement | null>) {
  const [view, setView] = useState<View>(FITS), [box, setBox] = useState({ width: 0, height: 0 }), room = model ? roomAround(model) : { width: 3, height: 4 };
  const latest = useRef({ view, room, box, name });
  latest.current = { view, room, box, name };
  const show = (next: View) => {
    latest.current.view = next;
    setView(next);
    if (latest.current.name) store(`size:${latest.current.name}`, JSON.stringify(next));
  };
  useLayoutEffect(() => setView(readView(name && stored(`size:${name}`))), [name]);
  useLayoutEffect(() => {
    const around = canvas.current!.parentElement!, measure = () => setBox({ width: around.clientWidth, height: around.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(around);
    // While a prop is being placed, the mouse is for that.
    const mine = (e: Event) => latest.current.name && (e.target === around || e.target === canvas.current) && !canvas.current!.classList.contains("placing");
    let from: { x: number; y: number } | null = null;
    const wheel = (e: WheelEvent) => {
      if (!mine(e) || !e.deltaY) return;
      e.preventDefault();
      const { view, room, box } = latest.current, edge = around.getBoundingClientRect();
      show(zoom(view, view.size * Math.exp(-Math.sign(e.deltaY) * 0.08), room, box, { x: e.clientX - edge.left, y: e.clientY - edge.top }));
    };
    const down = (e: PointerEvent) => {
      if (e.button || e.pointerType === "touch" || !mine(e)) return;
      around.setPointerCapture(e.pointerId);
      from = { x: e.clientX, y: e.clientY };
    };
    const move = (e: PointerEvent) => {
      if (!from) return;
      const { view, room, box } = latest.current;
      show(drag(view, e.clientX - from.x, e.clientY - from.y, room, box));
      from = { x: e.clientX, y: e.clientY };
    };
    const up = () => { from = null; };
    around.addEventListener("wheel", wheel, { passive: false });
    around.addEventListener("pointerdown", down);
    around.addEventListener("pointermove", move);
    around.addEventListener("pointerup", up);
    around.addEventListener("pointercancel", up);
    return () => {
      watch.disconnect();
      around.removeEventListener("wheel", wheel);
      around.removeEventListener("pointerdown", down);
      around.removeEventListener("pointermove", move);
      around.removeEventListener("pointerup", up);
      around.removeEventListener("pointercancel", up);
    };
  }, []);
  return { view, style: place(view, room, box), resize: (size: number) => show(zoom(latest.current.view, size, room, box)), reset: () => show(FITS) };
}

export function SizeControls({ sizing: { view, resize, reset } }: { sizing: ReturnType<typeof useSizing> }) {
  return <section>
    <h2>Size</h2>
    <label className="slider"><span>Character</span><input type="range" min={SMALLEST} max={LARGEST} step={0.01} value={view.size} onChange={(e) => resize(Number(e.target.value))} /><output>{Math.round(view.size * 100)}%</output></label>
    <div className="buttons"><button disabled={view.size === 1 && !view.x && !view.y} onClick={reset}>Fit the window</button></div>
    <p className="hint">Or turn the mouse wheel over the character. Drag to move it. This is only for this window: in OBS, resize the source there.</p>
  </section>;
}

/** What follows the face and the body. `arms`: whether this character's arms move. */
export function TrackingControls({ tracking, arms }: { tracking: Tracking; arms: boolean }) {
  const [phoneIp, setPhoneIp] = useState(() => stored("phoneIp")), [choice, setChoice] = useState<Source | null>(null);
  const { status, camera } = tracking, { text, tone, body } = describe(tracking), source = choice ?? status?.source ?? "off";
  const choose = (next: Source) => {
    // The iPhone needs its address first, so it starts with the Connect button.
    setChoice(next === "iphone" ? next : null);
    if (next !== "iphone") tracking.use(next);
  };
  const connect = () => {
    store("phoneIp", phoneIp.trim());
    setChoice(null);
    tracking.use("iphone", phoneIp);
  };
  return (
    <section>
      <h2>Tracking</h2>
      <div className="choices" role="group" aria-label="Tracking source">
        {(["off", "webcam", "iphone"] as const).map((s) =>
          <button key={s} aria-pressed={source === s} disabled={!tracking.connected} onClick={() => choose(s)}>{{ off: "Off", webcam: "Webcam", iphone: "iPhone" }[s]}</button>)}
      </div>
      {source === "iphone" && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); connect(); }}>
          <input aria-label="iPhone's IP address" placeholder="IP address from iFacialMocap" inputMode="decimal" value={phoneIp} onChange={(e) => setPhoneIp(e.target.value)} />
          <button className="primary">Connect</button>
        </form>
      )}
      <label className="check"><input type="checkbox" checked={tracking.follow} disabled={!tracking.connected} onChange={(e) => tracking.setFollow(e.target.checked)} />Follow my body with the webcam</label>
      {tracking.follow && <label className="check nested"><input type="checkbox" checked={tracking.arms} onChange={(e) => tracking.setArms(e.target.checked)} />Arms and hands too{!arms && ", for a character that has them"}</label>}
      {source === "off" && tracking.follow && <p className="hint">It starts together with the webcam or the iPhone.</p>}
      <p className={`status ${choice ? "off" : tone}`} role="status">{choice ? "Enter the address that iFacialMocap shows, then connect." : text}</p>
      {body && !choice && <p className={`status ${body.tone}`} role="status">{body.text}</p>}
      <video ref={camera.video} className={camera.state === "on" ? "preview" : "preview empty"} muted playsInline />
      <button disabled={status?.state !== "live" && status?.body !== "live"} onClick={() => tracking.send({ type: "neutral" })}>Set neutral</button>
      <p className="hint">Sit straight, look straight ahead and press it, so that counts as facing forward.</p>
    </section>
  );
}

type Device = {
  id: "keys" | "mouse"; has(model: Model): boolean;
  title: string; ask(name: string): string; yes: string; follow: string; hear: string; none: string; blocked: string;
  promise: string; price: string; command: string; lights: [string, string][];
};
const KEYS: Device = {
  id: "keys", has: (m) => m.parts.some((p) => p.typing),
  title: "Typing", ask: (name) => `Should ${name} type when you type?`, yes: "Yes, type along", follow: "Type along when I type", hear: "Listening. Type anything, anywhere.",
  none: "No keyboard is connected right now", blocked: "Linux does not let this app notice your keyboard yet",
  promise: "It works in every window, also in a game. Only the left or right half of the keyboard is noticed, never which key, and nothing is saved.",
  price: "The first time, Linux asks for your password. From then on every program you run can notice your keys, not only this one.",
  command: KEYBOARD.command, lights: [["left", "Left half"], ["right", "Right half"]],
};
const POINTER: Device = {
  id: "mouse", has: (m) => m.rig.mouse !== undefined,
  title: "Mouse", ask: (name) => `Should ${name} move the mouse when you do?`, yes: "Yes, move along", follow: "Move the mouse when I move mine", hear: "Listening. Move your mouse, anywhere.",
  none: "No mouse is connected right now. A touchpad does not count.", blocked: "Linux does not let this app notice your mouse yet",
  promise: "It works in every window, also in a game. Only movement and the two buttons are noticed, never what you click on, and nothing is saved.",
  price: "The first time, Linux asks for your password. From then on every program you run can notice your mouse, not only this one.",
  command: MOUSE.command, lights: [["move", "Movement"], ["click", "Click"]],
};
/** What the server says about it. Null where it is not possible, or for a character without one. */
const stateOf = (device: Device, tracking: Tracking, model: Model | null) => (model && device.has(model) ? tracking[device.id] : null);

/** Asks once, over the picture, whether its hands may follow the real keyboard, and then the same for the mouse. */
export function DeviceQuestion({ tracking, model }: { tracking: Tracking; model: Model | null }) {
  const [asked, setAsked] = useState(() => ({ keys: stored("askedKeys") === "yes", mouse: stored("askedMouse") === "yes" }));
  const device = [KEYS, POINTER].find((d) => !asked[d.id] && stateOf(d, tracking, model)?.state === "off");
  // One password at a time.
  if (!device || !tracking.connected || [tracking.keys, tracking.mouse].some((d) => d?.state === "asking" || d?.state === "waiting")) return null;
  const answer = (on: boolean) => {
    store(device.id === "keys" ? "askedKeys" : "askedMouse", "yes");
    setAsked({ ...asked, [device.id]: true });
    if (on) tracking.send({ type: `follow-${device.id}`, on });
  };
  return (
    <div className="question" role="dialog" aria-label={device.title}>
      <h2>{device.ask(model!.name)}</h2>
      <p>{device.promise}</p>
      <p>{device.price}</p>
      <div className="buttons"><button className="primary" onClick={() => answer(true)}>{device.yes}</button><button onClick={() => answer(false)}>Not now</button></div>
    </div>
  );
}

/** Lights that show each thing arriving, so that it is clear whether the device is heard. */
function Lights({ all }: { all: [string, string][] }) {
  const [hit, setHit] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const timers: Record<string, number> = {};
    const heard = (e: Event) => {
      const what = (e as CustomEvent<string>).detail;
      if (!all.some(([id]) => id === what)) return;
      // Returning the same keeps the page from being drawn again for every movement.
      setHit((h) => (h[what] ? h : { ...h, [what]: true }));
      clearTimeout(timers[what]);
      timers[what] = window.setTimeout(() => setHit((h) => ({ ...h, [what]: false })), 200);
    };
    addEventListener("tap", heard);
    return () => { removeEventListener("tap", heard); Object.values(timers).forEach(clearTimeout); };
  }, [all]);
  return <div className="heard" aria-hidden="true">{all.map(([id, label]) => <span key={id} className={hit[id] ? "hit" : ""}>{label}</span>)}</div>;
}

function DeviceSection({ device, tracking, model }: { device: Device; tracking: Tracking; model: Model | null }) {
  const now = stateOf(device, tracking, model), { connected } = tracking;
  if (!now) return null;
  const again = <div className="buttons"><button className="primary" disabled={!connected} onClick={() => tracking.send({ type: `allow-${device.id}` })}>Allow it</button></div>;
  return (
    <section>
      <h2>{device.title}</h2>
      <label className="check"><input type="checkbox" checked={now.state !== "off"} disabled={!connected} onChange={(e) => tracking.send({ type: `follow-${device.id}`, on: e.target.checked })} />{device.follow}</label>
      {now.state === "off" && <p className="hint">{device.promise} {device.price}</p>}
      {now.state === "on" && <><p className="status live" role="status">{device.hear}</p><Lights all={device.lights} /></>}
      {now.state === "asking" && <p className="status wait" role="status">Enter your password in the window that Linux opened</p>}
      {now.state === "none" && <p className="status wait" role="status">{device.none}</p>}
      {now.state === "blocked" && <><p className="status bad" role="status">{device.blocked}</p>{again}</>}
      {now.state === "refused" && <>
        <p className="status bad" role="status">Linux did not give the permission</p>{again}
        <p className="hint">If no password window opens, run this in a terminal instead:</p>
        <Copy label="Command for the permission" text={device.command} />
      </>}
    </section>
  );
}
export const DeviceControls = (props: { tracking: Tracking; model: Model | null }) => <><DeviceSection device={KEYS} {...props} /><DeviceSection device={POINTER} {...props} /></>;

export function MovementControls({ settings, change }: { settings: Settings; change(part: Partial<Settings>): void }) {
  return (
    <section>
      <h2>Movement</h2>
      <label className="check"><input type="checkbox" checked={settings.mirror} onChange={(e) => change({ mirror: e.target.checked })} />Move like a mirror</label>
      <label className="slider"><span>Smoothing</span>
        <input type="range" min={0} max={1} step={0.05} value={settings.smoothing} onChange={(e) => change({ smoothing: Number(e.target.value) })} />
        <output>{Math.round(settings.smoothing * 100)}%</output></label>
    </section>
  );
}
