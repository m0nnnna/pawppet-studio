import { useEffect, useRef, useState, type DragEvent, type ReactNode, type RefObject } from "react";
import type { Findings } from "../src/maker/pipeline/parts.ts";
import type { View } from "../src/studio/commands.ts";
import { about, act, call, doing, dollars, goOn, Meter, STEPS, Trouble, useAsk, useCharacters, useSetup } from "./characters.tsx";
import { store } from "./storage.ts";

const NOTHING: Findings = { looks: "", items: [], animalEars: false, tail: false, wings: false };
const picture = (view: View, file: string) => `/characters/${view.id}/${file}`;

function Step({ n, title, ready, why, children }: { n: number; title: string; ready: boolean; why?: string; children?: ReactNode }) {
  return <section className={ready ? "step" : "step later"} aria-labelledby={`step${n}`}>
    <h2 id={`step${n}`}><b>{n}</b> {title}</h2>
    {ready ? children : <p className="muted">{why}</p>}
  </section>;
}

function Drop({ disabled, onFiles }: { disabled: boolean; onFiles: (files: File[]) => void }) {
  const [over, setOver] = useState(false);
  const drag = (yes: boolean) => (e: DragEvent) => { e.preventDefault(); setOver(yes && !disabled); };
  return <label className={over ? "drop over" : "drop"} onDragOver={drag(true)} onDragLeave={drag(false)}
    onDrop={(e) => { drag(false)(e); if (!disabled) onFiles([...e.dataTransfer.files]); }}>
    <input type="file" multiple accept="image/png,image/jpeg,image/webp" disabled={disabled} onChange={(e) => { onFiles([...e.target.files!]); e.target.value = ""; }} />
    Drop pictures here, or press to choose them
  </label>;
}

/** Two pictures that zoom and scroll together, to find details that got lost. */
function Compare({ left, right }: { left: { src: string; name: string }; right: { src: string; name: string } }) {
  const [zoom, setZoom] = useState(1), boxes = useRef<(HTMLDivElement | null)[]>([]), from = useRef(-1), at = useRef({ top: 0.3, side: 0.5 });
  // Zooming in stays with what was in the middle.
  useEffect(() => {
    for (const b of boxes.current) b?.scrollTo(at.current.side * (b.scrollWidth - b.clientWidth), at.current.top * (b.scrollHeight - b.clientHeight));
  }, [zoom]);
  const scrolled = (i: number) => {
    const a = boxes.current[i], b = boxes.current[1 - i];
    // The other side's own scroll event would send this one back.
    if (!a || !b || from.current === 1 - i) return void (from.current = -1);
    const part = (now: number, all: number, seen: number) => (all > seen ? now / (all - seen) : 0.5);
    if (a.scrollHeight <= a.clientHeight) return;
    at.current = { top: part(a.scrollTop, a.scrollHeight, a.clientHeight), side: part(a.scrollLeft, a.scrollWidth, a.clientWidth) };
    const top = at.current.top * (b.scrollHeight - b.clientHeight), side = at.current.side * (b.scrollWidth - b.clientWidth);
    if (Math.abs(b.scrollTop - top) < 1 && Math.abs(b.scrollLeft - side) < 1) return;
    from.current = i;
    b.scrollTo(side, top);
  };
  return <>
    <div className="compare">
      {[left, right].map((p, i) => <figure key={i}>
        <figcaption>{p.name}</figcaption>
        <div className="look" tabIndex={0} ref={(e) => { boxes.current[i] = e; }} onScroll={() => scrolled(i)}>
          <img src={p.src} alt={p.name} style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }} />
        </div>
      </figure>)}
    </div>
    <label className="slider"><span>Zoom both</span>
      <input type="range" min={1} max={5} step={0.25} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
      <output>{zoom.toFixed(1)}×</output></label>
  </>;
}

