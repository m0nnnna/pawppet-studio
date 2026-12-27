# Hats and other things to wear

About $0.07 for the drawing, the rest is free. You can also draw it yourself, or use any picture with a see-through background: **Add a picture** in the studio is enough for simple things.

## 1. Look at the head

```bash
npx tsx tools/hat.ts look pip out/hats/look.png
```

The picture has a grid. Every position below is read from it. Note where the ears grow, what should stay outside the hat (a bow), and what has to go
(whole ears, a curl on top).

## 2. Make a rough, free

```bash
npx tsx tools/hat.ts bare pip out/hats/bare.png ear_img_left,ear_img_right
```

This is the whole picture on green, without the parts you name. Draw the hat on it in flat shapes, with code, at the right place, size and angle. For a small head, cut out the area around
it and enlarge it.

- **The hat faces the way the face does.** So do words on it: centre them on the front seam and bend them around the hat.
- Leave ears off this drawing. They become pieces of their own.
- A photo of a real hat helps: it shows the material, the rough shows the place.

## 3. Have it drawn, about $0.07

Use [redraw.ts](../../tools/redraw.ts), with the rough as `--base`, and the photo and the character without the hat as `--like`. Say in the prompt what each one is for.
Ask for one flat, even green background, also inside loops.

## 4. Cut it out

You need see-through PNGs **as large as the character's whole picture**, with the piece where it belongs:

- the hat, whole, also behind the ear tips, or a hole shows when they twitch
- each ear tip, if there are ears. They sit where the real ears grow and lean the same way.

## 5. Try it on a copy

Write `out/hats/beanie.json`. The pictures are looked for next to it.

```json
{
  "model": "pip",
  "id": "beanie",
  "label": "Beanie",
  "picture": "beanie.png",
  "ears": { "img_left": "tip-left.png", "img_right": "tip-right.png" },
  "hides": ["ear_img_left", "ear_img_right"],
  "hat": { "edge": [[300, 250], [390, 236], [500, 232], [610, 236], [700, 250]], "inside": [500, 190] }
}
```

- `hides`: parts that are gone while it is on.
- `edge`: the lower edge of the hat, from left to right. Hair above it is pulled in toward `inside`, a point inside the hat.
- Leave out `hat` for glasses or a scarf. `"follows": "body"` makes it move with the body, `"scene"` keeps it still.

```bash
npx tsx tools/hat.ts try out/hats/beanie.json
```

Look at `out/hats/beanie/positions.png`: at rest, left, right, up, down, two corners, and one with the ears down.

| What you see | What to do |
|---|---|
| Wisps float beside the hat | Bits of ear were painted into the hair, outside the ends of `edge`. Make `edge` longer on that side. |
| A bow is squashed | Let `edge` pass above it. |
| Hair pokes through the hat | Lower `edge` there, but keep it behind the hat's rim. |
| Words or ears face the viewer | Turn them the way the face points. |
| It says the hat goes above the picture | Normal for a tall hat. Check it in the studio, which leaves some room. |

## 6. Put it on

When you like it:

```bash
npx tsx tools/hat.ts put out/hats/beanie.json
```

It makes a backup first and says where. Restart the studio, and switch it off and on under **Props**.
