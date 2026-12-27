import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Act } from "../../src/live/acts.ts";
import { type ChatState, commandsOf, createChat } from "../../src/studio/chat.ts";
import { kit } from "../model/kit.ts";
import { until } from "./http.ts";

let server: WebSocketServer, socket: WebSocket | null, said: string[], states: ChatState[], ran: Act[], now: number, chat: ReturnType<typeof createChat>;
const model = { ...kit(), props: [{ id: "santa", label: "Santa hat", on: false, follows: "head" as const }, { id: "own_x1", label: "Cool glasses", on: false, follows: "head" as const }] };
beforeEach(async () => {
  [socket, said, states, ran, now] = [null, [], [], [], 1000];
  server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  server.on("connection", (ws) => { socket = ws; 
    // Twitch hangs up on two commands in one message.
    ws.on("message", (d) => { const lines = String(d).split("\r\n").filter(Boolean); if (lines.length > 1) ws.terminate(); else said.push(...lines); }); });
  await new Promise((ok) => server.once("listening", ok));
  chat = createChat({ url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`, open: async () => model, run: async (a) => void ran.push(a), tell: (s) => states.push(s), now: () => now, retry: 20 });
});
afterEach(async () => { chat.close(); for (const c of server.clients) c.terminate(); await new Promise((ok) => server.close(ok)); });

const joined = async () => {
  await chat.follow("Some_Channel", "fox");
  await until(() => said.some((l) => l.startsWith("JOIN")));
  socket!.send(":justinfan1!justinfan1@x JOIN #some_channel\r\n");
  await until(() => states.at(-1)?.state === "on");
};
const say = (text: string, who = "ann") => socket!.send(`:${who}!${who}@${who}.tmi.twitch.tv PRIVMSG #some_channel :${text}\r\n`);
/** Everything sent before this has been read. */
const read = async () => { const n = said.length; socket!.send("PING :here\r\n"); await until(() => said.length > n); };

test("what the chat can ask for follows from the character", () => {
  const all = commandsOf(model);
  expect(all.map((c) => c.word)).toEqual(expect.arrayContaining(["santa", "coolglasses", "happy", "wag"]));
  expect(new Set(all.map((c) => c.word)).size).toBe(all.length);
});

test("it reads the chat without an account, and says so when it is there", async () => {
  await joined();
  expect(said.find((l) => l.startsWith("NICK"))).toMatch(/^NICK justinfan\d+$/);
  expect(said).toContain("JOIN #some_channel");
  expect(said.some((l) => l.startsWith("PASS"))).toBe(false);
  await read();
  expect(said).toContain("PONG :here");
});

test("a command does its thing for a while, and everything else is only chat", async () => {
  await joined();
  for (const text of ["hello", "!santa", "santa", "!format", "I like !wag"]) say(text);
  await read();
  expect(ran).toEqual([{ do: "prop", id: "santa", seconds: 60, name: "fox" }]);
});

test("the same command has to wait, and so do too many at once", async () => {
  await joined();
  say("!Santa please");
  say("!santa", "bob");
  say("!wag");
  await read();
  expect(ran.length).toBe(1);
  now += 5000;
  say("!wag");
  say("!santa");
  await read();
  expect(ran.map((a) => a.do)).toEqual(["prop", "wag"]);
  now += 60000;
  say("!santa");
  await read();
  expect(ran.length).toBe(3);
});

test("a lost connection comes back, and switched off stays off", async () => {
  await joined();
  socket!.terminate();
  await until(() => said.filter((l) => l.startsWith("JOIN")).length === 2);
  await chat.follow(null);
  expect(chat.state().state).toBe("off");
  const n = said.length;
  await new Promise((ok) => setTimeout(ok, 80));
  expect(said.length).toBe(n);
});

test("an address or @name works too, and nonsense is refused", async () => {
  await chat.follow("https://www.twitch.tv/Some_Channel", "fox");
  expect(chat.state().channel).toBe("some_channel");
  await expect(chat.follow("no spaces\r\nQUIT", "fox")).rejects.toThrow("channel");
});
