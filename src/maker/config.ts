import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { IMAGE_SIZES, PROVIDERS, type ImageSize, type ProviderName } from "./provider/types.ts";

export type Settings = {
  provider: ProviderName;
  apiKey?: string;
  model: string;
  /** Reads reference sheets. */
  textModel?: string;
  size: ImageSize;
  outDir: string;
  jobsDir: string;
  agentTimeoutMs: number;
  /** How many independent calls may be open at once. */
  parallel?: number;
  yes: boolean;
  force: boolean;
};

function oneOf<T extends string>(name: string, value: unknown, allowed: readonly T[]): T {
  if (!allowed.includes(value as T)) throw new Error(`--${name} must be one of: ${allowed.join(", ")} (got "${value}")`);
  return value as T;
}

export function loadSettings(argv: Record<string, unknown>, env: NodeJS.ProcessEnv, cwd = process.cwd()): Settings {
  const envFile = join(cwd, ".env");
  const vars = { ...(existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {}), ...env };
  const provider = oneOf("provider", argv.provider ?? "gemini", PROVIDERS);
  const size = oneOf("size", argv.size ?? "1K", IMAGE_SIZES);
  const minutes = Number(argv["agent-timeout"] ?? 30);
  if (!(minutes > 0)) throw new Error("--agent-timeout must be a number of minutes above 0");
  if (provider === "gemini" && !vars.GEMINI_API_KEY)
    throw new Error("GEMINI_API_KEY is not set. Put it in .env (see .env.example), or use --provider agent.");
  return {
    provider,
    size,
    apiKey: vars.GEMINI_API_KEY || undefined,
    model: vars.VTS_IMAGE_MODEL || "gemini-nano-banana-3",
    textModel: vars.VTS_TEXT_MODEL || "gemini-3.8-flash",
    outDir: "out",
    jobsDir: "jobs",
    agentTimeoutMs: minutes * 60_000,
    parallel: provider === "gemini" ? 4 : 1,
    yes: Boolean(argv.yes),
    force: Boolean(argv.force),
  };
}
