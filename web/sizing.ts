/** How large the character is shown in the window, and where. `size` 1 fits the window. `x` and `y` are how far it was moved, as shares of the window. */
export type View = { size: number; x: number; y: number };
type Size = { width: number; height: number };
type Point = { x: number; y: number };

export const FITS: View = { size: 1, x: 0, y: 0 };
export const SMALLEST = 0.5, LARGEST = 4;

const clamp = (v: number, a: number, b: number) => Math.min(Math.max(a, b), Math.max(Math.min(a, b), v));
const measure = (size: number, shape: Size, box: Size): Size => {
  const fit = Math.min(box.width / shape.width, box.height / shape.height) * size;
  return { width: shape.width * fit, height: shape.height * fit };
};

/** Where the character goes in this window, in pixels. A small one stays inside, and a large one leaves no gap at a side. */
export function place({ size, x, y }: View, shape: Size, box: Size): Size & { left: number; top: number } {
  const { width, height } = measure(size, shape, box), across = box.width - width, down = box.height - height;
  return { width, height, left: clamp(across / 2 + x * box.width, 0, across), top: clamp(down + y * box.height, 0, down) };
}

/** The view that puts it there, or as near as it may go. */
function at(size: number, { x: left, y: top }: Point, shape: Size, box: Size): View {
  if (!box.width || !box.height) return { size, x: 0, y: 0 };
  const { width, height } = measure(size, shape, box), across = box.width - width, down = box.height - height;
  return { size, x: (clamp(left, 0, across) - across / 2) / box.width, y: (clamp(top, 0, down) - down) / box.height };
}

/** Another size. What is at `around` stays there. Without it the head stays in view, and a small character on the lower edge. */
export function zoom(view: View, wanted: number, shape: Size, box: Size, around?: Point): View {
  const size = clamp(wanted, SMALLEST, LARGEST), now = place(view, shape, box), by = size / view.size;
  const { x, y } = around ?? { x: box.width / 2, y: measure(size, shape, box).height > box.height ? 0 : box.height };
  return at(size, { x: x - (x - now.left) * by, y: y - (y - now.top) * by }, shape, box);
}

export function drag(view: View, dx: number, dy: number, shape: Size, box: Size): View {
  const { left, top } = place(view, shape, box);
  return at(view.size, { x: left + dx, y: top + dy }, shape, box);
}

/** A view that was saved as text. */
export function readView(text: string): View {
  try {
    const { size, x, y } = JSON.parse(text);
    if ([size, x, y].every(Number.isFinite)) return { size: clamp(size, SMALLEST, LARGEST), x, y };
  } catch { /* nothing was saved */ }
  return FITS;
}
