# Rounder: the chest turns, the head tips, the chin moves

Free, with the drawings a character already has. Pip has it. It is for any character whose head turns: see [head-turns.md](head-turns.md). Without the setting nothing changes.

```bash
npm run studio -- head pip --deep
```

It puts `"depth": { "body": 1, "head": 1, "jaw": 1 }` in `rig` and works out the looks up and down again, deeper. A head without layers also gets its turns to the sides again, as `--round` does. The command uses `models/` in the folder it runs in,
so to try it on a copy, put the copy in `out/try/models/`, go to `out/try` and run `npx tsx ../../src/studio/cli.ts head <name> --deep`.

| Setting | What it does | Numbers to change |
|---|---|---|
| `body` | The front of the chest turns after the head, a moment late, and the hips after that. The shoulders and the head stay where they are | `CHEST` in `src/model/deform.ts`, the two springs in `src/model/physics.ts` |
| `head` | Looking up, the face goes up and the crown comes down. Looking down, it is the other way round. The line of the eyes curves, and on a diagonal the chin leads | `DEEP` in `src/studio/heads.ts`, `DIAGONAL` in `src/model/deform.ts` |
| `jaw` | The chin drops as the mouth opens. Mouth and chin go sideways with yours | `JAW` in `src/model/deform.ts` |

**A bare neck or a big head** needs one more: `"chest": { "from": 730, "half": 170 }`, next to `body`. `from` is how far down the picture the chest begins, at the collar, and `half` how far it is from the middle to where a
shoulder should hold still, both in pixels of the character. Without it the chest begins at the chin and is as wide as the head says. Then a bare neck bends and narrow shoulders go along, which looks like leaning.

The other three go from 0 to 1.5. After changing `head`, run the command again: that one is worked into the drawn turns.

## Learned

- **The body should not lean when only the head turns.** That looks like tipping over. So the chest turns on the spot, and a test checks that head and shoulders stay in place.
- With **Follow my body with the webcam** the chest follows your shoulders, not your head.
- **Looking up can hardly go further than it does.** A chin that rises leaves a long bare neck, and a face that opens up between chin and eyes stretches. So the room is above the eyes, where things close.
  Going further looked good in small pictures, but the [finish check](finish.md) found the long neck and stretched hair.
- Moving the mouth sideways needs a tracker that sees it. A little crookedness does nothing, because nobody's mouth is quite straight.

Then look at all eight directions in every outfit, also on a dark background, with the eyes shut and the mouth open. Watch it move before it goes on the real character.
