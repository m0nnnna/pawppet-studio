# A showcase video

Free. A short film of one character with zooms, speech bubbles, planned expressions and outfit changes. It has no sound. It needs `ffmpeg`.

1. **Copy a storyboard**, [pip-showcase.json](pip-showcase.json), and change it for the character. Every time is in seconds.
   - `looks`: which expression is on from when. `null` is none.
   - `says`: from, to and the words. The mouth moves with them. `\n` starts a new line; about 14 letters on a line fit best.
   - `camera`: when, how close, and which place in the character's picture is in the middle. Between two lines it glides.
   - `outfits`: from when, which outfit (`null` is the usual one), and with or without its props.
   - `shakes`: from and to, a head shake. `startles` and `wags`: moments when the ears jump or the tail wags.
   - `facts`: the labels at the end. Only write what this character really has.
2. **Look at stills first**, one for every line:

   ```bash
   npx tsx tools/film.ts docs/manuals/pip-showcase.json out/stills.png
   ```

   Look for words that run off the edge, a cut-off head and a clipped hand. Add times such as `5.7,9.2` at the end to see those moments.
3. **Film it** with a name that ends in `.mp4`. With `1/2` and `2/2` at the end, two halves can run at the same time, and `ffmpeg` joins them. Never run more than two.
