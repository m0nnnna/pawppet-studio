import type { Swing } from "./deform.ts";
import type { Pose } from "./params.ts";

const STEP = 1 / 120;
/** After a long pause (a hidden tab, a sleeping laptop) only this much time is played. */
const LONGEST = 0.1;
const LIMIT = 1.5;

type Spring = { stiffness: number; damping: number; value: number; speed: number };
const spring = (stiffness: number, damping: number): Spring => ({ stiffness, damping, value: 0, speed: 0 });

function pull(s: Spring, target: number, dt: number): void {
  s.speed += (s.stiffness * (target - s.value) - s.damping * s.speed) * dt;
  s.value = Math.min(LIMIT, Math.max(-LIMIT, s.value + s.speed * dt));
}

/** Up to `free` soft hair swings as usual. Past it, it pulls back harder and harder, and what is drawn comes ever closer to `most` without stopping there. */
const SOFT = { free: 0.7, harder: 2.2, most: 1.5 };
const past = (v: number) => Math.max(0, Math.abs(v) - SOFT.free);
const eased = (v: number) => { const room = SOFT.most - SOFT.free, over = past(v); return over ? Math.sign(v) * (SOFT.free + room * Math.tanh(over / room)) : v; };
function pullSoftly(s: Spring, target: number, dt: number): void {
  const over = past(s.value);
  s.speed += (s.stiffness * (target - s.value - Math.sign(s.value) * SOFT.harder * over * over) - s.damping * (1 + over) * s.speed) * dt;
  s.value += s.speed * dt;
}

