/** `all` is how loud everything is and `bass` only the low sounds, both from 0 to 1. */
export type Loudness = { all: number; bass: number };
export type Heard = { what: "loud"; seconds?: undefined } | { what: "beat"; seconds: number };

/** A noise has to be this loud, and this many times as loud as the room was. */
const LOUD = 0.35, TIMES = 3.5, AGAIN = 6;
/** Beats this far apart are music, when this many in a row are equally long. */
const FAST = 0.3, SLOW = 1.05, ROW = 5, UNEVEN = 0.12;

/** Hears a sudden noise and a steady beat in how loud it is. It never gets the sound itself. */
export function createHearing(): { step(now: Loudness, seconds: number): Heard | null } {
  let room = 0, low = 0, before = 0, time = 0, quiet = 0, last = -Infinity, gaps: number[] = [];
  return {
    step({ all, bass }, seconds) {
      time += seconds;
      quiet -= seconds;
      const loud = time > 1 && quiet <= 0 && all > LOUD && all > TIMES * room;
      room += (all - room) * (1 - Math.exp(-seconds / 3));
      const hit = bass > 1.6 * low + 0.04 && bass > before && time - last > 0.24;
      low += (bass - low) * (1 - Math.exp(-seconds / 0.6));
      before = bass;
      if (time - last > 2 * SLOW) gaps = [];
      let beat = 0;
      if (hit) {
        if (last > -Infinity) gaps = [...gaps, time - last].slice(-ROW);
        last = time;
        const middle = [...gaps].sort((a, b) => a - b)[ROW >> 1];
        if (gaps.length === ROW && middle >= FAST && middle <= SLOW && gaps.every((g) => Math.abs(g - middle) < UNEVEN * middle)) beat = middle;
      }
      if (loud) { quiet = AGAIN; return { what: "loud" }; }
      return beat ? { what: "beat", seconds: beat } : null;
    },
  };
}
