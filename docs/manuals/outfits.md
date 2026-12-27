# Other clothes

The head, hair, tail and hands stay the character's own; only the clothes change.

| What you have | New drawings | Cost |
|---|---|---|
| A picture of it in the outfit, **in the same pose** | none | free |
| Only an idea, for a character that stands facing you | one or two sheets of cloth | $0.07 to $0.18 |
| A character at a desk, with arms of its own | the body, and each arm drawing it has | about $0.50 |

## What an outfit is

An entry under `outfits` in the character's `model.json`. It names only what differs from the usual clothes:

```json
{
  "id": "summer",
  "label": "Summer dress",
  "parts": { "torso": { "file": "parts/torso_summer.png", "box": { "x": 226, "y": 690, "w": 548, "h": 610 }, "mesh": {} } },
  "hides": [],
  "charms": []
}
```

- `parts`: the same part in other clothes, with its own picture, place and mesh (`gridMesh` in `src/model/mesh.ts` makes one). A part that turns with the head, such as the neck, needs its `turned` pictures too.
- `cuts`: a part that comes in pieces in this outfit. You do not write this yourself: [pieces.md](pieces.md) makes and checks it.
- `hides`: parts this outfit has no use for.
- `charms`: what dangles in this outfit, instead of the usual ones. Repeat those that stay.

`src/model/outfits.ts` checks and applies it. `outfit` in `model.json` is what it wears now; leave it out for the usual clothes.

## From a picture in the same pose, free

1. Use the original file. A copy pasted in a chat often loses its see-through background.
2. Find the size and place at which it lies on the character. Compare the chin, the collar and the hands.
3. Clear the background, also between the arms, the body and the tail. Peel off the pale rim that is left outside the drawn line.
4. The neck belongs to the head and moves with it. Copy the outfit's bit of chest into every picture of the neck, or a line shows there.

## Clothes alone, for a character that stands

1. **Sketch the pieces for free** on flat green, at their real place and size: skirt, top, one sleeve, one cuff. Draw one arm and mirror it. Google keeps the outlines of the sketch, so soft curves and frills have to be in it.
2. **Have the sheet drawn** with [redraw.ts](../../tools/redraw.ts) (**about $0.07 to $0.09**). If the cloth looks stamped, send the result back once and ask only for better cloth: the places stay the same.
3. **A second colour** is the finished sheet with "the same in black". It keeps every place.
4. **Cut it out and put it on.** A cuff or a sleeve hides each join.
5. **A headband** is a [prop](hats.md), not a piece of the outfit. Its ends have to be behind the ears.

## What to look at

| What you see | What to do |
|---|---|
| Something of the usual clothes sticks out | Add that part to `hides`, or give it a picture in this outfit |
| A pendant or a bell does not swing, or a piece of cloth does | Set `charms` for this outfit |
| A line at the neck | Copy the new chest into every picture of the neck |

Then switch it a few times in the studio. The character should go on moving while it changes, and [finish](finish.md) should find nothing.
