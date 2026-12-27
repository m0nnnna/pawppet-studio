"""A shadow under the hair that moves with it, and a shine in the eyes that stays put while they look around. Free, made from the drawings a character has.
For a character with its hair in front of a plain face, and white shines painted on its irises. No old picture changes: new ones are put next to them.
Run it once, on a copy first: python3 -B -I tools/shade-shine.py <folder of the character> [how far down the shines go, as a share of the iris] ['{"white": 247, "dark": [110, 0, 30]}' or other numbers of its own]"""
import copy, json, sys
import numpy as np
from PIL import Image, ImageFilter
D = sys.argv[1]; DOWN = float(sys.argv[2]) if len(sys.argv) > 2 else 0.2
OWN = {"dark": [185, 40, 80], "strength": 0.3, "by": [2, 7], "white": 205, **(json.loads(sys.argv[3]) if len(sys.argv) > 3 else {})}
DARK, STRENGTH, BY = OWN["dark"], OWN["strength"], OWN["by"]  # the shadow's colour on skin, how much of it, and how far it falls
WHITE = OWN["white"]  # how light a shine is, up to 255: pale eyes need more, or their own light grey counts as shine
IN = 0.06 if DOWN else 0  # and to the right, away from the edge of the iris; with 0 the shine stays exactly where it was painted
model = json.load(open(f"{D}/model.json")); parts = model["parts"]
assert not any(p["role"] in ("shade", "shine") for p in parts), "this character has them already"
def new(p, **more): q = copy.deepcopy(p); q.update(more); return q
face = next(p for p in parts if p["role"] == "face"); irises = [p for p in parts if p["role"] == "iris" and not p.get("look")]
for p in [face, *irises]: assert not any("file" in t for t in p.get("turned", {}).values()), f"{p['id']} has other pictures for a turned head, which this does not know"

for iris in irises:
    a = np.array(Image.open(f"{D}/{iris['file']}").convert("RGBA")).astype(float); H, W = a.shape[:2]
    light, colourful = a[..., :3].min(-1), a[..., :3].max(-1) - a[..., :3].min(-1)
    spots = (light > WHITE) & (colourful < 45) & (a[..., 3] > 128)
    spots = np.array(Image.fromarray(spots).convert("L").filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(3))) > 0 if WHITE > 205 else spots  # without specks
    near = np.array(Image.fromarray(spots).convert("L").filter(ImageFilter.MaxFilter(2 * round(W * (0.026 if WHITE > 205 else 0.018)) + 1))) > 0
    assert 0.005 < near.mean() < 0.2, f"{iris['id']}: no clear white shine found"
    # What was under them: the colours around them flow in until they meet.
    plain = a.copy(); rgb = plain[..., :3]; known = ~near & (a[..., 3] > 128); fill = np.where(known[..., None], rgb, 0); got = known.astype(float)
    for _ in range(W):
        if got[near].min() > 0: break
        s = sum(np.roll(fill * got[..., None], d, x) for d in (-1, 1) for x in (0, 1)); n = sum(np.roll(got, d, x) for d in (-1, 1) for x in (0, 1))
        grow = (got == 0) & (n > 0); fill[grow] = s[grow] / n[grow][:, None]; got[grow] = 1
    rgb[near] = fill[near]
    soft = np.array(Image.fromarray(rgb.astype("uint8")).filter(ImageFilter.GaussianBlur(W * 0.012))).astype(float); rgb[near] = soft[near]
    Image.fromarray(plain.round().astype("uint8")).save(f"{D}/parts/{iris['id']}_plain.png")
    shine = np.zeros_like(a); shine[..., :3] = 255; shine[..., 3] = np.array(Image.fromarray(spots).convert("L").filter(ImageFilter.GaussianBlur(W * 0.006)))
    name = iris["id"].replace("iris", "shine")
    Image.fromarray(np.roll(shine, (round(DOWN * H), round(IN * W)), (0, 1)).round().astype("uint8")).save(f"{D}/parts/{name}.png")
    iris["file"] = f"parts/{iris['id']}_plain.png"
    parts.insert(parts.index(iris) + 1, new(iris, id=name, role="shine", file=f"parts/{name}.png"))

skin = np.array(Image.open(f"{D}/{face['file']}").convert("RGBA")); dark = np.zeros_like(skin); dark[..., :3] = DARK; dark[..., 3] = (skin[..., 3] * STRENGTH).round()
Image.fromarray(dark).save(f"{D}/parts/face_shade.png")
# Over the shut eyes too, because those bring their own bit of skin.
at = 1 + max(i for i, p in enumerate(parts) if p["role"] in ("face", "eye_state", "lash"))
hair = [p["id"] for p in parts if p["role"] == "front_hair" and not p.get("prop")]
parts.insert(at, new(face, id="face_shade", role="shade", file="parts/face_shade.png", shade={"of": hair, "by": BY}))
model["rig"].setdefault("alive", {})["acts"] = True
json.dump(model, open(f"{D}/model.json", "w"), separators=(",", ":"), ensure_ascii=False)
print("added:", [p["id"] for p in parts if p["role"] in ("shade", "shine")], "under", len(hair), "locks of hair")
