import type { Pose } from "./params.ts";

/** In seconds: how fast a mouth opens, shuts and changes its shape. It shuts slowest, so that a quick closing between two syllables is a dip and not a snap. */
const OPENS = 0.03, SHUTS = 0.09, SHAPES = 0.07;
/** How long someone still counts as talking after the mouth has moved, and how fast it has to move for that, in full openings a second. */
const TALKS = 0.7, STILL = 1, LIVELY = 4;
/** While someone talks, how much of a frown goes, and how much a closed mouth lifts so that it does not look cross between words. */
const CHEERS = 0.85, LIFTS = 0.15;

/** A mouth tracked as nearly shut counts as a little open while someone talks. One that is really shut, as for an m, still closes. */
const SHUT = 0.02, AJAR = 0.06, MURMUR = 0.17;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v)), smooth = (v: number) => clamp01(v) ** 2 * (3 - 2 * clamp01(v));

/** Makes a followed mouth talk smoothly. Trackers see a mouth snap open and shut and change its shape from one picture to the next. */
export function createSpeech(): { step(pose: Pose, seconds: number): Pose } {
  let open = 0, form = 0, talking = 0;
  return {
    step(pose, seconds) {
      const dt = Math.max(0, seconds), near = (now: number, goal: number, time: number) => now + (goal - now) * (1 - Math.exp(-dt / time)), before = open;
      const goal = Math.max(pose.ParamMouthOpenY, MURMUR * talking * smooth((pose.ParamMouthOpenY - SHUT) / AJAR));
      open = near(open, goal, goal > open ? OPENS : SHUTS);
      form = near(form, pose.ParamMouthForm, SHAPES);
      const moves = dt ? clamp01((Math.abs(open - before) / dt - STILL) / (LIVELY - STILL)) : 0;
      talking = Math.max(moves, talking * Math.exp(-dt / TALKS));
      return { ...pose, ParamMouthOpenY: open, ParamMouthForm: form + LIFTS * talking * (1 - Math.abs(form)), ParamMouthFrown: pose.ParamMouthFrown * (1 - CHEERS * talking) };
    },
  };
}
