// Classify a played move by centipawn loss relative to the engine's best
// available move at that position. Returns { key, label, color, icon }.

export const PIECE_VALUES = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

// Heuristic Static Exchange Evaluation around the move's target square.
// Returns the net material change in centipawns for the side that moved.
// Positive = they gained material, negative = they sacrificed.
export function staticExchangeNet(chessAfterMove, move) {
  const board = chessAfterMove.board();
  const sq = move.to;
  const file = sq.charCodeAt(0) - 97;
  const rank = 8 - parseInt(sq[1], 10);
  let net = 0;
  if (move.captured) net += PIECE_VALUES[move.captured];
  // Subtract the moving piece's value if it's currently attacked and undefended-enough.
  const piece = board[rank]?.[file];
  if (!piece) return net;
  const attackerColor = piece.color === 'w' ? 'b' : 'w';
  const attackers = squareAttackers(chessAfterMove, sq, attackerColor);
  const defenders = squareAttackers(chessAfterMove, sq, piece.color);
  if (attackers.length > defenders.length || (attackers.length === defenders.length && attackers.length > 0)) {
    net -= PIECE_VALUES[piece.type];
  }
  return net;
}

function squareAttackers(chess, sq, color) {
  // chess.js exposes attackers via .attackers(square, color) in beta builds.
  if (typeof chess.attackers === 'function') {
    try { return chess.attackers(sq, color) || []; } catch {}
  }
  return [];
}

export const LABELS = {
  brilliant:   { label: 'Brilliant',    color: '#1bb5d6', icon: '✦'  },
  best:        { label: 'Best',         color: '#62b541', icon: '✓✓' },
  excellent:   { label: 'Excellent',    color: '#9ad17f', icon: '✓'  },
  good:        { label: 'Good',         color: '#cfcfcf', icon: '△'  },
  inaccuracy:  { label: 'Inaccuracy',   color: '#f2c14e', icon: '⚠'  },
  mistake:     { label: 'Mistake',      color: '#f08c3a', icon: '✗'  },
  blunder:     { label: 'Blunder',      color: '#d8453a', icon: '✗✗' },
  miss:        { label: 'Miss',         color: '#d8453a', icon: '✗'  },
  unnecessary: { label: 'Unnecessary',  color: '#888',    icon: '○'  },
  forced:      { label: 'Forced',       color: '#7a7aff', icon: '!'  },
  book:        { label: 'Book',         color: '#a07a52', icon: '♙'  }
};

// Classify by WIN-PERCENT loss (Chesskit / Lichess methodology), not cp loss.
// wpBefore / wpAfter are 0..100 from the mover's POV.
// extras = { sacrifice, missedMate, forced, neutral, book }
export function classify(wpBefore, wpAfter, extras = {}) {
  if (extras.forced) return { key: 'forced', ...LABELS.forced };
  if (extras.book)   return { key: 'book', ...LABELS.book };

  const loss = Math.max(0, wpBefore - wpAfter);

  if (extras.missedMate && loss > 10) return { key: 'miss', ...LABELS.miss };

  // Brilliant: a real sacrifice that is also engine-best.
  if (extras.sacrifice && loss <= 2) return { key: 'brilliant', ...LABELS.brilliant };

  // Unnecessary: shuffle that doesn't change winning chances.
  if (extras.neutral && loss < 1.5) return { key: 'unnecessary', ...LABELS.unnecessary };

  // Lichess-style win-percent thresholds.
  if (loss < 1)   return { key: 'best',       ...LABELS.best };
  if (loss < 2)   return { key: 'excellent',  ...LABELS.excellent };
  if (loss < 5)   return { key: 'good',       ...LABELS.good };
  if (loss < 10)  return { key: 'inaccuracy', ...LABELS.inaccuracy };
  if (loss < 20)  return { key: 'mistake',    ...LABELS.mistake };
  return { key: 'blunder', ...LABELS.blunder };
}
