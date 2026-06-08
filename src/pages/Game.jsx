import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Chess } from 'chess.js';

import Board from '../components/Board.jsx';
import EvalBar from '../components/EvalBar.jsx';
import MoveList from '../components/MoveList.jsx';
import MoveSelector from '../components/MoveSelector.jsx';
import PlayerInfo from '../components/PlayerInfo.jsx';

import { useChessGame } from '../hooks/useChessGame.js';
import { useAccuracy } from '../hooks/useAccuracy.js';
import { useBotEngine, useAnalysisEngine } from '../hooks/useStockfish.js';

import {
  BUDGET, tierCost, autoPickTier, naturalMove, pickGmMove
} from '../utils/imperfectionLayer.js';
import { botFill, nextPanicState } from '../utils/panicMode.js';
import { winPercentForMover } from '../utils/accuracyCalc.js';
import { playForMove } from '../utils/sounds.js';
import { staticExchangeNet } from '../utils/moveLabels.js';

// chess.js gives SAN; the worker speaks UCI. Convert.
function uciToSan(fen, uci) {
  try {
    const g = new Chess(fen);
    const m = g.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci[4] : undefined
    });
    return m?.san ?? null;
  } catch { return null; }
}

// Count how many times the given position-key (board + turn + castling + ep)
// has appeared in a list of FENs. We strip the half-move/full-move counters
// because they don't affect repetition.
function positionKey(fen) {
  return fen.split(' ').slice(0, 4).join(' ');
}
function repetitionCount(fens, candidateFen) {
  const target = positionKey(candidateFen);
  let n = 0;
  for (const f of fens) if (positionKey(f) === target) n++;
  return n;
}

// Simulate a UCI move on a fen and return the resulting fen (or null).
function fenAfterUci(fen, uci) {
  try {
    const g = new Chess(fen);
    const ok = g.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci[4] : undefined
    });
    return ok ? g.fen() : null;
  } catch { return null; }
}

// Find the first MultiPV candidate that does NOT lead to a repeated position.
// Returns { move, idx } or null if every candidate repeats.
function firstNonRepeatingCandidate(candidates, fens, fromFen) {
  for (let i = 0; i < candidates.length; i++) {
    const after = fenAfterUci(fromFen, candidates[i].move);
    if (!after) continue;
    if (repetitionCount(fens, after) === 0) return { move: candidates[i].move, idx: i };
  }
  return null;
}

// Map a tier name to a concrete UCI move from the bot's MultiPV-5 list,
// using the Natural heuristic for the "natural" tier.
function pickUciForTier(tier, candidates, fen) {
  if (tier === 'natural') {
    try {
      const san = naturalMove(fen);
      if (san) {
        const tmp = new Chess(fen);
        const mv = tmp.move(san);
        if (mv) return mv.from + mv.to + (mv.promotion ?? '');
      }
    } catch {}
  }
  const idx = { best: 0, good: 1, natural: 2, unnecessary: 3, bad: 4 }[tier] ?? 0;
  return candidates[idx]?.move ?? candidates[0]?.move ?? null;
}

// Convert side-to-move cp to white POV.
function toWhiteCp(cp, mate, sideToMove) {
  if (mate !== undefined && mate !== null) {
    const m = sideToMove === 'w' ? mate : -mate;
    return { cp: null, mate: m };
  }
  return { cp: sideToMove === 'w' ? cp : -cp, mate: null };
}

