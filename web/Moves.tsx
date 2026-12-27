import { useEffect } from "react";
import type { ActName } from "../src/model/acting.ts";
import { busy } from "./busy.ts";

/** Small things to do once, with a key each. `vape`: this character has one. */
export function Moves({ vape, disabled, act }: { vape: boolean; disabled: boolean; act(what: ActName): void }) {
  const all = [{ what: "wag", label: "Wag", key: "w" }, ...(vape ? [{ what: "vape", label: "Hit the vape", key: "v" }] : [])] as { what: ActName; label: string; key: string }[];
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const chosen = all.find((a) => a.key === e.key);
      if (chosen && !disabled && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey && !busy(e.target)) act(chosen.what);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  return <section>
    <h2>Moves</h2>
    <div className="buttons">{all.map((a) => <button key={a.what} aria-keyshortcuts={a.key} disabled={disabled} onClick={() => act(a.what)}>{a.label} <small>{a.key.toUpperCase()}</small></button>)}</div>
  </section>;
}
