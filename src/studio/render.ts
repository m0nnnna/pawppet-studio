import { join } from "node:path";
import { loadRgba, type Rgba } from "../images.ts";
import { backToFront, deform, type Drawn, type Swing } from "../model/deform.ts";
import type { Mesh, Model } from "../model/format.ts";
import type { Pose } from "../model/params.ts";

/** Every picture by part id, and the ones repainted for a turned head as `id@left` and `id@right`. */
export async function loadTextures(modelDir: string, model: Model): Promise<Map<string, Rgba>> {
  const files = model.parts.flatMap((p) => [[p.id, p.file], ...Object.entries(p.turned ?? {}).map(([side, t]) => [`${p.id}@${side}`, t.file])]);
  return new Map(await Promise.all(files.filter(([, file]) => file).map(async ([id, file]) => [id!, await loadRgba(join(modelDir, file!))] as const)));
}

/** Premultiplied RGBA, 0..1. */
type Layer = { width: number; height: number; data: Float32Array };

/** Bilinear sample with premultiplied colour; `x`, `y` are in texels, clamped at the edges as WebGL does. */
function sample(t: Rgba, x: number, y: number, out: Float32Array): void {
  const cx = Math.min(t.width - 1, Math.max(0, x - 0.5)), cy = Math.min(t.height - 1, Math.max(0, y - 0.5));
  const x0 = Math.floor(cx), y0 = Math.floor(cy), fx = cx - x0, fy = cy - y0;
  const x1 = Math.min(t.width - 1, x0 + 1), y1 = Math.min(t.height - 1, y0 + 1), d = t.data;
  const i00 = (y0 * t.width + x0) * 4, i10 = (y0 * t.width + x1) * 4, i01 = (y1 * t.width + x0) * 4, i11 = (y1 * t.width + x1) * 4;
  const a00 = d[i00 + 3] * (1 - fx) * (1 - fy), a10 = d[i10 + 3] * fx * (1 - fy), a01 = d[i01 + 3] * (1 - fx) * fy, a11 = d[i11 + 3] * fx * fy;
  for (let c = 0; c < 3; c++) out[c] = (d[i00 + c] * a00 + d[i10 + c] * a10 + d[i01 + c] * a01 + d[i11 + c] * a11) / 65025;
  out[3] = (a00 + a10 + a01 + a11) / 255;
}

const movedBy = (at: Float32Array, [dx, dy]: [number, number]) => at.map((v, i) => v + (i % 2 ? dy : dx));

function drawMesh(layer: Layer, mesh: Mesh, at: Float32Array, texture: Rgba, clip: Layer | null, blends: { texture: Rgba; amount: number }[] = [], opacity = 1): void {
  const { width, height, data } = layer;
  const texel = new Float32Array(4), other = new Float32Array(4), own = 1 - blends.reduce((sum, b) => sum + b.amount, 0);
  for (let t = 0; t < mesh.triangles.length; t += 3) {
    let [a, b, c] = [mesh.triangles[t], mesh.triangles[t + 1], mesh.triangles[t + 2]];
    const cross = (p: number, q: number, x: number, y: number) =>
      (at[q * 2] - at[p * 2]) * (y - at[p * 2 + 1]) - (at[q * 2 + 1] - at[p * 2 + 1]) * (x - at[p * 2]);
    let area = cross(a, b, at[c * 2], at[c * 2 + 1]);
    if (area === 0) continue;
    if (area < 0) [b, c, area] = [c, b, -area];
    // A pixel exactly on an edge belongs to only one of the two triangles that share it.
    const owns = (p: number, q: number) => {
      const dy = at[q * 2 + 1] - at[p * 2 + 1];
      return dy < 0 || (dy === 0 && at[q * 2] > at[p * 2]);
    };
    const ownBC = owns(b, c), ownCA = owns(c, a), ownAB = owns(a, b);
    const xs = [at[a * 2], at[b * 2], at[c * 2]], ys = [at[a * 2 + 1], at[b * 2 + 1], at[c * 2 + 1]];
    const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(width - 1, Math.ceil(Math.max(...xs)));
    const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(height - 1, Math.ceil(Math.max(...ys)));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const wa = cross(b, c, x + 0.5, y + 0.5), wb = cross(c, a, x + 0.5, y + 0.5), wc = cross(a, b, x + 0.5, y + 0.5);
        if (wa < 0 || wb < 0 || wc < 0 || (wa === 0 && !ownBC) || (wb === 0 && !ownCA) || (wc === 0 && !ownAB)) continue;
        const i = (y * width + x) * 4;
        const seen = (clip ? clip.data[i + 3] : 1) * opacity;
        if (!seen) continue;
        const u = (wa * mesh.uvs[a * 2] + wb * mesh.uvs[b * 2] + wc * mesh.uvs[c * 2]) / area;
        const v = (wa * mesh.uvs[a * 2 + 1] + wb * mesh.uvs[b * 2 + 1] + wc * mesh.uvs[c * 2 + 1]) / area;
        sample(texture, u * texture.width, v * texture.height, texel);
        if (blends.length) for (let k = 0; k < 4; k++) texel[k] *= own;
        for (const blend of blends) {
          sample(blend.texture, u * blend.texture.width, v * blend.texture.height, other);
          for (let k = 0; k < 4; k++) texel[k] += other[k] * blend.amount;
        }
        if (!texel[3]) continue;
        const under = 1 - texel[3] * seen;
        for (let k = 0; k < 4; k++) data[i + k] = texel[k] * seen + data[i + k] * under;
      }
  }
}

/** Draw parts that are already in place. */
export function renderParts(model: Model, textures: Map<string, Rgba>, drawn: Drawn[]): Rgba {
  const { width, height } = model.canvas;
  const blank = (): Layer => ({ width, height, data: new Float32Array(width * height * 4) });
  const out = blank();
  const byId = new Map(drawn.map((d, i) => [d.id, { ...d, part: model.parts[i] }]));
  for (const { part, vertices, opacity, turns } of backToFront([...byId.values()])) {
    if (!opacity) continue;
    let clip: Layer | null = null;
    const shape = part.clipTo && byId.get(part.clipTo);
    if (shape) drawMesh((clip = blank()), shape.part.mesh, shape.vertices, textures.get(shape.id)!, null);
    if (part.shade) {
      clip = blank();
      for (const d of part.shade.of.map((id) => byId.get(id))) if (d?.opacity) drawMesh(clip, d.part.mesh, movedBy(d.vertices, part.shade.by), textures.get(d.id)!, null);
    }
    const blends = turns?.map(({ side, amount }) => ({ texture: textures.get(`${part.id}@${side}`)!, amount }));
    drawMesh(out, part.mesh, vertices, textures.get(part.id)!, clip, blends, opacity);
  }
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const a = out.data[i + 3];
    if (!a) continue;
    for (let c = 0; c < 3; c++) data[i + c] = Math.min(255, Math.round((out.data[i + c] / a) * 255));
    data[i + 3] = Math.round(a * 255);
  }
  return { width, height, data };
}

/** Draw the model in a pose, on a transparent background. */
export const renderPose = (model: Model, textures: Map<string, Rgba>, pose: Pose, swing?: Swing): Rgba =>
  renderParts(model, textures, deform(model, pose, swing));
