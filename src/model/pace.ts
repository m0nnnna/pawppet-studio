/** The most pictures drawn in a second. A stream shows no more than this, and on a fast screen every one above it is work for nothing. */
export const MOST = 60;
/** How many milliseconds too early still counts as on time: no screen is quite even, and one of 60 must not lose any. */
const EARLY = 1.5;

/** Says for each picture of the screen whether it is time to draw. The times are in milliseconds. */
export function createPace(most = MOST): (now: number) => boolean {
  const gap = 1000 / most;
  let next = -Infinity;
  return (now) => {
    if (now < next - EARLY) return false;
    // A bit late is made up for by the next one, so that it comes to `most` on every screen. After a long wait or a little early, it counts from here.
    next = (now >= next && now < next + gap ? next : now) + gap;
    return true;
  };
}
