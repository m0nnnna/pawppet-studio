import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Tracker, TRACKERS } from "../live/trackers.ts";

/** Download a tracking model once, and keep it only if it is exactly the known file. */
export async function fetchTracker(
  dir: string, which: Tracker, { get = () => fetch(TRACKERS[which].url), sha256 = TRACKERS[which].sha256 }: { get?: () => Promise<Response>; sha256?: string } = {},
): Promise<"saved" | "present"> {
  const file = join(dir, TRACKERS[which].file);
  if (existsSync(file)) return "present";
  const res = await get();
  if (!res.ok) throw new Error(`Could not download the ${which} tracking file (${res.status}). Try again later.`);
  const data = Buffer.from(await res.arrayBuffer());
  if (createHash("sha256").update(data).digest("hex") !== sha256) throw new Error(`The ${which} tracking download is not the expected file, so it was not kept.`);
  await mkdir(dir, { recursive: true });
  await writeFile(`${file}.new`, data);
  await rename(`${file}.new`, file);
  return "saved";
}
