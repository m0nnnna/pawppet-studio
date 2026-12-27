import { createEvents, devicesIn, type Happened, type Listening, watchDevices, type Where } from "./devices.ts";
import type { Hand, Heard } from "./messages.ts";
import { KEYBOARD } from "./permission.ts";

/** The left half of a keyboard, in Linux's numbers: Esc, 1 to 5, Tab to T, Ctrl to G, Shift to B, Alt, F1 to F5, and Space, which in a game belongs to the hand that is not on the mouse. */
const LEFT: [number, number][] = [[1, 6], [15, 20], [29, 34], [41, 42], [44, 48], [56, 63], [86, 86]];
const RIGHT: [number, number][] = [[7, 14], [21, 28], [35, 40], [43, 43], [49, 55], [64, 83], [87, 88], [96, 98], [100, 111]];
const within = (code: number, ranges: [number, number][]) => ranges.some(([from, to]) => code >= from && code <= to);
export const handOf = (code: number): Hand | null => (within(code, LEFT) ? "left" : within(code, RIGHT) ? "right" : null);

/** Esc to S. Linux gives access only to devices with all of these: its own rule for what a keyboard is, ID_INPUT_KEYBOARD. */
const WHOLE = Array.from({ length: 31 }, (_, i) => i + 1);
/**
 * The whole keyboards. Power buttons and mice are in Linux's list too, and some keyboards come with a second device that lacks a key or
 * two, such as Ctrl. No permission ever covers that one, so waiting for it would say "blocked" forever.
 */
export const keyboardsIn = (list: string): string[] => devicesIn(list, (has) => WHOLE.every((code) => has("KEY", code)));

/** Kind 1 is a key, and 1 is going down. A key that is held sends 2. Which key it was is forgotten right here. */
const taps = (tap: (hand: Hand) => void): Happened => (type, code, value) => {
  const hand = type === 1 && value === 1 ? handOf(code) : null;
  if (hand) tap(hand);
};
/** Turns what a keyboard sends into taps. */
export const createTaps = (tap: (hand: Hand) => void) => createEvents(taps(tap));

export const watchKeyboards = (tap: (hand: Hand) => void, say: (state: Heard) => void, where?: Where): Listening => watchDevices({ find: keyboardsIn, permission: KEYBOARD, heard: taps(tap) }, say, where);

/** Only Linux lets a program notice keys like this. Elsewhere there is no switch for it. */
export const keyboardHere = process.platform === "linux" ? (tap: (hand: Hand) => void, say: (state: Heard) => void) => watchKeyboards(tap, say) : undefined;
