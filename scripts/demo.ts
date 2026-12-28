/**
 * Pip, a simple character to try the studio with. Drawn here as plain shapes, so it is free and needs no key.
 *   npm run demo [-- --name pip]
 * It writes the same layers that a paid run gives, then turns them into a character with the studio's own commands.
 */
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { checkModel, TURNS } from "../src/model/format.ts";
import { main } from "../src/studio/cli.ts";
import { importRun } from "../src/studio/import.ts";

export const W = 1000, H = 1300;
const INK = "#22303c", SKIN = "#fbdcc8", FLUSH = "#f3b7a4", HAIR = "#2f8f9d", DEEP = "#1f6774", LIGHT = "#62c3c9", CLOTH = "#f4a65f", FOLD = "#d9803c", CREAM = "#fff3e0", IRIS = "#e0912b";
const line = (width = 7) => `stroke="${INK}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"`;
/** The same shape on both sides of the middle. */
const both = (shape: string) => `${shape}<g transform="translate(${W} 0) scale(-1 1)">${shape}</g>`;

const FACE = `<path d="M310 400 C310 250 690 250 690 400 C692 520 600 622 500 640 C400 622 308 520 310 400Z" fill="${SKIN}" ${line()}/>`;
const EYE = "M348 455 C356 402 440 398 452 452 C450 500 430 520 402 520 C370 520 350 500 348 455Z";
const bareEyes = both(`<ellipse cx="400" cy="462" rx="68" ry="72" fill="${SKIN}"/>`), bareMouth = `<ellipse cx="500" cy="572" rx="58" ry="40" fill="${SKIN}"/>`;
const cheeks = both(`<ellipse cx="388" cy="542" rx="28" ry="13" fill="${FLUSH}" opacity=".6"/>`);
const mouth = (shape: string) => bareMouth + shape;
const round = (rx: number, ry: number) => mouth(`<ellipse cx="500" cy="572" rx="${rx}" ry="${ry}" fill="#8c2f3b" ${line(5)}/><ellipse cx="500" cy="${572 + ry * 0.45}" rx="${rx * 0.6}" ry="${ry * 0.4}" fill="#f0848a"/>`);
const teeth = (w: number, h: number) => mouth(`<path d="M${500 - w} 560 Q500 572 ${500 + w} 560 Q${500 + w * 0.7} ${560 + h} 500 ${562 + h} Q${500 - w * 0.7} ${560 + h} ${500 - w} 560Z" fill="#fff" ${line(5)}/>`);

const hand = `<path d="M244 1070 C236 1130 250 1164 280 1164 C308 1164 318 1130 312 1070Z" fill="${SKIN}" ${line()}/>`;
const sleeve = `<path d="M350 724 C272 744 236 900 232 1056 L326 1062 C332 960 366 880 374 784 C376 752 368 730 350 724Z" fill="${CLOTH}" ${line()}/>`;
const cuff = `<path d="M228 1034 L330 1040 L328 1082 C302 1098 252 1094 228 1078Z" fill="${CREAM}" ${line()}/>`;
const legs = `<path d="M356 1130 L348 1310 L652 1310 L644 1130Z" fill="#3a4657" ${line()}/><path d="M500 1170 L500 1310" fill="none" ${line(5)}/>`;
const shirt = `<path d="M400 700 C350 712 330 742 334 800 L326 1130 C400 1168 600 1168 674 1130 L666 800 C670 742 650 712 600 700 C560 744 440 744 400 700Z" fill="${CLOTH}" ${line()}/>
  <path d="M326 1096 L324 1140 C400 1180 600 1180 676 1140 L674 1096 C600 1134 400 1134 326 1096Z" fill="${CREAM}" ${line()}/>
  <path d="M414 960 L586 960 L612 1070 L388 1070Z" fill="${FOLD}" opacity=".45" ${line(5)}/>
  <path d="M396 694 C380 740 440 790 500 792 C560 790 620 740 604 694 C570 742 430 742 396 694Z" fill="${CREAM}" ${line()}/>`;
const TORSO = legs + shirt + both(hand + cuff + sleeve);
const BELL = `<circle cx="500" cy="818" r="24" fill="#ffd45e" ${line(5)}/><path d="M480 820 L520 820 M500 820 L500 838" fill="none" ${line(4)}/>`;