/** `saving` is for the paid buttons elsewhere on the page: they wait for it, so that Google gets the latest list. */
function Found({ view, disabled, saving, children }: { view: View; disabled: boolean; saving: RefObject<() => Promise<void>>; children: (ready: boolean) => ReactNode }) {
  const [form, setForm] = useState<Findings>(view.findings ?? NOTHING), [error, setError] = useState(""), box = useRef<HTMLFieldSetElement>(null);
  const latest = useRef(form), touched = useRef(false), queue = useRef(Promise.resolve());
  const known = JSON.stringify(view.findings);
  useEffect(() => {
    // Not while somebody is typing here.
    if (view.findings && !touched.current && !box.current?.contains(document.activeElement)) setForm(latest.current = view.findings);
  }, [known]);
  const edit = (part: Partial<Findings>) => {
    touched.current = true;
    setForm(latest.current = { ...latest.current, ...part });
  };
  /** One after another, and each time what is there by then. */
  const save = () => queue.current = queue.current.catch(() => {}).then(async () => {
    if (!touched.current) return;
    touched.current = false;
    const f = latest.current;
    try {
      await act(view.id, "findings", { ...f, items: f.items.map((i) => i.trim()).filter(Boolean) });
    } catch (e) {
      touched.current = true;
      throw e;
    }
  });
  saving.current = save;
  const quietly = () => { if (latest.current.looks.trim()) save().then(() => setError(""), (e: Error) => setError(e.message)); };
  const tick = (key: "animalEars" | "tail" | "wings", label: string) => <label className="check"><input type="checkbox" checked={form[key]}
    onChange={(e) => { edit({ [key]: e.target.checked }); quietly(); }} />{label}</label>;
  return <>
    <fieldset ref={box} disabled={disabled} className="found">
      <label>Looks
        <textarea rows={5} maxLength={1500} value={form.looks} onChange={(e) => edit({ looks: e.target.value })} onBlur={quietly}
          placeholder="Hair, eyes, clothes and colours, and which side each uneven detail is on" /></label>
      <div className="checks" role="group" aria-label="It has"><span>It has</span>{tick("animalEars", "animal ears")}{tick("tail", "a tail")}{tick("wings", "wings")}</div>
      <label>Items, one on each line
        <textarea rows={3} value={form.items.join("\n")} onChange={(e) => edit({ items: e.target.value.split("\n") })} onBlur={quietly} placeholder={"purple bow\ncollar"} /></label>
      <label>When the mouth is open, it shows
        <input maxLength={200} value={form.mouth ?? ""} onChange={(e) => edit({ mouth: e.target.value })} onBlur={quietly} placeholder="Leave empty, or something like: a small fang on each side" /></label>
      <label>Standing in front, for the character to look at
        <input maxLength={80} value={form.screen?.what ?? ""} onChange={(e) => edit({ screen: e.target.value ? { side: "left", ...form.screen, what: e.target.value } : undefined })} onBlur={quietly} placeholder="Leave empty, or something like: the computer monitor" /></label>
      {form.screen && <label>It is at the
        <select value={form.screen.side} onChange={(e) => { edit({ screen: { ...form.screen!, side: e.target.value as "left" | "right" } }); quietly(); }}>
          <option value="left">left of the picture</option><option value="right">right of the picture</option></select></label>}
    </fieldset>
    {error && <p className="bad" role="alert">{error}</p>}
    {children(Boolean(form.looks.trim()))}
  </>;
}

