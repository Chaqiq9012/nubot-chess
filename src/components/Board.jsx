import { Chessboard } from 'react-chessboard';
import { useMemo, useState, useCallback } from 'react';
import { Chess } from 'chess.js';

const PROMO_PIECES = [
  { key: 'q', label: 'Queen',  white: '♕', black: '♛' },
  { key: 'r', label: 'Rook',   white: '♖', black: '♜' },
  { key: 'b', label: 'Bishop', white: '♗', black: '♝' },
  { key: 'n', label: 'Knight', white: '♘', black: '♞' }
];

function isPromotionTarget(fen, from, to) {
  try {
    const g = new Chess(fen);
    const piece = g.get(from);
    if (!piece || piece.type !== 'p') return false;
    if (piece.color === 'w' && to[1] === '8') return true;
    if (piece.color === 'b' && to[1] === '1') return true;
    return false;
  } catch { return false; }
}

// arrows: [{ from, to, color }]
export default function Board({
  fen,
  orientation = 'white',
  arrows = [],
  onDrop,
  draggable = true,
  boardKey = 0
}) {
  const [selected, setSelected] = useState(null);
  // Click-to-move promotion picker: { from, to, color } or null.
  const [clickPromo, setClickPromo] = useState(null);

  const customArrows = useMemo(
    () => arrows.filter((a) => a?.from && a?.to).map((a) => [a.from, a.to, a.color || '#3a9b3a']),
    [arrows]
  );

  const squareStyles = useMemo(() => {
    if (!selected) return {};
    const styles = {};
    try {
      const g = new Chess(fen);
      const moves = g.moves({ square: selected, verbose: true });
      if (!moves.length) return {};
      styles[selected] = { background: 'rgba(255, 255, 0, 0.25)' };
      for (const m of moves) {
        styles[m.to] = m.captured
          ? {
              background:
                'radial-gradient(circle, transparent 60%, rgba(0,0,0,0.45) 62%, rgba(0,0,0,0.45) 70%, transparent 72%)'
            }
          : {
              background:
                'radial-gradient(circle, rgba(0,0,0,0.32) 18%, transparent 22%)'
            };
      }
    } catch {}
    return styles;
  }, [selected, fen]);

  const handleSquareClick = useCallback(
    (square) => {
      if (!draggable) { setSelected(null); return; }
      try {
        const g = new Chess(fen);
        if (selected && selected !== square) {
          const moves = g.moves({ square: selected, verbose: true });
          const target = moves.find((m) => m.to === square);
          if (target) {
            if (target.promotion) {
              // Defer the move — wait for piece pick.
              setClickPromo({ from: selected, to: square, color: g.get(selected).color });
              return;
            }
            onDrop?.({ from: selected, to: square });
            setSelected(null);
            return;
          }
        }
        const piece = g.get(square);
        if (piece && piece.color === g.turn()) setSelected(square);
        else setSelected(null);
      } catch { setSelected(null); }
    },
    [selected, fen, draggable, onDrop]
  );

  const finishClickPromo = (promoKey) => {
    if (!clickPromo) return;
    onDrop?.({ from: clickPromo.from, to: clickPromo.to, promotion: promoKey });
    setClickPromo(null);
    setSelected(null);
  };

  return (
    <div className="board-wrap">
      <Chessboard
        key={boardKey}
        position={fen}
        boardOrientation={orientation}
        onPieceDrop={(from, to) => {
          setSelected(null);
          if (!onDrop) return false;
          // Plain (non-promotion) drops. Promotion drops are handled by
          // onPromotionPieceSelect below.
          if (isPromotionTarget(fen, from, to)) return false;
          return onDrop({ from, to });
        }}
        onSquareClick={handleSquareClick}
        onPromotionCheck={(from, to, piece) => {
          if (!piece || piece[1] !== 'P') return false;
          return (piece[0] === 'w' && to[1] === '8') || (piece[0] === 'b' && to[1] === '1');
        }}
        onPromotionPieceSelect={(piece, from, to) => {
          if (!piece || !from || !to) return false;
          const promo = piece[1].toLowerCase(); // 'wQ' → 'q'
          const ok = onDrop?.({ from, to, promotion: promo });
          return !!ok;
        }}
        arePiecesDraggable={draggable}
        customArrows={customArrows}
        customSquareStyles={squareStyles}
        customDarkSquareStyle={{ backgroundColor: '#769656' }}
        customLightSquareStyle={{ backgroundColor: '#eeeed2' }}
        customBoardStyle={{ borderRadius: 4, boxShadow: '0 8px 24px rgba(0,0,0,.35)' }}
        animationDuration={200}
      />

      {clickPromo && (
        <div className="promo-overlay" onClick={() => setClickPromo(null)}>
          <div className="promo-picker" onClick={(e) => e.stopPropagation()}>
            <div className="promo-title">Promote to…</div>
            <div className="promo-grid">
              {PROMO_PIECES.map((p) => (
                <button
                  key={p.key}
                  className="promo-piece"
                  onClick={() => finishClickPromo(p.key)}
                  aria-label={p.label}
                >
                  <span className="promo-glyph">
                    {clickPromo.color === 'w' ? p.white : p.black}
                  </span>
                  <span className="promo-label">{p.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
