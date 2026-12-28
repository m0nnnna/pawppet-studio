import type { Expression } from "./moods.ts";
import type { ArkitShape, FaceFrame } from "./tracking.ts";

/** What can be read from a tracked face. A character shows each with an expression of its own, if it has one. */
export const FEELINGS = ["smile", "laugh", "delight", "surprise", "anger", "sadness", "smirk", "pout", "doubt", "sleepy"] as const;
export type Feeling = (typeof FEELINGS)[number];

/** Which expression shows a feeling when the character does not say so itself, the best one first. */
const SHOWN_BY: Record<Feeling, string[]> = {
  smile: ["soft_smile", "happy"], laugh: ["happy", "grin", "cackle"], delight: ["squee", "excited"], surprise: ["surprised", "shocked", "on_the_hunt", "curious"],
  anger: ["angry", "glare", "hiss", "cross"], sadness: ["sad", "gloomy"], smirk: ["smug", "smirk", "scheming"], pout: ["pout", "grumpy"], doubt: ["deadpan"], sleepy: ["sleepy"],
};
/** What does instead when there is nothing for it. */
const LESS: Partial<Record<Feeling, Feeling>> = { delight: "laugh", laugh: "smile" };
/** Shutting the eyes or opening the mouth is too much for a mere smile. The mouth follows the face anyway. */
const calm = ({ lids = [1, 1], jaw = 0 }: Expression) => Math.max(...lids) >= 0.5 && jaw <= 0.2;

export function expressionFor(all: Expression[], feeling: Feeling | null): Expression | null {
  if (!feeling) return null;
  const free = all.filter((e) => e.feels === undefined && (feeling !== "smile" || calm(e)));
  return all.find((e) => e.feels === feeling) ?? SHOWN_BY[feeling].map((id) => free.find((e) => e.id === id)).find(Boolean) ?? (LESS[feeling] ? expressionFor(all, LESS[feeling]) : null);
}

/** The same expression for somebody whose own head is followed: the head adds only half, and does not wind up for it. */
export function gently(e: Expression): Expression {
  return { ...e, gentle: true, add: Object.fromEntries(Object.entries(e.add).map(([id, v]) => [id, /^ParamAngle/.test(id) ? v / 2 : v])) };
}

const unit = (v: number) => Math.min(1, Math.max(0, v));
/** Seconds it takes until a feeling counts, and to forget it. A frown also comes from reading, so it has to last. */
const TAKES: Record<Exclude<Feeling, "delight">, number> = { laugh: 0.18, surprise: 0.2, smirk: 0.45, anger: 0.5, pout: 0.5, sadness: 0.5, doubt: 0.4, sleepy: 2.5, smile: 0.6 };
/** The first that is ready is taken, so the more special one comes first. */
const ORDER = Object.keys(TAKES) as (keyof typeof TAKES)[];
const LINGER = 0.45, LEAST = 0.6, DELIGHT = 2.8, KEEPS = 0.62;
/** Speech opens and purses the mouth, but only for a moment, so those are averaged over longer. In seconds. */
const LAG = 0.08, SLOW = 0.4, SPOKEN = /^jawOpen|^mouthPucker|^browInnerUp/;
/** How fast the usual face is learned, in seconds: down quickly, up slowly, so that a look someone keeps does not stay a feeling for ever. */
const DOWN = 2.5, UP = 50, MOST = 0.4;

