import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DRAW_ORDER } from "./pipeline/parts.ts";
import type { Run } from "./pipeline/run.ts";

const esc = (v: unknown) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replaceAll("&#60;", "&lt;").replaceAll("&#62;", "&gt;").replaceAll("&#38;", "&amp;");

/** How far each part slides in the wiggle preview: nearer parts move more. */
const DEPTH: Record<string, number> = {
  behind_body: -0.4, back_hair: -0.8, torso: 0, neck: 0.1, body: 0, face_base: 0.5, ears: 0.3, eye_whites: 0.75, irises: 0.8, lashes: 0.8, brows: 0.8, mouth_nose: 0.8, front_hair: 1.1,
};

const pngs = async (run: Run, folder: string) =>
  (await readdir(join(run.dir, folder)).catch(() => [] as string[])).filter((f) => f.endsWith(".png")).sort();

/** Write a self-contained page for judging a run's parts. Returns its path. */
export async function writeReport(run: Run): Promise<string> {
  const saved = (await pngs(run, "parts")).map((f) => f.slice(0, -4));
  const accessories = saved.filter((n) => n.startsWith("acc_"));
  const order = [...DRAW_ORDER.slice(0, -1), ...accessories, "front_hair"]
    .filter((n) => saved.includes(n) && !(n === "body" && saved.includes("torso")));
  const stack = order.map((name) => ({ name, src: run.has(`filled/${name}.png`) ? `filled/${name}.png` : `parts/${name}.png`, depth: DEPTH[name] ?? 0.8 }));
  const states = await pngs(run, "states");
  const others = [
    ...(await pngs(run, "sides")).map((f) => `sides/${f}`),
    ...saved.filter((n) => !order.includes(n)).map((n) => `parts/${n}.png`),
    ...(await pngs(run, "extras")).map((f) => `extras/${f}`),
    ...(await pngs(run, "masks")).map((f) => `masks/${f}`),
  ];
  const events = await run.events();
  const warnings = events.filter((e) => e.warn && e.event !== "registered");
  const matches = events.filter((e) => e.event === "registered");
  const ledger = await run.ledger.entries();
  const images = ledger.reduce((n, e) => n + e.images, 0);
  const byAgent = ledger.filter((e) => e.costUsd === null).reduce((n, e) => n + e.images, 0);

  /** Accessories and bangs cover the eye and mouth states, just as they cover the face. */
  const inFront = (name: string) => name === "front_hair" || name.startsWith("acc_");
  const layer = (p: (typeof stack)[number]) =>
    `<img class="part" src="${esc(p.src)}" data-name="${esc(p.name)}" style="--d:${p.depth}" alt="">`;
  const card = (src: string) =>
    `<figure><img class="check" loading="lazy" src="${esc(src)}" alt=""><figcaption>${esc(src.replace(/^.*\/|\.png$/g, ""))}</figcaption></figure>`;
  const stateCard = (f: string) => {
    const kind = f.startsWith("eyes") ? "eyes" : "mouth";
    return `<button type="button" data-state="${kind}" aria-pressed="false"><img class="check" src="states/${esc(f)}" alt=""><span>${esc(f.slice(0, -4))}</span></button>`;
  };

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Part report ${esc(run.id)}</title>
<style>
:root { color-scheme: light dark; --bg: light-dark(#f4f5f7, #17191d); --panel: light-dark(#fff, #20242a); --ink: light-dark(#1d2126, #e6e9ee); --soft: light-dark(#5c6570, #9aa4b1); --line: light-dark(#d5dae0, #353b44); --accent: light-dark(#1769c2, #6db0ff); --warn: light-dark(#9a4a00, #ffb066); }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px; background: var(--bg); color: var(--ink); font: 15px/1.5 system-ui, sans-serif; }
h1 { font-size: 22px; margin: 0; } h2 { font-size: 17px; margin: 32px 0 8px; } p { margin: 4px 0; } .soft { color: var(--soft); }
main { max-width: 1200px; margin: auto; }
.top { display: grid; grid-template-columns: minmax(0, 1fr) 280px; gap: 24px; margin-top: 20px; align-items: start; }
@media (max-width: 800px) { .top { grid-template-columns: minmax(0, 1fr); } }
.check { background: repeating-conic-gradient(#c9cdd3 0 25%, #eceef1 0 50%) 0 0 / 20px 20px; }
#stage { position: relative; overflow: hidden; border: 1px solid var(--line); max-width: 720px; margin: auto; }
#stage > img { display: block; width: 100%; } #stage > img:not(#sizer) { position: absolute; inset: 0; height: 100%; }
#sizer { visibility: hidden; } #onion { opacity: 0; pointer-events: none; }
[hidden] { display: none !important; }
.wiggle .part { animation: sway 3s ease-in-out infinite alternate; }
@keyframes sway { from { translate: calc(var(--d) * -2.5%) 0; } to { translate: calc(var(--d) * 2.5%) 0; } }
.panel { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 14px; display: grid; gap: 6px; }
.panel label { display: flex; gap: 8px; align-items: center; } .panel input[type=range] { width: 100%; accent-color: var(--accent); }
.panel hr { width: 100%; border: 0; border-top: 1px solid var(--line); }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 12px; }
figure { margin: 0; } .grid img { width: 100%; display: block; border: 1px solid var(--line); }
figcaption, .grid span { font-size: 13px; overflow-wrap: anywhere; }
.grid button { font: inherit; color: inherit; text-align: left; padding: 4px; background: none; border: 2px solid transparent; border-radius: 6px; cursor: pointer; }
.grid button[aria-pressed=true] { border-color: var(--accent); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
table { border-collapse: collapse; width: 100%; } td, th { text-align: left; padding: 6px 10px 6px 0; border-bottom: 1px solid var(--line); } td.num { font-variant-numeric: tabular-nums; }
.warn { color: var(--warn); }
</style></head><body><main>
<h1>Part report</h1>
<p class="soft">Run ${esc(run.id)}. ${images} images, $${(await run.ledger.totalUsd()).toFixed(2)}${byAgent ? `, ${byAgent} of them from an agent's own quota` : ""}. "Left" and "right" mean the side of the image.</p>
<div class="top">
<div id="stage" class="check"><img id="sizer" src="sheet.png" alt="">
${stack.filter((p) => !inFront(p.name)).map(layer).join("\n")}
<img id="over-eyes" class="part" style="--d:.8" alt="" hidden><img id="over-mouth" class="part" style="--d:.8" alt="" hidden>
${stack.filter((p) => inFront(p.name)).map(layer).join("\n")}
<img id="onion" src="sheet.png" alt=""></div>
<div class="panel">
<label><input type="checkbox" id="wiggle"> Wiggle, to look for gaps</label>
<label for="mix">Original drawing over the parts</label><input type="range" id="mix" min="0" max="100" value="0">
<hr>
${[...stack].reverse().map((p) => `<label><input type="checkbox" data-part="${esc(p.name)}" checked> ${esc(p.name)}</label>`).join("\n")}
</div></div>
<h2>Eye and mouth states</h2>
${states.length ? `<p class="soft">Pick one to see it on the character.</p><div class="grid">${states.map(stateCard).join("")}</div>` : `<p class="soft">None yet.</p>`}
<h2>Problems found</h2>
${warnings.length ? `<table>${warnings.map((e) => `<tr><td class="warn">${esc(e.message ?? `${e.label ?? ""}: ${e.reason ?? e.event}`)}</td></tr>`).join("")}</table>` : `<p class="soft">None logged.</p>`}
<h2>Accessory placement</h2>
${matches.length ? `<table><tr><th>Part</th><th>Match (1 is perfect)</th><th>Resized to</th></tr>${matches.map((e) => `<tr><td>${esc(e.part)}</td><td class="num${e.warn ? " warn" : ""}">${Number(e.score).toFixed(2)}</td><td class="num">${(Number(e.scale) * 100).toFixed(1)}%</td></tr>`).join("")}</table>` : `<p class="soft">No accessories were cut out.</p>`}
<h2>Other pieces</h2>
<div class="grid">${others.map(card).join("")}</div>
</main><script>
const $ = (s) => document.querySelector(s), all = (s) => document.querySelectorAll(s);
all("[data-part]").forEach((box) => box.addEventListener("change", () => { $('img[data-name="' + box.dataset.part + '"]').hidden = !box.checked; }));
$("#wiggle").addEventListener("change", (e) => $("#stage").classList.toggle("wiggle", e.target.checked));
$("#mix").addEventListener("input", (e) => { $("#onion").style.opacity = e.target.value / 100; });
all("[data-state]").forEach((b) => b.addEventListener("click", () => {
  const on = b.getAttribute("aria-pressed") !== "true", over = $("#over-" + b.dataset.state);
  all('[data-state="' + b.dataset.state + '"]').forEach((o) => o.setAttribute("aria-pressed", "false"));
  b.setAttribute("aria-pressed", on);
  if (on) over.src = b.querySelector("img").getAttribute("src");
  over.hidden = !on;
}));
</script></body></html>
`;
  const path = join(run.dir, "report.html");
  await writeFile(path, html);
  return path;
}
