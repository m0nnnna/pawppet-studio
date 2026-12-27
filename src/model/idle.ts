import type { Pose } from "./params.ts";

const BREATH = 4, BLINK = 0.24, FLICK = 0.35;

/** What keeps the character alive on its own: breathing, shifting its weight and a flick of an ear always, and blinking while there is no face to follow. */
export function createIdle(random: () => number = Math.random): { step(pose: Pose, seconds: number, tracked: boolean, leaning?: number): Pose } {
  const pause = () => 3 + random() * 3;
  const calm = () => 4 + random() * 6;
  let time = 0, next = pause(), flick = calm(), ear: "ParamEarL" | "ParamEarR" = "ParamEarL";
  return {
    step(pose, seconds, tracked, leaning = 0) {
      // A page that was asleep carries on where it was.
      const dt = Math.min(0.1, Math.max(0, seconds));
      time += dt;
      const out = { ...pose, ParamBreath: 0.5 - 0.5 * Math.cos((time / BREATH) * 2 * Math.PI) };
      // Two slow waves that never line up, so the weight shifts without looking like a loop.
      // A real body brings its own, so then only a third is left.
      const sway = 1 - (2 / 3) * leaning;
      out.ParamBodyAngleX += sway * (1.2 * Math.sin(time * 0.83) + 0.7 * Math.sin(time * 0.47 + 1));
      out.ParamBodyAngleZ += sway * (Math.sin(time * 0.61 + 2) + 0.5 * Math.sin(time * 1.07));
      flick -= dt;
      if (flick <= -FLICK) {
        flick = calm();
        ear = random() < 0.5 ? "ParamEarL" : "ParamEarR";
      } else if (flick < 0) out[ear] = Math.max(-1, out[ear] - 0.6 * Math.sin((-flick / FLICK) * 2 * Math.PI) ** 2);
      if (tracked) {
        next = Math.max(next, 1);
        return out;
      }
      next -= dt;
      if (next <= 0) {
        const open = Math.abs(1 + (2 * next) / BLINK);
        if (next <= -BLINK) next = pause();
        else {
          out.ParamEyeLOpen *= open;
          out.ParamEyeROpen *= open;
        }
      }
      return out;
    },
  };
}
