import { useEffect, useRef, useState, type RefObject } from "react";
import type { Model } from "../src/model/format.ts";
import { DRAWN, type Place, type Prop, type PropChange } from "../src/model/props.ts";
import { roomAround } from "../src/model/room.ts";
import { busy as typing } from "./busy.ts";

/** Larger than this never shows on a character. */
const SIDE = 1024;

/** The picture as a PNG without the empty space around it, and no larger than needed. */
async function trimmed(file: File): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => { throw new Error("This picture cannot be opened. Use a PNG or WebP with a see-through background."); });
  const paper = (w: number, h: number) => { const c = document.createElement("canvas"); [c.width, c.height] = [w, h]; return { c, x: c.getContext("2d", { willReadFrequently: true })! }; };
  const scale = Math.min(1, (2 * SIDE) / Math.max(image.width, image.height)), w = Math.max(1, Math.round(image.width * scale)), h = Math.max(1, Math.round(image.height * scale)), whole = paper(w, h);
  whole.x.imageSmoothingQuality = "high";
  whole.x.drawImage(image, 0, 0, w, h);
  image.close();
  const { data } = whole.x.getImageData(0, 0, w, h);
  let [left, top, right, bottom] = [w, h, -1, -1];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 8) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = y; }
  if (right < 0) throw new Error("This picture is empty.");
  const cw = right - left + 1, ch = bottom - top + 1, small = Math.min(1, SIDE / Math.max(cw, ch)), cut = paper(Math.max(1, Math.round(cw * small)), Math.max(1, Math.round(ch * small)));
  cut.x.imageSmoothingQuality = "high";
  cut.x.drawImage(whole.c, left, top, cw, ch, 0, 0, cut.c.width, cut.c.height);
  return new Promise((done, fail) => cut.c.toBlob((b) => (b ? done(b) : fail(new Error("This picture cannot be used."))), "image/png"));
}

