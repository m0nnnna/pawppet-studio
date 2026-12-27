# Making a character with typed commands

The studio does this on a page now: see [studio.md](studio.md). These commands still work, and are useful for looking
closely at a run. Turn a finished run into a model with `npm run studio -- import <run> --name <name> --ears front`.
Leave out `--ears front` if the ears belong behind the hair.

A command-line test: one character goes from a description to separate parts,
with hidden areas painted in and eye and mouth states, plus a report page for
judging them.

## Setup

Needs Node 22 or newer.

```bash
npm install
```

To use the Gemini API, copy `.env.example` to `.env` and put a pay-as-you-go
key in it. Then make one test image (about $0.03) to prove the key works:

```bash
npx tsx src/maker/provider/gemini.ts --smoke
```

It should print the image size and a percentage of transparent pixels well
above 0.

## Run it

```bash
npm run spike -- all --prompt "a cat girl with long silver hair and a red hoodie" --accessories "bell collar"
```

Each run gets its own folder in `out/`. The command asks before every paid
step, shows you `sheet.png` before splitting it, and ends with the path of
`report.html`. Open that in a browser.

Steps can also run one at a time: `sheet`, `split`, `smalls` (accessories),
`fill` (hidden areas), `states`, `angles` (the head turned to each side and looking up and down, which the rig follows; each pair needs both), `report`. All but `sheet` need `--run <id>`,
the folder name in `out/`. `npm run spike -- --help` lists every option.

- A run that stopped continues with `all --run <id>`. Finished calls are reused,
  and the run remembers its size, provider, prompt and accessories.
- `--force` redoes a step. Old results go only once their replacement arrives,
  along with later results built from them; the cost question says how many.
  Every image that was paid for stays in the run's `raw/` folder.
- `--behind tail` splits a tail, wings or similar off the body as its own part.
- `--ref picture.png` draws from a picture, with or without `--prompt`.

A full run is about 36 images plus one per accessory: **about $1.90 at 1K or
$2.55 at 2K, thinking included.** That is 1 sheet, 20 layers from four splits, up to 4 fills,
9 states and 4 turned heads. Start with 1K: a 2K sheet is taller than 2048 px, and Google may refuse
the masked edits (fills, states and turned heads) at that size.

## Without an API key: Antigravity or another agent

```bash
npm run spike -- all --prompt "..." --provider agent
```

Each image request becomes a folder in `jobs/pending/`. Open this project in
Antigravity (desktop or CLI) and tell it:

> Watch jobs/pending/. For each folder, read job.json and follow its
> instructions exactly. Keep going until I tell you to stop.

The spike waits up to 30 minutes per job (`--agent-timeout` changes that). If
it gives up, the job stays there; run the same step again with `--run <id>` to
pick up the answer. Images come out of the agent's own quota.

**Known limits (Antigravity CLI 1.6.1, December 2026).** Its `generate_image`
tool takes only a prompt, a name, input image paths and an aspect ratio. It has
no setting for masks, transparency, image size or several layers per call, so
splits, fills and states are not expected to work through it. Image quota is
separate from the percentage `agy usage` shows: a call failed with 429 and a
reset 7 days away while `agy usage` showed over 70% left. In print mode
(`agy -p`) it also cannot run terminal commands without an allow rule.

## What to look at in the report

- Do the parts have the right names, and rebuild the character when stacked?
  Slide "Original drawing over the parts" to compare.
- Do gaps show with "Wiggle" on?
- Do the painted-in areas match the style? Hide `front_hair` and look at the
  forehead.
- Are the locks of front hair, and the irises and lashes, cleanly separate?
- Do eye and mouth states sit on the face without a visible patch edge?
- Under "Problems found": layers in the wrong size, missing layers, and
  changes outside the masks.
- Accessory match scores under 0.8 are probably misplaced. Check plain,
  one-colour items by eye even when they score well.
