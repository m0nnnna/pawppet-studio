import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname } from "node:path";
import { WebSocketServer } from "ws";
import type { Hub } from "./hub.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".task": "application/octet-stream",
};
export const HEADERS = {
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-cache",
  "Content-Security-Policy": "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; frame-ancestors 'none'",
};

export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const JSON_BYTES = 64 * 1024;

export async function bytesOf(req: IncomingMessage, most: number, why: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  // Read to the end even when it is too much. Hanging up early would lose the reason.
  for await (const chunk of req) if ((size += chunk.length) <= most) chunks.push(chunk);
  if (size > most) throw new HttpError(413, why);
  return Buffer.concat(chunks);
}

export async function bodyOf(req: IncomingMessage): Promise<Record<string, any>> {
  if (!/^application\/json(;|$)/.test(req.headers["content-type"] ?? "")) throw new HttpError(415, "Send this as JSON");
  const bytes = await bytesOf(req, JSON_BYTES, "Too much data");
  let data: unknown;
  try { data = JSON.parse(bytes.toString("utf8")); } catch { throw new HttpError(400, "That is not JSON"); }
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new HttpError(400, "That is not a JSON object");
  return data;
}

/** A web page elsewhere can point its own name at this computer, so the name has to be checked as well. */
export const trusted = (req: IncomingMessage, hosts: string[]): boolean => hosts.includes(req.headers.host ?? "")
  && (req.headers.origin === undefined || hosts.some((h) => req.headers.origin === `http://${h}`));

export const hostsOf = (port: number): string[] => [`127.0.0.1:${port}`, `localhost:${port}`];

/** The ways to answer a request. */
export function answers(res: ServerResponse) {
  const reply = (status: number, type: string, body: string | Buffer) => { res.writeHead(status, { ...HEADERS, "Content-Type": type }).end(body); };
  return {
    json: (data: unknown, status = 200) => reply(status, TYPES[".json"], JSON.stringify(data)),
    file: async (path: string) => reply(200, TYPES[extname(path)] ?? "application/octet-stream", await readFile(path).catch(() => { throw new HttpError(404, "Not found"); })),
  };
}

/** A web server with the live socket at /live. What `handle` throws is what the page is told. */
export function createSite(handle: (req: IncomingMessage, res: ServerResponse) => Promise<void>, hosts: () => string[], hub: Hub): Server {
  const http = createServer((req, res) => {
    handle(req, res).catch((e: Error) => {
      if (res.headersSent) return res.destroy();
      res.writeHead(e instanceof HttpError ? e.status : 500, { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" }).end(e.message);
    });
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 65536 });
  http.on("upgrade", (req, socket, head) => {
    // Nobody else listens on this socket yet, and an error without a listener ends the whole program.
    socket.on("error", () => socket.destroy());
    if (!trusted(req, hosts()) || req.url !== "/live") return void socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    sockets.handleUpgrade(req, socket, head, hub.join);
  });
  return http;
}
