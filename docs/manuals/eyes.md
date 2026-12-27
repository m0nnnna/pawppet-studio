# Eyes

## Lids that really shut

Free. Without this, the whole eye is squashed as it shuts: the iris turns into a flat oval, and then the eye jumps to its shut drawing. With `rig.lids` the upper lid comes down over an iris that stays round.

1. Copy the character, then run this once:

   ```bash
   python3 -B -I tools/lids.py out/try/models/pip
   ```

   It measures the lids from the drawings and changes only `model.json`.
2. It says how far its lines are off. More than about 1 pixel means that it took something else for the lid, such as a crease.
3. Look at half shut, nearly shut and shut, then the same with the head turned, tilted and smiling. How it shuts is in `LIDS` in `src/model/deform.ts`.

Do it again, on the character from before, after any change to the eye drawings.

## Pupils that slip under the lids

`rig.glance` in `model.json` limits how far the eyes travel: `[sideways, up and down]`, 1 is the usual way. Heavy lids need about `[0.7, 0.5]`. Some of the pupil should show in every direction.

## Eyes that are soft or cut off

A part's picture may be larger than its place on the canvas, so an eye can be drawn four times as large without changing anything else.

- [paint-eyes.py](../../tools/paint-eyes.py) (free) paints clean whites, irises and lashes from curves you write down. The settings are explained at its top. They are quick to get wrong, so lay the result over the original.
- In the character's own style: put both eyes on a flat green sheet, with **empty** whites and whole irises, and have it redrawn with [redraw.ts](../../tools/redraw.ts) (**about $0.07**).
  Say that the layout, sizes and angles stay exactly the same, and give the whole face as `--like`. Then do the shut eyes, with the first result as `--like`, so that the lashes match.

Soft or patchy eyebrows: [paint-brows.py](../../tools/paint-brows.py) (free) repaints each as one stroke along its own curve. Give it the character's own two colours at the end.
