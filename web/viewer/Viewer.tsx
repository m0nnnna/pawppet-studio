import { useCallback, useEffect, useRef, useState } from "react";
import { MovementControls, SizeControls, TrackingControls, DeviceControls, DeviceQuestion, useCharacter } from "../Controls.tsx";
import { Copy } from "../Copy.tsx";
import { Break } from "../Break.tsx";
import { Expressions } from "../Expressions.tsx";
import { Holds } from "../Holds.tsx";
import { Moves } from "../Moves.tsx";
import { expressionsOf } from "../../src/model/moods.ts";
import { Outfits } from "../Outfits.tsx";
import { Props } from "../Props.tsx";
import { store, stored } from "../storage.ts";
import { useTracking } from "../tracking.ts";
import { words } from "../words.ts";

const ask = async (path: string, init?: RequestInit): Promise<any> => {
  const res = await fetch(path, init).catch(() => { throw new Error(words.gone); });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
};

/** Which character to show first: the one that was just opened, or the one from last time. */
const first = new URLSearchParams(location.search).get("show") ?? stored("model");

export function Viewer() {
  const [names, setNames] = useState<string[] | null>(null), [name, setName] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [over, setOver] = useState(false), [sure, setSure] = useState(false), [mood, setMood] = useState<string | null>(null), [asleep, setAsleep] = useState(false), [hold, setHold] = useState<string | null>(null);
  const character = useCharacter(name), picker = useRef<HTMLInputElement>(null), { model, settings } = character;
  const show = useCallback((next: string) => { if (next) store("model", next); setName(next); setSure(false); }, []);
  const read = useCallback(async (wanted?: string) => {
    const now: string[] = await ask("/api/models");
    setNames(now);
    setName((shown) => [wanted, shown, first].find((n) => n && now.includes(n)) ?? now[0] ?? "");
    if (wanted) store("model", wanted);
  }, []);
  const tracking = useTracking<{ type: "added"; name: string }>((msg) => {
    if (msg.type === "added") { setError(""); setSure(false); read(msg.name).catch(() => {}); }
    else if (msg.type === "models") read().catch(() => {});
    else {
      if (msg.type === "mood") setMood(msg.mood);
      if (msg.type === "hold") setHold(msg.hold);
      if (msg.type === "sleep") setAsleep(msg.on);
      character.hear(msg);
    }
  });
  useEffect(() => {
    if (location.search) history.replaceState(null, "", "/");
  }, []);
  useEffect(() => { if (tracking.connected) read().catch((e: Error) => setError(e.message)); }, [tracking.connected]);

  const work = async (what: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try { await what(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const open = (files: FileList | null) => {
    const all = [...files ?? []];
    if (all.length) void work(async () => { for (const file of all) await ask("/api/models", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file }); });
  };
  const drop = {
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(true); },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(false); open(e.dataTransfer.files); },
  };
  const address = `${location.origin}/player/${name}`;

  return (
    <div className="studio" {...drop}>
      <section className="stage" aria-label="Character">
        {character.picture}
        <DeviceQuestion tracking={tracking} model={model} />
        {names?.length === 0 && <div className="welcome">
          <h2>Welcome</h2>
          <button className={`drop ${over ? "over" : ""}`} disabled={busy} onClick={() => picker.current!.click()}>
            <span>{busy ? "Opening…" : <>Click to choose the character file you got, or drop it here.<br />It ends in <b>.vtuber</b></>}</span>
          </button>
        </div>}
        {over && names?.length !== 0 && <p className="notice">Drop the character file to add it.</p>}
        {(error || character.error) && !over && <p className="notice" role="alert">{error || character.error}</p>}
        <input ref={picker} type="file" accept=".vtuber" multiple hidden onChange={(e) => { open(e.target.files); e.target.value = ""; }} />
      </section>
      <aside>
        <header>
          <h1>Pawppet</h1>
          {names && names.length > 1
            ? <select aria-label="Character" value={name} onChange={(e) => show(e.target.value)}>{names.map((n) => <option key={n}>{n}</option>)}</select>
            : <span className="muted">{name}</span>}
        </header>
        <div className="under"><button disabled={busy || !tracking.connected} onClick={() => picker.current!.click()}>{busy ? "Opening…" : "Add a character"}</button></div>
        {model && <SizeControls sizing={character.sizing} />}
        <TrackingControls tracking={tracking} arms={Boolean(model?.rig.arms ?? model?.rig.holds)} />
        <DeviceControls tracking={tracking} model={model} />
        {model && <Expressions tracking={tracking} all={expressionsOf(model)} mood={mood} disabled={!tracking.connected} set={(next) => tracking.send({ type: "mood", mood: next })} />}
        {model?.rig.holds && <Holds all={model.rig.holds} hold={hold} disabled={!tracking.connected} set={(next) => tracking.send({ type: "hold", hold: next })} />}
        {model && <Moves vape={model.rig.vape !== undefined} disabled={!tracking.connected} act={(what) => tracking.send({ type: "act", what })} />}
        {model && <Break name={name} asleep={asleep} disabled={!tracking.connected} set={(on) => tracking.send({ type: "sleep", on })} />}
        {model?.outfits?.length ? <Outfits key={`outfits-${name}`} name={name} all={model.outfits} worn={model.outfit} /> : null}
        {model && <Props name={name} model={model} canvas={character.canvas} change={character.wear} />}
        {settings && <MovementControls settings={settings} change={character.change} />}
        {name && <section>
          <h2>OBS</h2>
          <Copy key={address} label="Player address" text={address} />
          <p className="hint">Add it in OBS as a Browser source, at least 1200 wide and 1080 high. The background is see-through. Keep this app open while you stream. Other windows may cover it.</p>
        </section>}
        {name && <section>
          <h2>This character</h2>
          {!sure ? <button onClick={() => setSure(true)}>Remove {name}</button> : <>
            <p className="warn">This removes {name} and its settings from this app. To get it back, you need its character file.</p>
            <div className="buttons"><button className="primary" onClick={() => setSure(false)}>Keep it</button><button disabled={busy} onClick={() => work(async () => { await ask(`/api/models/${name}`, { method: "DELETE" }); setSure(false); })}>Remove it</button></div>
          </>}
        </section>}
      </aside>
    </div>
  );
}
