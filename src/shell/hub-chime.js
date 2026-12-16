// A short two-note signal synthesized locally. The caller owns consent,
// lifecycle and the decision to repeat it.
export function ring(audio) {
  const t0 = audio.currentTime + 0.03;
  for (const [f, dt] of [[880, 0], [1318.5, 0.24]]) {
    for (const [mult, gain] of [[1, 0.2], [2.76, 0.05], [5.4, 0.018]]) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f * mult;
      g.gain.setValueAtTime(0, t0 + dt);
      g.gain.linearRampToValueAtTime(gain, t0 + dt + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 1.9);
      o.connect(g).connect(audio.destination);
      o.start(t0 + dt);
      o.stop(t0 + dt + 2);
    }
  }
}
