# Real joints: cutting a body and its clothes in pieces

Without this the clothes, arms and hands are one drawing that stretches like rubber. Cutting is free. Only something hidden that has to be drawn costs money, about $0.07 a picture.

```bash
npm run studio -- pieces pip
```

says what is still missing, in the usual clothes and in every outfit. The studio says it too when a new character is imported.

## How

1. **Work on a copy** of the character ([how](README.md#rules-for-every-effect)).
2. **Write a recipe.** Start from [demo-pieces.json](../../scripts/demo-pieces.json), which is Pip's: long sleeves, everything cut from one drawing. Its positions are Pip's own, so another character needs its own numbers.
3. **Cut it.** `--out` draws it before, after, and with its joints bent both ways, also when it is refused:

   ```bash
   npm run studio -- pieces <name> recipe.json --out look.png
   ```

   For an outfit, add `--outfit <id>`.
4. **Fix what it names** and run it again. It saves nothing until all of this is right:
   - both arms have a shoulder, an elbow and a wrist, each between two pieces
   - each joint lies in the middle of the arm and stays closed when it bends
   - at rest it looks like the drawing, with no bit missing
   - no new hole opens when everything swings
5. **Look at the picture yourself, then at a video.** The check does not see an ugly edge, only a gap.

## The recipe

All spots are pixels of the character's canvas. Left and right are as you see them. `Recipe` in `src/studio/pieces.ts` has every field.

| Field | What to put there |
|---|---|
| `joints` | For each arm: `shoulder`, `elbow`, `wrist`, `cuff` if it has one, `round` (half the arm's width at the elbow) and the `area` of the whole sleeve or bare arm |
| `soft` | For a thick sleeve: over how many pixels the cloth folds at the elbow, about 40. Leave it out for a bare arm |
| `held` | For a bare shoulder: how many pixels down the arm still goes along with the chest, about 70. Without it the outline steps where the arm was cut |
| `pieces` | From back to front. `area` is cut out of the drawing, `rest` takes what is left, `picture` is a drawing of its own. The hand goes behind the sleeve it comes out of |
| `under` | Hidden cloth or skin below a neighbour, 20 to 30 pixels deep. Without it a gap shows when the neighbour swings. `seam: 3` also repaints the first 3 pixels beside the neighbour, against a dotted line |
| `cloth` | What swings: `from` where it hangs, `to` its hem, `far` how many pixels, `spring` 0 (heavy) to 3 (light) |
| `charms` | What dangles. Name pieces as `usual_sweater` or `summer_bow`: the outfit, then the piece |
| `redrawn` | Areas that may look different from the old drawing |

Follow the drawn seams: enlarge the drawing with a grid over it first. A cut a few pixels beside a line shows as a dotted edge.
Specks around a bare arm: [clean-arm.py](../../tools/clean-arm.py) gives it one smooth outline.

Characters at a desk have joints of their own and are not asked for this. Someone whose arms were drawn apart in the studio (**Add arms**) needs no `joints` in the recipe: only the clothes and body are cut.
