export function accuracyClass(pct) {
  if (pct >= 85) return 'good';
  if (pct >= 70) return 'mid';
  return 'bad';
}

export default function AccuracyDisplay({ value }) {
  const v = Math.round(value);
  return (
    <span className={`acc-pill ${accuracyClass(value)}`}>{v}%</span>
  );
}
