"""Free. Repaints a character's open eyes four times as sharp: whole irises, whites without seams, clean lashes.
python3 -B -I tools/paint-eyes.py <character folder to read> <character folder to write> <settings.json>
Settings are in the part's own pixels: iris {cx, cy, rx, ry}, pupil {rx, ry, dy}, lights [[dx, dy, rx, ry]], stops [[0..1 from the top, "#rrggbb"]], rim, shade, white, lash [edge, middle], and per side `curves` {white, lid, lashes}."""
import json, sys
import numpy as np
from PIL import Image, ImageDraw
K, SS = 4, 3
src, dst, cfg = sys.argv[1], sys.argv[2], json.load(open(sys.argv[3]))
rgb = lambda h: np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], float)
parts = {p["id"]: p for p in json.load(open(f"{src}/model.json"))["parts"]}
load = lambda i: np.array(Image.open(f"{src}/{parts[i]['file']}").convert("RGBA"), float)
def save(i, col, a):
    Image.fromarray(np.dstack([np.clip(col, 0, 255), np.clip(a, 0, 1) * 255]).round().astype(np.uint8), "RGBA").save(f"{dst}/{parts[i]['file']}")
def grow(a, k, how=Image.BICUBIC):
    im = Image.fromarray(a.astype(np.float32), "F"); return np.array(im.resize((a.shape[1] * k, a.shape[0] * k), how))
def blur(a, r): # separable, on floats
    n = max(1, int(3 * r)); g = np.exp(-0.5 * (np.arange(-n, n + 1) / r) ** 2); g /= g.sum()
    for ax in (0, 1):
        a = np.apply_along_axis(lambda v: np.convolve(np.pad(v, n, mode="edge"), g, "valid"), ax, a)
    return a
def spread(im, r):
    """Colour carried outward past the shape's edge, so no dark fringe is left."""
    a = (im[..., 3] > 200).astype(float); w = blur(a, r) + 1e-6
    return np.dstack([blur(im[..., c] * a, r) / w for c in range(3)])
def curve(points, n=14):
    """A smooth line through the points; a point given twice stays a sharp corner."""
    p = [points[0]] + points + [points[-1]]; out = []
    for i in range(1, len(p) - 2):
        a, b, c, d = (np.array(q, float) for q in p[i - 1:i + 3])
        for t in np.linspace(0, 1, n, endpoint=False): out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    return out + [np.array(points[-1], float)]
def fill(shapes, box, move=(0, 0)):
    """Each shape is a list of smooth lines that meet in sharp corners."""
    q = K * SS; im = Image.new("L", (box["w"] * q, box["h"] * q), 0)
    for lines in shapes: ImageDraw.Draw(im).polygon([((x + move[0]) * q, (y + move[1]) * q) for line in lines for x, y in curve(line)], fill=255)
    return shrink(np.array(im, float) / 255)[..., 0]
def shrink(a): h, w = a.shape[0] // SS, a.shape[1] // SS; return a.reshape(h, SS, w, SS, -1).mean((1, 3))
smooth = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))

for side in ("img_left", "img_right"):
    c = {**cfg, **cfg.get(side, {})}
    # Iris: painted whole, also where the lid used to hide it.
    b, q = parts[f"iris_{side}"]["box"], K * SS
    y, x = np.mgrid[0:b["h"] * q, 0:b["w"] * q] / q + 0.5 / q
    i = c["iris"]; u, v = (x - i["cx"]) / i["rx"], (y - i["cy"]) / i["ry"]; r = np.hypot(u, v); px = (1 - r) * min(i["rx"], i["ry"])
    t = np.clip((v + 1) / 2, 0, 1); at = [s[0] for s in c["stops"]]; cols = np.array([rgb(s[1]) for s in c["stops"]])
    col = np.dstack([np.interp(t, at, cols[:, k]) for k in range(3)])
    ang = np.arctan2(v, u); rays = 0.5 * np.sin(ang * 23) + 0.3 * np.sin(ang * 41 + 1.3) + 0.2 * np.sin(ang * 13 + 0.6)
    col *= (1 + 0.07 * rays * smooth(0.25, 0.6, r) * (1 - smooth(0.8, 0.95, r)))[..., None]
    def over(colour, amount):
        global col; col = col * (1 - amount[..., None]) + colour * amount[..., None]
    over(rgb(c["glow"]), 0.55 * np.exp(-((u / 0.55) ** 2 + ((v - 0.62) / 0.24) ** 2)))
    over(rgb(c["rim"]), 1 - smooth(c["line"] * 0.55, c["line"] * 1.5, px))
    p = c["pupil"]; pr = np.hypot((x - i["cx"]) / p["rx"], (y - i["cy"] - p["dy"]) / p["ry"]); over(rgb(p["colour"]), 1 - smooth(0.78, 1.12, pr))
    for dx, dy, rx, ry in c["lights"]: over(np.array([255., 252, 250]), 1 - smooth(0.85, 1.12, np.hypot((x - i["cx"] - dx) / rx, (y - i["cy"] - dy) / ry)))
    a = np.clip(px * q / 2 + 0.5, 0, 1); save(f"iris_{side}", shrink(col), shrink(a)[..., 0])

    # Whites and lashes: drawn as curves over the old ones, so no staircase, seam or patch is left. All points are in the lash picture's pixels.
    lb, wb, shapes = parts[f"lash_{side}"]["box"], parts[f"eye_white_{side}"]["box"], c["curves"]
    move = (lb["x"] - wb["x"], lb["y"] - wb["y"]); a = fill([shapes["white"]], wb, move); h, w = a.shape
    yy, xx = (np.arange(h)[:, None] + 0.5) / K, (np.arange(w) + 0.5) / K; lid = np.array(curve(shapes["lid"])) + move; lid = lid[lid[:, 0].argsort()]
    s = smooth(c["shadow"][0], c["shadow"][1], yy - np.interp(xx, lid[:, 0], lid[:, 1])[None])[..., None]
    save(f"eye_white_{side}", rgb(c["shade"]) * (1 - s) + rgb(c["white"]) * s, a)
    a = fill(shapes["lashes"], lb); core = blur(a, 1.1 * K); t = smooth(0.62, 1.0, core)[..., None]
    save(f"lash_{side}", rgb(c["lash"][0]) * (1 - t) + rgb(c["lash"][1]) * t, a)

    # Closed and smiling lids and the brow: the drawing itself, enlarged and crisped.
    for part in (f"eye_closed_{side}", f"eye_smile_{side}", f"brow_{side}"):
        if part not in parts: continue
        m = load(part); solid = m[..., 3] > 0; far = spread(m, 1.5); m[..., :3] = np.where((m[..., 3:] > 200), m[..., :3], far)
        big = [grow(m[..., k], K, Image.LANCZOS) for k in range(4)]; col = np.dstack([k + 0.35 * (k - blur(k, 2.0)) for k in big[:3]])
        save(part, col, np.clip(big[3] / 255, 0, 1))
