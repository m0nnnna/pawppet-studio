import { useRef, useState } from "react";
import { createHitWatch } from "../src/model/hits.ts";
import { describe, useTracking } from "./tracking.ts";

const ROUNDS = [
  { id: "hits", label: "10 real hits", ask: "Take ten normal hits, with a pause after each.", good: "At least 9 should be found." },
  { id: "others", label: "10 look-alikes", ask: "Ten other things: sips, bites, scratching your nose, resting your chin, adjusting your headset.", good: "At most 1 should be found." },
  { id: "talk", label: "Normal streaming", ask: "Talk and play as usual for a few minutes.", good: "None should be found." },
] as const;
type Round = (typeof ROUNDS)[number]["id"];

/** Measures whether the webcam can tell when its person takes a hit. It keeps numbers only, and only while the page is open. */
export function VapeTest() {
  const [round, setRound] = useState<Round | null>(null), [found, setFound] = useState<Record<Round, number[]>>({ hits: [], others: [], talk: [] }), [near, setNear] = useState(false);
  const watch = useRef(createHitWatch()), last = useRef(0), now = useRef(round);
  now.current = round;
  const tracking = useTracking((msg) => {
    if (msg.type !== "body") return;
    const at = performance.now(), seconds = Math.min(0.5, (at - last.current) / 1000), here = msg.frame?.arms?.covers === true, hit = watch.current.step(here, seconds), r = now.current;
    last.current = at;
    setNear(here);
    if (hit && r) setFound((f) => ({ ...f, [r]: [...f[r], hit.held] }));
  }), { camera } = tracking, { text, tone } = describe(tracking);
  return <main className="tracker">
    <h1>Can the webcam see a hit?</h1>
    <p className={`status ${tone}`} role="status">{text}</p>
    <video ref={camera.video} className={camera.state === "on" ? "preview" : "preview empty"} muted playsInline />
    {camera.state === "off" ? <button className="primary" disabled={!tracking.connected} onClick={() => { tracking.setArms(true); tracking.use("webcam"); tracking.useBody(); }}>Start webcam</button> : <button onClick={tracking.stop}>Stop</button>}
    <p className={`status ${near ? "live" : "off"}`}>{near ? "Hand at your mouth" : "No hand at your mouth"}</p>
    {ROUNDS.map((r) => <section key={r.id}>
      <h2>{r.label}: {found[r.id].length} found</h2>
      <p>{r.ask} {r.good}</p>
      <div className="buttons"><button aria-pressed={round === r.id} disabled={camera.state !== "on"} onClick={() => { watch.current = createHitWatch(); setRound(round === r.id ? null : r.id); }}>{round === r.id ? "Finish" : "Start"}</button>
        <button disabled={!found[r.id].length} onClick={() => setFound({ ...found, [r.id]: [] })}>Clear</button></div>
      {found[r.id].length > 0 && <p className="hint">Held for {found[r.id].map((s) => s.toFixed(1)).join(", ")} seconds</p>}
    </section>)}
    <p className="hint">The pictures stay in this page and nothing is saved. Write the three numbers down before you close it.</p>
  </main>;
}
