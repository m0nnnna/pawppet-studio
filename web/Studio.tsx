import { useEffect, useState } from "react";
import type { Model } from "../src/model/format.ts";
import { expressionsOf } from "../src/model/moods.ts";
import { neutral, PARAMS, type ParamId, type Pose } from "../src/model/params.ts";
import type { View } from "../src/studio/commands.ts";
import type { ServerMessage } from "../src/studio/messages.ts";
import { Agents } from "./Agents.tsx";
import { about, act, call, doing, goOn, Meter, stageText, Trouble, useAsk, useCharacters, useSetup } from "./characters.tsx";
import { MovementControls, SizeControls, TrackingControls, DeviceControls, DeviceQuestion, useCharacter } from "./Controls.tsx";
import { Copy } from "./Copy.tsx";
import type { ChatState } from "../src/studio/chat.ts";
import { Break } from "./Break.tsx";
import { Chat } from "./Chat.tsx";
import { Sound } from "./Sound.tsx";
import { Expressions } from "./Expressions.tsx";
import { Holds } from "./Holds.tsx";
import { Moves } from "./Moves.tsx";
import type { Hands } from "./live.ts";
import { Outfits } from "./Outfits.tsx";
import { Props } from "./Props.tsx";
import { store, stored } from "./storage.ts";
import { useTracking } from "./tracking.ts";
import { worksHidden } from "./webcam.ts";

/** L and R are the character's own sides, which are the other way round in the picture. */
const SLIDERS: [string, [ParamId, string][]][] = [
  ["Head", [["ParamAngleX", "Turn"], ["ParamAngleY", "Look up and down"], ["ParamAngleZ", "Tilt"]]],
  ["Eyes", [["ParamEyeROpen", "Left eye open"], ["ParamEyeLOpen", "Right eye open"], ["ParamEyeRSmile", "Left eye smile"], ["ParamEyeLSmile", "Right eye smile"], ["ParamEyeBallX", "Look sideways"], ["ParamEyeBallY", "Look up and down"]]],
  ["Brows", [["ParamBrowRY", "Left height"], ["ParamBrowLY", "Right height"], ["ParamBrowRForm", "Left shape"], ["ParamBrowLForm", "Right shape"]]],
  ["Mouth", [["ParamMouthOpenY", "Open"], ["ParamMouthForm", "Pursed to smiling"], ["ParamMouthFrown", "Frown"], ["ParamCheek", "Cheeks (no artwork yet)"]]],
  ["Ears", [["ParamEarR", "Left ear"], ["ParamEarL", "Right ear"]]],
  ["Body", [["ParamBodyAngleX", "Turn"], ["ParamBodyAngleY", "Lean"], ["ParamBodyAngleZ", "Tilt"], ["ParamBreath", "Breath"]]],
];

const ARMS: typeof SLIDERS = [
  ["Left arm", [["ParamArmRA", "Shoulder"], ["ParamArmRB", "Elbow"], ["ParamHandR", "Wrist"]]],
  ["Right arm", [["ParamArmLA", "Shoulder"], ["ParamArmLB", "Elbow"], ["ParamHandL", "Wrist"]]],
];

const SHAPES: Record<string, string> = { relaxed: "Relaxed", open: "Open", fist: "Fist", point: "Pointing", peace: "Peace" };
const shapesOf = (model: Model) => model.parts.filter((p) => p.role === "hand" && p.side === "img_left").map((p) => p.state!);

