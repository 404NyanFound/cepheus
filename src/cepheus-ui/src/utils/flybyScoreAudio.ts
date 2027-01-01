/**
 * Optional 22-second Star-Field Flyover Score Player:
 * - First checks for a user-supplied custom audio file at `/audio/flyby.mp3`, `/audio/flyby.ogg`, or `/audio/flyby.wav`.
 * - Otherwise synthesizes a slow, sweeping deep-space orchestral pad (open fifths, warm brass/string filter swell,
 *   delicate celesta starlight harmonics, and soft sub-bass hull hum) via WebAudio API.
 */
export interface FlybyScoreController {
  start: () => void;
  stop: () => void;
  dispose: () => void;
}

async function resolveCustomFlybyAudioUrl(): Promise<string | null> {
  for (const ext of ['mp3', 'ogg', 'wav']) {
    const url = `/audio/flyby.${ext}`;
    try {
      const res = await fetch(url, { method: 'HEAD', cache: 'no-cache' });
      const ct = (res.headers.get('content-type') ?? '').toLowerCase();
      if (res.ok && !ct.includes('text/html')) return url;
    } catch {
      // ignore missing custom audio file
    }
  }
  return null;
}

export function createFlybyScoreController(): FlybyScoreController {
  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let customAudio: HTMLAudioElement | null = null;
  let activeNodes: AudioNode[] = [];
  let loopTimer: number | null = null;
  let running = false;

  const stopSynthPass = () => {
    for (const n of activeNodes) {
      try {
        if ('stop' in n && typeof (n as OscillatorNode).stop === 'function') {
          (n as OscillatorNode).stop();
        }
        n.disconnect();
      } catch {
        // already stopped
      }
    }
    activeNodes = [];
  };

  const playSynthPass = () => {
    if (!running) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!ctx) {
      ctx = new AudioCtx();
      masterGain = ctx.createGain();
      masterGain.gain.value = 0.28;
      masterGain.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    stopSynthPass();

    const now = ctx.currentTime + 0.05;
    const dur = 22.0;

    // Warm sweeping low-pass filter for brass/string swell
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.Q.value = 1.2;
    padFilter.frequency.setValueAtTime(220, now);
    padFilter.frequency.exponentialRampToValueAtTime(420, now + 4.5);
    padFilter.frequency.exponentialRampToValueAtTime(1150, now + 12.5);
    padFilter.frequency.exponentialRampToValueAtTime(1550, now + 15.5);
    padFilter.frequency.exponentialRampToValueAtTime(340, now + dur);
    padFilter.connect(masterGain!);
    activeNodes.push(padFilter);

    // 1) Deep sub-bass starship hull presence (D1 = 36.7 Hz -> A1 = 55 Hz)
    const subOsc = ctx.createOscillator();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(36.71, now);
    subOsc.frequency.setValueAtTime(41.20, now + 11.5);
    subOsc.frequency.setValueAtTime(36.71, now + 16.5);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.32, now + 3.0);
    subGain.gain.setValueAtTime(0.34, now + 15.5);
    subGain.gain.linearRampToValueAtTime(0.001, now + dur);
    subOsc.connect(subGain);
    subGain.connect(masterGain!);
    subOsc.start(now);
    subOsc.stop(now + dur + 0.1);
    activeNodes.push(subOsc, subGain);

    // 2) Slow noble orchestral pad chords (D5 -> Bm9 -> Gmaj7 -> A6sus4 -> D5)
    const chords: { start: number; end: number; freqs: number[]; peak: number }[] = [
      { start: 0.0, end: 7.2, freqs: [73.42, 110.0, 146.83, 220.0], peak: 0.14 },
      { start: 6.2, end: 13.0, freqs: [61.74, 110.0, 146.83, 185.0, 293.66], peak: 0.17 },
      { start: 11.8, end: 17.8, freqs: [98.0, 146.83, 185.0, 246.94, 329.63], peak: 0.20 },
      { start: 16.2, end: 22.0, freqs: [73.42, 110.0, 164.81, 220.0, 293.66], peak: 0.15 }
    ];

    for (const ch of chords) {
      const chGain = ctx.createGain();
      const t0 = now + ch.start;
      const t1 = now + ch.end;
      const mid = t0 + (t1 - t0) * 0.45;
      chGain.gain.setValueAtTime(0.0001, t0);
      chGain.gain.linearRampToValueAtTime(ch.peak / Math.sqrt(ch.freqs.length), mid);
      chGain.gain.linearRampToValueAtTime(0.0001, t1);
      chGain.connect(padFilter);
      activeNodes.push(chGain);

      for (const f of ch.freqs) {
        // Dual slightly detuned oscillators for lush string/horn ensemble width
        for (const detune of [-5.5, 5.5]) {
          const osc = ctx.createOscillator();
          osc.type = f < 160 ? 'sawtooth' : 'triangle';
          osc.frequency.setValueAtTime(f, t0);
          osc.detune.setValueAtTime(detune, t0);
          osc.connect(chGain);
          osc.start(t0);
          osc.stop(t1 + 0.05);
          activeNodes.push(osc);
        }
      }
    }

    // 3) Delicate starlight celesta/bell motif notes (evoking quiet awe in deep space)
    const motif: { t: number; f: number; dur: number; vol: number }[] = [
      { t: 2.2, f: 587.33, dur: 3.4, vol: 0.09 },  // D5
      { t: 4.1, f: 880.0, dur: 3.8, vol: 0.10 },   // A5
      { t: 6.4, f: 739.99, dur: 4.2, vol: 0.10 },  // F#5
      { t: 9.8, f: 659.25, dur: 3.6, vol: 0.09 },  // E5
      { t: 12.6, f: 987.77, dur: 4.5, vol: 0.11 }, // B5 (spoiler reveal)
      { t: 14.8, f: 1174.66, dur: 4.8, vol: 0.10 },// D6 (thruster reveal)
      { t: 18.2, f: 880.0, dur: 3.6, vol: 0.08 }   // A5 (departure)
    ];

    for (const note of motif) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const t0 = now + note.t;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.f, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(note.vol, t0 + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + note.dur);
      osc.connect(g);
      g.connect(masterGain!);
      osc.start(t0);
      osc.stop(t0 + note.dur + 0.05);
      activeNodes.push(osc, g);
    }

    if (loopTimer) window.clearTimeout(loopTimer);
    loopTimer = window.setTimeout(() => {
      if (running) playSynthPass();
    }, dur * 1000);
  };

  return {
    start: () => {
      if (running) return;
      running = true;
      void resolveCustomFlybyAudioUrl().then(url => {
        if (!running) return;
        if (url) {
          customAudio = new Audio(url);
          customAudio.loop = true;
          customAudio.volume = 0.55;
          void customAudio.play().catch(() => {
            if (running) playSynthPass();
          });
        } else {
          playSynthPass();
        }
      });
    },
    stop: () => {
      running = false;
      if (loopTimer) {
        window.clearTimeout(loopTimer);
        loopTimer = null;
      }
      if (customAudio) {
        customAudio.pause();
        customAudio.currentTime = 0;
        customAudio = null;
      }
      stopSynthPass();
    },
    dispose: () => {
      running = false;
      if (loopTimer) {
        window.clearTimeout(loopTimer);
        loopTimer = null;
      }
      if (customAudio) {
        customAudio.pause();
        customAudio = null;
      }
      stopSynthPass();
      if (ctx) {
        void ctx.close().catch(() => {});
        ctx = null;
        masterGain = null;
      }
    }
  };
}