/** The body, arms, hair, ears and tail that lag behind the head and body, swing past, and settle. */
export function createSwing(): { /** `glad` makes the tail wag, from 0 to 1, as a smile does. */ step(pose: Pose, seconds: number, glad?: number, /** The hair slows down where it swings far, instead of stopping dead: `rig.swing.soft`. */ soft?: boolean, reactions?: boolean, followThrough?: boolean, /** How far the chest goes after the head, from 0 to 1: not at all when the body is followed by itself. */ follow?: number): Swing; reset(): void } {
  let left = spring(60, 6), middle = spring(110, 10), right = spring(66, 6.3), behind = spring(26, 4);
  // Tips chase the hair above them, so it bends instead of swinging like a board.
  const tips = [spring(70, 8), spring(110, 11), spring(76, 8.5)], lift = spring(90, 7), crown = spring(130, 6.5);
  // What dangles from the clothes, and from the head.
  const charms = [spring(55, 3), spring(70, 3.5)];
  // Parted hair: every lock has its own weight, so they swing out of step. Each has an end that trails.
  const locks = [[58, 4.2], [96, 5.4], [44, 3.8], [78, 4.6], [120, 6.2], [66, 4.9], [50, 3.6]].map(([k, d]) => [spring(k, d), spring(k * 1.2, d * 1.5)]);
  // Every joint of a long tail follows the one before it, so a wag runs from the root to the tip.
  const tail = Array.from({ length: 6 }, () => spring(95, 12.5));
  const earLag = spring(210, 13), ears = [spring(240, 17), spring(240, 17)];
  // Loose enough to go a little too far before it settles.
  const body = [spring(42, 7), spring(60, 9), spring(36, 6.5)], arms = spring(30, 4);
  // A body in pieces: four weights of cloth, the heaviest first, and for each arm the shoulder, elbow, cuff and wrist, one after the other.
  const cloth = [[24, 3.6], [30, 4], [38, 4.8], [46, 4.4]].map(([k, d]) => spring(k, d));
  const limbs = [1, 1.14].map((own) => [[17, 3.2], [24, 3.6], [40, 5.5], [30, 3.8]].map(([k, d]) => spring(k * own, d * own)));
  // A second, more damped spring lets a loose edge catch up with the material above it.
  const hems = cloth.map((_, i) => spring(72 + 14 * i, 14 + i));
  // The chest comes after the head, and the hips after the chest. Neither goes much too far.
  const chest = [spring(70, 13.5), spring(70, 14)], hips = spring(45, 11.5);
  let trailing = false, drawn = 0;
  const all = [...chest, hips, ...hems, ...cloth, ...limbs.flat(), ...body, arms, left, middle, right, behind, ...tips, lift, crown, earLag, ...ears, ...charms, ...locks.flat(), ...tail];
  let last: Pose | null = null, out = (v: number) => v, time = 0, curl = 0, joy = 0, cheer = 0, temper = 0;
  const now = (): Swing => ({
    hair: [out(left.value), out(middle.value), out(right.value)], behind: behind.value, tips: [out(tips[0].value), out(tips[1].value), out(tips[2].value)],
    lift: out(lift.value), crown: out(crown.value), earLag: earLag.value, wind: time,
    body: last ? [body[0].value * 10 - last.ParamBodyAngleX, body[1].value * 10 - last.ParamBodyAngleY, body[2].value * 10 - last.ParamBodyAngleZ] : [0, 0, 0],
    tail: tail.map((s) => s.value), arms: arms.value, locks: locks.map(([s, end]) => [out(s.value), out(end.value)]), charms: [charms[0].value, out(charms[1].value)],
    loose: { ...(trailing && { hem: hems.map(s => s.value) }), cloth: cloth.map((s) => s.value), limbs: [limbs[0].map((s) => s.value * 10), limbs[1].map((s) => s.value * 10)] },
    chest: { turn: chest[0].value, rise: chest[1].value, hips: hips.value },
    ears: last ? [ears[0].value - last.ParamEarL, ears[1].value - last.ParamEarR] : [0, 0],
  });
  return {
    reset() {
      for (const s of all) s.value = s.speed = 0;
      last = null;
      trailing = false;
      drawn = 0;
    },
    step(pose, seconds, glad = 0, soft = false, reactions = false, followThrough = false, follow = 1) {
      trailing = followThrough;
      out = soft ? eased : (v) => v;
      const sway = soft ? pullSoftly : pull;
      if (!(seconds > 0)) return now();
      const dt = Math.min(LONGEST, seconds), steps = Math.ceil(dt / STEP - 1e-9), h = dt / steps;
      const leans = [pose.ParamBodyAngleX, pose.ParamBodyAngleY, pose.ParamBodyAngleZ].map((v) => v / 10);
      if (!last) {
        [ears[0].value, ears[1].value] = [pose.ParamEarL, pose.ParamEarR];
        body.forEach((s, k) => (s.value = leans[k]));
      }
      const from = last ?? pose;
      const speedOf = (id: "ParamAngleX" | "ParamAngleY" | "ParamAngleZ" | "ParamBodyAngleX" | "ParamBodyAngleZ") => (pose[id] - from[id]) / dt;
      const turning = Math.max(-1.5, Math.min(1.5, (speedOf("ParamAngleX") + speedOf("ParamAngleZ")) / 150));
      const swaying = Math.max(-1.5, Math.min(1.5, (speedOf("ParamBodyAngleX") + speedOf("ParamBodyAngleZ")) / 50));
      const nodding = Math.max(-1.5, Math.min(1.5, speedOf("ParamAngleY") / 150));
      for (let i = 1; i <= steps; i++) {
        const tilt = from.ParamAngleZ + ((pose.ParamAngleZ - from.ParamAngleZ) * i) / steps;
        time += h;
        // Hair keeps hanging straight down, so in a tilted head it leans the other way.
        // The chest carries the roots. The tips trail a sideways shift and lift as the body drops.
        const drift = trailing ? Math.tanh(0.35 * body[0].speed + 0.55 * body[2].speed) : 0;
        const bounce = trailing ? Math.tanh(body[1].speed * 0.6) : 0;
        const hang = (tilt / 30) * 0.6 - turning - 0.36 * drift;
        for (const s of [left, middle, right]) sway(s, hang, h);
        [left, middle, right].forEach((s, k) => sway(tips[k], s.value - 0.16 * drift + (k - 1) * 0.1 * bounce, h));
        // They only add to the hair as a whole, so at rest and in a held tilt there is nothing left of this.
        for (const [s, end] of locks) { sway(s, -turning - swaying * 0.3 + nodding * 0.35, h); sway(end, s.value, h); }
        sway(lift, -nodding - 0.38 * bounce, h);
        sway(crown, -turning * 1.2, h);
        pull(earLag, -turning, h);
        pull(ears[0], pose.ParamEarL, h);
        pull(ears[1], pose.ParamEarR, h);
        body.forEach((s, k) => pull(s, leans[k], h));
        pull(chest[0], Math.max(-1.2, Math.min(1.2, (follow * pose.ParamAngleX) / 30 + 0.6 * leans[0])), h);
        pull(chest[1], (follow * pose.ParamAngleY) / 30, h);
        pull(hips, 0.4 * chest[0].value, h);
        pull(arms, -(body[0].speed + body[2].speed) * 0.5 - turning * 0.15, h);
        // How fast the chest goes sideways, most of it by tilting.
        drawn += (Math.max(-1.6, Math.min(1.6, -(body[0].speed * 0.25 + body[2].speed * 0.86))) - drawn) * (1 - Math.exp(-h / 0.07));
        for (const [index, s] of cloth.entries()) {
          pull(s, drawn, h);
          if (trailing) pull(hems[index], s.value, h);
          else { hems[index].value = s.value; hems[index].speed = 0; }
        }
        limbs.forEach(([shoulder, elbow, cuff, wrist], k) => {
          const drift = (speed: number, at: number) => Math.sin(time * speed + at + 2 * k) + 0.5 * Math.sin(time * speed * 1.7 + 3 * k);
          pull(shoulder, drawn * 0.24 + 0.07 * drift(0.7 + 0.13 * k, 0), h);
          pull(elbow, shoulder.value * 1.5 + 0.3 * drift(0.9 - 0.12 * k, 1), h);
          pull(cuff, (shoulder.value + elbow.value) * 0.35, h);
          // A loose wrist: the hand comes last and goes furthest.
          pull(wrist, (shoulder.value + elbow.value) * 1.1 + 0.26 * drift(0.8 + 0.17 * k, 2), h);
        });
        pull(charms[0], -swaying * 1.2 - turning * 0.25, h);
        sway(charms[1], hang, h);
        // It curls slowly, with a swish now and then. It wags when the character smiles, and flicks when it is cross.
        joy += (Math.min(1, Math.max(0, glad, (pose.ParamMouthForm - 0.3) / 0.5)) - joy) * h * 2.5;
        temper += (Math.min(1, Math.max(0, -(pose.ParamBrowLForm + pose.ParamBrowRForm) / 1.4)) - temper) * h * 2.5;
        curl += h * (1.15 + 3.4 * joy);
        const swish = (every: number, long: number, at: number) => { const t = ((time + at) % every) / long; return t < 1 ? Math.sin(Math.PI * t) ** 2 * Math.sin(4 * Math.PI * t) : 0; };
        const wagging = (0.4 + 0.3 * joy) * Math.sin(curl) + 0.14 * Math.sin(time * 0.47 + 1) + 0.75 * (1 - temper) * (swish(9.1, 2.6, 5) + swish(14.3, 3.1, 2)) + 2 * temper * swish(2.1, 1.7, 0);
        tail.forEach((s, k) => pull(s, k ? tail[k - 1].value * 1.05 : wagging - swaying * 0.5, h));
        cheer += (glad - cheer) * h * 2.5;
        // A one-piece tail gets the same emotional cues as a jointed tail.
        const accent = reactions ? 0.44 * joy * Math.sin(curl) + 0.45 * temper * swish(2.1, 1.7, 0) : 0;
        pull(behind, Math.sin(time * 1.3) * 0.35 + cheer * 0.9 * Math.sin(time * 6) + accent - swaying, h);
      }
      last = pose;
      return now();
    },
  };
}
