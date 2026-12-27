import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { oneAtATime, writeWhole } from "../files.ts";

export type StudioSettings = {
  /** What agents may spend in total, over all characters. */
  agentLimitUsd: number;
  agentSpentUsd: number;
  /** Only the person accepts a flat drawing. */
  acceptMyself: boolean;
};
const DEFAULTS: StudioSettings = { agentLimitUsd: 0, agentSpentUsd: 0, acceptMyself: true };

export class SettingsFile {
  private dir: string;
  private queue = oneAtATime();
  constructor(outDir: string) { this.dir = outDir; }

  async get(): Promise<StudioSettings> {
    try {
      return { ...DEFAULTS, ...JSON.parse(await readFile(join(this.dir, "studio.json"), "utf8")) };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return { ...DEFAULTS };
      throw e;
    }
  }

  update(change: (s: StudioSettings) => void): Promise<StudioSettings> {
    return this.queue(async () => {
      const s = await this.get();
      change(s);
      await mkdir(this.dir, { recursive: true });
      await writeWhole(join(this.dir, "studio.json"), JSON.stringify(s, null, 2));
      return s;
    });
  }
}
