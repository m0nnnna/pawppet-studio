"""Expressions that can be told apart at a glance: a blush, a dark or gloomy shade, dull eyes, > < eyes, small symbols, and eyebrows that show through the hair.
All of it is painted here, so it is free. No picture of the character changes: new ones are put next to them.
Run it on a copy first: python3 -B -I tools/bold-faces.py <folder of the character> <settings.json>
The settings are its expressions, as in docs/alive.md, each with what it `has`. Run it again after a change: it first takes away what it put there before."""
import copy, json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
D, S = sys.argv[1], json.load(open(sys.argv[2])); K, FINE = S.get("fine", 4), 3  # pixels for each canvas pixel, and how much finer it is painted
model = json.load(open(f"{D}/model.json")); parts = model["parts"] = [p for p in model["parts"] if not p["id"].startswith("bold_")]
byid = {p["id"]: p for p in parts}; first = lambda role, side=None, state=None: next(p for p in parts if p["role"] == role and p.get("side") == side and (state is None or p.get("state") == state) and not p.get("look"))
SIDES = ("img_left", "img_right"); face = first("face"); head = model["rig"]["head"]; U = head["rx"] / 106; CX = head["cx"]
INK = (52, 12, 30)
shut = {s: first("eye_state", s, "closed")["box"] for s in SIDES}; eye = {s: (b["x"] + b["w"] / 2, b["y"] + b["h"] * 0.44) for s, b in shut.items()}
EX, EY = (sum(p[i] for p in eye.values()) / 2 for i in (0, 1)); TILT = (eye["img_right"][1] - eye["img_left"][1]) / (eye["img_right"][0] - eye["img_left"][0])  # a head that is drawn tilted
level = lambda x: EY + TILT * (x - EX)

