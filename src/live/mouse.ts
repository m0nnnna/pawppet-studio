import { devicesIn, type Listening, watchDevices, type Where } from "./devices.ts";
import type { Heard, Moved } from "./messages.ts";
import { MOUSE } from "./permission.ts";

/** A mouse can send a thousand movements a second. This many milliseconds of them go on together, about one screen picture. */
const TOGETHER = 16;
const [KEY, MOVE] = [1, 2], [LEFT, RIGHT] = [0x110, 0x111];

/** Whatever moves both ways and has a left button. A touchpad does not: it says where the finger is. */
export const miceIn = (list: string): string[] => devicesIn(list, (has) => has("REL", 0) && has("REL", 1) && has("KEY", LEFT));

/** Passes on how far the mouse moved and its two buttons. It cannot know where the pointer is or what is clicked. */
export function watchMice(moved: (m: Moved) => void, say: (state: Heard) => void, where?: Where): Listening {
  let x = 0, y = 0, left = false, right = false, timer: ReturnType<typeof setTimeout> | null = null;
  const pass = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    moved({ x, y, left, right });
    x = y = 0;
  };
  const listening = watchDevices({
    find: miceIn, permission: MOUSE,
    heard(type, code, value) {
      if (type === MOVE && code < 2) {
        if (code) y += value; else x += value;
        timer ??= setTimeout(pass, TOGETHER);
      } else if (type === KEY && (code === LEFT || code === RIGHT)) {
        if (code === LEFT) left = value !== 0; else right = value !== 0;
        // Right away, or a short click would be over before anybody hears of it.
        pass();
      }
    },
    gone() {
      if (!left && !right) return;
      left = right = false;
      pass();
    },
  }, say, where);
  return { ...listening, close() { if (timer) clearTimeout(timer); listening.close(); } };
}

/** Only on Linux, as for the keyboard. */
export const mouseHere = process.platform === "linux" ? (moved: (m: Moved) => void, say: (state: Heard) => void) => watchMice(moved, say) : undefined;
