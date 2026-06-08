import { useMemo } from 'react';
import { Chess } from 'chess.js';
import {
  BUDGET, tierAllowed, naturalMove, tierCost
} from '../utils/imperfectionLayer.js';

const TIERS = [
  { key: 'best',        label: 'Best',        color: '#62b541' },
  { key: 'good',        label: 'Good',        color: '#9ad17f' },
  { key: 'natural',     label: 'Natural',     color: '#cfcfcf' },
  { key: 'unnecessary', label: 'Unnecessary', color: '#888'    },
  { key: 'bad',         label: 'Bad',         color: '#d8453a' }
];

// candidates: top-5 MultiPV from bot worker, each { move (UCI), pv, cp, mate }
// fen: current position (bot to move)
// onHover(uciMove | null) → render arrow on board
// onConfirm(tier, sanMove)
export default function MoveSelector({
  candidates = [],
  fen,
  samples,
  budget,
  onHover,
  onConfirm,
  panic
}) {
  const moveForTier = useMemo(() => {
    const map = {};
    map.best        = candidates[0]?.move;
    map.good        = candidates[1]?.move;
    map.unnecessary = candidates[3]?.move;
    map.bad         = candidates[4]?.move ?? candidates[3]?.move;
    if (fen) {
      try {
        const san = naturalMove(fen);
        if (san) {
          const tmp = new Chess(fen);
          const mv = tmp.move(san);
          if (mv) map.natural = mv.from + mv.to + (mv.promotion ?? '');
        }
      } catch {}
    }
    if (!map.natural) map.natural = candidates[2]?.move;
    return map;
  }, [candidates, fen]);

  const handleHover = (tier) => onHover?.(moveForTier[tier]);
  const handleLeave = () => onHover?.(null);

  const handleClick = (tier) => {
    const uci = moveForTier[tier];
    if (!uci) return;
    onConfirm?.(tier, uci);
  };

  const budgetPct = Math.max(0, Math.min(100, (budget / BUDGET.start) * 100));

  if (panic) {
    return (
      <div className="card selector">
        <h3>Move selector</h3>
        <div className="panic-banner">⚠ Panic mode — forced best move</div>
      </div>
    );
  }

  return (
    <div className="card selector" onMouseLeave={handleLeave}>
      <h3>Move selector</h3>
      <div className="selector-btns">
        {TIERS.map((t) => {
          const gate = tierAllowed(t.key, samples, budget);
          const noMove = !moveForTier[t.key];
          const disabled = !gate.allowed || noMove;
          return (
            <button
              key={t.key}
              data-tier={t.key}
              className="selector-btn"
              disabled={disabled}
              onMouseEnter={() => !disabled && handleHover(t.key)}
              onClick={() => !disabled && handleClick(t.key)}
              title={
                disabled
                  ? gate.reason === 'budget' ? 'Out of budget'
                  : gate.reason === 'floor50' ? 'Would drop bot below 50% accuracy'
                  : gate.reason === 'floor80' ? 'Would drop bot below 80% accuracy'
                  : 'No move available'
                  : `${t.label} (cost ${Math.abs(tierCost(t.key))})`
              }
            >
              {t.label}
            </button>
          );
        })}
      </div>
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--muted)', marginBottom: 4 }}>
          <span>Budget</span><span>{Math.round(budget)} / {BUDGET.start}</span>
        </div>
        <div className="budget-bar"><div className="budget-fill" style={{ width: `${budgetPct}%` }} /></div>
      </div>
    </div>
  );
}
