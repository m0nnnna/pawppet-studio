import type { Rgba } from "../images.ts";

/** How far each pixel moves, as dx, dy pairs. */
export type Field = { width: number; height: number; data: Float32Array };
type Plane = { w: number; h: number; ch: number; data: Float32Array };

/** Fewer passes at the full size, where they are slow and little is left to find. */
const LEVELS = 5, ROUNDS = [8, 24, 24, 24, 24], WINDOW = [3, 4, 5, 6, 7];

// The loops below run for every pixel, many times over. A function or list made inside one costs more than its sums.
const nudge = (v: number) => Math.min(1.5, Math.max(-1.5, v));

/** Average over a (2r+1) square, clamping at the edges. */
function box({ w, h, ch, data }: Plane, r: number): Plane {
  const mid = new Float32Array(data.length), out = new Float32Array(data.length), n = 2 * r + 1;
  const pass = (from: Float32Array, to: Float32Array, lines: number, length: number, line: number, step: number) => {
    for (let l = 0; l < lines; l++)
      for (let c = 0; c < ch; c++) {
        const start = l * line + c, at = (i: number) => from[start + Math.min(length - 1, Math.max(0, i)) * step];
        let sum = 0;
        for (let i = -r; i <= r; i++) sum += at(i);
        for (let i = 0; i < length; i++) {
          to[start + i * step] = sum / n;
          sum += at(i + r + 1) - at(i - r);
        }
      }
  };
  pass(data, mid, h, w, w * ch, ch);
  pass(mid, out, w, h, ch, w * ch);
  return { w, h, ch, data: out };
}
const blur = (p: Plane, r: number): Plane => box(box(p, r), r);

function sampler({ w, h, ch, data }: Plane) {
  return (x: number, y: number, c: number): number => {
    const cx = Math.min(w - 1, Math.max(0, x)), cy = Math.min(h - 1, Math.max(0, y));
    const x0 = Math.floor(cx), y0 = Math.floor(cy), fx = cx - x0, fy = cy - y0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    const top = y0 * w, low = y1 * w;
    return (data[(top + x0) * ch + c] * (1 - fx) + data[(top + x1) * ch + c] * fx) * (1 - fy) + (data[(low + x0) * ch + c] * (1 - fx) + data[(low + x1) * ch + c] * fx) * fy;
  };
}

function resample(p: Plane, w: number, h: number, gain = 1): Plane {
  const at = sampler(p), out: Plane = { w, h, ch: p.ch, data: new Float32Array(w * h * p.ch) };
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < p.ch; c++) out.data[i++] = gain * at(((x + 0.5) * p.w) / w - 0.5, ((y + 0.5) * p.h) / h - 0.5, c);
  return out;
}

const plane = (img: Rgba): Plane => {
  const data = new Float32Array(img.width * img.height * 3);
  for (let i = 0; i < img.width * img.height; i++) for (let c = 0; c < 3; c++) data[i * 3 + c] = img.data[i * 4 + c] / 255;
  return { w: img.width, h: img.height, ch: 3, data };
};

/**
 * Follow a drawing into a second version of it: where did each pixel go? Works from a tiny copy up to the full
 * size, nudging and smoothing at every step. Both pictures must be opaque.
 */
export function measureMotion(from: Rgba, to: Rgba): Field {
  if (from.width !== to.width || from.height !== to.height) throw new Error("Both drawings must be the same size");
  const a = [plane(from)], b = [plane(to)];
  while (a.length < LEVELS && Math.min(a.at(-1)!.w, a.at(-1)!.h) > 24) {
    const { w, h } = a.at(-1)!;
    a.push(resample(box(a.at(-1)!, 1), w >> 1, h >> 1));
    b.push(resample(box(b.at(-1)!, 1), w >> 1, h >> 1));
  }
  let flow: Plane | null = null;
  for (let level = a.length - 1; level >= 0; level--) {
    const A = a[level], { w, h } = A, target = sampler(b[level]);
    flow = flow ? resample(flow, w, h, w / flow.w) : { w, h, ch: 2, data: new Float32Array(w * h * 2) };
    for (let round = 0; round < ROUNDS[level]; round++) {
      const moved = new Float32Array(w * h * 3);
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i++)
          for (let c = 0; c < 3; c++) moved[i * 3 + c] = target(x + flow.data[i * 2], y + flow.data[i * 2 + 1], c);
      // For every pixel: how the picture changes along x and y, and how far off it still is.
      const terms: Plane = { w, h, ch: 5, data: new Float32Array(w * h * 5) };
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i++) {
          const l = x ? i - 1 : i, r = x < w - 1 ? i + 1 : i, u = y ? i - w : i, d = y < h - 1 ? i + w : i;
          let xx = 0, yy = 0, xy = 0, xd = 0, yd = 0, off = 0;
          for (let c = 0; c < 3; c++) {
            const gx = (moved[r * 3 + c] - moved[l * 3 + c]) / 2, gy = (moved[d * 3 + c] - moved[u * 3 + c]) / 2;
            const e = A.data[i * 3 + c] - moved[i * 3 + c];
            xx += gx * gx; yy += gy * gy; xy += gx * gy; xd += gx * e; yd += gy * e; off += e * e;
          }
          const trust = 1 / (1 + 20 * off); // places that do not match at all should not drag their surroundings along
          const t = i * 5;
          terms.data[t] = xx * trust;
          terms.data[t + 1] = yy * trust;
          terms.data[t + 2] = xy * trust;
          terms.data[t + 3] = xd * trust;
          terms.data[t + 4] = yd * trust;
        }
      const s = blur(terms, WINDOW[level]).data;
      let most = 0;
      for (let i = 0; i < w * h; i++) {
        const xx = s[i * 5] + 2e-4, yy = s[i * 5 + 1] + 2e-4, xy = s[i * 5 + 2], xd = s[i * 5 + 3], yd = s[i * 5 + 4], det = xx * yy - xy * xy;
        const dx = nudge((yy * xd - xy * yd) / det), dy = nudge((xx * yd - xy * xd) / det);
        flow.data[i * 2] += dx;
        flow.data[i * 2 + 1] += dy;
        most = Math.max(most, Math.abs(dx), Math.abs(dy));
      }
      flow = blur(flow, level ? 2 : 1);
      if (most < 0.02) break;
    }
  }
  return { width: from.width, height: from.height, data: flow!.data };
}
