import { expect, test } from "vitest";
import type { Model } from "../../src/model/format.ts";
import { createRenderer, type Images } from "../../web/gl.ts";

/** A graphics card that only counts which pictures it is given and which it lets go. */
function card() {
  const sent: unknown[] = [], gone: unknown[] = []; let made = 0, bound: unknown = null;
  const own: Record<string, unknown> = {
    createTexture: () => ({ texture: ++made }), bindTexture: (_: unknown, t: unknown) => { bound = t; }, deleteTexture: (t: unknown) => gone.push(t),
    texImage2D: (...a: unknown[]) => { if (a.length === 6) sent.push([a[5], bound]); }, getProgramParameter: () => true, isContextLost: () => false,
  };
  const gl = new Proxy(own, { get: (o, k: string) => o[k] ?? (/^[A-Z_0-9]+$/.test(k) ? k : () => ({})) });
  return { canvas: { width: 10, height: 10, getContext: () => gl } as unknown as HTMLCanvasElement, sent, gone };
}
const part = (id: string, file: string) => ({ id, file, role: "body", depth: 0, box: { x: 0, y: 0, w: 1, h: 1 }, mesh: { vertices: [0, 0, 1, 0, 0, 1], uvs: [0, 0, 1, 0, 0, 1], triangles: [0, 1, 2] } });
const model = (torso: string) => ({ canvas: { width: 10, height: 10 }, rig: {}, parts: [part("head", "head.png"), part("torso", torso)] }) as unknown as Model;
const bitmap = (name: string) => ({ name }) as unknown as ImageBitmap;

test("changing clothes only sends the pictures that are different, and lets go of the old ones", () => {
  const { canvas, sent, gone } = card(), head = bitmap("head"), hoodie = bitmap("hoodie"), dress = bitmap("dress");
  const images = (torso: ImageBitmap): Images => new Map([["head", head], ["torso", torso]]);
  const renderer = createRenderer(canvas, model("hoodie.png"), images(hoodie));
  const [, [, old]] = sent as [unknown, unknown][];
  expect(sent.map((s) => (s as unknown[])[0])).toEqual([head, hoodie]);
  renderer.change(model("dress.png"), images(dress));
  expect(sent.map((s) => (s as unknown[])[0])).toEqual([head, hoodie, dress]);
  expect(gone).toEqual([old]);
  expect(() => renderer.draw([{ id: "torso", vertices: new Float32Array(6), opacity: 1 }] as never)).not.toThrow();
});
