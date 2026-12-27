# Running the studio

The studio runs on your own computer. Only making a character uses the internet: that sends your pictures to Google.

## Start

1. `npm install`
2. `npm run setup` downloads Google's face, body and hand tracking files (18 MB). Only the webcam needs them.
3. `npm run demo` draws Pip, a simple character to try everything with. It is free and needs no key.
4. To make characters, copy `.env.example` to `.env` and put your own Gemini key after `GEMINI_API_KEY=`. It has to be
   a pay-as-you-go key. The studio says whether it found the key, but never shows it.
5. `npm start`, then open <http://127.0.0.1:4310>. Another port: `npm run studio -- start --port 4400`.

## Make a character

Press **New character**. The page leads through five steps:

1. **Your reference sheet.** Up to 6 pictures of the same character, as PNG, JPEG or WebP. Front, side and detail views
   help. Give it a name, then let Google read the sheet, or fill in the list yourself for free.
2. **Check what was found.** Correct the looks, the items, and whether there are animal ears, a tail or wings. Say what shows in an
   open mouth, such as fangs, because the drawing has it closed.
3. **The flat drawing.** Compare it with your sheet, zoomed in. Look for missing items and for details that switched
   sides, because everything after this copies the drawing. Draw it again or ask for a change until it is right. Nothing
   more is paid for until you press **Use this one**.
4. **Make the VTuber.** One press makes the parts, expressions, head turns and the rig. You can close the page meanwhile.
5. **Done.** Open it in the studio. It has its own address for OBS.

**What it costs.** Google charges your key. Reading a sheet costs under $0.05, a flat drawing about $0.05, and making the
VTuber about $1.70, or $1.90 with a tail or wings. These are estimates; Google's bill counts. Every paid button shows its
price. Each character stops at $5 until you raise its limit.

**When something stops.** The page says why, and **Try again** or **Go on** makes only what is still missing. If the studio was
closed while working, it waits for you and spends nothing by itself.

**Later changes.** In the studio, **Versions** makes the expressions, head turns or parts again and keeps the version before
it. Undo and redo switch between them. The money stays spent.

Only one studio can run on this folder at a time. A second one says where the first one is.

Pictures that were still on their way when the studio closed count as spent, because Google may charge for them.

### From a finished picture, looking at a screen

A finished picture with a see-through background can be used as it is, also one of someone sitting at a computer:

1. Add the picture and fill in **Standing in front**, for example "the computer monitor", and the side it is on. The eyes then rest on that
   screen, and it stays still while the character moves.
2. Press **Use picture 1 as it is**, and accept it.
3. **Only the parts first** makes and charges only the parts, so you can look at them before you pay for the rest. If they look wrong, they
   cannot be made again at that point: finish the character first, or start a new one.

Where the picture cuts the character off, put that edge against the edge of your stream. The arms of such a character cannot be made
separate parts yet.

## Let an agent work on characters

Claude Code and other agents can do the same steps while you watch the page. In the studio, under **Agents**:

- **They may spend, in total** starts at $0. Until you raise it, agents can look around and start a character, but not
  pay for anything.
- **I accept drawings myself** starts on. Turn it off to let an agent choose the flat drawing too.

To connect Claude Code, keep the studio running and run this once:

```bash
claude mcp add --transport http pawppet-studio http://127.0.0.1:4310/mcp
```

For other agents, copy the settings under **How to connect one**. They start a small program that passes everything on
to the running studio.

The spending limit prevents mistakes, but it is not a lock. An agent that may run commands on your computer could use
your key or the studio's pages without asking the tools.

## Follow your face

**Webcam.** Press **Webcam** and allow the camera. The pictures never leave the page. Keep the
studio open while you stream, or close it and use the small page at `/tracker` instead. In Chrome and Chromium other
windows may cover it. Firefox stops the webcam in hidden tabs, so keep the page visible there.

**iPhone.** Open iFacialMocap on the phone, on the same WiFi as the computer. Press **iPhone**, type the IP address
the app shows, and press **Connect**. No page has to stay open after that, only the studio itself. If nothing arrives:

