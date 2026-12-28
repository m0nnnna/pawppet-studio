import type { StudioSettings } from "../src/studio/settings.ts";
import { Copy } from "./Copy.tsx";
import { Amount, call, dollars, useAsk, useSettings, type Setup } from "./characters.tsx";

/** What agents such as Claude Code may do here. `changes`: anything that changes when they may have spent something. */
export function Agents({ setup, changes }: { setup: Setup | null; changes: unknown }) {
  const [settings, setSettings] = useSettings(changes), { busy, error, ask } = useAsk();
  if (!settings || !setup) return null;
  const save = (part: Partial<StudioSettings>) => call<StudioSettings>("/api/settings", "PATCH", part).then(setSettings);
  const other = JSON.stringify({ mcpServers: { "pawppet-studio": { command: "npm", args: ["--prefix", setup.folder, "run", "-s", "studio", "--", "mcp", "--port", location.port || "80"] } } });
  return <section>
    <h2>Agents</h2>
    <p className="hint">Agents can preview and back up models privately. Live actions, outfits and tracking changes also appear in OBS.</p>
    <Amount label="They may spend, in total" value={settings.agentLimitUsd} save={(agentLimitUsd) => save({ agentLimitUsd })} />
    <p className="hint">Spent so far: {dollars(settings.agentSpentUsd)}</p>
    <label className="check"><input type="checkbox" checked={settings.acceptMyself} disabled={busy} onChange={(e) => { const acceptMyself = e.target.checked; void ask(() => save({ acceptMyself })); }} />I accept drawings myself</label>
    {error && <p className="bad" role="alert">{error}</p>}
    <details><summary>How to connect one</summary>
      <p className="hint">Claude Code: run this once in a terminal.</p>
      <Copy label="Command for Claude Code" text={`claude mcp add --transport http pawppet-studio ${location.origin}/mcp`} />
      <p className="hint">Other agents: add this to their MCP settings.</p>
      <Copy label="Settings for other agents" text={other} />
    </details>
  </section>;
}
