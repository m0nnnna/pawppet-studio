"""Free. Repaints each eyebrow as one smooth stroke along the curve it has now. python3 -B -I tools/paint-brows.py <original character> <copy to change> [colour of the middle and of the ends, such as 300c60 4a1a80]"""
import json, sys
import numpy as np
from PIL import Image
src, dst = sys.argv[1:3]; K, Q = 4, 4  # saved size, samples per saved pixel
colour = lambda n, usual: np.array([int(sys.argv[n][i:i + 2], 16) for i in (0, 2, 4)] if len(sys.argv) > n else usual, float)
INK, WARM = colour(3, (74, 14, 30)), colour(4, (122, 36, 48))  # the middle, and the thin ends
for p in json.load(open(f"{src}/model.json"))["parts"]:
    if p["role"] != "brow": continue
    b = p["box"]; im = Image.open(f"{src}/{p['file']}").convert("RGBA"); s = im.width / b["w"]; a = np.array(im, float)[..., 3] / 255
    thick = a.sum(0); on = np.nonzero(thick > 0.25 * s)[0]; x0, x1 = on.min(), on.max() + 1; x = np.arange(x0, x1); w = thick[x0:x1]; mid = (a[:, x0:x1] * (np.arange(a.shape[0]) + 0.5)[:, None]).sum(0) / w
    t = (x + 0.5 - x0) / (x1 - x0); centre = np.polyfit(t, mid, 4, w=w); T = np.sqrt(np.clip(t * (1 - t), 0, None)); width = np.linalg.lstsq(np.stack([T, T * t, T * t * t], 1), w, rcond=None)[0]
    Y, X = (np.mgrid[0:b["h"] * K * Q, 0:b["w"] * K * Q] + 0.5) * s / (K * Q); u = (X - x0) / (x1 - x0); inside = (u > 0) & (u < 1); v = np.clip(u, 0, 1); r = np.sqrt(v * (1 - v))
    half = np.maximum(r * (width[0] + width[1] * v + width[2] * v * v), 0) / 2 * np.clip(np.minimum(v, 1 - v) * 6, 0.35, 1) * 1.05; solid = (inside & (np.abs(Y - np.polyval(centre, v)) < half)).astype(float)
    al = solid.reshape(b["h"] * K, Q, b["w"] * K, Q).mean((1, 3)); m = np.clip(np.minimum(v, 1 - v) * 4, 0, 1)[::Q, ::Q][..., None]
    Image.fromarray(np.dstack([WARM * (1 - m) + INK * m, al * 255]).round().astype(np.uint8), "RGBA").save(f"{dst}/{p['file']}"); print(p["id"], "thickest", round(w.max() / s, 1))
