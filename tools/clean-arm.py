# Free. Gives a bare arm that was cut out of a drawing one smooth outline all around. python3 -B -I tools/clean-arm.py <in.png> <out.png>
import sys, numpy as np
from PIL import Image, ImageFilter
A = np.pad(np.asarray(Image.open(sys.argv[1]).convert("RGBA")).astype(np.float32), ((0, 0), (4, 4), (0, 0))); r, g, b, a = [A[..., i] for i in range(4)]
skin = (a > 200) & (r > 170) & (r - b > 14); im = lambda m: Image.fromarray((m * 255).astype(np.uint8))
# Away with specks, then smooth, then a line around it.
m = im(skin).filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(5)).filter(ImageFilter.MinFilter(9)).filter(ImageFilter.MaxFilter(9)); soft = np.asarray(m.filter(ImageFilter.GaussianBlur(6))).astype(np.float32) / 255
body = np.clip((soft - .42) / .16, 0, 1); wide = np.asarray(im(soft > .5).filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(.7))).astype(np.float32) / 255
rgb = A[..., :3].copy(); known = np.asarray(im(skin).filter(ImageFilter.MinFilter(5))) > 127
for _ in range(16):
    s, n = np.zeros_like(rgb), np.zeros(known.shape)
    for d, ax in ((1, 0), (-1, 0), (1, 1), (-1, 1)): k = np.roll(known, d, ax); s += np.roll(rgb, d, ax) * k[..., None]; n += k
    new = ~known & (n > 0); rgb[new] = s[new] / n[new][:, None]; known |= new
out = rgb * body[..., None] + np.array([92, 34, 48]) * (1 - body[..., None])
Image.fromarray(np.dstack([out, np.maximum(wide, body) * 255]).clip(0, 255).astype(np.uint8)[:, 4:-4]).save(sys.argv[2])
