"""Lets a character laugh with the mouths it already has. Free.
Its open mouths get a finer mesh, so that they bend smoothly, and less of the skin around them, so that no pale skin rises over a blush.
Run it once: python3 -B -I tools/laugh.py models/<name> <middle of the open mouth, in pixels of the whole picture>"""
import json, sys
import numpy as np
from PIL import Image, ImageFilter
D, middle = sys.argv[1], float(sys.argv[2]); model = json.load(open(f"{D}/model.json"))
assert "laughs" not in model["rig"], "this character laughs already"
def finer(p):
    """Every triangle becomes four. The new points lie halfway, so nothing looks different until the mouth bends."""
    mesh = p["mesh"]; lists = [mesh["vertices"], mesh["uvs"]] + [t["offsets"] for t in (p.get("turned") or {}).values()]; made = {}
    def half(a, b):
        key = (min(a, b), max(a, b))
        if key not in made:
            made[key] = len(mesh["vertices"]) // 2
            for v in lists: v += [round((v[2 * a + k] + v[2 * b + k]) / 2, 5) for k in (0, 1)]
        return made[key]
    old, new = mesh["triangles"], []
    for a, b, c in zip(old[::3], old[1::3], old[2::3]): ab, bc, ca = half(a, b), half(b, c), half(c, a); new += [a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca]
    mesh["triangles"] = new
def trim(p):
    a = np.array(Image.open(f"{D}/{p['file']}").convert("RGBA")).astype(float); k = a.shape[1] / p["box"]["w"]; rgb, alpha = a[..., :3], a[..., 3]
    skin = np.median(rgb[(alpha > 20) & (alpha < 200)], axis=0); ink = (np.abs(rgb - skin).max(-1) > 45) & (alpha > 128); r = max(1, round(1.6 * k))
    near = np.array(Image.fromarray((ink * 255).astype("uint8")).filter(ImageFilter.MaxFilter(2 * r + 1)).filter(ImageFilter.GaussianBlur(0.7 * k))).astype(float) / 255
    a[..., 3] = alpha * np.where(ink, 1, near); Image.fromarray(a.round().clip(0, 255).astype("uint8")).save(f"{D}/{p['file']}")
for p in model["parts"]:
    if p["role"] == "mouth_state" and p["state"] in ("open", "a", "e", "o"): finer(p); finer(p)
    if p["role"] == "mouth_state" and p["state"] in ("open", "e"): trim(p)
model["rig"]["laughs"] = middle
json.dump(model, open(f"{D}/model.json", "w"), separators=(",", ":"), ensure_ascii=False)
