/** Velocity is measured over this many of the last moves. */
const TRACK = 6;

/** A drag's last moves on one axis: the event time in ms and the place in px. */
export type Track = { t: number; at: number }[];

/**
 * The iOS rubber band: past an end, a dragged part moves less the further you pull.
 *
 * @param x - how far the pointer is past the end, in px
 * @param d - the room the part may use, in px
 * @returns how far the part moves past the end, in px (less than `d`)
 */
export const rubber = (x: number, d: number) =>
  (1 - 1 / ((x * 0.55) / d + 1)) * d;

/**
 * Records one move of a drag, and keeps only the last {@link TRACK}.
 *
 * @param track - the drag's moves so far
 * @param t - the event time, in ms
 * @param at - the pointer's place, in px
 */
export function record(track: Track, t: number, at: number) {
  track.push({ t, at });
  if (track.length > TRACK) track.shift();
}

/**
 * The release velocity of a drag, over its last moves.
 *
 * @param track - the moves {@link record} kept
 * @returns px/ms (negative toward the start of the axis); 0 with fewer than
 *   two moves at different times
 */
export function velocity(track: Track) {
  const [a, b] = [track[0], track.at(-1)];
  return a && b && b.t > a.t ? (b.at - a.at) / (b.t - a.t) : 0;
}
