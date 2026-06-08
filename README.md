# NuBot Chess

A chess.com-style website with a custom imperfect bot built around two
isolated Stockfish workers.

## Stack

- React + Vite
- chess.js + react-chessboard
- Stockfish (NNUE 16) WASM via two independent Web Workers
- Recharts for the post-game eval chart
- Vercel-ready (`vercel.json` sets COOP/COEP for WASM threads)

## Architecture

- **Bot worker** — `src/workers/stockfish-bot.worker.js`, depth 11, MultiPV 5.
  Only used to generate candidate moves for the imperfection layer.
- **Analysis worker** — `src/workers/stockfish-analysis.worker.js`, depth 16,
  single PV. Drives the eval bar, move labels, and per-move accuracy. Never
  touches bot decisions.
- **Imperfection layer** — `src/utils/imperfectionLayer.js`. Weighted roll
  (40/30/20/8/2), budget system (100pts), soft 80% / hard 50% accuracy gates,
  and the eval-free Natural heuristic.
- **Panic mode** — `src/utils/panicMode.js`. Sigmoid eval-bar fill, hysteresis
  on at 0.80 / off at 0.60.

## Run

```bash
npm install
npm run dev
```

Then open http://localhost:5173.

## Deploy to Vercel

```bash
vercel deploy
```

`vercel.json` already includes the COOP/COEP headers Stockfish needs.
