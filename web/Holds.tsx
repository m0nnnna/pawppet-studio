import { useEffect } from "react";
import type { Hold } from "../src/model/format.ts";
import { busy } from "./busy.ts";

/** One button and one key for each pose an arm can rest in. Pressing it again lets the arm down. */
export function Holds({ all, hold, disabled, set }: { all: Hold[]; hold: string | null; disabled: boolean; set(hold: string | null): void }) {
  const press = (id: string) => set(id === hold ? null : id);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const chosen = all.find((h) => h.key === e.key);
      if (chosen && !disabled && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey && !busy(e.target)) press(chosen.id);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  return <section>
    <h2>Arm poses</h2>
    <div className="choices tight wide" role="group" aria-label="Arm pose">
      {all.map(({ id, label, key }) => <button key={id} aria-pressed={hold === id} aria-keyshortcuts={key} disabled={disabled} onClick={() => press(id)}>{label} <small>{key.toUpperCase()}</small></button>)}
    </div>
    <p className="hint">The arm stays up until you press it again.{all.some((h) => h.when) && " With the webcam following your arms, it also goes up when you rest a hand at your temple or on your head, and back when you type or lower it."}</p>
  </section>;
}