- Let UDP port 49983 through the computer's firewall. With `ufw`: `sudo ufw allow from <phone's address> to any port 49983 proto udp`
- Close other programs that receive iFacialMocap, such as VTube Studio.
- Check that the WiFi is not a guest network, since those often keep devices apart.

**Your body.** Tick **Follow my body with the webcam**, and the character leans, tilts and turns with your shoulders. It works
together with the webcam or the iPhone for your face, and needs a browser that can use the graphics card.

- Keep both shoulders in view. When one is hidden, the body goes back to its place and only sways a little, as it does without this.
- The choice is remembered, but opening the page never turns the webcam on. It starts when you press **Webcam** or **iPhone**.
- With the iPhone, a page has to stay open for the body: the studio, or the small page at `/tracker`.
- How strongly the body follows is set in one place, `FOLLOW` in `src/model/body.ts`.

**Set neutral** makes your current position count as facing forward, for your face and your body. Press it again after moving the camera, and after
restarting the studio or changing the tracking source. The body finds a neutral by itself after one steady second.

## Typing along

For a character with hands on a keyboard. Its fingers go up when you really hit a key, in any window, also in a game. The left half
of your keyboard moves one hand and the right half the other. The space bar counts as the left half, because in a game the right hand is on the mouse.
No other tracking has to be on.

The page asks once whether you want it. After that it is the switch **Type along when I type**, under **Typing**. It is off every time the studio starts.
While it is on, two lights there show each key arriving. They are the quickest way to see whether your keyboard is heard.

**The first time, Linux shows its own password window.** The studio never sees the password. This adds one file,
`/etc/udev/rules.d/70-typing-along.rules`, which lets whoever sits at the computer read its keyboards. It keeps working after a restart, and when the keyboard
is unplugged or switched to another computer and back. If no window opens, the page shows a command for a terminal that does the same.

**What that means:** every program you run can then read your keys, not only the studio, as was normal on older Linux desktops. To take it back, run this
and restart the computer:

```bash
sudo rm /etc/udev/rules.d/70-typing-along.rules
```

**What it knows:** the part that listens (`src/live/keyboard.ts`) forgets the key at once and passes on only "left" or "right". Nothing is saved
or leaves the computer.

It works on Linux only, in the studio and in Pawppet. On Windows neither shows the switch.

### The mouse

For a character with a mouse next to its keyboard. When you move or click yours, its hand goes over to the mouse and follows, while the other hand can go on
typing. A key on the right half of your keyboard brings the hand back. It has its own switch, **Move the mouse when I move mine**, and its own question,
password and lights. Everything above holds for it too, with these differences:

- It notices only how far the mouse moved and its two main buttons, never where the pointer is or what you click. So it also works in games that hide the pointer.
- The file is `/etc/udev/rules.d/70-mouse-along.rules`. Remove it in the same way.
- A laptop's touchpad does not count.

## Props

Under **Props**, click a hat or anything else the character has to put it on or take it off. It shows in OBS straight away and is remembered.
Several can be on at once, but only one hat.

**Your own pictures:** press **Add a picture** and pick a PNG or WebP with a see-through background. It's free. Drag it into place on the character,
use the mouse wheel or the sliders for its size and turn, and choose whether it moves with the head, the body or nothing. **Move or resize** gets you back there.
A picture is always in front of the character, and a hat of your own does not tuck in the hair or ears.

Hold Shift and press a prop's number to switch it from the keyboard while the studio page is in front.

## Outfits

Under **Outfits**, click one to change clothes, or **Usual** to go back. The section is there only for a character that has other clothes drawn. It shows in OBS
straight away and is remembered. Hats, expressions, arm poses, typing and the mouse keep working. Chat can change them too, for a minute.

A new outfit starts from a picture of the character wearing it, in the same pose. How that is done and what it costs: [outfits.md](manuals/outfits.md).

## Moves, sleep, sound and chat

- **Moves:** W makes the character wag. V makes it take a hit of its vape, for a character that has one.
- **Be right back:** the character falls asleep until you wake it. With tracking on it also wakes by itself, two seconds after you are back.
- **Sound:** a loud noise perks the ears, and music makes the head nod. It uses your microphone, so it does not hear music in headphones.
  It is off at every start, and the sound stays in the page. If your voice startles the character, turn the sensitivity down.
- **Twitch chat:** type your channel's name, and viewers can type words like `!wag` or the name of a hat. A hat stays for a minute and an expression for
  8 seconds. It needs no account and only reads. Twitch does not document reading without an account, so it could stop working one day.
  Channel point rewards are not built: they need you to log in to Twitch.

**Keys that work inside a game.** Give your computer's keyboard settings or your stream deck one of these commands. The studio has to be running.

```bash
npm run studio -- do prop beanie
```

```bash
npm run studio -- do outfit summer
```

`do outfit summer off` puts the usual clothes back on.

```bash
npm run studio -- do expression happy --for 8
```

`do wag`, `do vape` and `do sleep` work the same way, and `do pose head` rests an arm in one of its poses.

**Can the webcam see a hit?** <http://127.0.0.1:4310/vape-test> measures it with your own webcam. It keeps numbers only. Until that works well, the
vape only moves with the key, the button or the command.

## Size

The slider under **Size** makes the character larger or smaller without changing the window. The mouse wheel does the same around the mouse, and
dragging moves the character. **Fit the window** puts it back. Every character keeps its own size, in this browser. OBS does not follow it: see below.

## OBS

Start the studio before OBS. If OBS was first, refresh the source once.

Add a **Browser** source with the player address from the studio page, such as `http://127.0.0.1:4310/player/pip`.
Set its width and height to your canvas, such as 1920 by 1080. The background is transparent.

The character stands on the lower edge and fills the height. Change that in the address:
`?scale=1.5` makes it bigger, and `x` and `y` move it in pixels, as in `?scale=1.5&x=300&y=200`.

## Arms and hands

For a character with arms (**Add arms**, then **Add hand shapes**, both under **Versions**). Tick **Follow my body with the webcam** and
**Arms and hands too**. The arms follow yours as in a mirror. The hands show five shapes: relaxed, open, fist, pointing and peace.

- Hands low in the picture count as resting, so the arms hang while you type.
- If the fingers are lost in a fast wave, the arm goes on and the hand keeps its last shape.
- A hand in front of your face holds the expression for up to a second.

**Arm poses** are for a character that has them drawn, such as a hand at its temple ([how](manuals/desk.md#an-arm-that-rests-in-a-pose)). The button or its key lifts the arm until you press it again.
With **Arms and hands too** ticked, a pose at the head also goes up once your hand has been at your temple or on your head for half a second. It goes back when you type or lower your hand.
A hand at your mouth or eyes does not count, nor does waving further away.
