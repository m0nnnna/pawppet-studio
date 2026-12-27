import { expect, test } from "vitest";
import { mkdtemp, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asked, readCharacterFile } from "../../viewer/asked.ts";

test("character files are found however the desktop hands them over", () => {
  expect(asked(["/opt/app", "--flag=x.vtuber", "file:///home/zo%C3%AB/My%20files/Robin.vtuber", "/a/Ash.VTUBER", "near.vtuber", "http://evil.example/x.vtuber", "notes.txt", "file:///%zz.vtuber"], "/home/me"))
    .toEqual(["/home/zoë/My files/Robin.vtuber", "/a/Ash.VTUBER", "/home/me/near.vtuber"]);
});

test("a file that cannot be read gives a sentence, and a gigantic one is not read at all", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vtv-read-")), big = join(dir, "big.vtuber");
  await writeFile(big, "PK");
  expect((await readCharacterFile(big)).length).toBe(2);
  await truncate(big, 50 * 1024 ** 3);
  await expect(readCharacterFile(big)).rejects.toThrow(/too large/);
  await expect(readCharacterFile(join(dir, "gone.vtuber"))).rejects.toThrow("This file is not there any more.");
  await expect(readCharacterFile(dir)).rejects.toThrow("This is not a character file.");
});
