import type { Box, Mesh } from "./format.ts";

/** An even grid over the box, fine enough to bend: cells no larger than `cell`, and at least 2 by 2. */
export function gridMesh(box: Box, cell: number): Mesh {
  const cols = Math.max(2, Math.ceil(box.w / cell)), rows = Math.max(2, Math.ceil(box.h / cell));
  const mesh: Mesh = { vertices: [], uvs: [], triangles: [] };
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c <= cols; c++) {
      mesh.vertices.push(box.x + (box.w * c) / cols, box.y + (box.h * r) / rows);
      mesh.uvs.push(c / cols, r / rows);
      if (r === rows || c === cols) continue;
      const a = r * (cols + 1) + c, below = a + cols + 1;
      mesh.triangles.push(a, a + 1, below, a + 1, below + 1, below);
    }
  return mesh;
}
