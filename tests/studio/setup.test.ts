import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { TRACKERS } from "../../src/live/trackers.ts";
import { fetchTracker } from "../../src/studio/setup.ts";

const sha = createHash("sha256").update("tracker").digest("hex");
const from = (body: string, status = 200) => async () => new Response(body, { status });
const folder = () => mkdtemp(join(tmpdir(), "vts-vendor-"));

test("saves the tracker file, and does not fetch it twice", async () => {
  const dir = join(await folder(), "vendor");
  expect(await fetchTracker(dir, "face", { get: from("tracker"), sha256: sha })).toBe("saved");
  expect(await readFile(join(dir, "face_landmarker.task"), "utf8")).toBe("tracker");
  expect(await fetchTracker(dir, "face", { get: () => { throw new Error("asked again"); }, sha256: sha })).toBe("present");
});

test("a file that is not the expected one is not kept", async () => {
  const dir = await folder();
  await expect(fetchTracker(dir, "face", { get: from("something else"), sha256: sha })).rejects.toThrow(/not the expected file/);
  await expect(fetchTracker(dir, "face", { get: from("no", 503), sha256: sha })).rejects.toThrow(/503/);
  expect(await readdir(dir)).toEqual([]);
});

test("the webcam gets a face, a body and a hand file", () => expect(Object.values(TRACKERS).map((t) => t.file)).toEqual(["face_landmarker.task", "pose_landmarker.task", "hand_landmarker.task"]));

test("the body file is a second file, and one that fails leaves the other alone", async () => {
  const dir = await folder();
  await fetchTracker(dir, "face", { get: from("tracker"), sha256: sha });
  await expect(fetchTracker(dir, "body", { get: from("no", 503), sha256: sha })).rejects.toThrow(/body tracking file.*503/);
  expect(await readdir(dir)).toEqual(["face_landmarker.task"]);
  expect(await fetchTracker(dir, "body", { get: from("tracker"), sha256: sha })).toBe("saved");
  expect(await readdir(dir)).toEqual(["face_landmarker.task", "pose_landmarker.task"]);
});
