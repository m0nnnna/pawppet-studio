# Head turns that move the whole head

## The turn that every character gets, free

A new character has it as soon as it is made, so nobody has to ask for it. For one from before that:

```bash
npm run studio -- head pip --layers
```

Try it on a copy first. Doing it again changes nothing. It needs no new drawings, and the old ones stay in the folder. It gives a character:

| What | How |
|---|---|
| A head that goes round like a ball | every part has a depth: nose and mouth move most, then eyes, fringe and side hair. The back hair hardly moves, and a smaller copy of it goes the other way. The neck stays still |
| Animal ears that open and close | each ear is cut in stiff layers: the fur behind, the skin inside, the tuft and a flap that swings 8 degrees open on the near side and 13 degrees shut on the far side. Nothing fades or shrinks |
| Hair behind the jaw | below the cheek, on the side that turns away |
| The face settings | `rig.round` and `rig.faceMotion` on, an open mouth of at most a third of half the head's width, a stiff nose, and a soft shade on the cheek that turns away. Mouths with `rig.mouthSizes` keep their own sizes |

All amounts are at the top of `src/studio/depth.ts`. They are shares of the head's size, so they fit any character. Ears count as animal ears when they lie in front of the hair
(`--ears front`, or "animal ears" in the studio). Human ears stay whole and go along with the head.

**Do it again after** cutting the hair in locks, or giving an outfit ears of its own. The new pieces then get the same turn.

**Deeper looks up and down** go on top of it: `head pip --deep`, see [round.md](round.md).

**A hair clip painted on a lock** gets covered by the next lock in a turn. Lift it off first, with a box around it in positions of the picture:
`head <name> --layers --clip hair_left_long:325,172,53,56`.

**Then look** at 30 and -30, close up. The step cannot repair what was drawn badly, and a real turn shows what lay hidden, such as scraps of hair that were painted on an ear.

The four turned heads that the studio still has drawn are not used by it. To follow those drawings instead, give `importRun` in `src/studio/import.ts` the option `drawnTurns`.

## The older ways

A face that slides around under hair that stands still looks wrong. These make drawn turns better, for a character without the layers. A head with layers refuses `--level` and `--round`, because they would take it apart.

```bash
npm run studio -- head pip
```

says how level the turns are, and how much anything stretches, folds or drags the neck.

- `--round` turns the whole head as one solid thing, in every direction, from the front drawing alone. Every point has a depth and goes where turning a round head takes it: the far ear, eye and cheek get
  narrower, the chin swings along, the back of the hair goes the other way, and the neck stays still. Looking up, the head tips back instead of going up.
- `--deep` does the same as `--round` for a head without layers, tips the head further up and down, and lets chest and chin move along: see [round.md](round.md).
- `--level` keeps the drawn turns, takes the lean out of them, and lets the head go equally far to both sides.
- `--lower 28` sets the head 28 pixels lower, for a neck that is too long. `--lower 50,8` also goes 8 to the right, along a slanted neck.

The depths are `LAYERS` and `TIPS` in `src/studio/heads.ts`, and the angles `TURNS`.

They need turns to begin with. A character without any can have `--layers`, which needs none.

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
