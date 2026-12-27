import { expect, test } from "vitest";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Run } from "../../src/maker/pipeline/run.ts";
import { writeReport } from "../../src/maker/report.ts";
import { box, rects } from "./helpers.ts";

const img = rects(12, 16, [box(2, 2, 8, 8), [255, 0, 0, 255]]);
async function makeRun() {
  const run = await Run.open(await mkdtemp(join(tmpdir(), "vts-report-")));
  run.quiet = true;
  for (const f of ["sheet", "parts/face_base", "parts/front_hair", "parts/back_hair", "parts/acc_bow", "states/eyes-closed", "states/mouth-open"])
    await run.write(`${f}.png`, img);
  await run.ledger.record({ label: "sheet", provider: "gemini", images: 1, costUsd: 0.12, at: "t" });
  return run;
}

test("lists every part back to front, every state, and the cost", async () => {
  const run = await makeRun();
  const html = await readFile(await writeReport(run), "utf8");
  const parts = ["parts/back_hair.png", "parts/face_base.png", "parts/acc_bow.png", "parts/front_hair.png"];
  const at = parts.map((p) => html.indexOf(`src="${p}"`));
  expect(at.every((n) => n > 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  expect(html.match(/type="checkbox" data-part=/g)).toHaveLength(4);
  expect(html).toContain('src="states/eyes-closed.png"');
  expect(html).toContain('src="states/mouth-open.png"');
  expect(html).toContain("$0.12");
});

test("shows the filled version of a part instead of the holed one", async () => {
  const run = await makeRun();
  await run.write("filled/face_base.png", img);
  const html = await readFile(await writeReport(run), "utf8");
  expect(html).toContain('src="filled/face_base.png"');
  expect(html).not.toContain('class="part" src="parts/face_base.png"');
});

test("uses the separated body and tail in place of the joined body", async () => {
  const run = await makeRun();
  for (const f of ["body", "torso", "behind_body"]) await run.write(`parts/${f}.png`, img);
  const html = await readFile(await writeReport(run), "utf8");
  expect(html).not.toContain('class="part" src="parts/body.png"');
  const at = ["behind_body", "back_hair", "torso", "face_base"].map((n) => html.indexOf(`class="part" src="parts/${n}.png"`));
  expect(at.every((n) => n > 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
});

test("shows warnings and match scores, with text made safe", async () => {
  const run = await makeRun();
  await run.log({ event: "framing_mismatch", warn: true, label: "x", message: "x: came back <b>big</b>" });
  await run.log({ event: "registered", part: "acc_bow", score: 0.934, scale: 0.1, x: 1, y: 2, message: "acc_bow placed" });
  const html = await readFile(await writeReport(run), "utf8");
  expect(html).toContain("&lt;b&gt;big&lt;/b&gt;");
  expect(html).not.toContain("<b>big</b>");
  expect(html).toContain("0.93");
});

test("eye and mouth states sit under the front hair, like the parts they replace", async () => {
  const html = await readFile(await writeReport(await makeRun()), "utf8");
  const at = ["parts/face_base.png", 'id="over-eyes"', 'id="over-mouth"', "parts/acc_bow.png", "parts/front_hair.png"].map((t) => html.indexOf(t));
  expect([...at].sort((a, b) => a - b)).toEqual(at);
});
