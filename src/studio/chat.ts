import { WebSocket } from "ws";
import type { Act } from "../live/acts.ts";
import type { Model } from "../model/format.ts";
import { expressionsOf } from "../model/moods.ts";

export type ChatState = { state: "off" | "waiting" | "on"; channel: string; name: string; commands: { word: string; label: string }[] };
type Command = { word: string; label: string; act: Act };

const TWITCH = "wss://irc-ws.chat.twitch.tv:443";
/** How long a hat or an outfit, and an expression, stay when the chat asks, in seconds. */
const WORN = 60, FACE = 8;
/** Milliseconds until the same command works again, and until any does. */
const SAME = 20_000, ANY = 3000;

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** What somebody in the chat can ask of this character, as words after a "!". */
export function commandsOf(model: Model): Command[] {
  const all: Command[] = [
    ...(model.props ?? []).map((p) => ({ word: plain(p.id.startsWith("own_") ? p.label : p.id), label: p.label, act: { do: "prop", id: p.id, seconds: WORN, name: model.name } as Act })),
    ...expressionsOf(model).map((e) => ({ word: plain(e.id), label: e.label, act: { do: "expression", id: e.id, seconds: FACE } as Act })),
    ...(model.outfits ?? []).flatMap((o) => [plain(o.id), `${plain(o.id)}outfit`].map((word) => ({ word, label: o.label, act: { do: "outfit", id: o.id, seconds: WORN, name: model.name } as Act }))),
    { word: "wag", label: "Wag", act: { do: "wag" } },
  ];
  const words = all.filter((c, i) => c.word && all.findIndex((o) => o.word === c.word) === i);
  // The longer word is only for an outfit whose own name is taken, by a hat for instance.
  return words.filter((c) => c.act.do !== "outfit" || !words.some((o) => o !== c && o.act.do === "outfit" && "id" in o.act && "id" in c.act && o.act.id === c.act.id && o.word.length < c.word.length));
}

/**
 * Reads the public chat of a Twitch channel and does what is asked there. It only reads: it has no account, sends no messages, and keeps nothing.
 * Twitch lets a guest read along under a "justinfan" name. That is widely used but not in its documentation, so it could stop working.
 */
export function createChat({ url = TWITCH, open, run, tell, now = Date.now, retry = 4000 }: { url?: string; open(name: string): Promise<Model>; run(act: Act): Promise<void>; tell(state: ChatState): void; now?(): number; retry?: number }) {
  let state: ChatState = { state: "off", channel: "", name: "", commands: [] }, ws: WebSocket | null = null, timer: NodeJS.Timeout | undefined;
  let any = -Infinity;
  const used = new Map<string, number>();
  const become = (part: Partial<ChatState>) => tell((state = { ...state, ...part }));

  async function asked(word: string): Promise<void> {
    // Read again each time, so that a new hat works at once.
    const found = commandsOf({ ...await open(state.name), name: state.name }).find((c) => c.word === word), at = now();
    if (!found || at - any < ANY || at - (used.get(word) ?? -Infinity) < SAME) return;
    any = at;
    used.set(word, at);
    await run(found.act);
  }

  function connect(): void {
    const mine = (ws = new WebSocket(url)), { channel } = state;
    // One after another, or two at once would both find the way free.
    let queue = Promise.resolve();
    // One command in each message, or Twitch hangs up.
    mine.on("open", () => { for (const line of [`NICK justinfan${10000 + Math.floor(Math.random() * 80000)}`, `JOIN #${channel}`]) mine.send(line); });
    mine.on("message", (data) => {
      for (const line of String(data).split("\r\n")) queue = queue.then(async () => {
        if (mine !== ws) return;
        if (line.startsWith("PING")) mine.send(`PONG${line.slice(4)}`);
        else if (/^\S+ (JOIN|366) /.test(line)) { if (state.state !== "on") become({ state: "on" }); }
        else {
          const [, text] = /^(?:@\S+ )?:\S+ PRIVMSG #\S+ :(.*)$/.exec(line) ?? [], word = /^!(\S+)/.exec(text ?? "")?.[1];
          if (word) await asked(plain(word));
        }
      }).catch(() => {});
    });
    mine.on("error", () => {});
    mine.on("close", () => {
      if (mine !== ws) return;
      become({ state: "waiting" });
      timer = setTimeout(connect, retry);
    });
  }
  const drop = () => { clearTimeout(timer); const old = ws; ws = null; old?.on("error", () => {}); old?.terminate(); };

  return {
    state: () => state,
    /** Follow this channel for the character with this name, or stop with null. */
    async follow(channel: string | null, name = ""): Promise<ChatState> {
      if (channel === null) { drop(); become({ state: "off" }); return state; }
      const clean = channel.trim().replace(/^(https?:\/\/)?(www\.)?twitch\.tv\//i, "").replace(/^@/, "").replace(/\/$/, "").toLowerCase();
      if (!/^[a-z0-9_]{2,25}$/.test(clean)) throw new Error("That is not the name of a channel. It is the last part of twitch.tv/name.");
      const commands = commandsOf(await open(name)).map(({ word, label }) => ({ word, label }));
      drop();
      become({ state: "waiting", channel: clean, name, commands });
      connect();
      return state;
    },
    close: drop,
  };
}
