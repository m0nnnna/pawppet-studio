# For agents working in this repo

Pawppet Studio makes 2D characters and moves them live, on the computer of whoever uses it. Below, "the person" is whoever you work for. Use plain English in everything they read.

- **Running it, making characters, tracking, OBS:** [docs/studio.md](docs/studio.md)
- **Giving a character its idle and expressions:** [docs/alive.md](docs/alive.md)
- **Joints, hair, head turns, hats, outfits, sharper drawings, desks:** [docs/manuals/README.md](docs/manuals/README.md)
- **Pawppet, the app that only plays characters:** [docs/pawppet.md](docs/pawppet.md)

Rules:

- Ask the person before anything that costs money, and name the price. Making images does. Moving, posing and tracking do not.
- The Gemini key stays in `.env`. Never print, log or commit it.
- Never turn on the person's camera, microphone, keyboard or mouse listening yourself: test with a pretend face.
- Change a character on a copy first, and let the person judge a video before it goes on the real one. Keep a backup.
- A new character or outfit is not finished until `npm run studio -- finish <name>` finds nothing. What it cannot see is in [docs/manuals/finish.md](docs/manuals/finish.md).
- **Every new character gets the same head turn by itself:** the head goes round like a ball, animal ears come in layers that open and close, hair goes behind the jaw, and the face has the speech settings.
  For an older one, or after cutting hair or adding ears to an outfit: `npm run studio -- head <name> --layers`, free. Do not set these by hand: [docs/manuals/head-turns.md](docs/manuals/head-turns.md).
- `models/` and `out/` are ignored by git on purpose. Do not commit anybody's characters.
- Write a failing test first. `npm run typecheck` and `npm test` must pass. On a busy computer: `npx vitest run --maxWorkers=2 --testTimeout=60000`.
- `src/model/`, `src/live/` and some of `web/` also go into Pawppet. `viewer/check.ts` has the list.
