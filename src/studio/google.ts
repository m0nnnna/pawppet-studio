import { loadSettings } from "../maker/config.ts";
import { GeminiProvider } from "../maker/provider/gemini.ts";
import type { ImageProvider } from "../maker/provider/types.ts";
import { GeminiReader, type SheetReader } from "../maker/reader.ts";

/** Who draws and reads. Both functions throw a plain message when there is no key. */
export type Google = { ready: () => boolean; provider: () => ImageProvider; reader: () => SheetReader };

/** Google with the person's own key, which is looked up each time, so adding it needs no restart. */
export function googleFrom(cwd: string, env: NodeJS.ProcessEnv = process.env): Google {
  const settings = () => {
    try { return loadSettings({}, env, cwd); } catch { throw new Error("Put your Gemini key in the .env file first. The guide says how."); }
  };
  return {
    ready: () => { try { return Boolean(settings()); } catch { return false; } },
    provider: () => { const s = settings(); return new GeminiProvider(s.apiKey!, s.model); },
    reader: () => { const s = settings(); return new GeminiReader(s.apiKey!, s.textModel!); },
  };
}