export default function Game() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const PLAYER_COLOR = params.get('color') === 'b' ? 'b' : 'w';
  const game = useChessGame(PLAYER_COLOR);
  const acc = useAccuracy();

  // Per-ply analysis snapshots, normalized to white POV.
  // evalSeries[i] = eval at ply i (i=0 start, i=1 after first move, ...).
  const [evalSeries, setEvalSeries] = useState([{ cp: 20, mate: null, best: null }]);
  const [labels, setLabels] = useState([]);          // labels[i] for history[i]
  const [botCandidates, setBotCandidates] = useState([]);
  const [budget, setBudget] = useState(BUDGET.start);
  const [panic, setPanic] = useState(false);
  const [hoverArrow, setHoverArrow] = useState(null);
  const [botThinking, setBotThinking] = useState(false);
  const [resigned, setResigned] = useState(false);
  // tier picked per bot ply, indexed by history ply number (sparse).
  const [botTierByPly, setBotTierByPly] = useState({});
  const [flipped, setFlipped] = useState(false);
  // { tier, uci, candidates } when bot wants to repeat — waiting for player decision.
  const [drawPrompt, setDrawPrompt] = useState(null);
  // Defense mode: player-controlled hint that bot is losing.
  // ON → tighter weights (top-2 ≈ 80%), no accuracy ceiling, 5% mistake rate.
  const [defenseMode, setDefenseMode] = useState(false);

  const bot = useBotEngine();

  // The analysis worker fires for every position the game lands on.
  // We use a ref-based callback so the worker hook doesn't re-subscribe.
  const analysisStateRef = useRef({ fenQueue: [], ply: 0, prevCpWhite: 0 });

  const handleAnalysis = useCallback((res) => {
    const job = analysisStateRef.current.pending;
    if (!job) return;
    analysisStateRef.current.pending = null;

    const { ply, fenBefore, fenAfter, sideToMoveAfter, mover, isInitial } = job;
    const wCp = toWhiteCp(res.cp ?? 0, res.mate, sideToMoveAfter);
    const evalEntry = {
      cp: wCp.cp ?? (wCp.mate > 0 ? 1500 : -1500),
      mate: wCp.mate,
      best: res.best
    };

    setEvalSeries((s) => {
      const next = [...s];
      next[ply] = evalEntry;
      return next;
    });

    // Panic trigger — ONLY when the bot is losing.
    // 1. Compute the bot's fill (eval-bar % from bot's perspective).
    // 2. Bot is "losing" iff its own fill < 0.5 (i.e., it's behind on eval).
    // 3. Only then do we feed the player's fill into the hysteresis check.
    //    When bot is winning, we feed 0 so panic state cleanly resets.
    const bFill = botFill(evalEntry.cp, evalEntry.mate, PLAYER_COLOR);
    const playerFill = 1 - bFill;
    const botIsLosing = bFill < 0.5;
    setPanic((p) => nextPanicState(p, botIsLosing ? playerFill : 0));

    if (isInitial) return;

    // Convert everything to win-percent from the mover's POV.
    const wpAfter  = winPercentForMover(evalEntry.cp, evalEntry.mate, mover);
    const wpBefore = job.wpBeforeMover ?? 50;
    const wpPrev   = job.wpPrevMover   ?? wpBefore;
    const wpLoss   = Math.max(0, wpBefore - wpAfter);

    const extras = {
      forced: job.forced,
      neutral: Math.abs(wpAfter - wpBefore) < 0.8 && Math.abs(wpAfter - 50) < 15,
      missedMate: job.bestWasMate && wpLoss > 10,
      sacrifice: job.sacrifice
    };

    const sample = acc.record({
      side: mover,
      wpBefore, wpAfter, wpPrev,
      extras,
      ply
    });

    setLabels((L) => {
      const next = [...L];
      next[ply - 1] = sample.label;
      return next;
    });
  }, [acc]);

  const analysis = useAnalysisEngine(handleAnalysis);

  // Track the "cp before the move" for the side that's about to move,
  // refreshed whenever evalSeries grows. Used by the next analysis call.
  const lastWhiteCp = evalSeries[evalSeries.length - 1]?.cp ?? 0;
  const lastWhiteMate = evalSeries[evalSeries.length - 1]?.mate ?? null;

  // Kick the analysis worker on every new position.
  const lastAnalyzedFenRef = useRef(null);
  useEffect(() => {
    if (!analysis.ready) return;
    const targetFen = game.fen;
    if (lastAnalyzedFenRef.current === targetFen) return;
    lastAnalyzedFenRef.current = targetFen;

    const ply = game.history.length;
    const isInitial = ply === 0;
    const mover = isInitial ? null : (game.turn === 'w' ? 'b' : 'w');
    const sideToMoveAfter = game.turn;

    // Win-percent from mover's POV BEFORE the move = wp of the position they faced.
    const prevWhite = isInitial ? null : evalSeries[ply - 1];
    const wpBeforeMover = isInitial
      ? 50
      : winPercentForMover(prevWhite?.cp ?? 0, prevWhite?.mate, mover);
    const prevPrev = ply >= 2 ? evalSeries[ply - 2] : prevWhite;
    const wpPrevMover = isInitial
      ? 50
      : winPercentForMover(prevPrev?.cp ?? 0, prevPrev?.mate, mover);

    // Was the just-played move forced (panic)?
    const lastMove = isInitial ? null : game.history[ply - 1];
    const forced = !isInitial && mover !== PLAYER_COLOR && lastMove?.__forced === true;

    analysisStateRef.current.pending = {
      ply,
      fenBefore: ply > 0 ? game.fens[ply - 1] : null,
      fenAfter: targetFen,
      sideToMoveAfter,
      mover,
      isInitial,
      wpBeforeMover,
      wpPrevMover,
      forced,
      sacrifice: isInitial ? false : (() => {
        try {
          const after = new Chess(targetFen);
          const net = staticExchangeNet(after, lastMove);
          return net <= -200;       // gave up at least a minor piece's worth
        } catch { return false; }
      })(),
      bestWasMate: false
    };
    analysis.analyze(targetFen, 18);
    setHoverArrow(null);
  }, [game.fen, game.history, game.fens, game.turn, analysis, evalSeries]);

  // Bot turn handler — auto-plays after a short delay so the move-selector
  // panel briefly shows the options. Manual click on the panel cancels the
  // auto-play and uses the manual pick instead.
  const playingBotRef = useRef(false);
  const autoPlayTimerRef = useRef(null);

  useEffect(() => {
    if (game.isGameOver || resigned) return;
    if (game.isPlayerTurn) return;
    if (!bot.ready) return;
    if (playingBotRef.current) return;

    playingBotRef.current = true;
    setBotThinking(true);
    setBotCandidates([]);

    bot.think(game.fen, 11).then((res) => {
      setBotCandidates(res.multipv ?? []);
      setBotThinking(false);
      playingBotRef.current = false;

      const candidates = res.multipv ?? [];
      if (!candidates.length) return;

      if (panic) {
        const best = candidates[0]?.move ?? res.best;
        if (best) confirmBotTier('best', best, true);
        return;
      }

      // Grandmaster-flavored auto-play: cp-bounded picker, no blunders.
      const botSamples = acc.samples.filter(s => s.side !== PLAYER_COLOR);
      const runningAcc = acc.accuracy[PLAYER_COLOR === 'w' ? 'black' : 'white'];
      const movesPlayed = botSamples.length;
      const pick = pickGmMove(candidates, runningAcc, movesPlayed, { defenseMode });
      if (!pick) return;
      // Mate-in-≤5 picks are forced — play them immediately, no override window.
      if (pick.forced) { confirmBotTier(pick.tier, pick.move, true); return; }

      // Repetition guard: if the pick would land on a position we've already
      // been in, ask the player whether they accept a draw. If declined, the
      // bot will be steered onto the first non-repeating candidate.
      const afterFen = fenAfterUci(game.fen, pick.move);
      const repeats = afterFen ? repetitionCount(game.fens, afterFen) : 0;
      if (repeats >= 1) {
        setDrawPrompt({ tier: pick.tier, uci: pick.move, candidates });
        return;
      }

      autoPlayTimerRef.current = setTimeout(() => {
        autoPlayTimerRef.current = null;
        confirmBotTier(pick.tier, pick.move, false);
      }, 650);
    });
    // confirmBotTier referenced from closure; eslint-disable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.fen, game.isPlayerTurn, game.isGameOver, bot.ready, panic, resigned]);

  // Cancel auto-play on cleanup / unmount.
  useEffect(() => () => {
    if (autoPlayTimerRef.current) clearTimeout(autoPlayTimerRef.current);
  }, []);

  // Apply a chosen tier from MoveSelector (or auto in panic).
  const confirmBotTier = useCallback((tier, uci, isForced = false) => {
    if (!uci) return;
    if (autoPlayTimerRef.current) { clearTimeout(autoPlayTimerRef.current); autoPlayTimerRef.current = null; }
    const san = uciToSan(game.fen, uci);
    if (!san) return;
    const m = game.playMove(san);
    if (!m) return;
    // Annotate forced moves so the analysis pass labels them "Forced".
    if (isForced) m.__forced = true;
    const inCheck = (new Chess(game.fens[game.fens.length - 1] || '')).inCheck?.() ?? false;
    playForMove(m, inCheck, false);
    setBudget((b) => Math.max(0, b + tierCost(tier)));
    setBotTierByPly((map) => ({ ...map, [game.history.length + 1]: tier }));
    setBotCandidates([]);
  }, [game]);

  // ----- Resign / Home / Takeback ------------------------------------------
  // ----- Draw offer handling --------------------------------------------
  const acceptDraw = useCallback(() => {
    if (!drawPrompt) return;
    const { tier, uci } = drawPrompt;
    setDrawPrompt(null);
    confirmBotTier(tier, uci, false);
  }, [drawPrompt, confirmBotTier]);

  const declineDraw = useCallback(() => {
    if (!drawPrompt) return;
    const { candidates } = drawPrompt;
    setDrawPrompt(null);
    // Steer onto the first cp-bounded candidate that doesn't repeat.
    const alt = firstNonRepeatingCandidate(candidates, game.fens, game.fen);
    if (alt) {
      const tier = ['best','good','natural','unnecessary','bad'][alt.idx] ?? 'best';
      confirmBotTier(tier, alt.move, false);
    } else {
      // No non-repeating move available — play original pick to keep the game flowing.
      confirmBotTier(drawPrompt.tier, drawPrompt.uci, false);
    }
  }, [drawPrompt, game.fens, game.fen, confirmBotTier]);

  const onResign = useCallback(() => {
    if (game.isGameOver || resigned) return;
    setResigned(true);
  }, [game.isGameOver, resigned]);

  // Step back: undo until it's the player's turn again with a different
  // position to try (typically 2 plies: bot reply + your last move).
  const onTakeback = useCallback(() => {
    if (resigned || game.isGameOver) return;
    // How many plies to undo so the player can replay their last move.
    let n = 0;
    if (game.isPlayerTurn) {
      // Player to move now → undo bot's reply + player's own last move.
      n = game.history.length >= 2 ? 2 : 1;
    } else {
      // Bot to move → undo just the player's last move.
      n = game.history.length >= 1 ? 1 : 0;
    }
    if (!n) return;
    const startPly = game.history.length;
    const undone = game.undo(n);
    if (!undone.length) return;
    const newPly = startPly - undone.length;

    // Refund budget for any bot tiers in the undone range.
    setBotTierByPly((map) => {
      const next = { ...map };
      let refund = 0;
      for (let p = newPly + 1; p <= startPly; p++) {
        if (next[p]) {
          refund += Math.abs(tierCost(next[p]));
          delete next[p];
        }
      }
      if (refund) setBudget((b) => Math.min(BUDGET.start, b + refund));
      return next;
    });
    setLabels((L) => L.slice(0, newPly));
    setEvalSeries((s) => s.slice(0, newPly + 1));
    acc.trimToPly(newPly);
    setHoverArrow(null);
    setBotCandidates([]);
    // Reset the analysis fen-dedupe so the engine re-runs on the restored fen.
    lastAnalyzedFenRef.current = null;
  }, [game, resigned, acc]);

  // Selector confirm (player chooses for the bot — the spec's UI).
  const onSelectorConfirm = useCallback((tier, uci) => {
    confirmBotTier(tier, uci, false);
  }, [confirmBotTier]);

  // Auto button (or you can wire to a key) — picks weighted random over allowed tiers.
  const onAutoPick = useCallback(() => {
    const botSamples = acc.samples.filter(s => s.side !== PLAYER_COLOR);
    const runningAcc = acc.accuracy[PLAYER_COLOR === 'w' ? 'black' : 'white'];
    const tier = autoPickTier(botSamples, budget, runningAcc, botSamples.length);
    const uci = pickUciForTier(tier, botCandidates, game.fen);
    confirmBotTier(tier, uci ?? botCandidates[0]?.move, false);
  }, [acc.samples, acc.accuracy, budget, botCandidates, confirmBotTier, game.fen, PLAYER_COLOR]);

  // Player move from board drag.
  const onPlayerDrop = useCallback(({ from, to, promotion }) => {
    if (!game.isPlayerTurn || game.isGameOver || resigned) return false;
    const move = game.playMove({ from, to, promotion });
    if (!move) return false;
    playForMove(move, false, false);
    if (drawPrompt) setDrawPrompt(null); // player moved → prompt is stale
    return true;
  }, [game, resigned, drawPrompt]);

  // Arrows: green = played move on viewed ply, red = best alternative.
  const arrows = useMemo(() => {
    const out = [];
    if (game.viewIndex > 0) {
      const m = game.history[game.viewIndex - 1];
      if (m) out.push({ from: m.from, to: m.to, color: '#3a9b3a' });
      const ev = evalSeries[game.viewIndex];
      const evBefore = evalSeries[game.viewIndex - 1];
      const playedLabel = labels[game.viewIndex - 1];
      if (evBefore?.best && playedLabel && ['mistake', 'blunder', 'miss', 'inaccuracy'].includes(playedLabel.key)) {
        const b = evBefore.best;
        if (b && (b.slice(0, 2) !== m.from || b.slice(2, 4) !== m.to)) {
          out.push({ from: b.slice(0, 2), to: b.slice(2, 4), color: '#d8453a' });
        }
      }
    }
    if (hoverArrow && hoverArrow.length >= 4) {
      out.push({ from: hoverArrow.slice(0, 2), to: hoverArrow.slice(2, 4), color: '#3a8fff' });
    }
    return out;
  }, [game.viewIndex, game.history, evalSeries, labels, hoverArrow]);

  // Best-was caption when reviewing a mistake or worse.
  const bestWasText = useMemo(() => {
    if (game.viewIndex === 0) return null;
    const label = labels[game.viewIndex - 1];
    if (!label || !['mistake', 'blunder', 'miss'].includes(label.key)) return null;
    const before = evalSeries[game.viewIndex - 1];
    if (!before?.best) return null;
    const san = uciToSan(game.fens[game.viewIndex - 1], before.best);
    if (!san) return null;
    return san;
  }, [game.viewIndex, game.fens, labels, evalSeries]);

  // Endgame → review
  useEffect(() => {
    if (!game.isGameOver && !resigned) return;
    const result = resigned
      ? { winner: PLAYER_COLOR === 'w' ? 'b' : 'w', reason: 'resignation' }
      : game.result;
    const payload = {
      history: game.history.map(m => ({ san: m.san, from: m.from, to: m.to, captured: m.captured, color: m.color })),
      fens: game.fens,
      labels,
      evalSeries,
      accuracy: acc.accuracy,
      result
    };
    try { sessionStorage.setItem('nubot:lastGame', JSON.stringify(payload)); } catch {}
  }, [game.isGameOver, resigned, game.history, game.fens, labels, evalSeries, acc.accuracy, game.result, PLAYER_COLOR]);

  const lastPlayerLabel = useMemo(() => {
    for (let i = labels.length - 1; i >= 0; i--) {
      if (game.history[i]?.color === PLAYER_COLOR) return labels[i];
    }
    return null;
  }, [labels, game.history]);

  const lastBotLabel = useMemo(() => {
    for (let i = labels.length - 1; i >= 0; i--) {
      if (game.history[i]?.color !== PLAYER_COLOR) return labels[i];
    }
    return null;
  }, [labels, game.history]);

  const gameEnded = game.isGameOver || resigned;
  const isBotTurn = !game.isPlayerTurn && !gameEnded;

  const effectiveResult = resigned
    ? { winner: PLAYER_COLOR === 'w' ? 'b' : 'w', reason: 'resignation' }
    : game.result;

  return (
    <div className="game">
      <EvalBar
        cp={lastWhiteCp}
        mate={lastWhiteMate}
        playerColor={(PLAYER_COLOR === 'w') !== flipped ? 'w' : 'b'}
      />

      <div className="center-col">
        <PlayerInfo
          name="NuBot"
          subtitle={botThinking ? 'Thinking…' : (panic ? 'Panic mode' : 'Ready')}
          accuracy={acc.accuracy[PLAYER_COLOR === 'w' ? 'black' : 'white']}
          lastLabel={lastBotLabel}
          avatar="♚"
        />
        <Board
          fen={game.viewingFen}
          orientation={(PLAYER_COLOR === 'w') !== flipped ? 'white' : 'black'}
          arrows={arrows}
          onDrop={onPlayerDrop}
          draggable={game.isLive && game.isPlayerTurn && !game.isGameOver}
          boardKey={game.history.length}
        />
        {bestWasText && (
          <div className="best-caption">
            Best was: <b>{bestWasText}</b>
          </div>
        )}
        <PlayerInfo
          name="You"
          subtitle={game.isPlayerTurn ? 'Your move' : 'Waiting'}
          accuracy={acc.accuracy[PLAYER_COLOR === 'w' ? 'white' : 'black']}
          lastLabel={lastPlayerLabel}
          avatar="♔"
        />
      </div>

      <div className="right-col">
        <div className="action-row">
          <button className="icon-btn" onClick={() => navigate('/')} title="Home">⌂ Home</button>
          <button className="icon-btn" onClick={() => setFlipped(f => !f)} title="Flip the board">⇅ Flip</button>
          <button
            className={`icon-btn defense${defenseMode ? ' active' : ''}`}
            onClick={() => setDefenseMode(d => !d)}
            title={defenseMode
              ? 'Defense mode ON — bot plays near-best (80% top moves, no ceiling)'
              : 'Defense mode OFF — toggle when you feel the bot is losing'}
          >
            {defenseMode ? '🛡 On' : '🛡 Help'}
          </button>
          <button
            className="icon-btn"
            onClick={onTakeback}
            disabled={gameEnded || game.history.length === 0}
            title="Take back your last move and try a different one"
          >↶ Takeback</button>
          <button
            className="icon-btn danger"
            onClick={onResign}
            disabled={gameEnded}
            title="Resign the game"
          >⚑ Resign</button>
        </div>
        {drawPrompt && (
          <div className="card draw-offer">
            <h3>NuBot offers a draw</h3>
            <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 10 }}>
              The bot wants to repeat the position. Accept to claim the draw, or decline to force a different move.
            </div>
            <div className="actions">
              <button onClick={acceptDraw}>Accept draw</button>
              <button className="secondary" onClick={declineDraw}>Decline</button>
            </div>
          </div>
        )}

        <div className="card">
          <h3>Moves</h3>
          <MoveList
            history={game.history}
            labels={labels}
            activeIndex={game.viewIndex}
            onSelect={game.goTo}
          />
        </div>

        {isBotTurn && (
          <MoveSelector
            candidates={botCandidates}
            fen={game.fen}
            samples={acc.samples.filter(s => s.side !== PLAYER_COLOR)}
            budget={budget}
            onHover={setHoverArrow}
            onConfirm={onSelectorConfirm}
            panic={panic}
          />
        )}

        {isBotTurn && !panic && botCandidates.length > 0 && (
          <button className="cta" style={{ padding: '10px 16px' }} onClick={onAutoPick}>
            Auto pick
          </button>
        )}

        {gameEnded && (
          <div className="card">
            <h3>Game over</h3>
            <div style={{ marginBottom: 12 }}>
              {effectiveResult?.winner === 'draw' ? `Draw — ${effectiveResult.reason}` :
                `${effectiveResult?.winner === PLAYER_COLOR ? 'You' : 'NuBot'} wins by ${effectiveResult?.reason}`}
            </div>
            <div className="actions">
              <button onClick={() => navigate('/review')}>Review</button>
              <button className="secondary" onClick={() => {
                game.reset(); setLabels([]); setEvalSeries([{ cp: 20, mate: null, best: null }]);
                setBudget(BUDGET.start); setPanic(false); acc.reset();
                setResigned(false); setBotTierByPly({}); setDefenseMode(false);
              }}>
                Rematch
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
