import { useEffect, useRef, useState } from "react";
import type { ClientMessage } from "../src/live/messages.ts";
import { listen } from "./listen.ts";
import { store, stored } from "./storage.ts";

/** Reactions to what the microphone hears. Off at every start. */
export function Sound({ send, disabled }: { send(msg: ClientMessage): void; disabled: boolean }) {
  const [on, setOn] = useState(false), [error, setError] = useState(""), [heard, setHeard] = useState(""), [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [mic, setMic] = useState(() => stored("mic")), [gain, setGain] = useState(() => Number(stored("micGain")) || 3);
  const meter = useRef<HTMLMeterElement>(null), now = useRef({ gain, send });
  now.current = { gain, send };
  useEffect(() => {
    if (!on) return;
    let gone = false, ears: { stop(): void } | null = null, timer = 0;
    const off = (why: string) => { if (!gone) { setError(why); setOn(false); } };
    listen(mic, () => now.current.gain, (h) => {
      now.current.send(h.what === "loud" ? { type: "act", what: "startle" } : { type: "beat", seconds: h.seconds });
      setHeard(h.what === "loud" ? "A loud noise" : `Music, ${Math.round(60 / h.seconds)} beats a minute`);
      clearTimeout(timer);
      timer = window.setTimeout(() => setHeard(""), 2500);
    }, (level) => { if (meter.current) meter.current.value = level; }, () => off("The microphone was disconnected.")).then(async (made) => {
      if (gone) return made.stop();
      ears = made;
      // Their names are only known once the microphone may be used.
      const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
      if (!gone) setMics(all);
    }, (e: Error) => off(e.name === "NotAllowedError" ? "The browser may not use the microphone. Allow it next to the address, then switch this on again." : "No microphone could be started."));
    return () => { gone = true; clearTimeout(timer); setHeard(""); ears?.stop(); };
  }, [on, mic]);
  return <section>
    <h2>Sound</h2>
    <label className="check"><input type="checkbox" checked={on} disabled={disabled && !on} onChange={(e) => { setError(""); setOn(e.target.checked); }} />React to noise and music</label>
    {on && <>
      <p className={`status ${heard ? "live" : "wait"}`} role="status">{heard || "Listening"}</p>
      <meter ref={meter} min={0} max={1} high={0.35} aria-label="Loudness" />
      {mics.length > 1 && <label className="slider"><span>Microphone</span><select value={mic} onChange={(e) => { store("mic", e.target.value); setMic(e.target.value); }}><option value="">Standard</option>{mics.filter((d) => d.deviceId !== "default").map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}</select></label>}
      <label className="slider"><span>Sensitivity</span><input type="range" min={1} max={10} step={0.5} value={gain} onChange={(e) => { store("micGain", e.target.value); setGain(Number(e.target.value)); }} /><output>{gain}</output></label>
      <p className="hint">If your voice startles the character, turn it down.</p>
    </>}
    {error && <p className="bad" role="alert">{error}</p>}
    {!on && <p className="hint">A loud noise perks the ears, and music makes the head nod. It uses your microphone, so it hears music from speakers but not from headphones. The sound stays in this page and nothing is saved.</p>}
  </section>;
}
