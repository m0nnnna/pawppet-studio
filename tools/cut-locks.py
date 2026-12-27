"""Free. Cuts sharp hair (pictures larger than their place) into locks, along its drawn lines, on a copy.
python3 -B -I tools/cut-locks.py <character folder, changed in place> <locks.json> <map.png> [--map]      --map only draws the coloured map
Lines in locks.json go from root to tip, back to front, at twice the size of the part's box."""
import heapq, json, os, sys
import numpy as np
from PIL import Image, ImageFilter

folder, plan, sheet = sys.argv[1:4]
plan = json.load(open(plan)); model = json.load(open(f"{folder}/model.json"))
UNDER = 22  # how far a lock goes on beneath the ones in front of it, in canvas pixels
COLOURS = [(255, 80, 80), (80, 160, 255), (90, 220, 90), (255, 210, 60), (200, 90, 255), (60, 220, 220), (255, 140, 40), (255, 120, 200), (170, 170, 170), (120, 255, 180), (150, 110, 60), (255, 255, 255)]


def grow(mask, steps):
    """Wider by this many pixels, in turns of 4 and 8 neighbours so that it stays round. Negative makes it smaller."""
    if steps < 0: return ~grow(~mask, -steps)
    for n in range(steps):
        m = mask.copy(); m[1:] |= mask[:-1]; m[:-1] |= mask[1:]; m[:, 1:] |= mask[:, :-1]; m[:, :-1] |= mask[:, 1:]
        if n % 2: m[1:, 1:] |= mask[:-1, :-1]; m[:-1, :-1] |= mask[1:, 1:]; m[1:, :-1] |= mask[:-1, 1:]; m[:-1, 1:] |= mask[1:, :-1]
        mask = m
    return mask


def owners(rgba, lines):
    """Every pixel joins the lock it reaches while crossing the least dark ink."""
    h, w = rgba.shape[:2]; lum = rgba[..., :3].astype(float).mean(2); near = np.zeros_like(lum)
    for dy, dx in ((3, 0), (-3, 0), (0, 3), (0, -3)): near = np.maximum(near, np.roll(lum, (dy, dx), (0, 1)))
    a = rgba[..., 3]; cost = np.where(a > 100, 1 + np.maximum(0, near - lum) * 0.6, np.where(a > 0, 10, 60)).ravel().tolist()
    best, who, heap = [1e9] * (w * h), [0] * (w * h), []
    for k, line in enumerate(lines):
        for (ax, ay), (bx, by) in zip(line, line[1:]):
            for q in np.linspace(0, 1, 300):
                i = min(h - 1, int(ay + (by - ay) * q)) * w + min(w - 1, int(ax + (bx - ax) * q))
                if best[i] > 0: best[i], who[i] = 0, k; heapq.heappush(heap, (0, i))
    while heap:
        c, i = heapq.heappop(heap)
        if c > best[i]: continue
        x = i % w
        for j in ((i - 1) if x else -1, (i + 1) if x < w - 1 else -1, i - w, i + w if i + w < w * h else -1):
            if j >= 0 and (n := c + cost[j]) < best[j]: best[j], who[j] = n, who[i]; heapq.heappush(heap, (n, j))
    return np.array(who).reshape(h, w)


