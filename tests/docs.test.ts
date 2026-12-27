import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";

const root = join(import.meta.dirname, ".."), all = async (dir: string) => (await readdir(join(root, dir), { recursive: true })).map((f) => join(dir, f));

test("every link in the guides leads somewhere", async () => {
  const lost: string[] = [];
  for (const file of ["README.md", "AGENTS.md", ...(await all("docs")).filter((f) => f.endsWith(".md"))])
    for (const [, to] of (await readFile(join(root, file), "utf8")).matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g))
      if (!/^https?:/.test(to) && !existsSync(join(root, dirname(file), to))) lost.push(`${file}: ${to}`);
  expect(lost).toEqual([]);
});

test("every guide that the studio names is there", async () => {
  const lost: string[] = [];
  for (const file of [...(await all("src")), ...(await all("web")), ...(await all("tools")), ...(await all("scripts"))].filter((f) => /\.(tsx?|py)$/.test(f))) {
    const text = await readFile(join(root, file), "utf8");
    for (const name of [...text.matchAll(/docs\/[\w/-]+\.md/g)].map((m) => m[0]).concat([...text.matchAll(/manual\("([\w-]+)"\)/g)].map((m) => `docs/manuals/${m[1]}.md`)))
      if (!existsSync(join(root, name))) lost.push(`${file}: ${name}`);
  }
  expect(lost).toEqual([]);
});
