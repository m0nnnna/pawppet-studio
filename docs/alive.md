# Make a character feel alive

For whoever does this next, person or agent. It gives a character an idle that never stops, small things that dangle, and
its own expressions. It uses the drawings that are already there, so **it costs nothing**. Pip has it: see [demo.json](../scripts/demo.json), or run
`npm run studio -- alive pip`.

## What comes by itself

Once a character has a settings file, even an empty `{}`, it gets all of this (`src/model/life.ts`):

- eyes that read a screen, or wander when there is none, and a head that drifts
- a curling tail, if it has a `behind_body` part and a `behindPivot`
- shoulders that shift while it types, only for someone at a screen without arms of their own
- now and then a glance, tilt, double blink, sigh, smile, perked ears, nodding off or a stretch

A followed face takes over head, eyes and mouth. Characters without the settings move as they always did.

To let a character laugh, with raised corners when it smiles with an open mouth, run [laugh.py](../tools/laugh.py) once with the middle of its open mouth. Free.
For a face drawn from the side, whose frown pulls down only one corner, run [even-frown.py](../tools/even-frown.py) once.

## Steps

1. **Look at it whole:** `npm run studio -- pose <model> --out look.png`. Positions in this picture are the positions below.
2. **Find what should dangle:** a pendant, a zip pull, a bow, an earring. For each, note where it hangs, where it ends, and how
   far to each side it reaches.
3. **Find what it is drawn on:** `npm run studio -- alive <model> --at 704,622`. The same pendant is often drawn on several
   layers. List every layer that shows it, or a second one stays behind when it swings. Look at the files in
   `models/<model>/parts/` when in doubt.
4. **Choose expressions that fit this character.** Do not copy the seven standard ones without asking: those are what a character
   gets that brings none. Up to nine, for keys 1 to 9.
5. **Write the settings file and switch it on:** `npm run studio -- alive <model> settings.json`. Run it again after every change.
   It replaces all earlier settings, so keep everything in the file.
6. **Judge it:** `npm run studio -- pose <model> --expressions --out faces.png` draws every expression, the charms at their furthest
   and raised shoulders. Then watch it move in the studio for at least a minute.
7. **Keep a copy** of `models/<model>` somewhere safe. Git ignores that folder on purpose, so that nobody publishes a character by accident.

Making a step of the character again keeps these settings.

## The settings file

```json
{
  "charms": [
    { "parts": ["torso", "neck", "chest"], "from": [704, 606], "to": [707, 674], "width": 38 }
  ],
  "expressions": [
    { "id": "bored", "label": "Bored", "add": { "ParamAngleZ": 8, "ParamBrowLY": -0.4 }, "lids": [0.5, 0.5] },
    { "id": "gasp", "label": "Gasp", "add": { "ParamBrowLY": 1, "ParamBrowRY": 1 }, "lids": [1.4, 1.4], "jaw": 0.4 }
  ]
}
```

- `from` is where it hangs, `to` its end, and `width` how far to each side of that line the picture moves. Take a little more than
  the thing itself, because the outer part fades out.
- `add` goes on top of whatever the face does. All names and limits are in `src/model/params.ts`. L and R are the character's own.
- `lids` multiplies how far the eyes are open, the character's own left first, so blinking goes on. Do not put eye opening in `add`.
- `jaw` opens the mouth as far as it is not open yet, so talking goes on.
- `feels` says which look of your own face brings the expression out by itself, for one whose name does not say it. For Gasp above: `"feels": "surprise"`. It is `smile`, `laugh`, `delight` (a long laugh),
  `surprise`, `anger`, `sadness`, `smirk`, `pout`, `doubt` (one raised brow) or `sleepy`, and `none` for never. See [studio.md](studio.md) for the switch.
- `"typing": false`, next to `charms`, keeps its hands still until you really type (see Typing along in [studio.md](studio.md)). Left out,
  it types by itself.
- `"stands": true` is for a character that is seen standing, not at a desk. It rests its weight on one leg for a few seconds and then goes over to the
  other, breathes deeper, closes its eyes slowly now and then, and lets arms of its own hang loosely. Its tail gives way at the side of the picture.
  The numbers are in `LEAN` in `src/model/standing.ts`.
- `"acts": true` acts expressions out: the eyes first, then the head, and the body last. See [lively.md](manuals/lively.md).
- `"pace": { "tilt": 1, "tempo": 1, "dwell": 1 }` is how it idles: how far the head tilts, how quickly it sways, and how long the eyes rest. 1 is usual, and each goes from 0.25 to 3.
- For stronger or weaker movement, the numbers are in `PLAY` in `src/model/life.ts`. They are shared by all characters.

An expression can have drawings of its own, such as tears or a blush: a part with `"look": "crying"` shows only with the expression that has
that `id`, and fades in with it. A character can have up to twelve expressions. The first ten have a number key, 0 being the tenth.

## More than this

Hats, head turns, hair in locks, a desk with typing hands and more each have their own manual:
[manuals/README.md](manuals/README.md).

## Learned the hard way

- **No quick shoulder movement.** Taps in time with typing looked like a twitch. A test guards this.
- **Ears folded beyond about -0.5** can show an ear outline that was painted into the hair behind.
- **An expression hides the bigger moments** (sigh, stretch, nodding off), or they would fight over the same face.
- **A charm must stay small.** Large pieces, such as a sleeve, smear what is drawn around them.
- **Watch it, do not only look at pictures.** The twitch was invisible in every still.
