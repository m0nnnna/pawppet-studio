"""Wipes stray specks out of the mouth drawings: small dark dots far from the mouth itself, left over from cutting it out. Free.
Run it on a copy first: python3 -B -I tools/specks.py <folder of the character>"""
import json, sys
import numpy as np
from PIL import Image
D = sys.argv[1]; model = json.load(open(f"{D}/model.json"))
for p in model["parts"]:
    if p["role"] not in ("mouth", "mouth_state") or p.get("look"): continue
    a = np.array(Image.open(f"{D}/{p['file']}").convert("RGBA")); k = a.shape[1] / p["box"]["w"]; edge = round(3 * k)
    band = np.ones(a.shape[:2], bool); band[edge:-edge, edge:-edge] = False  # the mouths themselves stay well away from the edges
    dark = band & (a[..., 3] > 0) & (a[..., :3].astype(int).sum(-1) < 620); ys, xs = np.where(dark)
    if not len(xs): continue
    assert len(xs) < 80, f"{p['id']}: something larger than a speck lies at its edge"
    for y, x in zip(ys, xs): around = (slice(max(0, y - 3), y + 4), slice(max(0, x - 5), x + 6)); a[around][band[around]] = 0
    Image.fromarray(a).save(f"{D}/{p['file']}"); print(p["id"], len(xs), "dark pixels gone")
