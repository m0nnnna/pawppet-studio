# Head turns that move the whole head

A face that slides around under hair that stands still looks wrong. New characters get four drawn turns in the studio. This makes them better, for free.

```bash
npm run studio -- head pip
```

says how level the turns are, and how much anything stretches, folds or drags the neck.

- `--round` turns the whole head as one solid thing, in every direction, from the front drawing alone. Every point has a depth and goes where turning a round head takes it: the far ear, eye and cheek get
  narrower, the chin swings along, the back of the hair goes the other way, and the neck stays still. Looking up, the head tips back instead of going up. Use this one first.
- `--deep` does the same as `--round`, tips the head further up and down, and lets chest and chin move along: see [round.md](round.md).
- `--level` keeps the drawn turns, takes the lean out of them, and lets the head go equally far to both sides.
- `--lower 28` sets the head 28 pixels lower, for a neck that is too long. `--lower 50,8` also goes 8 to the right, along a slanted neck.

The depths are `LAYERS` and `TIPS` in `src/studio/heads.ts`, and the angles `TURNS`.

It needs turns to begin with. A character without any, like Pip, can start with turns that go nowhere: [demo.ts](../../scripts/demo.ts) shows how.

**A face that is drawn looking aside,** as at a desk, is found by itself. When it turns back toward you, its far cheek opens up and the nose comes to the middle.

## What turning brings into view

Look at all eight directions, also with the eyes closed and the mouth open, and on a dark background: pale edges only show there.

| What you see | What to do |
|---|---|
| Scraps of hair on the skin or round the neck | wipe them out of the face or neck picture |
| A hole behind the face | the back hair was only drawn round it. Paint it whole, or have it redrawn, about $0.07 |
| A cut edge at the back hair | the same: it goes the other way, so its edges come into view |
| Skin round an open mouth covers the line of the jaw | wipe that skin out of the mouth picture |

A picture may be larger than its place on the canvas, so a new drawing only has to have the same shape. See [sharp-head.md](sharp-head.md).
