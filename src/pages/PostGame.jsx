import { useMemo, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { LineChart, Line, XAxis, YAxis, Tooltip, ReferenceLine, ResponsiveContainer } from 'recharts';
import Board from '../components/Board.jsx';
import MoveList from '../components/MoveList.jsx';
import { accuracyClass } from '../components/AccuracyDisplay.jsx';

export default function PostGame() {
  const navigate = useNavigate();
  const [payload, setPayload] = useState(null);
  const [viewIndex, setViewIndex] = useState(0);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('nubot:lastGame');
      if (raw) setPayload(JSON.parse(raw));
    } catch {}
  }, []);

  const chartData = useMemo(() => {
    if (!payload) return [];
    return payload.evalSeries.map((e, i) => ({
      ply: i,
      eval: Math.max(-800, Math.min(800, e?.cp ?? 0))
    }));
  }, [payload]);

  if (!payload) {
    return (
      <div className="postgame">
        <h1>No game to review</h1>
        <button className="cta" onClick={() => navigate('/play')}>Play a game</button>
      </div>
    );
  }

  const { history, fens, labels, evalSeries, accuracy, result } = payload;
  const viewingFen = fens[viewIndex] ?? fens[0];
  const currentLabel = viewIndex > 0 ? labels[viewIndex - 1] : null;
  const bestBefore = viewIndex > 0 ? evalSeries[viewIndex - 1]?.best : null;

  const wClass = accuracyClass(accuracy.white);
  const bClass = accuracyClass(accuracy.black);

  const blunderCount = (color) => labels.filter((l, i) =>
    l && history[i]?.color === color && ['mistake', 'blunder', 'miss'].includes(l.key)
  ).length;

  return (
    <div className="postgame">
      <h1>Game Review</h1>

      <div className="acc-grid">
        <div className="acc-block">
          <div style={{ color: 'var(--muted)', fontSize: 13 }}>You</div>
          <div className={`big acc-pill ${wClass}`} style={{ background: 'transparent' }}>
            {Math.round(accuracy.white)}%
          </div>
          <div style={{ color: 'var(--muted)', fontSize: 12 }}>
            {blunderCount('w')} mistakes/blunders
          </div>
        </div>
        <div className="acc-block">
          <div style={{ color: 'var(--muted)', fontSize: 13 }}>NuBot</div>
          <div className={`big acc-pill ${bClass}`} style={{ background: 'transparent' }}>
            {Math.round(accuracy.black)}%
          </div>
          <div style={{ color: 'var(--muted)', fontSize: 12 }}>
            {blunderCount('b')} mistakes/blunders
          </div>
        </div>
      </div>

      <div className="postgame-grid">
        <div>
          <Board fen={viewingFen} draggable={false} />
          {currentLabel && (
            <div className="best-caption">
              <span style={{ color: currentLabel.color }}>
                {currentLabel.icon} {currentLabel.label}
              </span>
              {bestBefore && ['mistake', 'blunder', 'miss'].includes(currentLabel.key) && (
                <> · Best was <b>{bestBefore.slice(0, 2)}→{bestBefore.slice(2, 4)}</b></>
              )}
            </div>
          )}
          <div className="card" style={{ marginTop: 12 }}>
            <h3>Evaluation</h3>
            <div style={{ width: '100%', height: 200 }}>
              <ResponsiveContainer>
                <LineChart
                  data={chartData}
                  onClick={(e) => {
                    if (e?.activeLabel != null) setViewIndex(+e.activeLabel);
                  }}
                >
                  <XAxis dataKey="ply" stroke="#888" fontSize={11} />
                  <YAxis domain={[-800, 800]} stroke="#888" fontSize={11} />
                  <Tooltip
                    contentStyle={{ background: '#1f1d1b', border: '1px solid #44403c', fontSize: 12 }}
                    formatter={(v) => [(v / 100).toFixed(2), 'Eval']}
                  />
                  <ReferenceLine y={0} stroke="#666" strokeDasharray="3 3" />
                  <Line type="monotone" dataKey="eval" stroke="#81b64c" strokeWidth={2} dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        <div className="right-col">
          <div className="card">
            <h3>Moves</h3>
            <MoveList
              history={history}
              labels={labels}
              activeIndex={viewIndex}
              onSelect={setViewIndex}
            />
          </div>
          <div className="actions">
            <button onClick={() => navigate('/play')}>New game</button>
            <button className="secondary" onClick={() => setViewIndex(0)}>Replay</button>
          </div>
          {result && (
            <div className="card">
              <h3>Result</h3>
              <div>
                {result.winner === 'draw'
                  ? `Draw — ${result.reason}`
                  : `${result.winner === 'w' ? 'White' : 'Black'} wins by ${result.reason}`}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
