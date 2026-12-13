// Lumen Deep — tiny synthesized soundscape. No audio files: every sound is
// an oscillator or filtered noise shaped in code, started on first input.

let ctx = null;
let master = null;
let droneOn = false;

export function setMuted(muted) {
  if (master) master.gain.value = muted ? 0 : 0.5;
}

export function wakeAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 0.5;
  master.connect(ctx.destination);
  startDrone();
}

function tone(freq, dur, type = 'sine', gain = 0.16, slideTo = null, delay = 0) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function startDrone() {
  if (droneOn || !ctx) return;
  droneOn = true;
  for (const [freq, gain] of [[55, 0.05], [82.4, 0.028], [110, 0.018]]) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    g.gain.value = gain;
    lfo.frequency.value = 0.07 + freq / 4000;
    lfoGain.gain.value = gain * 0.55;
    lfo.connect(lfoGain).connect(g.gain);
    osc.connect(g).connect(master);
    osc.start();
    lfo.start();
  }
  // Slow cave drips, scheduled forever at wandering intervals.
  const drip = () => {
    tone(1400 + Math.random() * 900, 0.22, 'sine', 0.035, 620);
    setTimeout(drip, 2600 + Math.random() * 5200);
  };
  setTimeout(drip, 1800);
}

export const sfx = {
  step() { tone(180 + Math.random() * 40, 0.07, 'triangle', 0.045, 120); },
  bump() { tone(90, 0.09, 'square', 0.03, 60); },
  gem(n) { tone(880 + n * 60, 0.18, 'sine', 0.1, 1320 + n * 60); },
  shard() {
    tone(523.25, 0.5, 'sine', 0.14);
    tone(783.99, 0.6, 'sine', 0.12, null, 0.09);
    tone(1046.5, 0.8, 'sine', 0.1, null, 0.18);
  },
  unlock() {
    tone(392, 0.7, 'triangle', 0.14, 784);
    tone(587.33, 0.9, 'sine', 0.1, null, 0.15);
  },
  descend() { tone(660, 1.1, 'sine', 0.14, 165); tone(990, 0.9, 'sine', 0.07, 247, 0.1); },
  win() {
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) =>
      tone(f, 0.9, 'triangle', 0.13, null, i * 0.14));
  },
  click() { tone(740, 0.06, 'sine', 0.06, 990); },
};