def biggest(mask):
    """Only the largest connected piece."""
    left, best = mask.copy(), np.zeros_like(mask)
    while left.sum() > best.sum():
        y, x = np.argwhere(left)[len(np.argwhere(left)) // 2]; part = np.zeros_like(mask); part[y, x] = True; size = 0
        while part.sum() != size:
            size = part.sum(); part = spread(part, mask)
        best = part if part.sum() > best.sum() else best; left &= ~part
    return best


def spread(part, mask):
    """One sweep in each direction, along everything that is connected."""
    for turn in range(4):
        p, m = np.rot90(part, turn), np.rot90(mask, turn); q = p.copy()
        for r in range(1, len(q)): q[r] |= q[r - 1] & m[r]
        part = np.rot90(q, -turn)
    return part


def big(mask, size):
    """A small mask at the size of the picture, with a soft edge."""
    return np.asarray(Image.fromarray((mask * 255).astype(np.uint8)).resize(size, Image.BICUBIC).filter(ImageFilter.GaussianBlur(size[0] / mask.shape[1] * 0.6)), float) / 255


def fill(rgb, hole):
    """Colours from around a hole, flowing in from its edges."""
    known = ~hole; out = np.where(known[..., None], rgb, 0).astype(float)
    while not known.all():
        s, n = np.zeros_like(out), np.zeros(known.shape)
        for d in ((1, 0), (-1, 0), (0, 1), (0, -1)): k = np.roll(known, d, (0, 1)); s += np.roll(out, d, (0, 1)) * k[..., None]; n += k
        new = ~known & (n > 0); out[new] = s[new] / n[new][:, None]; known = known | new
    return out


maps, made_all = [], {}
whole = {n: (next(p["box"] for p in model["parts"] if p["id"] == n), Image.open(f"{folder}/" + next(p["file"] for p in model["parts"] if p["id"] == n)).convert("RGBA")) for n in plan}
for name, todo in plan.items():
    at = next(i for i, p in enumerate(model["parts"]) if p["id"] == name); part = model["parts"][at]; box = part["box"]
    pic = Image.open(f"{folder}/{part['file']}").convert("RGBA"); full = np.asarray(pic, float); small = np.asarray(pic.resize((box["w"] * 2, box["h"] * 2), Image.LANCZOS))
    locks = todo["locks"]; who = owners(small, [l["line"] for l in locks]); on = small[..., 3] > 100

    # A scrap cut off from its own lock goes to the one beside it.
    label = np.full(on.shape, -1)
    for k in range(len(locks)): label[biggest((who == k) & on)] = k
    for _ in range(400):
        todo_ = on & (label < 0)
        if not todo_.any(): break
        for d in ((1, 0), (-1, 0), (0, 1), (0, -1)): n = np.roll(label, d, (0, 1)); label = np.where(todo_ & (label < 0) & (n >= 0), n, label)
    who = np.where(label >= 0, label, who)

    # Things worn in the hair stay whole: a bow becomes a piece of its own, a clip stays on one lock.
    things = {}
    for t in todo.get("things", []):
        x0, y0, x1, y1 = t["area"]; c = small[..., :3].astype(int); inside = np.zeros(on.shape, bool); inside[y0:y1, x0:x1] = True
        like = (c.min(2) > 165) if t["like"] == "white" else ((c[..., 2] > 130) & (c[..., 2] > c[..., 0] + 45))
        m = grow(grow(like & inside & on, 6), -6); things[t["name"]] = (t, grow(m, 5) & grow(inside, 5) & on)
        if not t.get("on"):  # crumbs of its outline belong to it too
            t_, m = things[t["name"]]; faint = small[..., 3] > 8; things[t["name"]] = (t_, m | (faint & ~m & ~biggest(faint & ~m) & grow(inside, 40)))
        if t.get("on"): who[things[t["name"]][1]] = next(k for k, l in enumerate(locks) if l["name"] == t["on"])
    tint = np.array([COLOURS[k % len(COLOURS)] for k in range(len(locks))])[who]
    m = np.where(on[..., None], small[..., :3] * 0.5 + tint * 0.5, 30)
    for t, mask in things.values(): m[mask] = small[..., :3][mask]
    maps.append(Image.fromarray(m.astype(np.uint8))); print(name, {l["name"]: int(((who == k) & on).sum()) for k, l in enumerate(locks)})
    if "--map" in sys.argv: continue

    size, k4 = pic.size, pic.width // box["w"]; mesh = part["mesh"]; xs = sorted(set(mesh["vertices"][::2])); ys = sorted(set(mesh["vertices"][1::2])); cols = len(xs)
    def piece(id_, alpha, lock, rgb=full[..., :3]):
        """Its box keeps to the hair's own grid, so every point keeps the head turn it had."""
        a = full[..., 3] * alpha; yy, xx = np.nonzero(a > 2); g = xs[1] - xs[0]; v = ys[1] - ys[0]
        c0, c1 = int(xx.min() / k4 // g), int(-(-(xx.max() + 1) / k4 // g)); r0, r1 = int(yy.min() / k4 // v), int(-(-(yy.max() + 1) / k4 // v))
        c1, r1 = min(max(c1, c0 + 2), cols - 1), min(max(r1, r0 + 2), len(ys) - 1)  # the grid's steps are rounded, so the last one can come out one too far
        c0, r0 = min(c0, c1 - 2), min(r0, r1 - 2); keep = [r * cols + c for r in range(r0, r1 + 1) for c in range(c0, c1 + 1)]; n = c1 - c0 + 1
        out = np.dstack([rgb, a])[int(r0 * v * k4):int(r1 * v * k4), int(c0 * g * k4):int(c1 * g * k4)]
        Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8)).save(f"{folder}/parts/{id_}.png")
        tri = [t for r in range(r1 - r0) for c in range(c1 - c0) for q in [r * n + c] for t in (q, q + 1, q + n, q + 1, q + n + 1, q + n)]
        new = {**part, "id": id_, "file": f"parts/{id_}.png", "box": {"x": xs[c0], "y": ys[r0], "w": xs[c1] - xs[c0], "h": ys[r1] - ys[r0]}, "lock": lock,
               "mesh": {"vertices": [z for i in keep for z in mesh["vertices"][i * 2:i * 2 + 2]], "uvs": [z for r in range(r1 - r0 + 1) for c in range(n) for z in (c / (c1 - c0), r / (r1 - r0))], "triangles": tri}}
        if "turned" in part: new["turned"] = {s: {"offsets": [z for i in keep for z in t["offsets"][i * 2:i * 2 + 2]]} for s, t in part["turned"].items()}
        return new

    made, bare = [], full[..., :3]
    for t, mask in things.values():  # what is behind a bow or a clip is hair
        wide = big(grow(mask, 2), size) > 0.02; x0, y0, x1, y1 = [z * k4 // 2 for z in t["area"]]; pad = 10 * k4
        cut = (slice(max(0, y0 - pad), y1 + pad), slice(max(0, x0 - pad), x1 + pad)); bare = bare.copy(); known = full[..., 3] >= 200
        if todo.get("under") and not t.get("on"):  # another drawing shows the hair there
            other = np.asarray(whole[todo["under"]][1].resize(size, Image.LANCZOS), float); use = wide & (other[..., 3] > 200); bare[use] = other[..., :3][use]; wide = wide & ~use
        bare[cut] = fill(bare[cut], (wide | ~known)[cut] & ~(other[..., 3] > 200)[cut] if todo.get("under") and not t.get("on") else (wide | ~known)[cut])
    still = {"root": [box["x"], box["y"]], "tip": [box["x"], box["y"] + box["h"]], "spring": 0, "give": 0}
    if todo.get("behind"):  # a still, darker copy deep inside, so that a gap between two locks shows hair and not the face
        seam = np.zeros_like(on)  # where two locks meet it reaches nearly to the edge: a gap there then looks like a drawn line
        for d in ((1, 0), (0, 1)): seam |= (np.roll(who, d, (0, 1)) != who) & on & np.roll(on, d, (0, 1))
        deep = grow(on, -todo["behind"]) | (grow(seam, 11) & grow(on, -3))
        made.append(piece(f"{todo['prefix']}under", big(deep, size), still, bare * 0.62))
    own = {t["on"]: mask for t, mask in things.values() if t.get("on")}; loose = [m for t, m in things.values() if not t.get("on")]
    for k, l in enumerate(locks):
        reach = who == k
        deep = grow(on, -15)  # only deep inside, or the ends of a neighbour would show double
        for n in range(UNDER): reach = grow(reach, 2) & (((who > k) & (deep | (n < 1))) | reach)
        rgb = bare
        if l["name"] in own: g = big(own[l["name"]], size)[..., None]; rgb = full[..., :3] * g + bare * (1 - g)
        a = big(reach, size)
        # Behind a bow the hair's own edge is not drawn, so the lock ends a little inside it.
        if loose and todo.get("under"):
            thick = np.asarray(whole[todo["under"]][1].resize((box["w"] * 2, box["h"] * 2)))[..., 3] > 100; loose_in = grow(thick, -4)
            for m in loose: a = a * (1 - big(grow(m, 3) & ~loose_in & ~grow(on & ~m, 3), size))
        else:
          for m in loose: a = a * (1 - big(m & ~grow(on & ~m, 8) & ~grow(on, -14), size))
        o = [box["x"], box["y"]]; pt = lambda q: [round(o[0] + q[0] / 2, 1), round(o[1] + q[1] / 2, 1)]
        made.append(piece(todo["prefix"] + l["name"], a, {"root": pt(l.get("root", l["line"][0])), "tip": pt(l.get("tip", l["line"][-1])), "spring": l["spring"], **({"give": l["give"]} if "give" in l else {})}, rgb))
    for t, mask in things.values():
        if not t.get("on"): made.append(piece(todo["prefix"] + t["name"], big(mask, size), still, full[..., :3]))
    model["parts"][at:at + 1] = made; made_all[name] = [p["id"] for p in made]; os.remove(f"{folder}/{part['file']}")

o = Image.new("RGB", (sum(m.width for m in maps), max(m.height for m in maps)), (30, 30, 30)); x = 0
for m in maps: o.paste(m, (x, 0)); x += m.width
o.save(sheet)
if "--map" not in sys.argv:
    bow = [plan[n]["prefix"] + t["name"] for n in plan for t in plan[n].get("things", []) if not t.get("on")]
    for charms in [model["rig"].get("alive", {}).get("charms", [])] + [x.get("charms") or [] for x in model.get("outfits", [])]:
        for c in charms:
            if set(c["parts"]) & set(plan): c["parts"] = [p for p in c["parts"] if p not in plan] + bow
    json.dump(model, open(f"{folder}/model.json", "w"), ensure_ascii=False, separators=(",", ":")); print({k: len(v) for k, v in made_all.items()})
