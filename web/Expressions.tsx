import { useEffect } from "react";
import type { Expression } from "../src/model/moods.ts";
import { busy } from "./busy.ts";

/** The number keys, in their order on the keyboard. */
const KEYS = "1234567890";
/** One button and one key for each expression. Pressing it again takes the expression off. */
export function Expressions({ all, mood, disabled, set }: { all: Expression[]; mood: string | null; disabled: boolean; set(mood: string | null): void }) {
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
      {all.map(({ id, label }, i) => <button key={id} aria-pressed={mood === id} aria-keyshortcuts={KEYS[i]} disabled={disabled} onClick={() => press(id)}>{label} <small>{KEYS[i]}</small></button>)}
    </div>
    <p className="hint">Click one or press its number, and again to take it off. It shows in OBS too, and you can go on talking and moving.</p>
  </section>;
}
