# The finish check: is a character good enough yet?

**Every new character and every new outfit goes through this before it counts as finished.** It is free, takes a few seconds and changes nothing.

```bash
npm run studio -- finish pip
```

It lists what is not good enough yet, in everything the character can wear, and names the manual for each thing. A fresh Pip has one thing left: its hair is in one piece. [hair-locks.md](hair-locks.md) fixes that, and then Pip passes.

| It looks at | Good enough means |
|---|---|
| Sharpness | a line's edge is at most 5.5 thousandths of the head's width. A small drawing that was only enlarged does not pass |
| Eyes | the coloured part fills at least 90% of its circle, and at least a tenth of the pupil shows wherever it looks |
| Hair | at least 3 locks in front, and 3 at the back |
| Head turns | the far side of the head gets at least 12% narrower than the near side, so the head turns and the face does not only slide. Looking up, the chin hardly rises. Going round in a circle nothing stretches over 10% or folds, the neck stays still, and no turn tips over more than 2 degrees |
| The turn every character gets | the head goes round like a ball with the speech settings, and animal ears come in layers ([head-turns.md](head-turns.md)) |
| Neck | the chin sits at the collar, and no gap opens beside the neck when the head tilts, in any clothes |
| Joints | shoulder, elbow and wrist on both sides, in any clothes ([pieces.md](pieces.md)) |

The limits are at the top of `src/studio/finish.ts`. They were tuned on three characters by eye. Do not loosen one just to let a character pass.

**A neck that is too long:** `npm run studio -- head <name> --lower 10` sets the head 10 pixels lower.

**A gap at the neck:** the chest swings with the neck and leaves the clothes. Set `rig.shoulders` in `model.json` to the height in the picture where the neck ends. From there down the chest stays with the clothes.

**What it cannot see:** whether it still looks like the character, whether the movement feels right, torn or jagged edges, specks and seams inside a drawing.
A tiny picture, such as one mouth, can pass although it was enlarged. So always look at the hard positions, above all at 30 and -30, and watch a video.
