import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Every test makes folders for itself. They all go into one, which is removed at the end. */
export default async function setup(): Promise<() => Promise<void>> {
  const dir = process.env.TMPDIR = await mkdtemp(join(tmpdir(), "vts-all-"));
  return () => rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
