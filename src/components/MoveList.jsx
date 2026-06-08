// Light badges (mid-tier classifications) need dark text for legibility.
const LIGHT_BG = new Set(['good', 'unnecessary', 'excellent']);
function badgeFg(key) { return LIGHT_BG.has(key) ? '#1a1a1a' : '#fff'; }

// history: chess.js verbose move array
// labels:  same length, each = { key, label, color, icon } | null
// activeIndex: current viewIndex (1-based ply, 0 = start position)
export default function MoveList({ history, labels = [], activeIndex, onSelect }) {
  const rows = [];
  for (let i = 0; i < history.length; i += 2) {
    rows.push({ num: i / 2 + 1, w: i, b: i + 1 });
  }

  const Cell = ({ plyIdx }) => {
    if (plyIdx >= history.length) return <div className="movelist-cell" />;
    const m = history[plyIdx];
    const lbl = labels[plyIdx];
    const active = activeIndex === plyIdx + 1;
    return (
      <div
        className={`movelist-cell${active ? ' active' : ''}`}
        onClick={() => onSelect?.(plyIdx + 1)}
        title={lbl?.label}
      >
        <span>{m.san}</span>
        {lbl && (
          <span
            className="badge"
            style={{ background: lbl.color, color: badgeFg(lbl.key) }}
            aria-label={lbl.label}
          >
            {lbl.icon}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="movelist" role="list">
      {rows.length === 0 && (
        <div style={{ padding: 16, color: 'var(--muted)', fontSize: 12 }}>
          Moves will appear here.
        </div>
      )}
      {rows.map((r) => (
        <div className="movelist-row" key={r.num}>
          <div className="movelist-num">{r.num}.</div>
          <Cell plyIdx={r.w} />
          <Cell plyIdx={r.b} />
        </div>
      ))}
    </div>
  );
}
