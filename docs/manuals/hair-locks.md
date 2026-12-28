# Hair that swings in locks

Free. The hair is cut along its drawn lines, and each lock gets its own spring. Do the head turns first.

Try it on a copy of Pip, with the lines in [pip-locks.json](pip-locks.json):

```bash
mkdir -p out/try/models && cp -r models/pip out/try/models/pip
```

```bash
python3 -B -I tools/cut-locks.py out/try/models/pip docs/manuals/pip-locks.json out/try/map.png
```

`map.png` colours each lock. Then let each lock find its own depth in a turn:

```bash
cd out/try && npx tsx ../../src/studio/cli.ts head pip --layers && cd ../..
```

Copy the folder back over `models/pip`, and `finish` finds nothing left to do.

## For your own character

1. **Draw a line along each lock**, from root to tip, in a file like Pip's. Positions are at **twice** the size of the hair's own `box` in `model.json`, from its top left corner. Six to nine for the front hair and three to five for the back are enough.
2. **Look at the map first:** add `--map` at the end, and nothing is changed. Every pixel joins the lock it reaches while crossing the least dark ink, so cuts follow the drawn lines.
3. **Cut it on a copy.** Each lock goes on a little under the ones in front, so small gaps stay closed, and `behind` puts a still, darker copy of the hair behind them.
4. **Check at rest:** the picture should be the same as before. Then look at a head shake: a hole inside the hair is a gap.

| In the file | What it does |
|---|---|
| `spring` | which spring moves it, 0 to 6. Give neighbours different ones, or they swing as one piece. A bang and the long lock beside it do share one, or the forehead shows between them |
| `give` | how freely it swings. 1 is normal, 0 stays still. Less for a lock beside the face |
| `things` | something worn in the hair that has to stay whole. See the top of `cut-locks.py` |

## Hair that stops dead in a quick turn

Set `rig.swing.soft` to `true` in `model.json`. Hair that swings far then slows down and comes back, instead of standing still at its limit for a moment. Calm movement stays the same.
Wide swings get a little smaller, so `rig.swing.hair` can go up to make up for it, to about 1.3. Look at the forehead in a head shake: too much opens gaps above the eyes.