/** Undo, redo and making one step again, for a character that was made here. */
function Versions({ view, canPay }: { view: View; canPay: boolean }) {
  const { busy, error, ask } = useAsk(), running = view.job?.state === "running", at = view.versions.findIndex((v) => v.n === view.version), stopped = view.job && !running;
  const again = (step: "states" | "angles" | "split" | "arms" | "hands", label: string) => <button disabled={!canPay || busy || Boolean(view.job)} onClick={() => ask(() => act(view.id, "redo", { step, agreedUsd: view.prices.redo[step] }))}>{label}, {about(view.prices.redo[step])}</button>;
  return <section>
    <h2>Versions</h2>
    <p className="status-line" role="status">{doing(view) || `Version ${at + 1} of ${view.versions.length}: ${view.versions[at]?.what ?? ""}`}</p>
    <Trouble view={view} />
    {error && <p className="bad" role="alert">{error}</p>}
    <div className="buttons">
      <button disabled={busy || running || (at <= 0 && !stopped)} onClick={() => ask(() => act(view.id, "undo"))}>Undo</button>
      <button disabled={busy || Boolean(view.job) || at === view.versions.length - 1} onClick={() => ask(() => act(view.id, "redo-undone"))}>Redo</button>
      {stopped && <button className="primary" disabled={!canPay || busy} onClick={() => ask(() => act(view.id, "make", { agreedUsd: view.prices.make }))}>{goOn(view)}, {about(view.prices.make)}</button>}
    </div>
    {!view.arms && !view.job && !view.findings?.screen && <div className="buttons down">{again("arms", "Add arms")}<p className="hint">Makes the arms separate parts that can move.</p></div>}
    {view.arms && !view.hands && !view.job && <div className="buttons down">{again("hands", "Add hand shapes")}<p className="hint">Draws the hand open, as a fist, pointing and as a peace sign.</p></div>}
    <details><summary>Make something again</summary>
      <div className="buttons down">{again("states", "Expressions")}{again("angles", "Head turns")}{again("split", view.hands ? "Parts, expressions, arms and hands" : view.arms ? "Parts, expressions and arms" : "Parts and expressions")}{view.arms && again("arms", view.hands ? "Arms and hand shapes" : "Arms")}{view.hands && again("hands", "Hand shapes")}</div>
      <p className="hint">You can undo it, but the money stays spent.</p>
    </details>
    <Meter view={view} />
    <p className="hint"><a href={`/new/${view.id}`}>See how it was made</a></p>
  </section>;
}

/** Private copies also work for models that were imported without a build history. */
function Snapshots({ name }: { name: string }) {
  const { busy, error, ask } = useAsk();
  const [copies, setCopies] = useState<{ id: string; at: string }[]>([]);
  const [selected, choose] = useState(""), [message, say] = useState("");
  const url = `/api/models/${name}/snapshots`;
  const refresh = async (wanted = "") => {
    const list = await call<typeof copies>(url);
    setCopies(list);
    choose(wanted || list[0]?.id || "");
  };
  const save = () => ask(async () => {
    say("");
    const saved = await call<{ id: string }>(url, "POST", {});
    await refresh(saved.id);
    say("Saved on this computer. Identical copies share one entry.");
  });
  const restore = () => ask(async () => {
    if (!window.confirm(`Restore this copy of ${name}, including tracking and outfits? The studio will save the current model first. OBS will see the change.`)) return;
    say("");
    const saved = await call<{ previous: string | null }>(url + "/restore", "POST", { id: selected });
    const damaged = saved.previous?.startsWith(".damaged-");
    await refresh(damaged ? "" : saved.previous ?? "");
    say(damaged ? "Restored. The damaged files were kept in the backup folder." :
      saved.previous ? "Restored. The previous model is selected in case you want to go back." : "Restored.");
  });
  return <section>
    <details onToggle={e => { if (e.currentTarget.open) void ask(() => refresh()); }}>
      <summary>Model backups</summary>
      <p className="hint">Save the whole model folder, including drawings, outfits and tracking. These copies stay on this computer.</p>
      <div className="buttons">
        <button disabled={busy} onClick={save}>Save a copy</button>
        <button disabled={busy} onClick={() => ask(() => refresh())}>Refresh</button>
      </div>
      {copies.length > 0 && <div className="buttons down">
        <select aria-label="Saved model" disabled={busy} value={selected} onChange={e => { choose(e.target.value); say(""); }}>
          {copies.map(c => <option key={c.id} value={c.id}>{new Date(c.at).toLocaleString()} · {c.id.slice(0,8)}</option>)}
        </select>
        <button disabled={busy || !selected} onClick={restore}>Restore copy</button>
      </div>}
      {message && <p role="status" className="hint">{message}</p>}
      {error && <p className="bad" role="alert">{error}</p>}
    </details>
  </section>;
}

