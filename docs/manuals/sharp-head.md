# A whole head drawn sharp

A face that is only a few hundred pixels wide goes blurry close up. Google can redraw every layer large in the character's own style. The parts keep their places, so nothing about how it moves has to change.
Four drawings cost about $0.21 to $0.35. Do the [eyes](eyes.md) first.

1. Work on a copy. Look at every head layer enlarged.
2. **Lay the layers out on green** with [sheets.py](../../tools/sheets.py) (free). It takes a list of parts in rows, like [pip-sheets.json](pip-sheets.json).
3. **Buy the front hair alone first**, with [redraw.ts](../../tools/redraw.ts) (**about $0.09** at 2K), and the whole head as `--like`. If it no longer looks like the character, stop there.
4. **Then the rest,** one after another: the back hair, the ears and neck, and the lower face with every mouth. Give each the new front hair as `--like`.
5. **Cut them back** with [fit-sheets.py](../../tools/fit-sheets.py) (free). It takes the green away and saves each part at three times its place.

Ask for this in every prompt: the same layout, sizes, angles and outlines as in the first picture, one flat even green behind it, and nothing added.

What goes wrong:

- An outfit can have its own neck, and turned versions of it. They all need the new drawing.
- Edges must take the colour just inside them, or a thin green line shows where ears lie over hair. `fit-sheets.py` does this.
- Blotches and jagged lines in the picture you send are copied into the drawing. Clean them first.

Look at: all corners, tilts, ears down, every mouth, shut and smiling eyes, in **every outfit**.
