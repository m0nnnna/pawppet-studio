import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { Unzip, UnzipInflate, zipSync } from "fflate";
import { checkModel, type Model } from "../model/format.ts";
import { picturesOf, piecesOf } from "../model/outfits.ts";

/** A `.vtuber` file is an ordinary zip: `model.json`, and the pictures it names in `parts/`. */
const MB = 1024 * 1024, PACKED = 100 * MB, UNPACKED = 300 * MB, FILES = 400, SIDE = 8192, STEP = 65536;
/** All pictures together, in pixels. Characters so far have up to 7 million. */
const PIXELS = 100_000_000;
export const MAX_PACKED = PACKED;
const PICTURE = /^parts\/[\w-]+\.png$/;
/** Windows keeps these names for itself. */
const TAKEN = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

export const pictures = (model: Model): string[] =>
  [...new Set([...model.parts.flatMap((p) => [p.file, ...Object.values(p.turned ?? {}).flatMap((t) => t.file ?? [])]), ...piecesOf(model).map((p) => p.file), ...(model.outfits ?? []).flatMap(picturesOf)])];

export function goodName(name: string): boolean {
  return /^[\w-]{1,64}$/.test(name) && !TAKEN.test(name);
}

/** The character in a model folder as one file, with nothing else from that folder. */
export async function packCharacter(modelDir: string): Promise<Uint8Array> {
  const { format, name, canvas, parts, rig, props, cuts, outfits } = checkModel(JSON.parse(await readFile(join(modelDir, "model.json"), "utf8")));
  const model: Model = { format, name, canvas, parts, rig, ...(props && { props: props.map(({ own, ...p }) => p) }), ...(cuts && { cuts }), ...(outfits && { outfits }), tracking: { mirror: true, smoothing: 0.5, gain: {} } };
  const files: Record<string, Uint8Array> = { "model.json": new TextEncoder().encode(JSON.stringify(model)) };
  for (const file of pictures(model))
    files[file] = await readFile(join(modelDir, file)).catch(() => { throw new Error(`The picture ${file} is missing`); });
  const packed = zipSync(files, { level: 0 }); // pictures do not get smaller
  openCharacter(packed);
  return packed;
}

const DAMAGED = "This character file is damaged. Copy or download it again.";
const LARGE = "This character file is too large to be a character.";

/** Whether every piece of a PNG is there and whole. Gives its size. */
export function pngSize(data: Buffer): [number, number] | null {
  if (data.length < 45 || data.toString("latin1", 0, 8) !== "\x89PNG\r\n\x1a\n" || data.toString("latin1", 12, 16) !== "IHDR") return null;
  for (let at = 8; at + 12 <= data.length;) {
    const end = at + 8 + data.readUInt32BE(at);
    if (end + 4 > data.length || crc32(data.subarray(at + 4, end)) !== data.readUInt32BE(end)) return null;
    if (data.toString("latin1", at + 4, at + 8) === "IEND") return [data.readUInt32BE(16), data.readUInt32BE(20)];
    at = end + 4;
  }
  return null;
}

/** What the zip's list of contents says each file adds up to. */
function checksums(bytes: Uint8Array): Map<string, number> {
  const zip = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length), end = zip.lastIndexOf("PK\x05\x06", undefined, "latin1"), sums = new Map<string, number>();
  if (end < 0) throw new Error(DAMAGED);
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error(DAMAGED);
    const name = at + 46 + zip.readUInt16LE(at + 28);
    sums.set(zip.toString("utf8", at + 46, name), zip.readUInt32LE(at + 16));
    at = name + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return sums;
}

/** Everything in the zip, never trusting what it says about its sizes. */
function unpack(bytes: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  let total = 0, open = 0, count = 0;
  const zip = new Unzip((file) => {
    if (++count > FILES) throw new Error(LARGE);
    if (file.name !== "parts/" && file.name !== "model.json" && !PICTURE.test(file.name)) throw new Error(`This is not a character file: "${file.name.slice(0, 80)}" does not belong in one.`);
    if (files.has(file.name)) throw new Error(DAMAGED);
    const pieces: Uint8Array[] = [];
    files.set(file.name, new Uint8Array());
    open++;
    file.ondata = (error, data, last) => {
      // The unzipper hands back what is thrown here as an error of its own.
      if (error) throw new Error(total > UNPACKED ? LARGE : DAMAGED);
      if ((total += data.length) > UNPACKED) throw new Error(LARGE);
      pieces.push(data);
      if (!last) return;
      open--;
      files.set(file.name, new Uint8Array(Buffer.concat(pieces)));
    };
    file.start();
  });
  zip.register(UnzipInflate);
  // In small steps, so that a bomb is noticed before it goes off.
  for (let at = 0; at < bytes.length; at += STEP) zip.push(bytes.subarray(at, at + STEP), at + STEP >= bytes.length);
  if (open) throw new Error(DAMAGED);
  const sums = checksums(bytes);
  for (const [name, data] of files) if (sums.get(name) !== crc32(data)) throw new Error(DAMAGED);
  files.delete("parts/");
  return files;
}

/** Read a character file from anywhere. Throws with a sentence for the person who opened it. */
export function openCharacter(bytes: Uint8Array): { model: Model; files: Map<string, Uint8Array> } {
  if (bytes.length > PACKED) throw new Error(LARGE);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("This is not a character file. It should end in .vtuber.");
  let files: Map<string, Uint8Array>;
  try {
    files = unpack(bytes);
  } catch (e) {
    // The unzipper's own complaints are not for people.
    throw e instanceof Error && e.message.startsWith("This ") ? e : new Error(DAMAGED);
  }
  const text = files.get("model.json");
  if (!text) throw new Error(files.size && bytes.length > STEP ? DAMAGED : "This is not a character file. There is no character in it.");
  let data: unknown;
  try { data = JSON.parse(new TextDecoder().decode(text)); } catch { throw new Error(DAMAGED); }
  const model = checkModel(data);
  if (!goodName(model.name)) throw new Error("This character has a name that cannot be used. Names have up to 64 letters, numbers, - and _.");
  if (model.canvas.width > SIDE || model.canvas.height > SIDE) throw new Error(LARGE);
  files.delete("model.json");
  const wanted = new Set(pictures(model));
  let pixels = 0;
  for (const file of wanted) {
    const picture = files.get(file);
    if (!picture) throw new Error(`This character file is damaged: the picture ${file} is missing. Copy or download it again.`);
    const size = pngSize(Buffer.from(picture.buffer, picture.byteOffset, picture.length));
    if (!size) throw new Error(DAMAGED);
    if (size.some((n) => n < 1 || n > SIDE) || (pixels += size[0] * size[1]) > PIXELS) throw new Error(LARGE);
  }
  for (const file of files.keys()) if (!wanted.has(file)) files.delete(file);
  return { model, files };
}