/** The folder with this one character, the app and a README, for whoever it was made for. */
function Deliver({ name }: { name: string }) {
  const { busy, error, ask } = useAsk(), [made, setMade] = useState<{ dir: string; missing: string[] } | null>(null);
  return <section>
    <h2>Give it to someone</h2>
    <button disabled={busy} onClick={() => ask(async () => { setMade(null); setMade(await call(`/api/models/${name}/deliver`, "POST", {})); })}>{busy ? "Saving…" : "Save to share"}</button>
    <p className="hint">Makes a folder with only {name}, the Pawppet app and a README. Nothing about how it was made.</p>
    {error && <p className="bad" role="alert">{error}</p>}
    {made && <><p role="status">Saved. Send them everything in this folder:</p><Copy label="Folder to send" text={made.dir} /></>}
    {made && made.missing.length > 0 && <p className="warn">Still missing, or older than the app: {made.missing.join(" and ")}. Run "npm run release" once, then save again.</p>}
  </section>;
}

export function Studio() {
  const { characters, models, error: listError } = useCharacters(), setup = useSetup();
  const [name, setName] = useState(""), character = useCharacter(name), { stage, model, settings, change, error } = character;
  const arms = Boolean(model?.rig.arms), shapes = model ? shapesOf(model) : [], [hands, setHands] = useState<Hands>({});
  const [hand, setHand] = useState<Pose | null>(null);
  const [mood, setMood] = useState<string | null>(null), [asleep, setAsleep] = useState(false), [hold, setHold] = useState<string | null>(null);
  const [chat, setChat] = useState<ChatState | null>(null);
  const [agentPoses, setAgentPoses] = useState(false);
  const tracking = useTracking<ServerMessage>((msg) => {
    // An agent may pose the character, until somebody here does.
    if (msg.type === "pose" && msg.name === name && (hand === null || agentPoses)) {
      setHand(msg.pose);
      setAgentPoses(msg.pose !== null);
    }
    if (msg.type === "mood") setMood(msg.mood);
    if (msg.type === "hold") setHold(msg.hold);
    if (msg.type === "sleep") setAsleep(msg.on);
    if (msg.type === "chat") setChat(msg);
    if (msg.type !== "pose" && msg.type !== "character" && msg.type !== "chat") character.hear(msg);
  });

  useEffect(() => {
    if (!models || models.includes(name)) return;
    const last = stored("model");
    setName(models.includes(last) ? last : models[0] ?? "");
  }, [models]);

  useEffect(() => {
    setHand(null);
    setHands({});
    setAgentPoses(false);
  }, [name]);
  useEffect(() => stage.current?.pose(hand, hands), [hand, hands]);

  const myPose = (pose: Pose | null) => { setAgentPoses(false); setHand(pose); };
  const view = characters?.find((c) => c.name === name && c.stage === "done"), unfinished = characters?.filter((c) => c.stage !== "done") ?? [];
  const address = `${location.origin}/player/${name}`;

  return (
    <div className="studio">
      <section className="stage" aria-label="Character">
        {character.picture}
        <DeviceQuestion tracking={tracking} model={model} />
        {(error || listError) && <p className="notice" role="alert">{error || listError}</p>}
        {models?.length === 0 && <p className="notice">There are no characters yet. <a href="/new">Make one from a reference sheet</a>.</p>}
      </section>
      <aside>
        <header>
          <h1>Pawppet Studio</h1>
          {models && models.length > 1
            ? <select aria-label="Character" value={name} onChange={(e) => { store("model", e.target.value); setName(e.target.value); }}>{models.map((m) => <option key={m}>{m}</option>)}</select>
            : <span className="muted">{name}</span>}
        </header>
        <div className="under">
          <a className="button" href="/new">New character</a>
          {unfinished.length > 0 && <ul aria-label="Unfinished characters">{unfinished.map((c) => <li key={c.id}><a href={`/new/${c.id}`}>{c.name}</a> <span className="muted">{stageText(c)}</span></li>)}</ul>}
        </div>

        {model && <SizeControls sizing={character.sizing} />}
        <TrackingControls tracking={tracking} arms={arms || Boolean(model?.rig.holds)} />
        <DeviceControls tracking={tracking} model={model} />
        {model && <Expressions tracking={tracking} all={expressionsOf(model)} mood={mood} disabled={!tracking.connected} set={(next) => tracking.send({ type: "mood", mood: next })} />}
        {model?.rig.holds && <Holds all={model.rig.holds} hold={hold} disabled={!tracking.connected} set={(next) => tracking.send({ type: "hold", hold: next })} />}
        {model && <Moves vape={model.rig.vape !== undefined} disabled={!tracking.connected} act={(what) => tracking.send({ type: "act", what })} />}
        {model && <Break name={name} asleep={asleep} disabled={!tracking.connected} set={(on) => tracking.send({ type: "sleep", on })} />}
        {model?.outfits?.length ? <Outfits key={`outfits-${name}`} name={name} all={model.outfits} worn={model.outfit} /> : null}
        {model && <Props name={name} model={model} canvas={character.canvas} change={character.wear} />}
        <Sound send={tracking.send} disabled={!tracking.connected} />
        {name && <Chat name={name} chat={chat} setChat={setChat} />}
        {settings && <MovementControls settings={settings} change={change} />}

        {name && <section>
          <h2>OBS</h2>
          <Copy key={address} label="Player address" text={address} />
          <p className="hint">Add it as a Browser source. The background is see-through. With the webcam, keep this page or the <a href="/tracker" target="_blank">small tracker page</a> {worksHidden ? "open" : "visible"}.</p>
        </section>}

        {name && <Snapshots key={name} name={name} />}
        {name && <Deliver key={`deliver-${name}`} name={name} />}

        {view && <Versions key={view.id} view={view} canPay={Boolean(setup?.key)} />}

        <section>
          <h2>Pose</h2>
          <label className="check"><input type="checkbox" checked={hand !== null} onChange={(e) => myPose(e.target.checked ? neutral() : null)} />Pose by hand</label>
          {hand && <>
            {agentPoses && <p className="warn">An agent is posing the character. Move a slider to take over.</p>}
            <p className="hint">Only in this preview. OBS keeps following your face. Left and right are as you see them.</p>
            {(arms ? [...SLIDERS, ...ARMS] : SLIDERS).map(([group, list]) => <fieldset key={group}><legend>{group}</legend>
              {list.map(([id, label]) => <label className="slider" key={id}><span>{label}</span>
                <input type="range" min={PARAMS[id].min} max={PARAMS[id].max} step={(PARAMS[id].max - PARAMS[id].min) / 100} value={hand[id]} onChange={(e) => myPose({ ...hand, [id]: Number(e.target.value) })} />
                <output>{Number(hand[id].toFixed(2))}</output></label>)}
            </fieldset>)}
            {shapes.length > 1 && <fieldset><legend>Hands</legend>
              {([["img_left", "Left hand"], ["img_right", "Right hand"]] as const).map(([side, label]) => <label className="slider" key={side}><span>{label}</span>
                <select value={hands[side] ?? "relaxed"} onChange={(e) => setHands({ ...hands, [side]: e.target.value })}>{shapes.map((s) => <option key={s} value={s}>{SHAPES[s] ?? s}</option>)}</select></label>)}
            </fieldset>}
            <button onClick={() => { myPose(neutral()); setHands({}); }}>Reset pose</button>
          </>}
        </section>

        <Agents setup={setup} changes={characters} />
      </aside>
    </div>
  );
}
