# An outfit drawn sharp

Cut the outfit into [pieces](pieces.md) first, and do the [head](sharp-head.md) first, because it is the style to match. Two to four drawings, about $0.12 to $0.35.

1. Work on a copy. List the pieces in rows in a file like [pip-sheets.json](pip-sheets.json).
2. Lay them out on large green sheets (free). It smooths torn edges first, or they are copied into the new drawing:

   ```bash
   python3 -B -I tools/sheets.py models/pip docs/manuals/pip-sheets.json out/sheets
   ```

   The folder has to be there already.
3. Buy **one** sheet with [redraw.ts](../../tools/redraw.ts) (**about $0.09** at 2K), named `<sheet>-1`. Buy the others only if it is still the same outfit:

   ```bash
   npx tsx tools/redraw.ts out/sheets sweater-1 --base out/sheets/base-sweater.png --prompt words.txt --like head.png --size 2K --limit 0.20
   ```
4. Cut the sheets back into the pieces (free). The last number is the try:

   ```bash
   python3 -B -I tools/fit-sheets.py models/pip out/try/models/pip out/sheets 1
   ```
5. Run the [finish check](finish.md) on the copy.

Look at: the shoulder line where the outfit meets the neck, corners that used to be hidden, the lining when an arm swings away, all fingers, and the elbows, wrists and belt while the body sways.
A piece that faded out over its neighbour comes back solid, and cloth that was hidden can come back smaller.
