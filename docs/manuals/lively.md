# Livelier: acting, a shadow under the hair, and a shine in the eyes

Free, with the drawings a character already has. Each of the three is only for a character that has it, so all others stay as they are.
The idea came from looking at [Kanadeus](https://github.com/Linaqruf/kanadeus). None of its code is in here.

| What | Where it is in `model.json` | Numbers to change |
|---|---|---|
| **Acting.** For an expression the eyes go first, then the face and ears, the head, and the body last. The head dips before it comes up, goes a little too far and settles. For a sad or cross one it is the other way round. In a glance aside the eyes lead too | `"acts": true` in `rig.alive` | `TURNS`, `BODY` and `WIND` in `src/model/moods.ts`, `LEAD` in `src/model/life.ts` |
| **Shadow.** The hair throws a shadow on the face, which swings along with it | a part with the role `shade`, with `of` (which hair) and `by` (how far it falls, sideways and down) | the colour and strength at the top of the script |
| **Shine.** The white spots are cut out of the iris. They follow the eye only part of the way, as a reflection does | parts with the role `shine`, right after each iris | `SHINE` in `src/model/deform.ts` |

1. Copy the character, then run this once. It switches on all three:

   ```bash
   python3 -B -I tools/shade-shine.py out/try/models/pip
   ```

   It says so when it finds no clear white shine, or when the character has other face or eye pictures for a turned head: it cannot do those yet.
2. A character with heavy lids hides a shine that is painted high. The script moves it down by a fifth of the iris. Another share can go after the folder. With 0 it stays exactly where it was painted.
   Three things depend on the character. A larger drawing needs a longer `by`. A coloured nose goes after `face_shade` in the list of parts, or the shadow cuts it in half.
   Thick black lashes show a red patch under the usual shadow, so they need a darker, weaker one. Pale eyes need `white`, or their own light grey is taken for shine and leaves dark patches.
   Both go after the share: `shade-shine.py <folder> 0.14 '{"white": 244, "dark": [110, 0, 30], "strength": 0.2, "by": [2, 8]}'`.
3. Look at all directions of the eyes (the shine has to stay on the iris), the head turned and tilted, and the eyes shut. Then watch every expression coming on.

## Bolder faces

Also free. [bold-faces.py](../../tools/bold-faces.py) paints what an expression needs to be told apart at a glance, in the character's own proportions, and puts it on as parts whose names start with `bold_`:

| `has` | What it is |
|---|---|
| `glow`, `blush` | pink cheeks, and strong ones with little lines |
| `dark`, `gloom` | a shade over the upper face, for cross and for gloomy |
| `dull` | eyes without colour or shine |
| `squeezed` | `> <` eyes. The expression needs `"lids": [0, 0]` |
| `sweat`, `anger`, `hearts`, `heart`, `sparkles`, `alert`, `sleep` | small symbols that pop up; `heart` is a single one, `alert` an exclamation mark, `sleep` three z's |

`"brows": 0.6` also shows the eyebrows through the hair, at that strength. Hair that hides the brows hides most of an expression.

Settings of its own, next to the expressions:

| Setting | What it is for |
|---|---|
| `"mirror": true` | puts the symbols on the other side: away from a hairpin, or from hair of their own colour |
| `"cheeks": 34` | how far under the eyes the blush lies (25 if left out). Large eyes need more, or the blush colours the iris |
| `"fine": 2` | pictures with less detail, for a character on a large canvas |

A character can have twelve expressions, and the first ten have a number key.

1. Copy the character. Write its settings like Pip's in [pip-faces.json](pip-faces.json): expressions as in [alive.md](../alive.md), each with what it `has`.
2. Run `python3 -B -I tools/bold-faces.py out/try/models/pip docs/manuals/pip-faces.json`. You can run it again: it takes away its own parts first. It replaces the expressions in `model.json`.
3. Look at every face with the head turned and tilted, half shut and shut, and going from one face to the next. Without [mouth sizes](#mouths-that-open-smoothly) a `jaw` under 0.2 can show a broken line for a mouth. Symbols must not cover a bow or a hat.

In `model.json`, `"pops": true` makes a part of an expression pop up. An `eye_state` part with a `look` is how that expression shuts its eyes.

## Mouths that open smoothly

Also free. Without this a mouth opens as a thin line that breaks up, a smile loses its curve when the teeth come out, and a small round mouth jumps to a large one.
With `rig.mouthSizes` the open mouth fades in from the closed line, teeth start along the curve of the smile, and a taller mouth takes over at the size of the smaller one.

In this order, on a copy. The numbers are the middle of the closed and of the open mouth, in pixels of the whole picture; for Pip both are 500:

```bash
python3 -B -I tools/even-frown.py out/try/models/pip 500 500
```

```bash
python3 -B -I tools/laugh.py out/try/models/pip 500
```

```bash
python3 -B -I tools/sizes.py out/try/models/pip
```

The first makes a frown pull down both corners, the second lets it laugh, and the third measures the mouths. Run `sizes.py` again after a mouth is redrawn.
Stray dark dots at the edges of the mouth drawings: [specks.py](../../tools/specks.py) wipes them. Run it before `sizes.py`. It refuses, and changes nothing more, when something larger than a speck lies there.

### Mouths that talk smoothly

Only for a character with `rig.mouthSizes` for all six open mouths and the smile. `"speaks": true` in `rig` switches it on.

- **Shape:** the width glides from teeth to plain to round (`mouthShares` and `mouthSize` in `src/model/deform.ts`).
- **Movement:** [speech.ts](../../src/model/speech.ts) lets the mouth open quickly, shut a little slower and take a moment to change its shape. While someone talks, a nearly shut mouth stays a little open and a frown mostly goes.
- **A wide closed mouth,** with lips or fangs: run `sizes.py` with `--closed`, so the opening mouth starts as wide as the closed one.
- **Frown:** `rig.frown`, from 0 to 1, sets how deep it bends. With it the frown also leans along a tilted face and shows while talking. It needs `even-frown.py` first.

To judge it, talk with tracking on. A pretend face that only opens and shuts misses the jump from wide to round.
