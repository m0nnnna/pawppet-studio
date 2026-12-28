# Pawppet Studio

An open source studio for 2D VTubers. Make a character from a picture, and bring it to life with your webcam or iPhone. It runs on your own computer and shows in OBS.

![Pip, the free character that comes with the studio](docs/pip.png)

- **Make a character** from a reference sheet. Google's image model draws it and takes it apart into layers, and the studio turns those into a character that moves.
- **Move it live:** face, body, arms and hands with a webcam, or your face with an iPhone and iFacialMocap.
- **It is never still:** it breathes, blinks and looks around, its hair swings, its chest turns after its head, and it acts out expressions. Switch them on with number keys, or let your own face bring them out.
- **Hats, outfits, typing along, Twitch chat commands**, and a check that says what is not good enough yet.
- **Pawppet**, the small app that goes with it: it only plays finished characters, for people you give one to.

It does not use Live2D and cannot open or make Live2D files.

## Try it for free

You need [Node](https://nodejs.org) 22 or newer. It was made on Ubuntu; the studio itself has not been tried on Windows or a Mac yet.

```bash
npm install
npm run demo
npm run setup
npm start
```

Then open <http://127.0.0.1:4310>. `demo` draws Pip, a simple character, without any key. `setup` downloads Google's tracking files (18 MB), which only the webcam needs.

## Make your own character

This costs money, on your own Google key: **about $1.70 to $1.90 for a whole character.** The studio shows the price on every paid button, and each character stops at $5 until you raise that.
Nothing else in the studio costs anything.

1. Copy `.env.example` to `.env` and put your own pay-as-you-go Gemini key in it.
2. Press **New character** and follow the five steps. They are explained in [docs/studio.md](docs/studio.md).
3. Run `npm run studio -- finish <name>`. It lists what can still be better, and the guide for each thing.

Only use pictures you have the right to use. To practise the steps without paying, run `npm run rehearse`: plain shapes stand in for Google's drawings.

## What leaves your computer

- **Making a character** sends your pictures and words to Google.
- **Tracking stays here.** Webcam pictures never leave the page. The studio answers only to your own computer.
- **Twitch chat** is read only when you type in a channel.

## Guides

| Guide | What is in it |
|---|---|
| [Running the studio](docs/studio.md) | making characters, tracking, OBS, hats, outfits, chat |
| [Make a character feel alive](docs/alive.md) | idle movement, dangling things, expressions |
| [Manuals](docs/manuals/README.md) | joints, hair, head turns, sharper drawings, desks and more |
| [Pawppet](docs/pawppet.md) | the app for people you give a character to |
| [Typed commands](docs/commands.md) | making a character without the page |

The manuals are written so that a coding agent such as Claude Code can follow them too. [AGENTS.md](AGENTS.md) has the rules for that.

## Working on it

```bash
npm run typecheck
npm test
```

The free tools in `tools/` that change pictures need Python 3 with `numpy` and `Pillow`. The code is in `src/` (`maker` draws, `studio` builds, `model` moves, `live` tracks), `web/` has the pages, and `viewer/` is Pawppet.

## Licence

The code, and Pip, are under the [MIT licence](LICENSE). A character you make is not covered by it: that is yours to decide about, within Google's terms for its image model.
