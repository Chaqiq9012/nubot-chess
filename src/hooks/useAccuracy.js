// Collects per-move accuracy samples + classifications.
// Caller feeds it { side, wpBefore, wpAfter, wpPrev, extras, ply } each time
// the analysis worker finishes. All wp values are 0..100 from the mover's POV.

import { useCallback, useMemo, useState } from 'react';
import { moveAccuracy, moveWeight, weightedAverage } from '../utils/accuracyCalc.js';
import { classify } from '../utils/moveLabels.js';

export function useAccuracy() {
  const [samples, setSamples] = useState([]);

  const record = useCallback(({ side, wpBefore, wpAfter, wpPrev, extras, ply }) => {
    const loss   = Math.max(0, (wpBefore ?? 0) - (wpAfter ?? 0));
    const swing  = Math.abs((wpBefore ?? 0) - (wpPrev ?? wpBefore ?? 0));
    const acc    = moveAccuracy(loss);
    const weight = moveWeight(swing);
    const label  = classify(wpBefore ?? 0, wpAfter ?? 0, extras);
    const sample = { side, accuracy: acc, weight, label, wpLoss: loss, ply };
    setSamples((s) => [...s, sample]);
    return sample;
  }, []);

  const reset = useCallback(() => setSamples([]), []);

  const trimToPly = useCallback((maxPly) => {
    setSamples((s) => s.filter((x) => x.ply <= maxPly));
  }, []);

  const accuracy = useMemo(() => {
    const w = samples.filter((s) => s.side === 'w');
    const b = samples.filter((s) => s.side === 'b');
    return {
      white: w.length ? weightedAverage(w) : 100,
      black: b.length ? weightedAverage(b) : 100
    };
  }, [samples]);

  return { samples, record, reset, trimToPly, accuracy };
}
