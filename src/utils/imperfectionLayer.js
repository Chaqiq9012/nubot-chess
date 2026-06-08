// Pick a bot move from Worker 1's MultiPV-5 output. Implements the
// weighted roll, the budget system, the soft 80% / hard 50% accuracy
// floors, and the "Natural" heuristic.

import { Chess } from 'chess.js';

export const TIER_WEIGHTS = [0.40, 0.30, 0.20, 0.08, 0.02];

export const BUDGET = {
  start: 100,
  best: 0,
  good: -3,
  natural: -6,
  unnecessary: -12,
  bad: -20
};

// Map MultiPV order → tier name shown in the selector.
export function tierFromIndex(i) {
  return ['best', 'good', 'natural', 'unnecessary', 'bad'][i] ?? 'bad';
}

// Weighted-random pick from up to 5 candidate moves.
export function pickWeighted(candidates, rand = Math.random) {
  if (!candidates.length) return null;
  const weights = TIER_WEIGHTS.slice(0, candidates.length);
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rand() * total;
  for (let i = 0; i < candidates.length; i++) {
    r -= weights[i];
    if (r <= 0) return { move: candidates[i], index: i };
  }
  return { move: candidates[candidates.length - 1], index: candidates.length - 1 };
}

// ----- Natural-move heuristic --------------------------------------------
// Independent of eval: score candidate legal moves by development,
// castling, central pawn pushes, and safe knight/bishop deployment.
export function naturalMove(fen) {
  const game = new Chess(fen);
  const moves = game.moves({ verbose: true });
  if (!moves.length) return null;

  let best = moves[0], bestScore = -Infinity;
  const center = new Set(['d4', 'e4', 'd5', 'e5', 'c4', 'f4', 'c5', 'f5']);

  for (const m of moves) {
    let s = 0;
    if (m.flags.includes('k') || m.flags.includes('q')) s += 50;        // castling
    if (m.piece === 'n' || m.piece === 'b') {
      const rank = m.from[1];
      if (rank === '1' || rank === '8') s += 25;                        // dev from back rank
    }
    if (m.piece === 'p' && center.has(m.to)) s += 18;                   // central push
    if (m.piece === 'p' && (m.to[1] === '3' || m.to[1] === '6')) s += 4;
    if (m.captured) s += 8;                                             // captures look natural
    if (m.flags.includes('p')) s += 30;                                 // promotion
    if (m.piece === 'q' && (m.from[1] === '1' || m.from[1] === '8') === false) s -= 6;
    if (m.piece === 'k' && !m.flags.match(/[kq]/)) s -= 20;             // raw king walks
    s += Math.random() * 3;                                             // tie-break

    if (s > bestScore) { bestScore = s; best = m; }
  }
  return best.san;
}

// ----- Budget + accuracy gate -------------------------------------------
export function tierCost(tier)   { return BUDGET[tier] ?? 0; }
export function tierBudget(tier) { return -tierCost(tier); }            // positive cost
export function clampBudget(b)   { return Math.max(0, Math.min(BUDGET.start, b)); }

// Given current running accuracy (0-100), what would playing `tier` push it to?
// We approximate the cp-loss of each tier so the gate can be evaluated locally
// without re-running the analysis worker.
// Assumed WIN-PERCENT loss per tier (Chesskit/Lichess scale, 0..100).
// Roughly: <1 best, 1-2 excellent, 2-5 good, 5-10 inaccuracy, 10-20 mistake, 20+ blunder.
const TIER_ASSUMED_LOSS = { best: 0.5, good: 3, natural: 6, unnecessary: 9, bad: 18 };

// Bayesian prior: pretend the player has 4 prior moves at 95% accuracy so
// that a single hypothetical move can't tank the running average and lock
// every button on move 1.
const PRIOR_SAMPLES = 4;
const PRIOR_ACCURACY = 95;

export function projectedAccuracy(currentSamples, tier) {
  const loss = TIER_ASSUMED_LOSS[tier] ?? 0;
  const acc  = 103.1668 * Math.exp(-0.04354 * loss) - 3.1668;
  let sum = PRIOR_SAMPLES * PRIOR_ACCURACY;
  let w   = PRIOR_SAMPLES;
  for (const s of currentSamples) {
    sum += s.accuracy * s.weight;
    w   += s.weight;
  }
  sum += Math.max(0, acc);
  w   += 1;
  return w ? sum / w : 100;
}

