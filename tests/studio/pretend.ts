import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composite, emptyCanvas, flatten, type Rgba } from "../../src/images.ts";
import type { Findings } from "../../src/maker/pipeline/parts.ts";
import type { GenerateRequest, ImageProvider } from "../../src/maker/provider/types.ts";
import type { SheetReader } from "../../src/maker/reader.ts";
import { pngFile, pngFiles } from "../maker/helpers.ts";
import { checkModel } from "../../src/model/format.ts";
import { createCommands, type Commands, type View } from "../../src/studio/commands.ts";
import type { ServerMessage } from "../../src/studio/messages.ts";
import { CHARACTER, H, W } from "./fixture.ts";

const blank = emptyCanvas(W, H), part = (name: string) => CHARACTER[`parts/${name}`];
export const SHEET = composite(["behind_body", "back_hair", "neck", "torso", "face_base", "ears", "eyes", "irises", "lashes", "brows", "mouth_nose", "front_hair"].map(part));
export const FOUND: Findings = { looks: "short purple hair", items: ["bow"], animalEars: true, tail: true, wings: false };
export const pictureFile = () => pngFile(SHEET);

/** A hand with its fingers up, as large as it is shown to Google. */
function shape(top: number): Rgba {
  const img = emptyCanvas(1024, 1024);
  for (let y = top; y < 850; y++) img.data.fill(255, (y * 1024 + 400) * 4, (y * 1024 + 624) * 4);
  return img;
}
function answer(label: string): Rgba[] {
  const layers = (...names: string[]) => [blank, ...names.map(part)];
  if (label === "split-coarse") return layers("back_hair", "body", "neck", "head", "front_hair");
  if (label === "split-head") return layers("face_base", "ears", "eyes", "brows", "mouth_nose");
  if (label === "split-eyes") return layers("eye_whites", "irises", "lashes");
  if (label === "split-body") return layers("behind_body", "torso");
  if (label === "split-arms") return layers("arms_body", "forearms", "upper_arms", "hands");
  if (label.startsWith("hand-")) return [shape(label === "hand-open" ? 60 : 300)];
  if (label.startsWith("fill-")) return [part(label.slice(5))];
  if (label.startsWith("state-")) return [flatten(composite([SHEET, CHARACTER[`states/${label.slice(6)}`]]), [255, 255, 255])];
  if (label.startsWith("angle-")) return [flatten(SHEET, [255, 255, 255])];
  return [SHEET];
}

/** Answers like Google would, with drawn shapes and for no money. */
export class PretendProvider implements ImageProvider {
  readonly name = "gemini";
  calls: GenerateRequest[] = [];
  over: Record<string, Rgba[] | Error> = {};
  costUsd = 0.04;
  /** Hold every answer back until this is resolved. */
  gate: Promise<void> | null = null;
  async generate(req: GenerateRequest) {
    this.calls.push(req);
    await this.gate;
    const a = this.over[req.label] ?? answer(req.label);
    if (a instanceof Error) throw a;
    return { files: await pngFiles(a), costUsd: this.costUsd };
  }
  labels = () => this.calls.map((c) => c.label);
}

export class PretendReader implements SheetReader {
  pictures = 0;
  async read(pictures: Rgba[]) {
    this.pictures = pictures.length;
    return { findings: FOUND, costUsd: 0.01 };
  }
}

export type World = { root: string; provider: PretendProvider; reader: PretendReader; told: ServerMessage[]; go: Commands };
export async function world(root?: string, provider = new PretendProvider()): Promise<World> {
  root ??= await mkdtemp(join(tmpdir(), "vts-commands-"));
  const reader = new PretendReader(), told: ServerMessage[] = [];
  const go = await createCommands({ outDir: join(root, "out"), modelsDir: join(root, "models"), provider: () => provider, reader: () => reader, tell: (m) => told.push(m) });
  return { root, provider, reader, told, go };
}
export const model = (w: World, name = "fox") => readFile(join(w.root, "models", name, "model.json"), "utf8").then((t) => checkModel(JSON.parse(t)));
export const mouth = (w: World) => readFile(join(w.root, "models/fox/parts/mouth_a.png"));

/** Up to a flat drawing that is ready to be accepted. */
export async function drawn(w: World): Promise<View> {
  let v = await w.go.create("fox");
  v = await w.go.addPicture(v.id, await pictureFile());
  v = await w.go.setFindings(v.id, FOUND);
  await w.go.draw(v.id, "person", { agreedUsd: v.prices.draw });
  await w.go.idle();
  return w.go.get(v.id);
}
export async function accepted(w: World): Promise<View> {
  const v = await drawn(w);
  return w.go.accept(v.id, "person", 1);
}
