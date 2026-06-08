// Panic-mode logic + eval-bar fill math. Centralized so the bar visual
// and the panic trigger use the exact same curve.

// cp from white's POV (or mate score). Returns 0..1 fill where 1 = full white.
export function evalToFill(cp, mate) {
  if (mate !== undefined && mate !== null) {
    return mate > 0 ? 0.995 : 0.005;
  }
  const c = Math.max(-1500, Math.min(1500, cp ?? 0));
  return 1 / (1 + Math.pow(10, -c / 400));
}

// Fill from the bot's perspective given player color.
export function botFill(cpWhite, mateWhite, playerColor) {
  const fill = evalToFill(cpWhite, mateWhite);
  return playerColor === 'w' ? 1 - fill : fill;
}

export const PANIC_ON  = 0.70;
export const PANIC_OFF = 0.50;

// Hysteresis: enter at >0.8 opponent advantage, exit at <0.6.
export function nextPanicState(prev, opponentFill) {
  if (!prev && opponentFill > PANIC_ON)  return true;
  if (prev  && opponentFill < PANIC_OFF) return false;
  return prev;
}

export function formatEval(cp, mate) {
  if (mate !== undefined && mate !== null) {
    return mate > 0 ? `M${mate}` : `M${mate}`;
  }
  const v = (cp ?? 0) / 100;
  return (v >= 0 ? '+' : '') + v.toFixed(1);
}
