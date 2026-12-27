"""Evens out the frown of a face drawn from the side: both corners go down, around the true middle of the mouth. Free.
Run it once: python3 -B -I tools/even-frown.py models/<name> <middle of the closed mouth> <middle of the open mouth>, in pixels of the whole picture"""
import json, sys
D, middles = sys.argv[1], [float(v) for v in sys.argv[2:4]]; model = json.load(open(f"{D}/model.json"))
assert "mouthMiddle" not in model["rig"], "this frown is even already"
def finer(p):
    """Every triangle becomes four, as in laugh.py, so that the line bends smoothly."""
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
for p in model["parts"]:
    if p["role"] == "mouth": finer(p); finer(p)
model["rig"]["mouthMiddle"] = middles
json.dump(model, open(f"{D}/model.json", "w"), separators=(",", ":"), ensure_ascii=False)
