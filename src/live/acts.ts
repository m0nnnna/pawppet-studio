import type { IncomingMessage } from "node:http";
import { ACTS, type ActName } from "../model/acting.ts";
import type { Model } from "../model/format.ts";
import { isMood } from "../model/moods.ts";
import type { OutfitStore } from "./outfits.ts";
import type { PropStore } from "./props.ts";
import { bodyOf, HttpError } from "./web.ts";

/** Something a shortcut, a stream deck button or the chat asks for. Without `on` it switches. With `seconds` it goes on, and back by itself after that. */
export type Act =
  | { do: "prop"; id: string; on?: boolean; seconds?: number; /** Only this character, instead of every one that has it. */ name?: string }
  | { do: "outfit"; id: string; on?: boolean; seconds?: number; name?: string }
  | { do: "expression"; id: string; on?: boolean; seconds?: number }
  | { do: "pose"; id: string; on?: boolean; seconds?: number }
  | { do: "sleep"; on?: boolean }
  | { do: ActName };

/** What the live hub does for this. */
export type Live = { mood(id: string | null): void; moodNow(): string | null; hold(id: string | null): void; holdNow(): string | null; sleep(on: boolean): void; asleep(): boolean; act(what: ActName): void };
type Characters = { names(): Promise<string[]>; open(name: string): Promise<Model>; changeProp: PropStore["changeProp"]; wear: OutfitStore["wear"] };

export function readAct(data: unknown): Act {
  const { do: what, id, on, seconds, name } = (data ?? {}) as Record<string, unknown>;
  const wrong = (why: string): never => { throw new Error(why); };
  if (on !== undefined && typeof on !== "boolean") wrong('"on" has to be true or false');
  if (seconds !== undefined && !(typeof seconds === "number" && seconds > 0 && seconds <= 3600)) wrong('"seconds" has to be a number up to 3600');
  if ((ACTS as readonly unknown[]).includes(what)) return { do: what as ActName };
  if (what === "sleep") return { do: what, ...(on !== undefined && { on: on as boolean }) };
  if (what !== "prop" && what !== "outfit" && what !== "expression" && what !== "pose") return wrong(`It can do: prop, outfit, expression, pose, sleep, ${ACTS.join(", ")}`);
  if (!isMood(id)) return wrong(`Say which ${what}`);
  if (name !== undefined && !isMood(name)) wrong("That is not the name of a character");
  return { do: what, id, ...(on !== undefined && { on: on as boolean }), ...(seconds !== undefined && { seconds: seconds as number }), ...((what === "prop" || what === "outfit") && name !== undefined && { name: name as string }) };
}

export type Acts = { run(act: Act): Promise<void>; close(): void };

export function createActs(characters: Characters, live: Live): Acts {
  const timers = new Map<string, NodeJS.Timeout>();
  const later = (key: string, seconds: number | undefined, back: () => void) => {
    clearTimeout(timers.get(key));
    timers.delete(key);
    if (seconds) timers.set(key, setTimeout(() => { timers.delete(key); back(); }, seconds * 1000));
  };

  async function prop({ id, on, seconds, name }: Extract<Act, { do: "prop" }>): Promise<void> {
    let found = false;
    for (const one of name ? [name] : await characters.names()) {
      // One broken character does not keep the others from it.
      const props = (await characters.open(one).catch((e) => { if (name) throw e; return null; }))?.props ?? [], mine = props.find((p) => p.id === id);
      if (!mine) continue;
      found = true;
      const next = on ?? (seconds ? true : !mine.on), key = `${one}/${id}`;
      // What the owner put on stays on, also when the chat asks for it a while.
      if (next && mine.on && !timers.has(key)) continue;
      const hat = next && mine.hat ? props.find((p) => p.hat && p.on && p !== mine)?.id : undefined;
      if (next !== mine.on) await characters.changeProp(one, id, { on: next });
      later(key, next ? seconds : undefined, () => void (async () => {
        const now = (await characters.open(one)).props ?? [];
        if (!now.find((p) => p.id === id)?.on) return;
        // The hat that had to make room for it comes back.
        if (hat && now.some((p) => p.id === hat)) await characters.changeProp(one, hat, { on: true });
        else await characters.changeProp(one, id, { on: false });
      })().catch(() => {}));
    }
    if (!found) throw new Error(name ? `${name} has no prop "${id}"` : `No character has a prop "${id}"`);
  }

  /** What each character goes back to when an outfit was only for a while. */
  const before = new Map<string, string | null>();
  async function outfit({ id, on, seconds, name }: Extract<Act, { do: "outfit" }>): Promise<void> {
    let found = false;
    for (const one of name ? [name] : await characters.names()) {
      const model = await characters.open(one).catch((e) => { if (name) throw e; return null; });
      if (!model?.outfits?.some((o) => o.id === id)) continue;
      found = true;
      const worn = model.outfit ?? null, next = on ?? (seconds ? true : worn !== id), key = `${one}/outfit`, back = before.get(key) ?? null;
      // What the owner chose stays on, also when the chat asks for it a while.
      if (next ? worn === id && !timers.has(key) : worn !== id) continue;
      if (next && seconds && !timers.has(key)) before.set(key, worn);
      if (next ? worn !== id : true) await characters.wear(one, next ? id : timers.has(key) ? back : null);
      later(key, next ? seconds : undefined, () => void (async () => {
        // Somebody chose something else since.
        if ((await characters.open(one)).outfit === id) await characters.wear(one, before.get(key) ?? null);
      })().catch(() => {}));
    }
    if (!found) throw new Error(name ? `${name} has no outfit "${id}"` : `No character has an outfit "${id}"`);
  }

  return {
    async run(act) {
      if (act.do === "prop") return prop(act);
      if (act.do === "outfit") return outfit(act);
      if (act.do === "sleep") return live.sleep(act.on ?? !live.asleep());
      if (act.do !== "expression" && act.do !== "pose") return live.act(act.do);
      const [now, set] = act.do === "pose" ? [live.holdNow, live.hold] : [live.moodNow, live.mood];
      const next = act.on ?? (act.seconds ? true : now() !== act.id);
      if (next) set(act.id);
      else if (now() === act.id) set(null);
      later(act.do, next ? act.seconds : undefined, () => { if (now() === act.id) set(null); });
    },
    close() { for (const t of timers.values()) clearTimeout(t); timers.clear(); },
  };
}

/** POST /api/do, or null when the request is about something else. */
export async function answerActs(req: IncomingMessage, acts: Acts): Promise<object | null> {
  if (req.method !== "POST" || (req.url ?? "").split("?")[0] !== "/api/do") return null;
  const body = await bodyOf(req);
  await (async () => acts.run(readAct(body)))().catch((e: Error) => { throw new HttpError(400, e.message); });
  return { ok: true };
}
