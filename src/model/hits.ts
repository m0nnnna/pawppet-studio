/** In seconds: shorter is a touch, longer is a resting chin, and a hand that is lost for less than `gap` was only missed. */
export const HIT = { least: 1, most: 8, gap: 0.4 };

/** Tells from when a hand is at the mouth whether that was a hit of a vape. A sip of a drink can look the same. */
export function createHitWatch(): { step(near: boolean, seconds: number): { held: number } | null } {
  let held = 0, away = Infinity;
  return {
    step(near, seconds) {
      if (near) { held += seconds + (away < HIT.gap ? away : 0); away = 0; return null; }
      const before = away;
      away += seconds;
      if (before >= HIT.gap || away < HIT.gap) return null;
      const done = held;
      held = 0;
      return done >= HIT.least && done <= HIT.most ? { held: done } : null;
    },
  };
}
