"""Free. Lays an outfit's pieces out on large green sheets to be redrawn, with their edges smoothed. python3 -B -I tools/sheets.py <character> <layout.json> <out folder>
layout.json: {"sheets": {"name": [["piece", "piece"], ["piece"]]}} in rows. Where each piece landed is written to <out folder>/placed.json."""
import json, sys
import numpy as np
from PIL import Image, ImageFilter
src, plan, out = sys.argv[1:4]
model = json.load(open(f"{src}/model.json")); GREEN, SIZE, GAP = (0, 200, 70), 2048, 14
P = {p["id"]: p for p in model["parts"]}
for o in [model, *model.get("outfits", [])]:
    for cuts in o.get("cuts", {}).values(): P.update({c["id"]: c for c in cuts})

def shape(name):
    """The piece without loose crumbs, and where it really is inside its box."""
    im = np.array(Image.open(f"{src}/{P[name]['file']}").convert("RGBA")); on = im[..., 3] > 90; left = on.copy(); keep = np.zeros_like(on)
    while left.any():
        part = np.zeros_like(on); part[tuple(np.argwhere(left)[0])] = True; n = 0
        while part.sum() != n:
            n = part.sum()
            for t in range(4):
                p, m = np.rot90(part, t).copy(), np.rot90(on, t)
                for r in range(1, len(p)): p[r] |= p[r - 1] & m[r]
                part = np.rot90(p, -t)
        left &= ~part
        if part.sum() > 60: keep |= part
    ys, xs = np.nonzero(keep); return im, keep, (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)

def fill(rgb, known):
    """Colours go on past the edge, so that no pale or dark fringe is enlarged with it."""
    out = np.where(known[..., None], rgb, 0).astype(float)
    for _ in range(12):
        s, n = np.zeros_like(out), np.zeros(known.shape)
        for d in ((1, 0), (-1, 0), (0, 1), (0, -1)): k = np.roll(known, d, (0, 1)); s += np.roll(out, d, (0, 1)) * k[..., None]; n += k
        new = ~known & (n > 0); out[new] = s[new] / n[new][:, None]; known = known | new
    return np.where(known[..., None], out, rgb.mean((0, 1)))

placed = {}
for sheet, rows in json.load(open(plan))["sheets"].items():
    S = {n: shape(n) for r in rows for n in r}; wide = lambda n: S[n][2][2] - S[n][2][0] + GAP; tall = lambda n: S[n][2][3] - S[n][2][1] + GAP
    k = min(SIZE / (max(sum(map(wide, r)) for r in rows) + GAP), SIZE / (sum(max(map(tall, r)) for r in rows) + GAP)); k = int(k * 20) / 20
    page = Image.new("RGB", (SIZE, SIZE), GREEN); y = (SIZE / k - sum(max(map(tall, r)) for r in rows) + GAP) / 2
    for r in rows:
        x = (SIZE / k - sum(map(wide, r)) + GAP) / 2
        for n in r:
            im, keep, b = S[n]; pad = 6; big = lambda a, how: how(np.pad(a, [(pad, pad), (pad, pad)] + [(0, 0)] * (a.ndim - 2), mode="edge" if a.ndim == 3 else "constant"))
            h, w = keep.shape; size = (round((w + 2 * pad) * k), round((h + 2 * pad) * k))
            solid = big(keep, lambda a: Image.fromarray((a * 255).astype(np.uint8)).resize(size, Image.BICUBIC).filter(ImageFilter.GaussianBlur(k * 0.8)).point(lambda v: max(0, min(255, int((v - 128) * 3 + 128)))))
            col = big(np.clip(fill(im[..., :3], keep), 0, 255).astype(np.uint8), lambda a: Image.fromarray(a).resize(size, Image.LANCZOS))
            left, top = round((x - b[0]) * k), round((y - b[1]) * k); page.paste(col, (left - round(pad * k), top - round(pad * k)), solid)
            placed[n] = {"sheet": sheet, "scale": k, "left": left, "top": top}; x += wide(n)
        y += max(map(tall, r))
    page.save(f"{out}/base-{sheet}.png"); print(sheet, "enlarged", k)
json.dump(placed, open(f"{out}/placed.json", "w"), indent=1)
