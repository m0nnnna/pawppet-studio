"""Lets the lids of a character really shut, over an iris that keeps its shape, with the drawings it already has. Free.
It measures where the lids are in the open and shut drawings, and gives lash and eye white a finer mesh, so that they bend smoothly. No picture changes.
Run it once, on a copy first: python3 -B -I tools/lids.py <folder of the character>"""
import json, sys
import numpy as np
from PIL import Image
D = sys.argv[1]; model = json.load(open(f"{D}/model.json")); STEPS = 17
assert "lids" not in model["rig"], "this character has lids already"
def finer(p):
    """Every triangle becomes four. The new points lie halfway, so nothing looks different until the lid moves."""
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
def seen(side, role, state=None): return next(p for p in model["parts"] if p.get("side") == side and p["role"] == role and p.get("state") == state and not p.get("look"))
def columns(p, ink):
    """For every column of a picture its place in the whole picture, and the runs of paint in it from top to bottom."""
    a = np.array(Image.open(f"{D}/{p['file']}").convert("RGBA")).astype(float); H, W = a.shape[:2]; b = p["box"]; on = a[..., 3] > 128
    if ink: on &= a[..., :3].mean(-1) < 100
    for x in range(W):
        edge = np.flatnonzero(np.diff(np.concatenate([[0], on[:, x].astype(int), [0]])))
        yield b["x"] + (x + 0.5) * b["w"] / W, [(b["y"] + s * b["h"] / H, b["y"] + e * b["h"] / H) for s, e in zip(edge[::2], edge[1::2])]
def curve(spots, box):
    """A smooth line through the spots that ignores stray ones, as shares of the lash's box."""
    xs, ys = np.array(spots).T; keep = np.ones(len(xs), bool)
    for _ in range(4):
        fit = np.poly1d(np.polyfit(xs[keep], ys[keep], 3)); off = np.abs(ys - fit(xs)); keep = off <= max(0.6, 2 * np.median(off[keep]))
    at = box["x"] + np.linspace(0, 1, STEPS) * box["w"]; low, high = xs[keep].min(), xs[keep].max()
    # Past the ends a curve runs away, so it goes on level there.
    return [round(float((fit(min(high, max(low, x))) - box["y"]) / box["h"]), 4) for x in at], float(off[keep].max())
lids = {}
for side in ("img_left", "img_right"):
    lash, white = seen(side, "lash"), seen(side, "eye_white"); box = lash["box"]; eye = dict((round(x), r) for x, r in columns(white, False) if r)
    first, last = min(eye), max(eye); x0, x1 = first + 0.08 * (last - first), last - 0.08 * (last - first)
    # The upper lid is the first thick run of ink. Where it goes on into the corner of the eye it says nothing about the lid.
    upper = [(x, r[0][1]) for x, r in columns(lash, False) if x0 < x < x1 for r in [[s for s in r if s[1] - s[0] > 0.06 * box["h"]]] if r and r[0][1] - r[0][0] < 0.4 * box["h"]]
    lower = [(x, r[-1][1]) for x, r in columns(white, False) if r and x0 < x < x1]
    lids[side] = {}
    for name, spots in [("upper", upper), ("lower", lower)] + [(s, None) for s in ("closed", "smile")]:
        if spots is None:
            # The thickest run of ink is the line of the lashes. A crease above it and single lashes below it are thin.
            spots = [(x, max(r, key=lambda s: s[1] - s[0])[1]) for x, r in columns(seen(side, "eye_state", name), True) if r and x0 < x < x1]
        lids[side][name], off = curve(spots, box); print(side, name, lids[side][name][::4], f"{len(spots)} columns, at most {off:.1f} px off")
    finer(lash); finer(white); finer(lash)
model["rig"]["lids"] = lids
json.dump(model, open(f"{D}/model.json", "w"), separators=(",", ":"), ensure_ascii=False)
