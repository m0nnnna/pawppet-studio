# Manuals

For you, and for any agent that does the work. Pick an effect, open its manual, do one character at a time. Pip, the free character (`npm run demo`), is the example in most of them.

| Effect | Manual | What it costs | How far it is a tool |
|---|---|---|---|
| **Is it good enough yet? Every new character and outfit has to pass this** | [finish.md](finish.md) | free | a command: `finish <name>` |
| Idle, small dangling things, expression buttons | [alive.md](../alive.md) | free | a command |
| **Real joints: arms, hands and clothes in pieces** | [pieces.md](pieces.md) | free to $0.08 | a command, with a recipe for each outfit |
| Hair that swings in locks | [hair-locks.md](hair-locks.md) | free | a tool, with your lines |
| **Head turns that go round, with animal ears that open and close. Every new character gets this by itself** | [head-turns.md](head-turns.md) | free | a command |
| Lids that really shut, sharper eyes | [eyes.md](eyes.md) | free to $0.10 | a tool |
| The chest turns after the head, deeper looks up and down, a chin that moves with the mouth | [round.md](round.md) | free | a command |
| Acted expressions, hair shadow, eye shine, bolder faces, smooth mouths | [lively.md](lively.md) | free | tools |
| Hats and other things to wear | [hats.md](hats.md) | $0.07 a hat | a tool |
| Other clothes | [outfits.md](outfits.md) | free to $0.50 | steps to follow |
| A head or clothes drawn sharp | [sharp-head.md](sharp-head.md), [sharp-clothes.md](sharp-clothes.md) | $0.10 to $0.30 | tools, and steps to follow |
| A desk, typing hands, a mouse, resting arm poses | [desk.md](desk.md) | $0.06 to $0.30 | settings, and steps to follow |
| A showcase video | [showcase.md](showcase.md) | free | a tool |

**Which first?** Idle and expressions: free, and they change the most. Then joints and head turns. Hair locks come after the head turns, because they take those over.

## Rules for every effect

1. **Know the price before each drawing.** They cost about $0.07 to $0.09 each. Allow for a second try. [redraw.ts](../../tools/redraw.ts) has one picture drawn and never passes the limit you give it.
2. **Make a free rough first.** Google keeps shapes where the rough has them. Without one it moves things.
3. **Work on a copy.** The tools change the folder you name. Copy it first, and keep a backup when it goes on:

   ```bash
   mkdir -p out/try/models && cp -r models/pip out/try/models/pip
   ```

   Studio commands look in `models/` of the folder you are in. To look at the copy, run them from `out/try` with `npx --prefix ../.. tsx ../../src/studio/cli.ts finish pip`.
4. **Look at the hard positions:** all four turns, two corners with a tilt, ears down. `npm run studio -- pose pip --sheet --out poses.png` draws them. Then watch it move, because twitches do not show in pictures.
5. **Run the [finish check](finish.md)**, and judge a video yourself.
6. **Keep the computer usable.** Filming draws thousands of large pictures. Run two at most, and on Linux give them a limit:

   ```bash
   systemd-run --user --scope -q -p MemoryMax=3G -p MemorySwapMax=0 -p CPUQuota=200% nice npx tsx tools/film.ts <storyboard> <out.mp4>
   ```

The Python tools need `numpy` and `Pillow`.
