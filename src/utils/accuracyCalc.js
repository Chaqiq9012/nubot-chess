// Chesskit / Lichess style accuracy.
// The key idea: convert centipawn eval to a "win percentage" first.
// A 50cp loss in a balanced position is much worse than a 50cp loss when
// already winning by a rook — using cp directly hides that, which is why
// our previous formula reported the bot at ~91% (way over the 65-80% target).
//
// References:
//   https://github.com/lichess-org/lila/blob/master/modules/analyse/src/main/AccuracyPercent.scala
//   https://github.com/GuillaumeSD/Chesskit (uses the same family of curves)

// Convert centipawns (white POV) to win percentage 0..100 for white.
// Mate scores saturate the curve.
export function cpToWinPercent(cp, mate) {
  if (mate !== undefined && mate !== null) {
    return mate > 0 ? 100 : 0;
  }
  const c = Math.max(-1000, Math.min(1000, cp ?? 0));
  // Lichess sigmoid: same family Chesskit uses.
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

// Win-percent loss for the side that just moved.
// wpBefore/wpAfter are from the MOVER's perspective, 0..100.
export function moveAccuracy(wpLoss) {
  const l = Math.max(0, wpLoss);
  const acc = 103.1668 * Math.exp(-0.04354 * l) - 3.1668;
  return Math.max(0, Math.min(100, acc));
}

// Give extra weight to critical positions (large win-percent swings).
export function moveWeight(swing) {
  const s = Math.max(0, swing);
  return 1 + Math.min(3, s / 10);   // wp swing is on 0-100, so /10 maps 0-30 → 0-3
}

export function weightedAverage(samples) {
  if (!samples.length) return 100;
  let num = 0, den = 0;
  for (const { accuracy, weight } of samples) {
    num += accuracy * weight;
    den += weight;
  }
  return den ? num / den : 100;
}

export function splitAccuracy(samples) {
  const w = samples.filter(s => s.side === 'w');
  const b = samples.filter(s => s.side === 'b');
  return { white: weightedAverage(w), black: weightedAverage(b) };
}

// Win-percent from a mover's POV given a white-POV eval.
export function winPercentForMover(cpWhite, mateWhite, mover) {
  const w = cpToWinPercent(cpWhite, mateWhite);
  return mover === 'w' ? w : 100 - w;
}