/** What the character wears: a button for each prop, and what is needed to put one in its place. */
export function Props({ name, model, canvas, change }: { name: string; model: Model; canvas: RefObject<HTMLCanvasElement | null>; change(id: string, part: PropChange): void }) {
  const all = model.props ?? [], [placing, setPlacing] = useState<string | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(""), [sure, setSure] = useState(false);
  const picker = useRef<HTMLInputElement>(null), prop = all.find((p) => p.id === placing && p.on) ?? null, latest = useRef({ prop, model, change });
  latest.current = { prop, model, change };
  useEffect(() => { setPlacing(null); setError(""); }, [name]);
  useEffect(() => setSure(false), [placing]);
  const move = (part: Partial<Place>) => { const { prop: p } = latest.current; if (p) latest.current.change(p.id, { place: { ...DRAWN, ...p.place, ...part } }); };

  // Dragging it on the picture, and the wheel for its size.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !prop) return;
    let from: { x: number; y: number; place: Place } | null = null;
    const down = (e: PointerEvent) => {
      if (e.button) return;
      e.preventDefault();
      c.setPointerCapture(e.pointerId);
      from = { x: e.clientX, y: e.clientY, place: { ...DRAWN, ...latest.current.prop?.place } };
    };
    const drag = (e: PointerEvent) => {
      if (!from) return;
      const perPixel = roomAround(latest.current.model).width / c.clientWidth;
      move({ x: from.place.x + (e.clientX - from.x) * perPixel, y: from.place.y + (e.clientY - from.y) * perPixel });
    };
    const up = () => { from = null; };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      move({ size: Math.min(4, Math.max(0.1, (latest.current.prop?.place?.size ?? 1) * Math.exp(-Math.sign(e.deltaY) * 0.04))) });
    };
    c.classList.add("placing");
    c.addEventListener("pointerdown", down);
    c.addEventListener("pointermove", drag);
    c.addEventListener("pointerup", up);
    c.addEventListener("pointercancel", up);
    c.addEventListener("wheel", wheel, { passive: false });
    return () => {
      c.classList.remove("placing");
      c.removeEventListener("pointerdown", down);
      c.removeEventListener("pointermove", drag);
      c.removeEventListener("pointerup", up);
      c.removeEventListener("pointercancel", up);
      c.removeEventListener("wheel", wheel);
    };
  }, [prop?.id, name]);

  const press = (p: Prop) => { if (p.on && placing === p.id) setPlacing(null); change(p.id, { on: !p.on }); };
  // Shift and a number. By where the key is, because with Shift it types something else.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const chosen = /^Digit[1-9]$/.test(e.code) ? all[Number(e.code[5]) - 1] : undefined;
      if (!chosen || !e.shiftKey || e.repeat || e.ctrlKey || e.altKey || e.metaKey || typing(e.target)) return;
      e.preventDefault();
      press(chosen);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });

  const work = async (what: () => Promise<Response>): Promise<any> => {
    setBusy(true);
    setError("");
    try {
      const res = await what();
      if (!res.ok) throw new Error(await res.text());
      return await res.json();
    } catch (e) { setError((e as Error).message); return null; } finally { setBusy(false); }
  };
  const add = async (file?: File) => {
    if (!file) return;
    const made = await work(async () => fetch(`/api/models/${name}/props?label=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "Content-Type": "image/png" }, body: await trimmed(file) }));
    if (made) setPlacing(made.id);
  };
  const { x, y, size, angle } = { ...DRAWN, ...prop?.place }, worn = all.filter((p) => p.on);
  return <section>
    <h2>Props</h2>
    {all.length > 0 && <div className="choices tight wide" role="group" aria-label="Props">
      {all.map((p: Prop, i) => <button key={p.id} aria-pressed={p.on} aria-keyshortcuts={i < 9 ? `Shift+${i + 1}` : undefined} title={p.label} onClick={() => press(p)}>{p.label}{i < 9 && <small> ⇧{i + 1}</small>}</button>)}
    </div>}
    <div className="buttons">
      <button disabled={busy} onClick={() => picker.current!.click()}>{busy ? "Working…" : "Add a picture"}</button>
      {worn.length > 0 && !prop && <button onClick={() => setPlacing(worn.at(-1)!.id)}>Move or resize</button>}
    </div>
    <input ref={picker} type="file" accept="image/png,image/webp" hidden onChange={(e) => { void add(e.target.files?.[0]); e.target.value = ""; }} />
    {error && <p className="bad" role="alert">{error}</p>}
    {!prop && <p className="hint">Click one, or hold Shift and press its number, to put it on or take it off. It shows in OBS too. Your own pictures need a see-through background.</p>}
    {prop && <div className="place" role="group" aria-label={`Place ${prop.label}`}>
      {worn.length > 1 && <label className="slider"><span>Move</span><select value={prop.id} onChange={(e) => setPlacing(e.target.value)}>{worn.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>}
      <p className="hint">Drag it on the picture. Tracking may stay on.</p>
      <label className="slider"><span>Size</span><input type="range" min={0.1} max={4} step={0.01} value={size} onChange={(e) => move({ size: Number(e.target.value) })} /><output>{Math.round(size * 100)}%</output></label>
      <label className="slider"><span>Turn</span><input type="range" min={-180} max={180} step={1} value={angle} onChange={(e) => move({ angle: Number(e.target.value) })} /><output>{Math.round(angle)}°</output></label>
      {prop.own && <label className="slider"><span>Moves with</span><select value={prop.follows} onChange={(e) => change(prop.id, { follows: e.target.value as Prop["follows"] })}><option value="head">Head</option><option value="body">Body</option><option value="scene">Nothing</option></select></label>}
      <div className="buttons">
        <button className="primary" onClick={() => setPlacing(null)}>Done</button>
        <button disabled={!x && !y && size === 1 && !angle} onClick={() => move(DRAWN)}>Put it back</button>
        {prop.own && !sure && <button onClick={() => setSure(true)}>Remove</button>}
      </div>
      {prop.own && sure && <><p className="warn">This removes {prop.label} from {name}.</p>
        <div className="buttons"><button className="primary" onClick={() => setSure(false)}>Keep it</button><button disabled={busy} onClick={() => work(() => fetch(`/api/models/${name}/props/${prop.id}`, { method: "DELETE" }))}>Remove it</button></div></>}
    </div>}
  </section>;
}