class Paper:
    """A see-through sheet that is painted on in canvas pixels."""
    def __init__(self, box): self.box = box; self.k = K * FINE; self.im = Image.new("RGBA", (round(box["w"] * self.k), round(box["h"] * self.k)))
    def at(self, pts): return [((x - self.box["x"]) * self.k, (y - self.box["y"]) * self.k) for x, y in pts]
    def layer(self, paint, colour, alpha=1.0, soft=0.0):
        mask = Image.new("L", self.im.size); paint(ImageDraw.Draw(mask))
        if soft: mask = mask.filter(ImageFilter.GaussianBlur(soft * self.k))
        self.add(np.array(mask) / 255 * alpha, colour)
    def add(self, alpha, colour):
        top = np.zeros((*alpha.shape, 4), "uint8"); top[..., :3] = colour; top[..., 3] = (alpha * 255).round(); self.im = Image.alpha_composite(self.im, Image.fromarray(top))
    def shape(self, pts, colour, **k): self.layer(lambda d: d.polygon(self.at(pts), fill=255), colour, **k)
    def stroke(self, pts, width, colour, **k):
        """A line through these points. `width` gives its thickness from its start, 0, to its end, 1."""
        at = self.at(pts); n = len(at)
        def paint(d):
            for i, (x, y) in enumerate(at):
                r = max(0.15, width(i / (n - 1)) / 2) * self.k; d.ellipse([x - r, y - r, x + r, y + r], fill=255)
        self.layer(paint, colour, **k)
    def save(self, name):
        small = self.im.resize((self.im.width // FINE, self.im.height // FINE), Image.LANCZOS); small.save(f"{D}/parts/{name}.png")

def curve(*p, n=160):
    """Points along a curve that starts at the first and ends at the last."""
    out = []
    for i in range(n + 1):
        q, t = [np.array(v, float) for v in p], i / n
        while len(q) > 1: q = [a + (b - a) * t for a, b in zip(q, q[1:])]
        out.append(tuple(q[0]))
    return out
def grid(b, step=8):
    nx, ny = max(1, math.ceil(b["w"] / step)), max(1, math.ceil(b["h"] / step)); uv = [(i / nx, j / ny) for j in range(ny + 1) for i in range(nx + 1)]; t = []
    for j in range(ny):
        for i in range(nx): a = j * (nx + 1) + i; t += [a, a + 1, a + nx + 1, a + 1, a + nx + 2, a + nx + 1]
    return {"vertices": [v for u, w in uv for v in (b["x"] + u * b["w"], b["y"] + w * b["h"])], "uvs": [v for q in uv for v in q], "triangles": t}

skin = Image.open(f"{D}/{face['file']}").convert("RGBA").resize((face["box"]["w"] * K * FINE, face["box"]["h"] * K * FINE)).getchannel("A")
def on_skin(paper): a = np.array(paper.im); a[..., 3] = (a[..., 3].astype(float) * np.array(skin) / 255).round(); paper.im = Image.fromarray(a); return paper

def cheeks(strong):
    p = Paper(face["box"])
    for s in SIDES:
        x, out = eye[s][0], (-1 if s == "img_left" else 1); x -= out * 2 * U; y = level(x) + S.get("cheeks", 25) * U
        for r, h, a in ((30, 15, .34), (20, 10, .3)) if strong else ((24, 11, .22),): p.layer(lambda d: d.ellipse([*p.at([(x - r * U, y - h * U)])[0], *p.at([(x + r * U, y + h * U)])[0]], fill=255), (244, 62, 88), alpha=a * 1.5, soft=5 * U)
        if strong:
            for i in range(4): at = x + (i - 1.5) * 7.5 * U; p.stroke(curve((at + 2.6 * U, y - 5.5 * U), (at - 2.6 * U, y + 5 * U)), lambda t: 1.5 * U * math.sin(math.pi * (0.1 + 0.8 * t)), (196, 28, 62), alpha=.8)
    if strong: p.layer(lambda d: d.ellipse([*p.at([(EX - 34 * U, EY + (S.get("cheeks", 25) - 8) * U)])[0], *p.at([(EX + 34 * U, EY + (S.get("cheeks", 25) + 6) * U)])[0]], fill=255), (244, 62, 88), alpha=.3, soft=6 * U)
    return on_skin(p)
def shade(colour, alpha, until, fade, lines=False):
    p = Paper(face["box"]); h, w = p.im.height, p.im.width; y = (face["box"]["y"] + (np.arange(h, dtype="float32") + .5) / p.k)[:, None] - TILT * (face["box"]["x"] + (np.arange(w, dtype="float32") + .5) / p.k - EX)[None, :]; t = np.clip((until + fade - y) / fade, 0, 1); p.add(t * t * (3 - 2 * t) * alpha, colour)
    if lines:
        for s in SIDES:
            out = -1 if s == "img_left" else 1
            for i, low in enumerate((30, 38, 33, 41, 31)): x = eye[s][0] + out * (16 - i * 8) * U; p.stroke(curve((x, level(x) - 40 * U), (x, level(x) + low * U)), lambda t: 1.5 * U * min(1, 5 * (1 - t) + .15), tuple(c // 2 for c in colour), alpha=.55)
    return on_skin(p)
def box(cx, cy, w, h): return {"x": round(cx - w / 2), "y": round(cy - h / 2), "w": round(w), "h": round(h)}
def outlined(p, pts, fill, line=1.6):
    p.stroke([*pts, pts[0], pts[1]], lambda t: 2 * line * U, INK); p.shape(pts, fill)
def heart(cx, cy, r, tilt):
    b = box(cx, cy, 2.7 * r, 2.7 * r); p = Paper(b); pts = []
    for i in range(240):
        t = i / 240 * 2 * math.pi; x, y = 16 * math.sin(t) ** 3 / 16 * r, -(13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)) / 16 * r; pts.append((cx + x * math.cos(tilt) - y * math.sin(tilt), cy + x * math.sin(tilt) + y * math.cos(tilt)))
    outlined(p, pts, (255, 78, 128)); p.stroke(curve((cx - .55 * r, cy - .1 * r), (cx - .6 * r, cy - .5 * r), (cx - .25 * r, cy - .52 * r)), lambda t: .17 * r * math.sin(math.pi * (.15 + .7 * t)), (255, 214, 226)); return b, p
def sparkle(cx, cy, r):
    b = box(cx, cy, 2.5 * r, 2.9 * r); p = Paper(b); pts = []
    for i in range(4):
        a, c = i * math.pi / 2, (i + 1) * math.pi / 2; e = lambda v: (cx + math.cos(v) * r * (.78 if abs(math.cos(v)) > .5 else 1), cy + math.sin(v) * r * (1.18 if abs(math.sin(v)) > .5 else 1)); pts += curve(e(a), (cx, cy), e(c), n=40)
    outlined(p, pts, (255, 236, 140), 1.2); p.shape([(cx + (x - cx) * .5, cy + (y - cy) * .5) for x, y in pts], (255, 255, 246)); return b, p
def drop(cx, cy, r):
    b = box(cx, cy, 2.6 * r, 3.6 * r); p = Paper(b); pts = curve((cx + .25 * r, cy - 1.5 * r), (cx - .1 * r, cy - .6 * r), (cx - 1.05 * r, cy - .1 * r), (cx - .95 * r, cy + .55 * r), n=50) + [(cx - .06 * r + .89 * r * math.cos(a), cy + .5 * r + .85 * r * math.sin(a)) for a in np.linspace(math.pi, 0, 60)] + curve((cx + .83 * r, cy + .5 * r), (cx + .85 * r, cy - .3 * r), (cx + .4 * r, cy - .7 * r), (cx + .25 * r, cy - 1.5 * r), n=50)
    outlined(p, pts, (176, 226, 255), 1.2); p.stroke(curve((cx - .5 * r, cy + .35 * r), (cx - .5 * r, cy + .95 * r), (cx, cy + 1.02 * r)), lambda t: .24 * r * math.sin(math.pi * (.15 + .7 * t)), (255, 255, 255)); return b, p
def anger(cx, cy, r):
    b = box(cx, cy, 2.7 * r, 2.7 * r); p = Paper(b); arms = []
    for i in range(4):
        a = i * math.pi / 2 + .22; turn = lambda x, y: (cx + x * math.cos(a) - y * math.sin(a), cy + x * math.sin(a) + y * math.cos(a)); arms.append(curve(turn(.24 * r, 1.0 * r), turn(.26 * r, .24 * r), turn(1.0 * r, .24 * r)))
    for grow, colour in ((2.6 * U, (255, 238, 236)), (0, (226, 24, 48))):
        for arm in arms: p.stroke(arm, lambda t: grow + .3 * r * (.35 + .65 * math.sin(math.pi * t)), colour)
    return b, p

def alert(cx, cy, r):
    """An exclamation mark."""
    b = box(cx, cy, 1.9 * r, 2.9 * r); p = Paper(b); a = .2; turn = lambda x, y: (cx + (x * math.cos(a) - y * math.sin(a)) * r, cy + (x * math.sin(a) + y * math.cos(a)) * r)
    bar = [turn(x, y) for x, y in ((-.3, -1.1), (-.12, -1.2), (.12, -1.2), (.3, -1.1), (.13, .38), (-.13, .38))]; dot = [turn(.23 * math.cos(i / 9), .85 + .23 * math.sin(i / 9)) for i in range(57)]
    for shape in (bar, dot): outlined(p, shape, (255, 222, 74))
    return b, p
def snooze(cx, cy, r):
    """A z."""
    b = box(cx, cy, 2.8 * r, 2.8 * r); p = Paper(b); pts = [(-.72, -.8), (.78, -.8), (-.72, .8), (.78, .8)]; line = [(cx + (x + .12 * y) * r, cy + (y - .14 * x) * r) for x, y in pts]
    path = sum((curve(q, w, n=60) for q, w in zip(line, line[1:])), [])
    for grow, colour in ((3.4 * U, INK), (0, (190, 214, 255))): p.stroke(path, lambda t: .34 * r + grow, colour)
    return b, p

made = {}
def picture(name, paint):
    if name not in made: made[name] = paint(); (made[name][1] if isinstance(made[name], tuple) else made[name]).save(f"bold_{name}")
    return made[name]
def put(part, after): parts.insert(1 + max(i for i, p in enumerate(parts) if after(p)), part)
def like(p, id, file, **more): q = copy.deepcopy(p); [q.pop(k, None) for k in ("state", "clipTo") if k not in ("clipTo",) or p["role"] != "iris"]; q.update(id=id, file=f"parts/{file}.png", **more); return q
def on_face(name, look, paint, under_eyes):
    picture(name, paint); part = like(face, f"bold_{name}_{look}", f"bold_{name}", role="plain", look=look)
    if under_eyes: put(part, lambda p: p is face or (p["role"] == "plain" and p.get("look") and p["file"].startswith("parts/bold_") and p["box"] == face["box"] and parts.index(p) < min(i for i, q in enumerate(parts) if q["role"] == "eye_white")))
    else: last = max(i for i, p in enumerate(parts) if p["role"] == "eye_state"); parts.insert(next(i for i, p in enumerate(parts) if i > last and (p["id"] == "whiskers" or p["role"] in ("brow", "mouth"))), part)  # the whiskers and a nose stay on top
def symbol(name, look, paint):
    b, _ = picture(name, paint); parts.append({"id": f"bold_{name}_{look}", "file": f"parts/bold_{name}.png", "role": "plain", "box": b, "depth": 0.18, "mesh": grid(b), "look": look, "pops": True})

X = lambda u: CX + (-u if S.get("mirror") else u) * U;  # the symbols go on the other side when `mirror` is on, away from a hairpin or from hair of their own colour
Y = lambda v: EY + v * U
def glow(look): on_face("glow", look, lambda: cheeks(False), False)
def blush(look): on_face("blush", look, lambda: cheeks(True), False)
def shaded(name, look, how, lines):
    on_face(name, look, lambda: shade(*how, lines), True)
    # A shut eye brings its own bit of skin, which has to lie in the same shade.
    over = shade(*how).im.resize((face["box"]["w"] * K, face["box"]["h"] * K), Image.LANCZOS)
    for s in SIDES:
        was = first("eye_state", s, "closed"); im = Image.open(f"{D}/{was['file']}").convert("RGBA").resize((was["box"]["w"] * K, was["box"]["h"] * K)); here = Image.new("RGBA", im.size)
        here.paste(over, (round((face["box"]["x"] - was["box"]["x"]) * K), round((face["box"]["y"] - was["box"]["y"]) * K))); light = np.array(im.convert("L")) / 255; dim = np.array(here); dim[..., 3] = (dim[..., 3] * light).round(); done = np.array(Image.alpha_composite(im, Image.fromarray(dim))); done[..., 3] = np.array(im)[..., 3]
        Image.fromarray(done).save(f"{D}/parts/bold_{name}_shut_{s}.png"); put(like(was, f"bold_{name}_shut_{s}_{look}", f"bold_{name}_shut_{s}", look=look), lambda q: q["role"] == "eye_state")
def dark(look): shaded("dark", look, ((86, 18, 66), .5, EY + 2 * U, 24 * U), False)
def gloom(look): shaded("gloom", look, ((74, 62, 150), .5, EY + 6 * U, 34 * U), True)
def sweat(look): symbol("sweat", look, lambda: drop(X(74), Y(-52), 11 * U))
def anger_mark(look): symbol("anger", look, lambda: anger(X(62), Y(-104), 19 * U))
def hearts(look):
    for i, (u, v, r, tilt) in enumerate(((150, -92, 17, .25), (-184, -128, 13, -.3), (168, -44, 9, .1))): symbol(f"heart{i}", look, lambda: heart(X(u), Y(v), r * U, tilt))
def sparkles(look):
    for i, (u, v, r) in enumerate(((146, -98, 17), (-184, -128, 13), (164, -62, 9))): symbol(f"sparkle{i}", look, lambda: sparkle(X(u), Y(v), r * U))
def one_heart(look): symbol("heart_big", look, lambda: heart(X(118), Y(-34), 17 * U, .25))
def alerted(look): symbol("alert", look, lambda: alert(X(128), Y(-92), 25 * U))
def asleep(look):
    for i, (u, v, r) in enumerate(((112, -58, 9), (138, -88, 13), (172, -124, 18))): symbol(f"z{i}", look, lambda: snooze(X(u), Y(v), r * U))
def dull(look):
    for s in SIDES:
        iris = first("iris", s); a = np.array(Image.open(f"{D}/{iris['file']}").convert("RGBA")).astype(float); grey = a[..., :3].mean(-1, keepdims=True); a[..., :3] = ((a[..., :3] * .45 + grey * .55) * .62 + np.array([38, 26, 62]) * .3).clip(0, 255)
        Image.fromarray(a.round().astype("uint8")).save(f"{D}/parts/bold_dull_{s}.png"); put(like(iris, f"bold_dull_{s}_{look}", f"bold_dull_{s}", look=look), lambda p: p["role"] in ("iris", "shine") and p.get("side") == s)
def squeezed(look):
    for s in SIDES:
        was = first("eye_state", s, "closed"); p = Paper(was["box"]); out = -1 if s == "img_left" else 1; x, y = eye[s]; tip = (x - out * 19 * U, y + 1 * U)
        for end, bend, w in (((x + out * 23 * U, y - 13 * U), -5, 5.6), ((x + out * 20 * U, y + 13 * U), 3.5, 4.6)): mid = ((end[0] + tip[0]) / 2, (end[1] + tip[1]) / 2 + bend * U); p.stroke(curve(end, mid, tip), lambda t: w * U * (.22 + .78 * math.sin(math.pi * (.06 + .62 * t))), INK)
        p.save(f"bold_squeezed_{s}"); put(like(was, f"bold_squeezed_{s}_{look}", f"bold_squeezed_{s}", look=look), lambda q: q["role"] == "eye_state")
CAN = {"glow": glow, "blush": blush, "dark": dark, "gloom": gloom, "sweat": sweat, "anger": anger_mark, "hearts": hearts, "sparkles": sparkles, "dull": dull, "heart": one_heart, "alert": alerted, "sleep": asleep, "squeezed": squeezed}

for f in os.listdir(f"{D}/parts"):
    if f.startswith("bold_"): os.remove(f"{D}/parts/{f}")
if S.get("brows"):  # As drawn on the hair, but fainter, so that they can be read wherever the hair is.
    for s in SIDES:
        brow = first("brow", s); a = np.array(Image.open(f"{D}/{brow['file']}").convert("RGBA")).astype(float); a[..., 3] *= S["brows"]; Image.fromarray(a.round().astype("uint8")).save(f"{D}/parts/bold_brow_{s}.png")
        put(like(brow, f"bold_brow_{s}", f"bold_brow_{s}"), lambda p: p["role"] == "front_hair" or p["id"].startswith("bold_brow"))
for e in S["expressions"]:
    for what in e.get("has", []): CAN[what](e["id"])
model["rig"].setdefault("alive", {})["expressions"] = [{k: v for k, v in e.items() if k != "has"} for e in S["expressions"]]
json.dump(model, open(f"{D}/model.json", "w"), separators=(",", ":"), ensure_ascii=False)
print(len([p for p in parts if p["id"].startswith("bold_")]), "new parts from", len([f for f in os.listdir(f"{D}/parts") if f.startswith("bold_")]), "pictures, for", len(S["expressions"]), "expressions")
