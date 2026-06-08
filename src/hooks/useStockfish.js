// Loads Stockfish from /public/stockfish/stockfish.js as a classic worker.
// The file self-installs an onmessage handler that forwards UCI text both
// ways, so the main thread just speaks UCI directly.

import { useEffect, useRef, useState, useCallback } from 'react';

const SF_URL = '/stockfish/stockfish.js';

function parseInfo(line) {
  const tokens = line.split(' ');
  const out = { pv: [] };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if      (t === 'multipv') out.multipv = +tokens[++i];
    else if (t === 'depth')   out.depth   = +tokens[++i];
    else if (t === 'cp')      out.cp      = +tokens[++i];
    else if (t === 'mate')    out.mate    = +tokens[++i];
    else if (t === 'pv')      { out.pv = tokens.slice(i + 1); break; }
  }
  return out;
}

function createEngine(onLine) {
  const w = new Worker(SF_URL);
  w.onmessage = (e) => {
    const line = typeof e.data === 'string' ? e.data : e.data?.data;
    if (typeof line === 'string') onLine(line);
  };
  const send = (cmd) => w.postMessage(cmd);
  return { worker: w, send };
}

// ---------- Bot brain: MultiPV 5, depth 11 ----------------------------------
export function useBotEngine() {
  const engineRef = useRef(null);
  const resolverRef = useRef(null);
  const multipvRef = useRef([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const onLine = (line) => {
      if (line === 'uciok' || line === 'readyok') { setReady(true); return; }
      if (line.startsWith('info') && line.includes(' multipv ') && line.includes(' pv ')) {
        const info = parseInfo(line);
        if (info.multipv) multipvRef.current[info.multipv - 1] = info;
        return;
      }
      if (line.startsWith('bestmove')) {
        const best = line.split(' ')[1];
        const lines = multipvRef.current.filter(Boolean).slice(0, 5);
        const result = {
          best,
          multipv: lines.map((l) => ({
            move: l.pv[0], pv: l.pv, cp: l.cp, mate: l.mate
          }))
        };
        multipvRef.current = [];
        resolverRef.current?.(result);
        resolverRef.current = null;
      }
    };
    const eng = createEngine(onLine);
    engineRef.current = eng;
    eng.send('uci');
    eng.send('setoption name MultiPV value 5');
    eng.send('setoption name Threads value 1');
    eng.send('setoption name Hash value 16');
    eng.send('isready');
    return () => eng.worker.terminate();
  }, []);

  const think = useCallback((fen, depth = 11) => {
    return new Promise((resolve) => {
      resolverRef.current = resolve;
      multipvRef.current = [];
      const eng = engineRef.current;
      if (!eng) return resolve({ best: null, multipv: [] });
      eng.send('ucinewgame');
      eng.send(`position fen ${fen}`);
      eng.send(`go depth ${depth}`);
    });
  }, []);

  return { ready, think };
}

// ---------- Analysis brain: MultiPV 1, depth 16 -----------------------------
export function useAnalysisEngine(onResult) {
  const engineRef = useRef(null);
  const lastInfoRef = useRef(null);
  const jobRef = useRef(0);
  const [ready, setReady] = useState(false);
  const onResultRef = useRef(onResult);
  useEffect(() => { onResultRef.current = onResult; }, [onResult]);

  useEffect(() => {
    const onLine = (line) => {
      if (line === 'uciok' || line === 'readyok') { setReady(true); return; }
      if (line.startsWith('info') && line.includes(' pv ')) {
        lastInfoRef.current = parseInfo(line);
        return;
      }
      if (line.startsWith('bestmove')) {
        const best = line.split(' ')[1];
        const info = lastInfoRef.current;
        onResultRef.current?.({
          jobId: jobRef.current,
          best,
          cp:   info?.cp,
          mate: info?.mate,
          depth: info?.depth,
          pv:   info?.pv ?? []
        });
        lastInfoRef.current = null;
      }
    };
    const eng = createEngine(onLine);
    engineRef.current = eng;
    eng.send('uci');
    eng.send('setoption name MultiPV value 1');
    eng.send('setoption name Threads value 1');
    eng.send('setoption name Hash value 16');
    eng.send('isready');
    return () => eng.worker.terminate();
  }, []);

  const analyze = useCallback((fen, depth = 16) => {
    jobRef.current += 1;
    const id = jobRef.current;
    const eng = engineRef.current;
    if (!eng) return id;
    lastInfoRef.current = null;
    eng.send('ucinewgame');
    eng.send(`position fen ${fen}`);
    eng.send(`go depth ${depth}`);
    return id;
  }, []);

  const stop = useCallback(() => engineRef.current?.send('stop'), []);

  return { ready, analyze, stop };
}
