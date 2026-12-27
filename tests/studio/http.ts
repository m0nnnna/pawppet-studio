import { request } from "node:http";
import { expect } from "vitest";
import { WebSocket } from "ws";
import type { ServerMessage } from "../../src/studio/messages.ts";

export type Ask = { method?: string; headers?: Record<string, string>; body?: string | Buffer };
/** Plain HTTP, because fetch tidies up paths and will not send a false Host. */
export const askAt = (port: number, path: string, { method = "GET", headers = {}, body }: Ask = {}) =>
  new Promise<{ status: number; text: string; type?: string; location?: string }>((done, fail) => {
    const r = request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d)).on("end", () => done({ status: res.statusCode!, text, type: res.headers["content-type"], location: res.headers.location }));
    });
    r.on("error", fail).end(body);
  });

export type Page = { messages: ServerMessage[]; send(m: unknown): void; close(): void; closed: boolean };
export const pageAt = (port: number, origin?: string): Promise<Page> => new Promise((done) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/live`, { origin }), p: Page = { messages: [], send: (m) => ws.send(typeof m === "string" ? m : JSON.stringify(m)), close: () => ws.close(), closed: false };
  ws.on("message", (m) => p.messages.push(JSON.parse(String(m)))).on("open", () => done(p)).on("error", () => { p.closed = true; done(p); }).on("close", () => (p.closed = true));
});

export const until = async (ok: () => boolean) => { for (let i = 0; i < 500 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); expect(ok()).toBe(true); };