// Soft gate: 80%. Hard gate: 50%.
export function tierAllowed(tier, samples, budget) {
  if (budget + tierCost(tier) < 0) return { allowed: false, reason: 'budget' };
  const projected = projectedAccuracy(samples, tier);
  if (projected < 50) return { allowed: false, reason: 'floor50' };
  if (projected < 80) return { allowed: false, reason: 'floor80' };
  return { allowed: true, projected };
}

// ============================================================================
// Grandmaster-flavored picker (centipawn-bounded, no blunders).
//
// Target distribution mined from GM accuracy stats (lichess/chesscom):
//   ~80-84% game accuracy, 0 blunders, 0-1 mistakes, 1-3 inaccuracies.
//
// Method:
//   1. Hard cap: reject any candidate that drops > MAX_CP_LOSS from best.
//      This is what stops the bot from giving free pieces.
//   2. Smooth weighting: best gets weight 1, others decay as exp(-loss/15).
//      Naturally produces ~60-65% best moves.
//   3. Active ceiling at 85%: when running accuracy hits the cap, the
//      engine-best move is excluded for this turn.
//   4. Soft damp at 80-85%: best move's weight gets multiplied by 0.6 so
//      the bot starts mixing in #2 more often as it approaches the cap.
//   5. Floor at 65%: if running accuracy drops near the bottom, only the
//      best move is allowed for this turn — recover gracefully.
//   6. Rare inaccuracy injection (~6% per move after move 5): picks the
//      worst still-allowed option (capped at MAX_CP_LOSS), giving ~2-3
//      inaccuracies per 40-move game without ever being a blunder.
// ============================================================================
export function pickGmMove(candidates, runningAcc = 100, movesPlayed = 0, options = {}, rand = Math.random) {
  const defenseMode = !!options.defenseMode;
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1) {
    return { move: candidates[0].move, tier: 'best', cpLoss: 0 };
  }

  const head = candidates[0];

  // ----- (0) Mate-in-≤5: always deliver. No randomness, no override.
  if (head.mate !== undefined && head.mate !== null && head.mate > 0 && head.mate <= 5) {
    return { move: head.move, tier: 'best', cpLoss: 0, forced: true };
  }

  // Reference eval of the best move (mover-POV; cp larger = better).
  const bestCp = (head.mate !== undefined && head.mate !== null)
    ? (head.mate > 0 ? 1500 : -1500)
    : (head.cp ?? 0);

  const lossOf = (c) => {
    if (c.mate !== undefined && c.mate !== null) {
      return c.mate > 0 ? 0 : 100000; // missed forced mate = effectively infinite
    }
    return Math.max(0, bestCp - (c.cp ?? 0));
  };

  // ----- (1) Hard cp-loss cap → no blunders.
  const MAX_CP_LOSS = 75;
  const pool = [];
  const losses = [];
  for (const c of candidates) {
    const L = lossOf(c);
    if (L <= MAX_CP_LOSS) { pool.push(c); losses.push(L); }
  }
  if (pool.length === 0) { pool.push(head); losses.push(0); }

  // ----- (5) Accuracy floor: drift low → only best.
  if (runningAcc < 65 && pool.length > 1) {
    return { move: pool[0].move, tier: 'best', cpLoss: 0 };
  }

  // ----- (3) Active ceiling at 85%: exclude best entirely.
  //   Defense mode lifts this — the bot is trying to survive a lost game.
  let startIdx = 0;
  if (!defenseMode && runningAcc >= 85 && pool.length > 1) startIdx = 1;

  // ----- (4) Soft damp at 80-85%: down-weight best.
  //   Defense mode lifts this too.
  const bestDamp = (!defenseMode && runningAcc >= 80 && startIdx === 0) ? 0.55 : 1.0;

  // ----- (2) Smooth weights, tuned so top-2 lands around 70% of moves.
  //   Curve: non-best weight = exp(-loss / DECAY) * BASE
  //   With DECAY=35 BASE=0.85 a typical MultiPV-5 [0,10,25,50,70] cp distribution
  //   gives roughly P(best)~42%, P(#2)~27%, P(#3)~18%, P(#4)~9%, P(#5)~5%.
  //   Top-2 ≈ 69%. The other ~31% are still cp-bounded solid moves.
  const TIER_NAMES = ['best', 'good', 'natural', 'unnecessary', 'bad'];
  // Normal: DECAY=35, BASE=0.85 → top-2 ≈ 69%.
  // Defense: DECAY=25, BASE=0.70 → top-2 ≈ 80%.
  const DECAY = defenseMode ? 25  : 35;
  const BASE  = defenseMode ? 0.7 : 0.85;
  const weights = [];
  for (let i = startIdx; i < pool.length; i++) {
    if (i === startIdx) {
      weights.push(i === 0 ? bestDamp : 1.0);
    } else {
      weights.push(Math.exp(-losses[i] / DECAY) * BASE);
    }
  }

  // ----- (6) Inaccuracy injection. 6% normally, 5% in defense mode.
  const INJECT_RATE = defenseMode ? 0.05 : 0.06;
  if (movesPlayed >= 5 && rand() < INJECT_RATE && pool.length > 1) {
    const lastIdx = pool.length - 1;
    return {
      move: pool[lastIdx].move,
      tier: TIER_NAMES[lastIdx] ?? 'natural',
      cpLoss: losses[lastIdx]
    };
  }

  const total = weights.reduce((a, b) => a + b, 0);
  let r = rand() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r <= 0) {
      const idx = startIdx + i;
      return {
        move: pool[idx].move,
        tier: TIER_NAMES[idx] ?? 'natural',
        cpLoss: losses[idx]
      };
    }
  }
  return {
    move: pool[startIdx].move,
    tier: TIER_NAMES[startIdx] ?? 'best',
    cpLoss: losses[startIdx]
  };
}

