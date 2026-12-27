import type { Mouse } from "./deform.ts";

/** How long the hand takes from the keys to the mouse or back. */
const WAY = 0.24;
/** How far a real mouse travels, in its own counts, from the middle of the room to its edge. */
const TRAVEL = 700;
/** This much movement within a moment means somebody is using the mouse, and did not only bump the desk. */
const MEANT = 45;
/** After a key for this hand, the mouse does not call it for this long. */
const BUSY = 0.7;
/** Even the shortest click is held this long, or nobody would see it. */
const CLICK = 0.09;

/** Which hand is where, from how the real mouse moves. It knows only movement and buttons, never where the pointer is. */
export function createMousing(): {
  follow(on: boolean): void; move(x: number, y: number): void; buttons(left: boolean, right: boolean): void;
  /** A key was hit that belongs to this hand. */ key(): void;
  step(seconds: number): Mouse;
} {
  let on = false, wants = false, way = 0, stir = 0, busy = 0;
  const goal = { x: 0, y: 0 }, at = { x: 0, y: 0 }, press = [0, 1].map(() => ({ down: false, hold: 0, at: 0 }));
  const free = () => on && busy <= 0;
  // The closer to the edge, the less it still goes outward, as somebody runs out of desk.
  const push = (now: number, by: number) => Math.max(-1, Math.min(1, now + Math.max(-0.5, Math.min(0.5, by)) * (by * now > 0 ? 1 - Math.abs(now) : 1)));
  return {
    follow(yes) {
      on = yes;
      if (!on) { wants = false; for (const p of press) p.down = false; }
    },
    move(x, y) {
      if (!on) return;
      stir += Math.hypot(x, y);
      goal.x = push(goal.x, x / TRAVEL);
      goal.y = push(goal.y, y / TRAVEL);
    },
    buttons(left, right) {
      if (!on) return;
      for (const [i, down] of [left, right].entries()) {
        if (down && !press[i].down) { press[i].hold = CLICK; if (free()) wants = true; }
        press[i].down = down;
      }
    },
    key() { wants = false; busy = BUSY; },
    step(seconds) {
      const dt = Math.min(0.1, Math.max(0, seconds)), follow = 1 - Math.exp(-dt / 0.05), home = Math.exp(-dt / (way ? 5 : 0.3));
      busy -= dt;
      if (stir > MEANT && free()) wants = true;
      stir *= Math.exp(-dt / 0.15);
      way = Math.min(1, Math.max(0, way + (wants ? dt : -dt) / WAY));
      for (const k of ["x", "y"] as const) {
        // Real mice are lifted and put back. This one drifts back to the middle, too slowly to notice, or quickly once nobody holds it.
        goal[k] *= home;
        at[k] += (goal[k] - at[k]) * follow;
      }
      for (const p of press) {
        const down = way === 1 && (p.down || p.hold > 0);
        if (way === 1) p.hold -= dt;
        else if (!wants) p.hold = 0;
        p.at = way < 1 ? 0 : p.at + ((down ? 1 : 0) - p.at) * (1 - Math.exp(-dt / 0.025));
      }
      return { held: way, x: at.x, y: at.y, press: [press[0].at, press[1].at] };
    },
  };
}
