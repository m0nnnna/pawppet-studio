import { crc32, deflateSync } from "node:zlib";
import { zipSync } from "fflate";
import type { Model } from "../../src/model/format.ts";
import { kit } from "../model/kit.ts";

const chunk = (type: string, data: Uint8Array) => {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length);
  out.write(type, 4, "latin1");
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8);
  return out;
};
/** A real picture in one shade of grey. `claim` is the size it says it has. */
export function png(shade = 0, claim = 1): Uint8Array {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(claim, 0);
  head.writeUInt32BE(claim, 4);
  head[8] = 8;
  return new Uint8Array(Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.from([0, shade]))), chunk("IEND", new Uint8Array())]));
}

export const text = (data: unknown) => new TextEncoder().encode(JSON.stringify(data));
/** What is in the file of a small character, to change before it is zipped. */
export function contents(name = "kit", shade = 0, model: Model = { ...kit(), name }): Record<string, Uint8Array> {
  return { "model.json": text(model), ...Object.fromEntries(model.parts.map((p) => [p.file, png(shade)])) };
}
export const characterFile = (name = "kit", shade = 0): Uint8Array => zipSync(contents(name, shade), { level: 0 });