// Original tier-based auto picker (still used by the manual "Auto pick" button).
// Targets ~70-78% bot accuracy with:
//   - 60% engine-best moves
//   - 40% human-like noise (good / natural / inaccuracy)
//   - 1-3 deliberate mistakes per game via injection
//   - Active feedback: if running accuracy strays above 80% it tilts harder
//     toward worse tiers; if it drops near 55% it tilts back toward best.
//
// runningAccuracy is the bot's current accuracy 0..100 (use 100 if no samples).
// movesPlayed lets us pace the mistake-injection budget across a game.
export function autoPickTier(samples, budget, runningAccuracy = 100, movesPlayed = 0, rand = Math.random) {
  const order = ['best', 'good', 'natural', 'unnecessary', 'bad'];

  // -- baseline distribution: 60% best, 40% non-best, weighted toward gentle errors
  let weights = [0.60, 0.20, 0.12, 0.05, 0.03];

  // -- active feedback against the 80% ceiling
  if (runningAccuracy > 85)      weights = [0.20, 0.20, 0.25, 0.20, 0.15];
  else if (runningAccuracy > 80) weights = [0.40, 0.22, 0.18, 0.12, 0.08];

  // -- 50% hard floor: if drifting low, snap back to best-heavy
  if (runningAccuracy < 55)      weights = [0.88, 0.08, 0.03, 0.01, 0.00];
  else if (runningAccuracy < 65) weights = [0.75, 0.15, 0.07, 0.02, 0.01];

  // -- Mistake injection: ~7% per move, paced after first 5 moves and only
  //    when accuracy is healthy enough that a mistake won't crash the floor.
  //    Over a 40-move game this lands ~2-3 deliberate mistakes.
  if (movesPlayed >= 5 && runningAccuracy > 62 && rand() < 0.07) {
    return rand() < 0.7 ? 'unnecessary' : 'bad';
  }

  // -- Weighted roll, but skip tiers that would cross the hard 50% floor.
  let r = rand();
  let cum = 0;
  for (let i = 0; i < order.length; i++) {
    cum += weights[i];
    if (r <= cum) {
      const tier = order[i];
      // Respect budget + hard floor; if violated, walk one tier safer.
      let pick = tier;
      while (pick !== 'best') {
        const gate = tierAllowedHard(pick, samples, budget);
        if (gate.allowed) return pick;
        pick = order[order.indexOf(pick) - 1];
      }
      return 'best';
    }
  }
  return 'best';
}

// Hard-only gate (budget + 50% floor). Used by the auto picker; the manual
// 80% gate stays in tierAllowed() so the UI keeps its visible lock behavior.
export function tierAllowedHard(tier, samples, budget) {
  if (budget + tierCost(tier) < 0) return { allowed: false, reason: 'budget' };
  const projected = projectedAccuracy(samples, tier);
  if (projected < 50) return { allowed: false, reason: 'floor50' };
  return { allowed: true, projected };
}
