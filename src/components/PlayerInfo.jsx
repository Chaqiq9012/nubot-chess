import AccuracyDisplay from './AccuracyDisplay.jsx';

export default function PlayerInfo({
  name,
  subtitle,
  avatar = '♞',
  accuracy,
  lastLabel
}) {
  return (
    <div className="player">
      <div className="avatar">{avatar}</div>
      <div className="player-meta">
        <div className="player-name">{name}</div>
        <div className="player-sub">
          {subtitle}
          {lastLabel && (
            <> · <span style={{ color: lastLabel.color }}>{lastLabel.icon} {lastLabel.label}</span></>
          )}
        </div>
      </div>
      {accuracy != null && <AccuracyDisplay value={accuracy} />}
    </div>
  );
}
