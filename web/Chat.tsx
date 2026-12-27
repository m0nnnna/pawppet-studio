import { useEffect, useState } from "react";
import type { ChatState } from "../src/studio/chat.ts";
import { store, stored } from "./storage.ts";

/** Lets the chat of a Twitch channel ask for hats and expressions. `chat` is what the studio last said about it. */
export function Chat({ name, chat, setChat }: { name: string; chat: ChatState | null; setChat(state: ChatState): void }) {
  const [channel, setChannel] = useState(() => stored("channel")), [error, setError] = useState("");
  const ask = async (body?: object) => {
    setError("");
    try {
      const res = await fetch("/api/chat", body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(await res.text());
      setChat(await res.json());
    } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { void ask(); }, []);
  const on = chat !== null && chat.state !== "off";
  return <section>
    <h2>Twitch chat</h2>
    {!on && <form className="row" onSubmit={(e) => { e.preventDefault(); store("channel", channel.trim()); void ask({ channel, name }); }}>
      <input aria-label="Twitch channel" placeholder="Your channel's name" value={channel} onChange={(e) => setChannel(e.target.value)} />
      <button className="primary" disabled={!channel.trim()}>Connect</button>
    </form>}
    {on && <>
      <p className={`status ${chat.state === "on" ? "live" : "wait"}`} role="status">{chat.state === "on" ? `Reading the chat of ${chat.channel}` : `Connecting to ${chat.channel}…`}</p>
      <p>Your chat can type {chat.commands.map((c, i) => <span key={c.word}>{i > 0 && ", "}<b>!{c.word}</b></span>)} for {chat.name}.</p>
      <div className="buttons"><button onClick={() => ask({ channel: null })}>Disconnect</button>{chat.name !== name && <button onClick={() => ask({ channel: chat.channel, name })}>Use {name} instead</button>}</div>
    </>}
    {error && <p className="bad" role="alert">{error}</p>}
    <p className="hint">{on ? "Hats stay for a minute and expressions for 8 seconds. Each command works again after 20 seconds." : "Viewers can then put on hats and expressions with words like !wag. It needs no account and only reads along."}</p>
  </section>;
}
