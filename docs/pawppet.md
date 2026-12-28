# Pawppet: the app that only plays characters

A separate app that only plays finished characters. It has nothing of the studio in it: no making, no prices, no Google, no agents.

## Give a character to someone

1. Once per version of the app: `npm run release`. It makes both installers in `releases/<version>/` and takes them apart again to check that
   nothing of the studio got in. If something did, it stops and makes no release. It needs `wine`, `7z` and `dpkg-deb`, and takes a few minutes.
2. In the studio, pick the character and press **Save to share**.
3. Send everything in the folder it shows, `deliveries/<name>/`: the character file, both installers and a README.

The folder is made new each time and never holds another character. The character file is an ordinary zip, without locks.

## What to know

- **Address for OBS:** `http://127.0.0.1:4311/player/<name>`, always the same. The studio uses 4310, so both can run at once.
- **A newer file of the same character** replaces the pictures and keeps the mirror and smoothing settings.
- **Windows warns** about an unknown publisher, because the app is not signed.
- **The iPhone on Windows:** the firewall asks once whether the app may use the network. It needs a yes for private networks.
- **Typing along:** on Linux, a character with hands on a keyboard can follow your own keys. It asks first and is off at every start. It knows only which
  half of the keyboard was hit, and Linux asks for a password the first time. Windows does not have it yet. The mouse has the same, with its own switch. See Typing along in [studio.md](studio.md).
- **Size:** the slider under **Size**, or the mouse wheel over the character, makes it larger or smaller in the app, and dragging moves it, as in the studio. OBS keeps its own size.
- **Moves and sleep:** W wags, V takes a hit for a character with a vape, and "Be right back" puts it to sleep, as in the studio. Sound and Twitch chat are only in the studio.
- **Expressions:** the same buttons and number keys as in the studio, for every character, on Linux and Windows. The number keys work while the app is in front. **Change by itself with my face** lets the face choose them: see [studio.md](studio.md).
- **Props and outfits:** the same as in the studio. People can switch what came with the character, and add and remove pictures of their own. A newer file of the character keeps both.
- **New movements need a new Pawppet.** After a change in `src/model/` or `web/`, make a new version before you give anyone a character that uses it.
- **Where characters are kept:** `~/.config/Pawppet/characters` on Ubuntu, `%APPDATA%\Pawppet\characters` on Windows.

## Working on it

- `npm run viewer` builds the app and opens it here.
- `npx tsx scripts/into-pawppet.ts <name>` puts a character from the studio into the Pawppet installed here. Close Pawppet first. It keeps the switches and own pictures, and copies what was there to `out/`.
- `viewer/check.ts` has the list of what the app may be built from. A new shared file has to be added there on purpose.
- What is shared with the studio is in `src/live/`, `src/model/` and the files in `web/` on that list. Its messages come from `web/words.ts`:
  the texts there are the viewer's, and `web/main.tsx` puts the studio's in their place.
- For a new version, change `version` in `viewer/app.json`.
- Before you publish installers yourself, add a page with the licences of what is inside them. This repo does not make one yet.
