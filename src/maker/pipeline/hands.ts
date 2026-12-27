import { bbox, crop, emptyCanvas, maskFromAlpha, resizeTo, type Box, type Rgba } from "../../images.ts";

/** Hands are drawn on a square of this many pixels, large and with the fingers up, because they come out better that way. */
export const FRAME = 1024;
const WRIST = 0.8, LENGTH = 0.42;
/** The square of the canvas that is shown, in canvas pixels. It may reach past the canvas. */
export type HandFrame = { x: number; y: number; size: number };

/** The square around a hanging hand, with room for longer fingers. */
export function handFrame(hand: Rgba, [wx, wy]: [number, number]): HandFrame {
  const box = bbox(maskFromAlpha(hand))!, length = box.y + box.h - wy, above = wy - box.y;
  const size = Math.ceil(Math.max(length / LENGTH, (above + 4) / (1 - WRIST)));
  return { x: Math.round(wx - size / 2), y: Math.round(wy - (1 - WRIST) * size), size };
}

/** The same picture upside down, which is a turn and not a mirror image. */
function turned(img: Rgba): Rgba {
  const out = emptyCanvas(img.width, img.height), n = img.width * img.height;
  for (let i = 0; i < n; i++) out.data.set(img.data.subarray(i * 4, i * 4 + 4), (n - 1 - i) * 4);
  return out;
}

export const toFrame = (img: Rgba, { x, y, size }: HandFrame): Promise<Rgba> => resizeTo(turned(crop(img, { x, y, w: size, h: size })), FRAME, FRAME);

/** Back to the size and place it hangs at. The box is on the canvas, and may reach below it. */
export async function fromFrame(img: Rgba, { x, y, size }: HandFrame): Promise<{ image: Rgba; box: Box }> {
  const small = turned(await resizeTo(img, size, size)), box = bbox(maskFromAlpha(small))!;
  return { image: crop(small, box), box: { ...box, x: box.x + x, y: box.y + y } };
}

/** Keep the forearm side of the wrist as it was, and go over to the new hand within a short stretch. */
export function joinWrist(before: Rgba, after: Rgba): Rgba {
  const data = new Uint8Array(after.data), from = FRAME * (WRIST - 0.02), to = FRAME * (WRIST + 0.01);
  for (let y = Math.floor(from); y < FRAME; y++) {
    const old = Math.min(1, (y - from) / (to - from));
    for (let i = y * FRAME * 4; i < (y + 1) * FRAME * 4; i += 4) {
      const a = before.data[i + 3] * old, b = after.data[i + 3] * (1 - old), sum = a + b;
      for (let c = 0; c < 3; c++) data[i + c] = sum ? Math.round((before.data[i + c] * a + after.data[i + c] * b) / sum) : 0;
      data[i + 3] = Math.round(sum);
    }
  }
  return { ...after, data };
}