/** From a reference sheet to a character that moves, on one page. */
export function Create({ id: first }: { id: string | null }) {
  const { characters, connected, error: listError } = useCharacters(), setup = useSetup(), { busy, error, ask } = useAsk();
  const [id, setId] = useState(first), [name, setName] = useState(""), [files, setFiles] = useState<{ file: File; url: string }[]>([]);
  const [byHand, setByHand] = useState(false), [chosen, setChosen] = useState<number | null>(null), [sheet, setSheet] = useState<number | null>(null), [change, setChange] = useState("");
  const view = characters?.find((c) => c.id === id) ?? null;
  const running = view?.job?.state === "running", fixed = view?.stage === "making" || view?.stage === "done";
  const paid = Boolean(setup?.key) && !busy && !running && connected;

  useEffect(() => {
    // A picture dropped next to the area would otherwise replace this page.
    const stay = (e: Event) => e.preventDefault();
    addEventListener("dragover", stay);
    addEventListener("drop", stay);
    return () => { removeEventListener("dragover", stay); removeEventListener("drop", stay); };
  }, []);
  const latest = view?.drawings.at(-1)?.n ?? null;
  const opened = useRef(false);
  useEffect(() => {
    if (latest === null) return;
    // A new drawing is shown at once. Somebody who comes back sees the one they chose.
    setChosen(opened.current ? latest : view!.accepted ?? latest);
    opened.current = true;
  }, [latest]);

  const add = (more: File[]) => {
    if (!view) return setFiles((now) => [...now, ...more.map((file) => ({ file, url: URL.createObjectURL(file) }))]);
    void ask(async () => { for (const file of more) await act(view.id, "pictures", file); });
  };
  const saveFound = useRef(async () => {});
  const draw = async (v: View, change?: { change: string; from: number }) => {
    await saveFound.current();
    await act(v.id, "draw", { agreedUsd: v.prices.draw, ...change });
  };
  /** The first press on this page creates the character. That is free. */
  const begin = (then: (made: string) => Promise<unknown>) => ask(async () => {
    let made = view;
    if (!made) {
      made = await call<View>("/api/characters", "POST", { name: name.trim() });
      setId(made.id);
      history.replaceState(null, "", `/new/${made.id}`);
    }
    for (const { file } of files) {
      await act(made.id, "pictures", file);
      setFiles((now) => now.filter((f) => f.file !== file));
    }
    await then(made.id);
  });

  if (first && characters && !view) return <main className="create"><h1>New character</h1><p className="bad" role="alert">There is no such character.</p><a href="/new">Start a new one</a></main>;
  const pictures = view?.pictures ?? [], shownSheet = sheet !== null && pictures.includes(sheet) ? sheet : pictures[0], hasSheet = pictures.length + files.length > 0;
  const now = view ? doing(view) : "", trouble = view?.job && view.job.state !== "running" ? view.job.what : null;
  const made = view?.files.filter((f) => /^(parts|states|angles|hands)\//.test(f)) ?? [], again = trouble === "make" || trouble === "redo";

  return <main className="create">
    <header>
      <div><a href="/">← Studio</a><h1>{view ? view.name : "New character"}</h1></div>
      {view && <Meter view={view} />}
    </header>
    <p className="now" role="status">{now}</p>
    {(error || listError) && <p className="bad" role="alert">{error || listError}</p>}
    {setup && !setup.key && <p className="notice-box">Your Gemini key is missing. Put it in the <code>.env</code> file in the studio's folder, then come back to this page. The guide in <code>docs/studio.md</code> says how.</p>}

    <Step n={1} title="Your reference sheet" ready>
      {!view && <label className="name">Name <input value={name} maxLength={40} placeholder="Letters and numbers" onChange={(e) => setName(e.target.value)} /></label>}
      {(pictures.length > 0 || files.length > 0) && <ul className="thumbs big">
        {view && pictures.map((n) => <li key={n}><img src={picture(view, `refs/${n}.png`)} alt={`Reference picture ${n}`} />
          {!fixed && <button disabled={busy || running} onClick={() => ask(() => act(view.id, "remove-picture", { n }))}>Remove</button>}</li>)}
        {files.map(({ file, url }) => <li key={url}><img src={url} alt={file.name} /><button disabled={busy} onClick={() => setFiles(files.filter((f) => f.file !== file))}>Remove</button></li>)}
      </ul>}
      {!fixed && <>
        <Drop disabled={busy || running} onFiles={add} />
        <p className="hint">Front, side and detail views of the same character, up to 6 pictures. They are sent to Google to make your character.</p>
        {view && trouble === "read" && <Trouble view={view} />}
        <div className="buttons">
          <button className={view?.findings ? "" : "primary"} disabled={!paid || !hasSheet || !(view || name.trim())}
            onClick={() => begin((made) => act(made, "read", { agreedUsd: setup!.readUsd }))}>{view?.findings ? "Read the sheet again" : "Read the sheet"}, under {dollars(setup?.readUsd ?? 0.05)}</button>
          {!view?.findings && !byHand && <button disabled={busy || running || !hasSheet || !(view || name.trim())} onClick={() => begin(async () => setByHand(true))}>Fill it in yourself</button>}
        </div>
      </>}
    </Step>

    <Step n={2} title="Check what was found" ready={Boolean(view && (view.findings || byHand))} why="First add your reference sheet.">
      {view && <Found view={view} disabled={fixed || running} saving={saveFound}>{(ready) => !fixed && <>
        <p className="hint">Correct anything that is wrong. The drawing follows this list and your sheet.</p>
        {trouble === "draw" && !view.drawings.length && <Trouble view={view} />}
        {!view.drawings.length && <div className="buttons"><button className="primary" disabled={!paid || !ready || !pictures.length}
          onClick={() => ask(() => draw(view))}>Make the flat drawing, {about(view.prices.draw)}</button></div>}
        {ready && pictures.length > 0 && <>
          <p className="hint">Is one of your pictures already the finished drawing, with a see-through background? Then use it as it is, for free.</p>
          <div className="buttons">{pictures.map((n, i) => <button key={n} disabled={busy || running} onClick={() => ask(async () => { await saveFound.current(); await act(view.id, "use-picture", { n }); })}>Use picture {i + 1} as it is</button>)}</div>
        </>}
      </>}</Found>}
    </Step>

    <Step n={3} title="The flat drawing, next to your sheet" ready={Boolean(view?.drawings.length)} why="Everything after this copies the drawing, so you get to check it first.">
      {view && chosen !== null && <>
        <Compare left={{ src: picture(view, `refs/${shownSheet}.png`), name: "Your sheet" }} right={{ src: picture(view, `drawings/${chosen}.png`), name: `Drawing ${chosen}` }} />
        {pictures.length > 1 && <div className="tries" role="group" aria-label="Picture of your sheet"><span>Your sheet</span>
          {pictures.map((n, i) => <button key={n} aria-pressed={n === shownSheet} onClick={() => setSheet(n)}>{i + 1}</button>)}</div>}
        {view.drawings.length > 1 && <div className="tries" role="group" aria-label="Drawings so far"><span>Drawings</span>
          {view.drawings.map((d) => <button key={d.n} aria-pressed={d.n === chosen} title={d.change} onClick={() => setChosen(d.n)}>{d.n}{d.n === view.accepted ? " ✓" : ""}</button>)}</div>}
        {!fixed && <>
          {view.warnings.map((w) => <p className="warn" key={w}>{w}</p>)}
          <p className="hint">Look for missing items and for details that switched sides. Later steps copy these mistakes.</p>
          {trouble === "draw" && <Trouble view={view} />}
          <div className="buttons">
            <button className={view.accepted === chosen ? "" : "primary"} disabled={busy || running || view.accepted === chosen} onClick={() => ask(() => act(view.id, "accept", { n: chosen }))}>{view.accepted === chosen ? `Using drawing ${chosen}` : "Use this one"}</button>
            <button disabled={!paid} onClick={() => ask(() => draw(view))}>Draw again, {about(view.prices.draw)}</button>
          </div>
          <form className="row" onSubmit={(e) => { e.preventDefault(); void ask(() => draw(view, { change, from: chosen }).then(() => setChange(""))); }}>
            <input aria-label="What to change" placeholder="Change something, like: bow on the other side" maxLength={500} value={change} onChange={(e) => setChange(e.target.value)} />
            <button disabled={!paid || !change.trim()}>Change it, {about(view.prices.draw)}</button>
          </form>
        </>}
      </>}
    </Step>

    <Step n={4} title="Make the VTuber" ready={Boolean(view && view.accepted !== null)} why="First choose a flat drawing.">
      {view && <>
        {again && <Trouble view={view} />}
        {(view.stage !== "done" || again) && !running && <div className="buttons">
          <button className="primary" disabled={!paid} onClick={() => ask(() => act(view.id, "make", { agreedUsd: view.prices.make }))}>{again ? goOn(view) : view.stage === "making" ? "Make the rest" : "Make it"}, {about(view.prices.make)}</button>
          {(view.stage === "drawing" || (again && view.job?.parts && view.prices.parts > 0)) && <button disabled={!paid} onClick={() => ask(() => act(view.id, "make", { agreedUsd: view.prices.parts, parts: true }))}>Only the parts first, {about(view.prices.parts)}</button>}</div>}
        {view.stage === "drawing" && <p className="hint">This makes the parts, the expressions and the head turns in one go. You can close this page while it works.</p>}
        {fixed && <ol className="progress">{view.progress.map((p) => <li key={p.step} className={p.state}>
          <span>{STEPS[p.step]}</span><span>{p.state === "done" ? "done" : p.state === "waiting" && !p.done ? "waiting" : p.total === 1 ? p.state : `${p.done} of ${p.total}`}</span></li>)}</ol>}
        {fixed && view.warnings.map((w) => <p className="warn" key={w}>{w}</p>)}
        {made.length > 0 && <ul className="thumbs">{made.map((f) => {
          const label = f.replace(/^\w+\/|\.png.*$/g, "").replaceAll(/[_-]/g, " ");
          return <li key={f.split("?")[0]}><img src={picture(view, f)} alt={label} loading="lazy" /><small>{label}</small></li>;
        })}</ul>}
      </>}
    </Step>

    <Step n={5} title="Done" ready={view?.stage === "done"} why="Then the character follows your face.">
      {view && <p><a className="button primary" href="/" onClick={() => store("model", view.name)}>Open in the studio</a></p>}
    </Step>
  </main>;
}
