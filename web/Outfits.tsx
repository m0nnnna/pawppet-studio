import { useState } from "react";
import type { Outfit } from "../src/model/outfits.ts";

/** What the character has on: one outfit at a time. */
export function Outfits({ name, all, worn }: { name: string; all: Outfit[]; worn?: string }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const wear = async (outfit: string | null) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/models/${name}/outfit`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ outfit }) });
      setError(res.ok ? "" : await res.text());
    } catch { setError("The outfit could not be changed."); } finally { setBusy(false); }
  };
  return <section>
    <h2>Outfits</h2>
    <div className="choices tight wide" role="group" aria-label="Outfits">
      <button aria-pressed={!worn} disabled={busy} onClick={() => wear(null)}>Usual</button>
      {all.map((o) => <button key={o.id} aria-pressed={worn === o.id} disabled={busy} onClick={() => wear(o.id)}>{o.label}</button>)}
    </div>
    {error && <p className="bad" role="alert">{error}</p>}
    <p className="hint">It changes in OBS too. Hats, expressions and poses keep working.</p>
  </section>;
}
