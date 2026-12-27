import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { View } from "../src/studio/commands.ts";
import type { ServerMessage } from "../src/studio/messages.ts";
import type { StudioSettings } from "../src/studio/settings.ts";
import { openSocket } from "./live.ts";

export type Setup = { webcam: boolean; body: boolean; key: boolean; readUsd: number; folder: string };
export const dollars = (usd: number) => `$${usd.toFixed(2)}`;
/** Prices are estimates, and never shown lower than they are. */
export const about = (usd: number) => `about ${dollars(Math.ceil(usd * 100 - 1e-6) / 100)}`;

/** Ask the studio for something. When it says no, the reason is thrown. */
export async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const picture = body instanceof File;
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "Content-Type": !picture ? "application/json" : body.type.startsWith("image/") ? body.type : "image/unknown" },
    body: body === undefined ? undefined : picture ? body : JSON.stringify(body),
  }).catch(() => { throw new Error("The studio is not answering. Is it still running?"); });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}
export const act = (id: string, command: string, body: unknown = {}) => call<View>(`/api/characters/${id}/${command}`, "POST", body);

export type Characters = { characters: View[] | null; models: string[] | null; connected: boolean; error: string };
/** All characters, kept up to date while this page is open. */
export function useCharacters(): Characters {
  const [state, setState] = useState<Characters>({ characters: null, models: null, connected: false, error: "" });
  const newer = useRef(new Map<string, View>());
  useEffect(() => {
    let turn = 0;
    const put = (list: View[], view: View) => (list.some((c) => c.id === view.id) ? list.map((c) => (c.id === view.id ? view : c)) : [...list, view]);
    const read = () => {
      const mine = ++turn;
      // What arrives while the list is on its way is newer than the list.
      newer.current.clear();
      call<{ characters: View[]; models: string[] }>("/api/characters").then(({ characters, models }) => {
        if (mine === turn) setState((s) => ({ ...s, models, characters: [...newer.current.values()].reduce(put, characters), error: "" }));
      }, (e: Error) => { if (mine === turn) setState((s) => ({ ...s, error: e.message })); });
    };
    const socket = openSocket<ServerMessage>((msg) => {
      if (msg.type === "models") read();
      if (msg.type !== "character") return;
      newer.current.set(msg.view.id, msg.view);
      setState((s) => ({ ...s, characters: s.characters && put(s.characters, msg.view) }));
    }, (connected) => {
      setState((s) => ({ ...s, connected }));
      if (connected) read();
    });
    return () => { turn = -1; socket.close(); };
  }, []);
  return state;
}

export function useSetup(): Setup | null {
  const [setup, setSetup] = useState<Setup | null>(null);
  useEffect(() => {
    const read = () => { call<Setup>("/api/setup").then(setSetup, () => {}); };
    read();
    // Somebody who just added the key comes back to this window.
    addEventListener("focus", read);
    return () => removeEventListener("focus", read);
  }, []);
  return setup;
}

/** Agent settings, read again whenever `changes` does. */
export function useSettings(changes: unknown): [StudioSettings | null, (s: StudioSettings) => void] {
  const [settings, setSettings] = useState<StudioSettings | null>(null);
  useEffect(() => { call<StudioSettings>("/api/settings").then(setSettings, () => {}); }, [changes]);
  return [settings, setSettings];
}

/** Runs one thing at a time and keeps the reason when it fails. */
export function useAsk(): { busy: boolean; error: string; ask: (work: () => Promise<unknown>) => Promise<void> } {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), now = useRef(false);
  const ask = useCallback(async (work: () => Promise<unknown>) => {
    if (now.current) return;
    now.current = true;
    setBusy(true);
    setError("");
    await work().catch((e: Error) => setError(e.message));
    now.current = false;
    setBusy(false);
  }, []);
  return { busy, error, ask };
}

/** An amount in dollars that can be changed. */
export function Amount({ label, value, save }: { label: string; value: number; save: (usd: number) => Promise<unknown> }) {
  const [text, setText] = useState(value.toFixed(2)), { busy, error, ask } = useAsk();
  useEffect(() => setText(value.toFixed(2)), [value]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(() => save(text.trim() ? Number(text.replace(",", ".")) : NaN));
  };
  return <form onSubmit={submit}>
    <div className="row amount"><label><span>{label}</span> $<input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} /></label>
      <button disabled={busy || text === value.toFixed(2)}>Save</button></div>
    {error && <p className="bad" role="alert">{error}</p>}
  </form>;
}

export function Meter({ view }: { view: View }) {
  const [open, setOpen] = useState(false), full = Math.min(1, view.spentUsd / Math.max(view.limitUsd, 0.01));
  return <div className="meter">
    <span>Spent {dollars(view.spentUsd)} of {dollars(view.limitUsd)}</span>
    <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>Change the limit</button>
    <div className="bar" aria-hidden><i style={{ width: `${full * 100}%` }} /></div>
    {open && <Amount label="Limit for this character" value={view.limitUsd} save={(usd) => act(view.id, "limit", { usd }).then(() => setOpen(false))} />}
  </div>;
}

export const STEPS = { split: "Parts", fill: "Hidden areas", states: "Expressions", angles: "Head turns", arms: "Arms", hands: "Hand shapes", rig: "Putting it together" };
/** What is happening right now, in a few words. */
export function doing(view: View): string {
  if (view.job?.state !== "running") return "";
  if (view.job.what === "read") return "Google is reading the sheet…";
  if (view.job.what === "draw") return "Google is making the flat drawing…";
  const step = view.progress.find((p) => p.state === "working");
  return !step ? "Working…" : step.step === "rig" ? "Putting it together…" : `${STEPS[step.step]}: ${step.done} of ${step.total} done…`;
}
export const stageText = (view: View) => doing(view) || (view.job ? "stopped" : { sheet: "reference sheet", findings: "checking what was found", drawing: "flat drawing", making: "being made", done: "finished" }[view.stage]);

/** The button that continues work which ended early. */
export const goOn = (view: View) => (view.job?.state === "stopped" ? "Go on" : "Try again");

/** Why the last work ended early, if it did. */
export function Trouble({ view }: { view: View }) {
  return view.job && view.job.state !== "running" ? <p className="bad" role="alert">{view.job.why}</p> : null;
}
