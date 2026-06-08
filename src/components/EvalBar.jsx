import { evalToFill, formatEval, PANIC_ON } from '../utils/panicMode.js';

// cp/mate are from white's POV. playerColor flips the visual.
export default function EvalBar({ cp, mate, playerColor = 'w' }) {
  const whiteFill = evalToFill(cp, mate);
  const displayFill = playerColor === 'w' ? whiteFill : 1 - whiteFill;
  const text = formatEval(cp, mate);
  const textOnTop = displayFill < 0.5;
  // The threshold marks where the PLAYER's advantage is high enough that
  // the bot must panic and play best moves. Bar fills from the bottom with
  // the player's portion, so the line goes at PANIC_ON % from the bottom.
  // (Bot panics only when bot is losing — never when bot is winning.)
  const thresholdPct = PANIC_ON * 100;

  return (
    <div className="evalbar" aria-label="evaluation">
      <div
        className="evalbar-fill"
        style={{ height: `${displayFill * 100}%` }}
      />
      <div
        className="evalbar-threshold"
        style={{ bottom: `${thresholdPct}%` }}
      />
      <div className={`evalbar-text${textOnTop ? ' dark' : ''}`}>{text}</div>
    </div>
  );
}
