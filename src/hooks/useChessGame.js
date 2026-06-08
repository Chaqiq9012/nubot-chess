// Owns the chess.js game state, move history, FEN history, and a
// "viewing index" so the user can scroll back through the game while
// it's still being played.

import { useCallback, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function useChessGame(playerColor = 'w') {
  const gameRef = useRef(new Chess());
  const [history, setHistory] = useState([]);          // verbose move list
  const [fens, setFens] = useState([START_FEN]);       // fen[i] = position BEFORE move i
  const [viewIndex, setViewIndex] = useState(0);       // 0 = start, N = after move N
  const [, force] = useState(0);

  const fen = gameRef.current.fen();
  const turn = gameRef.current.turn();
  const isGameOver = gameRef.current.isGameOver();
  const isPlayerTurn = turn === playerColor;

  const playMove = useCallback((moveInput) => {
    try {
      const move = gameRef.current.move(moveInput);
      if (!move) return null;
      setHistory((h) => [...h, move]);
      setFens((f) => [...f, gameRef.current.fen()]);
      setViewIndex((vi) => vi + 1);  // auto-follow live
      force((x) => x + 1);
      return move;
    } catch { return null; }
  }, []);

  const goTo = useCallback((index) => {
    setViewIndex(Math.max(0, Math.min(index, history.length)));
  }, [history.length]);

  // Pop n plies. Returns the moves that were undone (newest-first).
  const undo = useCallback((n = 1) => {
    const undone = [];
    for (let i = 0; i < n; i++) {
      const m = gameRef.current.undo();
      if (!m) break;
      undone.push(m);
    }
    if (!undone.length) return [];
    setHistory((h) => h.slice(0, h.length - undone.length));
    setFens((f) => f.slice(0, f.length - undone.length));
    setViewIndex((vi) => Math.max(0, vi - undone.length));
    force((x) => x + 1);
    return undone;
  }, []);

  const reset = useCallback(() => {
    gameRef.current = new Chess();
    setHistory([]); setFens([START_FEN]); setViewIndex(0);
    force((x) => x + 1);
  }, []);

  const viewingFen = fens[viewIndex] ?? fen;
  const viewingMove = viewIndex > 0 ? history[viewIndex - 1] : null;
  const isLive = viewIndex === history.length;

  const result = useMemo(() => {
    if (!isGameOver) return null;
    if (gameRef.current.isCheckmate()) {
      return { winner: turn === 'w' ? 'b' : 'w', reason: 'checkmate' };
    }
    if (gameRef.current.isStalemate()) return { winner: 'draw', reason: 'stalemate' };
    if (gameRef.current.isThreefoldRepetition()) return { winner: 'draw', reason: 'repetition' };
    if (gameRef.current.isInsufficientMaterial()) return { winner: 'draw', reason: 'material' };
    if (gameRef.current.isDraw()) return { winner: 'draw', reason: '50-move' };
    return null;
  }, [isGameOver, turn]);

  return {
    fen, viewingFen, viewingMove, viewIndex, isLive,
    turn, isPlayerTurn, isGameOver, result,
    history, fens, playMove, goTo, reset, undo
  };
}
