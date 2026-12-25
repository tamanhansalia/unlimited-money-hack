/* Where each stage of a job begins on its progress bar, and how the bar moves while a stage reports no numbers. */

export const FLOOR = { starting: 0.02, source: 0.06, transcribe: 0.16, select: 0.5, render: 0.56, finishing: 0.97 };
// Share of the remaining distance to the next milestone covered each second. Transcription is the long stage
// (minutes for a long video), so it creeps slowest and still has room to move after two minutes.
export const CREEP = { starting: 0.1, source: 0.05, transcribe: 0.015, select: 0.12, render: 0.05 };
// A 3D film spends most of its time with the director, so its stages take different shares of the bar.
export const FILM_FLOOR = { ...FLOOR, source: 0.03, transcribe: 0.12, select: 0.18, render: 0.8 };
export const FILM_CREEP = { ...CREEP, source: 0.004, transcribe: 0.01, select: 0.0006, render: 0.006 };
// A Visual Study is written and heard for a few minutes, then animated and reviewed for ten to twenty.
export const STUDY_FLOOR = { ...FLOOR, source: 0.03, transcribe: 0.2, select: 0.24, render: 0.88 };
export const STUDY_CREEP = { ...CREEP, source: 0.008, transcribe: 0.04, select: 0.0018, render: 0.02 };

const NEXT = { source: 'transcribe', transcribe: 'select', select: 'render', render: 'finishing' };
/** Where the bar stands when a share (0 to 1) of a stage is done. */
export const within = (floors, stage, share) => floors[stage] + (floors[NEXT[stage]] - floors[stage]) * Math.min(1, Math.max(0, share));

const MARGIN = 0.01;
const MIN_STEP = 0.0005; // smaller moves are invisible, so they do not wake every subscriber

/** Called once a second. A slow stage moves less than the smallest step each time, so the seconds add up until it shows. */
export function createCreep() {
  let from = NaN;
  let seconds = 0;
  return (progress, milestone, rate) => {
    if (progress !== from) { from = progress; seconds = 0; }
    const ceiling = milestone - MARGIN;
    const next = ceiling - (ceiling - progress) * (1 - rate) ** ++seconds;
    return next - progress >= MIN_STEP ? next : progress;
  };
}
