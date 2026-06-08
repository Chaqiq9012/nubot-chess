// Tiny Web Audio sound effects. No external files required.

let ctx = null;
function ac() {
  if (!ctx) {
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); }
    catch { ctx = null; }
  }
  return ctx;
}

function blip({ freq = 440, dur = 0.08, type = 'sine', gain = 0.12, decay = 0.08 }) {
  const a = ac(); if (!a) return;
  const osc = a.createOscillator();
  const g = a.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.value = gain;
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur + decay);
  osc.connect(g).connect(a.destination);
  osc.start();
  osc.stop(a.currentTime + dur + decay);
}

export const sounds = {
  move()    { blip({ freq: 320, dur: 0.04, type: 'triangle' }); },
  capture() { blip({ freq: 180, dur: 0.06, type: 'square', gain: 0.16 }); },
  check()   { blip({ freq: 880, dur: 0.10, type: 'sawtooth', gain: 0.10 }); setTimeout(() => blip({ freq: 660, dur: 0.10, type: 'sawtooth' }), 90); },
  end()     { blip({ freq: 220, dur: 0.18, type: 'sine', gain: 0.18, decay: 0.3 }); }
};

export function playForMove(move, inCheck, gameOver) {
  if (gameOver) { sounds.end(); return; }
  if (inCheck)  { sounds.check(); return; }
  if (move?.captured) { sounds.capture(); return; }
  sounds.move();
}