/** Reads feelings from faces, one after the other. Everything is measured from the usual face of whoever is in view: the `zero` one, or else one it learns. */
export function createFeelings(): { step(face: FaceFrame, zero: FaceFrame | null, seconds: number, ease?: number): Feeling | null; /** Feels nothing any more, but still knows the usual face. */ reset(): void } {
  let usual = new Map<ArkitShape, number>(), now = new Map<ArkitShape, number>(), held = new Map<Feeling, number>(), from: FaceFrame | null = null, feeling: Feeling | null = null, on = 0, weak = 0;
  return {
    reset() { [now, held, feeling, on, weak] = [new Map(), new Map(), null, 0, 0]; },
    step(face, zero, seconds, ease = 0.5) {
      const dt = Math.min(0.25, Math.max(0, seconds)), toward = (at: number, to: number, lag: number) => at + (to - at) * (1 - Math.exp(-dt / lag));
      if (zero !== from) [from, usual] = [zero, new Map()];
      const read = (name: ArkitShape) => {
        const seen = face.shapes[name] ?? 0, base = usual.get(name) ?? Math.min(MOST * (zero ? 2 : 1), (zero ?? face).shapes[name] ?? 0);
        usual.set(name, toward(base, seen, seen < base ? DOWN : UP));
        now.set(name, toward(now.get(name) ?? base, seen, SPOKEN.test(name) ? SLOW : LAG));
        return Math.max(0, now.get(name)! - usual.get(name)!);
      };
      const pair = (name: string) => [read(`${name}Left` as ArkitShape), read(`${name}Right` as ArkitShape)] as const, mean = ([a, b]: readonly [number, number]) => (a + b) / 2;
      const smiles = pair("mouthSmile"), outer = pair("browOuterUp"), smile = mean(smiles), inner = read("browInnerUp"), jaw = read("jawOpen"), down = mean(pair("browDown")), pucker = read("mouthPucker");
      const wide = mean(pair("eyeWide")), frown = mean(pair("mouthFrown")), sneer = mean(pair("noseSneer")), puff = read("cheekPuff"), shrug = read("mouthShrugLower");
      const shut = Math.min(...(["Left", "Right"] as const).map((s) => (face.shapes[`eyeBlink${s}`] ?? 0) - 0.8 * (face.shapes[`eyeLookDown${s}`] ?? 0)));
      // From the side, half of a face says little. Looking down at the keys lowers the brows too.
      const yaw = Math.abs(face.yaw - (zero?.yaw ?? 0)), front = yaw < 20 ? 1 : 0, level = face.pitch - (zero?.pitch ?? 0) > -13 ? 1 : 0;
      const glad = unit(smile / 0.35), cross = unit(down / 0.35), up = Math.max(inner, mean(outer));
      // Each is 1 where the look is clear.
      const score: Record<keyof typeof TAKES, number> = {
        smile: smile / 0.4 * (1 - unit((Math.abs(smiles[0] - smiles[1]) - 0.2) / 0.2)),
        laugh: Math.min(smile / 0.35, jaw / 0.27),
        surprise: Math.min(up / 0.36, Math.max(wide / 0.16, jaw / 0.24)) * (1 - glad) * (1 - cross),
        smirk: front * (Math.abs(smiles[0] - smiles[1]) / 0.32),
        anger: level * Math.max(down / 0.34, sneer / 0.35) * (1 - glad) * (1 - unit((pucker - 0.3) / 0.2)),
        pout: Math.max(puff / 0.4, Math.min(pucker / 0.55, 0.6 + down / 0.2)) * (1 - glad),
        sadness: Math.max(frown / 0.24, Math.min(inner / 0.35, shrug / 0.35)) * (1 - glad) * (1 - cross),
        doubt: front * (Math.abs(outer[0] - outer[1]) / 0.32) * (1 - glad),
        sleepy: shut / 0.55 * (1 - glad),
      };
      const gain = 2 ** (1.3 * (unit(ease) - 0.5));
      // Closed eyes are closed: nobody means that more or less easily.
      for (const f of ORDER) held.set(f, Math.max(0, Math.min(TAKES[f] + 0.1, (held.get(f) ?? 0) + (score[f] * (f === "sleepy" ? 1 : gain) >= 1 ? dt : -2 * dt))));
      const ready = ORDER.find((f) => held.get(f)! >= TAKES[f]) ?? null, base = feeling === "delight" ? "laugh" : feeling;
      on += dt;
      weak = base && score[base] * (base === "sleepy" ? 1 : gain) < KEEPS ? weak + dt : 0;
      const become = (next: Feeling | null) => { if (next !== feeling) [feeling, on, weak] = [next, 0, 0]; };
      if (!base) become(ready);
      else if (on >= LEAST && ready && ORDER.indexOf(ready) < ORDER.indexOf(base)) become(ready);
      else if (weak >= LINGER) become(on >= LEAST ? (ready === base ? null : ready) : feeling);
      else if (feeling === "laugh" && !weak && on >= DELIGHT) become("delight");
      return feeling;
    },
  };
}
