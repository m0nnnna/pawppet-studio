import { useEffect } from "react";
import { expressionFor, type Feeling } from "../src/model/feelings.ts";
import type { Expression } from "../src/model/moods.ts";
import type { Tracking } from "./tracking.ts";
import { busy } from "./busy.ts";

/** The number keys, in their order on the keyboard. */
const KEYS = "1234567890";
const SEEN: Record<Feeling, string> = { smile: "a smile", laugh: "a laugh", delight: "a long laugh", surprise: "surprise", anger: "a frown", sadness: "a sad face", smirk: "a crooked smile", pout: "a pout", doubt: "one raised brow", sleepy: "closed eyes" };
/** One button and one key for each expression. Pressing it again takes the expression off. */
export function Expressions({ all, mood, disabled, set, tracking: { feeling: auto, setFeeling, status } }: { all: Expression[]; mood: string | null; disabled: boolean; set(mood: string | null): void; tracking: Pick<Tracking, "feeling" | "setFeeling" | "status"> }) {
  const on = auto?.on ?? false, ease = auto?.ease ?? 0.5, shown = mood === null ? expressionFor(all, auto?.feeling ?? null) : null;
  const press = (id: string) => set(id === mood ? null : id);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const chosen = /^\d$/.test(e.key) ? all[KEYS.indexOf(e.key)] : undefined;
      if (chosen && !disabled && !e.repeat && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !busy(e.target)) {
        e.preventDefault();
        press(chosen.id);
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  return <section>
    <h2>Expressions</h2>
    <div className="choices tight" role="group" aria-label="Expression">
      {all.map(({ id, label }, i) => <button key={id} className={shown?.id === id ? "felt" : undefined} aria-pressed={mood === id} aria-keyshortcuts={KEYS[i]} disabled={disabled} onClick={() => press(id)}>{label} <small>{KEYS[i]}</small></button>)}
    </div>
    <p className="hint">Click one or press its number, and again to take it off. It shows in OBS too, and you can go on talking and moving.</p>
    <label className="check"><input type="checkbox" checked={on} disabled={disabled} onChange={(e) => setFeeling(e.target.checked, ease)} />Change by itself with my face</label>
    {on && <>
      <label className="slider"><span>How easily</span><input type="range" min={0} max={1} step={0.05} value={ease} disabled={disabled} onChange={(e) => setFeeling(true, Number(e.target.value))} /><output>{Math.round(ease * 100)}%</output></label>
      <p className="hint" role="status">{status?.state !== "live" ? "It starts once the webcam or the iPhone follows your face." : !auto?.feeling ? "Your face looks relaxed." : `It sees ${SEEN[auto.feeling]}${mood !== null ? ", but the one you clicked goes first" : shown ? `: ${shown.label}` : ". This character has nothing extra for that"}.`}</p>
    </>}
  </section>;
}
