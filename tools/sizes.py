"""Measures the drawings of a mouth, so that an open one fades in from the closed one and never jumps in size. Free. No picture changes.
Run it again after a mouth is redrawn: python3 -B -I tools/sizes.py <folder of the character> [--closed]
With --closed the opening mouth also starts as wide as the closed one: for a wide closed mouth with lips or fangs."""
import json, sys
from collections import deque
import numpy as np
from PIL import Image
def largest(ink):
    """Only the mouth itself: a stray speck would make it far too large."""
    left, best = ink.copy(), []
    for y, x in zip(*np.where(ink)):
        if not left[y, x]: continue
        todo, piece = deque([(y, x)]), []; left[y, x] = False
        while todo:
            i, j = todo.popleft(); piece.append((i, j))
            for u in range(max(0, i - 1), min(ink.shape[0], i + 2)):
                for v in range(max(0, j - 1), min(ink.shape[1], j + 2)):
                    if left[u, v]: left[u, v] = False; todo.append((u, v))
        if len(piece) > len(best): best = piece
    return np.array(best).T
D = sys.argv[1]; closed = "--closed" in sys.argv; model = json.load(open(f"{D}/model.json")); sizes = {}
for p in model["parts"]:
    if p["role"] != "mouth_state" and not (closed and p["role"] == "mouth" and not p.get("look")): continue
    a = np.array(Image.open(f"{D}/{p['file']}").convert("RGBA")); b = p["box"]; (H, W) = a.shape[:2]
    ink = (a[..., 3] > 60) & (a[..., :3].astype(int).sum(-1) < 430)  # the outline, not the bit of skin around it
    assert ink.any(), f"{p['id']}: no outline found"; ys, xs = largest(ink)
    left, right, top, bottom = xs.min() * b["w"] / W, (xs.max() + 1) * b["w"] / W, ys.min() * b["h"] / H, (ys.max() + 1) * b["h"] / H
    sizes[p.get("state", "closed")] = [round(float(v), 1) for v in (b["x"] + (left + right) / 2, right - left, bottom - top)]
model["rig"]["mouthSizes"] = sizes
json.dump(model, open(f"{D}/model.json", "w"), separators=(",", ":"), ensure_ascii=False); print(sizes)
