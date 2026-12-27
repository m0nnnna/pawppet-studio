"""Free. Cuts redrawn sheets back into their pieces, larger, each at its own place. Nothing about how they move changes.
python3 -B -I tools/fit-sheets.py <original character> <copy to write> <folder with placed.json> <try>     reads <sheet>-<try>.png"""
import json, sys
import numpy as np
from PIL import Image
src, dst, sheets, n = sys.argv[1:5]; K, Q, REACH = 3, 2, 5  # saved size, samples per saved pixel, how far past the old edge a new one may go
placed = json.load(open(f"{sheets}/placed.json")); model = json.load(open(f"{src}/model.json")); P = {p["id"]: p for p in model["parts"]}
for o in [model, *model.get("outfits", [])]:
    for cuts in o.get("cuts", {}).values(): P.update({c["id"]: c for c in cuts})

def blur(a, r):
    m = max(1, int(3 * r)); g = np.exp(-0.5 * (np.arange(-m, m + 1) / r) ** 2); g /= g.sum()
    for ax in (0, 1):
        pad = [(0, 0)] * a.ndim; pad[ax] = (m, m); b = np.pad(a, pad, mode="edge"); a = sum(w * np.take(b, np.arange(k, k + a.shape[ax]), axis=ax) for k, w in enumerate(g))
    return a

def warp(a, x, y):
    h, w = a.shape[:2]; x, y = np.clip(x - .5, 0, w - 1.001), np.clip(y - .5, 0, h - 1.001); i, j = x.astype(int), y.astype(int); u, v = (x - i)[..., None], (y - j)[..., None]
    return (a[j, i] * (1 - u) + a[j, i + 1] * u) * (1 - v) + (a[j + 1, i] * (1 - u) + a[j + 1, i + 1] * u) * v

def cut(sheet):
    """Takes the green away: how solid each pixel is, and its own colour without the green that shone through."""
    bg = np.median(sheet[:6].reshape(-1, 3), 0); green = sheet[..., 1] - np.maximum(sheet[..., 0], sheet[..., 2])
    a = np.clip((1 - green / (bg[1] - max(bg[0], bg[2])) - 0.12) / 0.84, 0, 1)[..., None]
    col = np.where(a > 0.04, (sheet - (1 - a) * bg) / np.maximum(a, 0.04), 0); col[..., 1] = np.minimum(col[..., 1], np.maximum(col[..., 0], col[..., 2]))
    full = (a > 0.9).astype(float); soft = blur(full, 2.5); near = blur(col * full, 2.5) / np.maximum(soft, 1e-4)  # edges take the colour just inside them
    return np.where((a > 0.9) | (soft < 0.01), np.clip(col, 0, 255), near) * a, a

ready = {}
for name, at in placed.items():
    if at["sheet"] not in ready: ready[at["sheet"]] = cut(np.array(Image.open(f"{sheets}/{at['sheet']}-{n}.png").convert("RGB"), float))
    col, a = ready[at["sheet"]]; b = P[name]["box"]; y, x = np.mgrid[0:b["h"] * K * Q, 0:b["w"] * K * Q]; x, y = (x + .5) / (K * Q), (y + .5) / (K * Q)
    X, Y = at["left"] + x * at["scale"], at["top"] + y * at["scale"]; inside = ((X > 0) & (X < a.shape[1]) & (Y > 0) & (Y < a.shape[0]))[..., None]
    old = np.array(Image.open(f"{src}/{P[name]['file']}").convert("RGBA").resize((b["w"], b["h"])))[..., 3] > 90
    old = np.clip((blur(old.astype(float), REACH / 2)[..., None] - 0.03) * 30, 0, 1)  # its neighbours on the sheet stay out
    al = warp(a, X, Y) * inside; c = warp(col, X, Y) / np.maximum(al, 1e-3); al = al * warp(old, x, y)
    f = lambda m: m.reshape(b["h"] * K, Q, b["w"] * K, Q, -1).mean((1, 3)); fa = f(al); fc = np.where(fa > 1e-3, f(c * al) / np.maximum(fa, 1e-3), 0)
    Image.fromarray(np.dstack([np.clip(fc, 0, 255), fa * 255]).round().astype(np.uint8), "RGBA").save(f"{dst}/{P[name]['file']}")
print(len(placed), "pieces")
