import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { type CallToolResult, createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Acts } from "../live/acts.ts";
import type { Commands } from "./commands.ts";
import { addTools, type Call, refusal, runTool } from "./tools.ts";

const ABOUT = { name: "pawppet-studio", version: "1.1.0" };
const INSTRUCTIONS = "For finished models, inspect_model first. Use get_preview and preview_animation to try changes privately. "
  + "Expressions, arm poses and actions are shared across live pages including OBS. Snapshot before changing a model. "
  + "Makes VTuber characters from reference sheets in Pawppet Studio on this computer, while the person watches. "
  + "The order is: create_character, read_sheet or set_findings, draw, accept_drawing, make. Spending needs the person's permission, which they give in the studio.";

function serverWith(call: Call): McpServer {
  const server = new McpServer(ABOUT, { instructions: INSTRUCTIONS });
  addTools(server, call);
  return server;
}

/** Agents that connect to the running studio. The caller has already checked who is asking. */
export function mcpHandler(commands: Commands, acts: Acts): { handle(req: IncomingMessage, res: ServerResponse, body: unknown): Promise<void>; close(): Promise<void> } {
  const call = runTool(commands, acts), handler = createMcpHandler(() => serverWith(call)), node = toNodeHandler(handler);
  return { handle: (req, res, body) => node(req, res as Parameters<typeof node>[1], body), close: () => handler.close() };
}

/** A small program for agents that start their own tools. It passes everything on to the running studio. */
export function runStdio(url: string): void {
  const call: Call = async (name, args) => {
    // A new connection each time, so that restarting the studio in between does not matter.
    const client = new Client(ABOUT);
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", url)));
    } catch {
      return refusal("Start the studio first with npm start.");
    }
    try {
      return (await client.callTool({ name, arguments: args })) as CallToolResult;
    } catch (e) {
      return refusal((e as Error).message);
    } finally {
      await client.close().catch(() => {});
    }
  };
  serveStdio(() => serverWith(call));
}
