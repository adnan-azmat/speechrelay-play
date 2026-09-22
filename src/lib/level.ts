/** The level meter's scale, and the two pure functions that read a frame. */

export const LEVEL_STEPS = 10;

/** The largest absolute sample in one capture frame, from 0 to 1. */
export function peakLevel(frame: Float32Array): number {
  let peak = 0;
  for (const sample of frame) peak = Math.max(peak, Math.abs(sample));
  return Math.min(peak, 1);
}

// Speech level is heard on a logarithmic scale, so the meter spans -60 dBFS
// (step 0) to full scale (the top step) rather than raw amplitude, where
// ordinary speech would barely light the first steps.
export function levelSteps(peak: number): number {
  if (!(peak > 0)) return 0;
  const decibels = 20 * Math.log10(Math.min(peak, 1));
  return Math.max(0, Math.round(((decibels + 60) / 60) * LEVEL_STEPS));
}
