import type { Held } from "./deform.ts";
import type { Hold } from "./format.ts";
import { clampPose, type ParamId, type Pose } from "./params.ts";

/** Seconds the arm takes up and down, a real hand has to be at the head, may be missed, and how long a key keeps the hand on the keys. */
const UP = 0.75, DOWN = 0.6, WAIT = 0.5, MISS = 0.4, KEYS = 1.2;
/** With the whole body it goes slower. */
const WHOLE = 0.5;
/** A short scratch: how long, how many times per second, how far in degrees, and the seconds of rest between two. */
const SCRATCH = 1, RATE = 2.4, TURN = 3, REST = [6, 11] as const;
/** Shoulder widths that the real hand moves to bring his as far as it goes. */
const REACH = 0.25;
const clamp1 = (v: number) => Math.min(1, Math.max(-1, v));
const smooth = (v: number) => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t); };

/** Arms that rest in a drawn pose. A button chooses one, or the real hand does. */
export function createHolding(random: () => number = Math.random): {
  choose(id: string | null): void;
  /** A key was hit that belongs to this hand. */ key(): void;
  /** `hand` is where the real one is at the head, in shoulder widths from the nose. `mirror`: his picture is a mirror of the person. */
  step(pose: Pose, holds: Hold[] | undefined, hand: [number, number] | undefined, mirror: boolean, seconds: number): { pose: Pose; hold?: Held };
} {
  let chosen: string | null = null, seen = 0, missed = Infinity, following = false, keys = 0;
  let current: Hold | null = null, up = 0, rested = 0, next = 0.2, scratch = Infinity;
  const middle = { x: 0, y: 0 }, at = { x: 0, y: 0 };
  return {
    choose(id) { chosen = id; },
    key() { keys = KEYS; following = false; seen = 0; },
    step(pose, holds, hand, mirror, seconds) {
      const dt = Math.min(0.1, Math.max(0, seconds));
      keys -= dt;
      if (hand && keys <= 0) { seen += dt; missed = 0; } else { missed += dt; if (missed > MISS) { seen = 0; following = false; } }
      if (seen >= WAIT) following = true;
      const wanted = holds?.find((h) => h.id === chosen) ?? (following ? holds?.find((h) => h.when === "head") : undefined) ?? null;
      // Another character, or a pose it no longer has.
      if (current && !holds?.some((h) => h.id === current!.id)) { current = null; up = 0; }
      if (!up && wanted) { current = wanted; rested = 0; next = 0.2; scratch = Infinity; Object.assign(at, { x: 0, y: 0 }); if (hand) [middle.x, middle.y] = hand; }
      // From one pose to the next the arm goes by the keys.
      up = Math.min(1, Math.max(0, up + (wanted && wanted.id === current?.id ? dt / UP : -dt / DOWN) * (current?.back ? WHOLE : 1)));
      if (!current || !up) return { pose };
      // His hand follows small movements, and wherever the real one stays becomes the new middle.
      const follow = 1 - Math.exp(-dt / 0.15), settle = 1 - Math.exp(-dt / 3), goal = hand ? [((hand[0] - middle.x) / REACH) * (mirror ? -1 : 1), (hand[1] - middle.y) / REACH] : [0, 0];
      if (hand) { middle.x += (hand[0] - middle.x) * settle; middle.y += (hand[1] - middle.y) * settle; }
      at.x += (clamp1(goal[0]) - at.x) * follow;
      at.y += (clamp1(goal[1]) - at.y) * follow;
      scratch += dt;
      if (up === 1 && (rested += dt) > next) { rested = 0; scratch = 0; next = SCRATCH + REST[0] + (REST[1] - REST[0]) * random(); }
      const turn = scratch < SCRATCH ? TURN * Math.sin(2 * Math.PI * RATE * scratch) * smooth(scratch / 0.25) * smooth((SCRATCH - scratch) / 0.3) : 0;
      const out = { ...pose };
      for (const [id, add] of Object.entries(current.pose ?? {})) out[id as ParamId] += add! * smooth(up);
      return { pose: clampPose(out), hold: { id: current.id, up, x: at.x, y: at.y, turn } };
    },
  };
}