/** Every layer, named as a paid run names them. */
const LAYERS: Record<string, string> = {
  "parts/behind_body": `<path d="M640 1090 C800 1120 900 1020 872 880 C858 806 790 800 776 850 C766 890 806 910 800 950 C790 1010 700 1010 640 990Z" fill="${HAIR}" ${line()}/>
    <path d="M872 880 C858 806 790 800 776 850 C770 874 782 892 792 912 C820 886 850 878 872 880Z" fill="${CREAM}" ${line()}/>`,
  "parts/back_hair": `<path d="M290 380 C280 170 720 170 710 380 C736 490 734 580 710 660 C688 642 674 630 662 612 C650 652 626 676 596 690 L404 690 C374 676 350 652 338 612 C326 630 312 642 290 660 C266 580 264 490 290 380Z" fill="${DEEP}" ${line()}/>`,
  "parts/neck": `<path d="M452 600 L452 716 C470 748 530 748 548 716 L548 600Z" fill="#edc0a9" ${line()}/>`,
  "parts/torso": TORSO + BELL,
  "parts/body": TORSO + BELL,
  "parts/face_base": FACE + cheeks,
  "parts/head": FACE + cheeks,
  "parts/ears": both(`<path d="M318 300 C290 210 296 140 316 104 C372 130 424 176 446 226Z" fill="${HAIR}" ${line()}/><path d="M336 262 C322 210 324 176 332 154 C364 172 392 200 406 224Z" fill="#f6b6b0"/>`),
  "parts/eye_whites": both(`<path d="${EYE}" fill="#fffdf8"/>`),
  "parts/irises": both(`<ellipse cx="402" cy="462" rx="34" ry="44" fill="${IRIS}" ${line(5)}/><ellipse cx="402" cy="478" rx="24" ry="22" fill="#ffc861"/><ellipse cx="402" cy="460" rx="14" ry="21" fill="${INK}"/>`)
    + `<circle cx="390" cy="444" r="10" fill="#fff"/><circle cx="586" cy="444" r="10" fill="#fff"/>`,
  "parts/lashes": both(`<path d="M336 462 C346 392 444 384 460 450 C440 414 364 414 352 460Z" fill="${INK}" ${line(5)}/>`),
  "parts/brows": both(`<path d="M352 372 C380 354 418 354 442 366" fill="none" ${line(8)}/>`),
  "parts/mouth_nose": `<path d="M478 566 Q500 580 522 566" fill="none" ${line(6)}/><path d="M496 520 L504 524" fill="none" ${line(5)}/>`,
  "parts/front_hair": `<path d="M296 470 C270 250 380 176 500 176 C620 176 730 250 704 470 C716 540 706 600 690 640 C672 570 672 500 664 420 C650 396 636 372 628 344 C612 388 590 408 560 424 C566 396 562 372 552 350 C528 396 488 420 440 430 C452 404 454 380 450 356 C424 392 380 412 336 420 C328 500 328 570 310 640 C294 600 284 540 296 470Z" fill="${HAIR}" ${line()}/>
    <path d="M388 236 C440 206 560 206 612 236 C560 226 440 226 388 236Z" fill="${LIGHT}"/>`,
  "states/eyes-closed": bareEyes + both(`<path d="M344 482 C370 508 430 508 456 480" fill="none" ${line(9)}/>`),
  "states/eyes-smile": bareEyes + both(`<path d="M344 484 C364 440 436 440 456 482" fill="none" ${line(9)}/>`),
  "states/mouth-open": round(24, 20), "states/mouth-a": round(30, 30), "states/mouth-o": round(18, 24), "states/mouth-u": round(12, 12),
  "states/mouth-i": teeth(32, 14), "states/mouth-e": teeth(34, 24),
  "states/mouth-smile": mouth(`<path d="M464 560 Q500 592 536 560" fill="none" ${line(6)}/>`),
};
const ORDER = ["behind_body", "back_hair", "neck", "torso", "face_base", "eye_whites", "irises", "lashes", "brows", "mouth_nose", "front_hair", "ears"];
const draw = (shapes: string) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${shapes}</svg>`)).png();

export async function drawPip(dir: string): Promise<void> {
  const all = { ...LAYERS, "parts/eyes": LAYERS["parts/eye_whites"] + LAYERS["parts/irises"] + LAYERS["parts/lashes"], sheet: ORDER.map((p) => LAYERS[`parts/${p}`]).join("") };
  await Promise.all(Object.entries(all).map(async ([name, shapes]) => {
    const file = join(dir, `${name}.png`);
    await mkdir(dirname(file), { recursive: true });
    await draw(shapes).toFile(file);
  }));
  await writeFile(join(dir, "ledger.json"), "[]");
}

/** What does not turn along with the head. */
const STILL = ["body", "behind_body"];

/** Draw Pip and put it in `<cwd>/models/<name>`. */
export async function makePip(cwd: string, name = "pip", say: (line: string) => void = console.log): Promise<void> {
  if (existsSync(join(cwd, "models", name))) throw new Error(`There is a character called "${name}" already. Pick another name: npm run demo -- --name <name>`);
  const run = await mkdtemp(join(tmpdir(), "vts-pip-"));
  try {
    await drawPip(run);
    const { dir, model } = await importRun(run, join(cwd, "models"), { name, ears: "front" });
    // A paid run has four drawings of a turned head. Without them every layer starts where it is, and "--deep" works out the turn.
    for (const p of model.parts) if (!STILL.includes(p.role)) p.turned = Object.fromEntries(TURNS.map((side) => [side, { offsets: p.mesh.vertices.map(() => 0) }]));
    // Pip has a bare neck and a big head, so the chest that turns is measured: it begins at the collar and ends at the shoulders.
    model.rig.depth = { chest: { from: 730, half: 170 } };
    await writeFile(join(dir, "model.json"), JSON.stringify(checkModel(model)));
    const here = (file: string) => fileURLToPath(new URL(file, import.meta.url)), quiet = { cwd, say: () => {} };
    await main(["head", name, "--deep"], quiet);
    await main(["pieces", name, here("demo-pieces.json")], quiet);
    await main(["alive", name, here("demo.json")], quiet);
  } finally { await rm(run, { recursive: true, force: true }); }
  say(`${name} is ready. Now run "npm start" and pick it in the studio.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { name: { type: "string", default: "pip" } } });
  await makePip(process.cwd(), values.name).catch((e: Error) => { console.error(e.message); process.exitCode = 1; });
}
