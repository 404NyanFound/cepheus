import type { AppSettings } from '../types';

const HIGH_PRIORITY_KEYS = new Set([
  'standby', 'jumping', 'dropping', 'fuel_scooping', 'jetcone_boost',
  'honk', 'terraformable', 'earthlike', 'water', 'ammonia',
  'blackhole', 'neutron', 'whitedwarf', 'phenomenon',
  'first_discovery', 'dss', 'dss_efficiency', 'all_identified',
  'edsm_uplink', 'carto_sold', 'screenshot',
  'approach', 'touchdown', 'liftoff', 'srv_eva',
  'docked', 'undocked', 'station_detected',
  'high_g', 'low_fuel_route', 'heat_warning', 'hull_damage',
  'proximity', 'twitch_command'
]);

const CHIME_RECIPES: Record<string, { notes: number[]; wave: OscillatorType; step: number; dur: number }> = {
  click:            { notes: [780, 1046], wave: 'sine', step: 0.045, dur: 0.14 },
  standby:          { notes: [440, 554.37, 659.25, 880], wave: 'sine', step: 0.075, dur: 0.28 },
  jumping:          { notes: [130, 196, 261.6, 392], wave: 'sawtooth', step: 0.085, dur: 0.32 },
  dropping:         { notes: [523.25, 392, 329.63], wave: 'triangle', step: 0.08, dur: 0.3 },
  fuel_scooping:    { notes: [349.23, 440, 587.33], wave: 'sine', step: 0.07, dur: 0.28 },
  jetcone_boost:    { notes: [440, 659.25, 880, 1318.5, 1760], wave: 'sawtooth', step: 0.055, dur: 0.26 },
  honk:             { notes: [293.66, 440, 587.33], wave: 'triangle', step: 0.065, dur: 0.25 },
  terraformable:    { notes: [523.25, 659.25, 987.77], wave: 'sine', step: 0.07, dur: 0.3 },
  earthlike:        { notes: [523.25, 659.25, 783.99, 1046.5], wave: 'sine', step: 0.075, dur: 0.34 },
  water:            { notes: [493.88, 659.25, 987.77], wave: 'sine', step: 0.07, dur: 0.28 },
  ammonia:          { notes: [415.3, 554.37, 830.61], wave: 'triangle', step: 0.07, dur: 0.28 },
  blackhole:        { notes: [196, 185, 146.83], wave: 'sawtooth', step: 0.11, dur: 0.4 },
  neutron:          { notes: [880, 1174.66, 880, 1318.5], wave: 'triangle', step: 0.06, dur: 0.22 },
  whitedwarf:       { notes: [698.46, 932.33, 1396.9], wave: 'sine', step: 0.07, dur: 0.26 },
  phenomenon:       { notes: [392, 523.25, 622.25, 932.33, 1244.5], wave: 'sine', step: 0.08, dur: 0.35 },
  first_discovery:  { notes: [659.25, 880, 1108.73], wave: 'sine', step: 0.065, dur: 0.26 },
  dss:              { notes: [523.25, 659.25, 783.99], wave: 'sine', step: 0.065, dur: 0.24 },
  dss_efficiency:   { notes: [523.25, 659.25, 783.99, 1046.5], wave: 'sine', step: 0.065, dur: 0.3 },
  all_identified:   { notes: [587.33, 739.99, 880, 1174.66, 1479.98], wave: 'sine', step: 0.07, dur: 0.34 },
  edsm_uplink:      { notes: [783.99, 987.77, 1318.5], wave: 'sine', step: 0.06, dur: 0.22 },
  carto_sold:       { notes: [523.25, 659.25, 783.99, 1046.5, 1318.5], wave: 'sine', step: 0.06, dur: 0.32 },
  screenshot:       { notes: [1174.66, 1567.98], wave: 'sine', step: 0.04, dur: 0.14 },
  approach:         { notes: [587.33, 783.99, 1046.5], wave: 'sine', step: 0.06, dur: 0.24 },
  touchdown:        { notes: [392, 329.63, 261.63, 523.25], wave: 'triangle', step: 0.075, dur: 0.3 },
  liftoff:          { notes: [261.63, 329.63, 392, 523.25], wave: 'triangle', step: 0.065, dur: 0.26 },
  srv_eva:          { notes: [493.88, 659.25, 783.99], wave: 'triangle', step: 0.06, dur: 0.22 },
  docked:           { notes: [392, 493.88, 587.33, 783.99], wave: 'sine', step: 0.075, dur: 0.32 },
  undocked:         { notes: [587.33, 493.88, 392], wave: 'sine', step: 0.07, dur: 0.25 },
  station_detected: { notes: [659.25, 783.99, 1046.5], wave: 'triangle', step: 0.06, dur: 0.24 },
  high_g:           { notes: [440, 330, 440, 330], wave: 'sawtooth', step: 0.09, dur: 0.28 },
  low_fuel_route:   { notes: [523.25, 392, 523.25, 349.23], wave: 'triangle', step: 0.09, dur: 0.28 },
  heat_warning:     { notes: [880, 622.25, 880, 622.25], wave: 'sawtooth', step: 0.075, dur: 0.22 },
  hull_damage:      { notes: [311.13, 233.08, 311.13, 196], wave: 'sawtooth', step: 0.085, dur: 0.28 },
  proximity:        { notes: [880, 1318.5, 880, 1318.5], wave: 'sine', step: 0.09, dur: 0.26 },
  twitch_command:   { notes: [659.25, 987.77], wave: 'triangle', step: 0.055, dur: 0.18 }
};

const VOICE_FALLBACK_SCRIPTS: Record<string, string> = {
  standby: 'Cepheus cartography terminal online.',
  jumping: 'Frame shift drive engaged. Hyperspace transit initiated.',
  dropping: 'Hyperspace transit complete.',
  fuel_scooping: 'Fuel scooping engaged.',
  jetcone_boost: 'Frame shift drive supercharged. Jump range multiplier active.',
  honk: 'Discovery scan complete.',
  terraformable: 'Terraformable candidate detected.',
  earthlike: 'Earth-like world detected.',
  water: 'Water world detected.',
  ammonia: 'Ammonia world detected.',
  blackhole: 'Warning. Black hole detected.',
  neutron: 'Neutron star detected.',
  whitedwarf: 'White dwarf star detected.',
  phenomenon: 'Notable stellar phenomena detected.',
  first_discovery: 'First discovery logged.',
  dss: 'Detailed surface scan complete.',
  dss_efficiency: 'Surface scan complete. Efficiency bonus achieved.',
  all_identified: 'All bodies and signals identified.',
  edsm_uplink: 'Cartography uplink complete.',
  carto_sold: 'Universal Cartographics data sold. Ledger cleared.',
  screenshot: 'Exploration photograph archived to Atlas.',
  approach: 'Planetary approach telemetry locked.',
  touchdown: 'Surface touchdown confirmed.',
  liftoff: 'Surface liftoff confirmed. Ascending to orbit.',
  srv_eva: 'Surface vehicle and EVA telemetry active.',
  docked: 'Docking complete. Starport services online.',
  undocked: 'Undocked. Departing starport.',
  station_detected: 'Orbital station or fleet carrier signal detected.',
  high_g: 'Warning. High gravity planetary approach.',
  low_fuel_route: 'Warning. Non-scoopable star stretch ahead on plotted route.',
  heat_warning: 'Warning. Ship thermal load critical.',
  hull_damage: 'Warning. Hull integrity damage detected.',
  proximity: 'Deep-space proximity alert. Commander contact nearby.',
  twitch_command: 'Twitch viewer command received.'
};

class SciFiAudioEngine {
  private ctx: AudioContext | null = null;
  private bufferCache = new Map<string, AudioBuffer | null>();
  private voiceQueue: { key: string; volume: number }[] = [];
  private isPlayingVoice = false;
  private activeSource: AudioBufferSourceNode | null = null;

  constructor() {
    // Automatically unlock Web Audio on first user interaction so voice & chimes always play
    if (typeof window !== 'undefined') {
      const unlock = () => {
        const c = this.ensureContext();
        if (c && c.state === 'suspended') {
          void c.resume();
        }
      };
      window.addEventListener('pointerdown', unlock, { passive: true });
      window.addEventListener('keydown', unlock, { passive: true });
    }
  }

  private ensureContext(): AudioContext | null {
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private resolveMode(eventKey: string, audio: AppSettings['audio']): 'off' | 'chime' | 'voice' {
    const map = audio?.eventModes;
    if (!map) return 'chime';
    const direct = map[eventKey];
    if (direct === 'off' || direct === 'chime' || direct === 'voice') return direct;
    const lower = eventKey.toLowerCase();
    for (const [k, v] of Object.entries(map)) {
      if (k.toLowerCase() === lower && (v === 'off' || v === 'chime' || v === 'voice')) {
        return v;
      }
    }
    return 'chime';
  }

  public triggerEvent(eventKey: string, audio: AppSettings['audio'], forcedMode?: 'chime' | 'voice') {
    if (!eventKey) return;
    if (audio.muted && !forcedMode) return;
    const key = eventKey.toLowerCase();
    const mode = forcedMode ?? this.resolveMode(key, audio);
    if (mode === 'off') return;

    const master = Math.max(0, Math.min(1, audio.masterVolume));
    if (mode === 'chime') {
      this.playChime(key, master * audio.chimeVolume);
    } else if (mode === 'voice') {
      const vol = master * audio.voiceVolume;
      if (forcedMode) {
        // Settings preview button: interrupt any active clip & play immediately
        this.stopCurrentVoice();
        this.voiceQueue = [{ key, volume: Math.max(0, Math.min(1, vol)) }];
        void this.drainQueue();
      } else {
        this.enqueueVoice(key, vol);
      }
    }
  }

  public playUiClick(audio: AppSettings['audio']) {
    if (audio.muted) return;
    if (this.resolveMode('click', audio) === 'off') return;
    this.playChime('click', Math.max(0, Math.min(1, audio.masterVolume * audio.chimeVolume * 0.45)));
  }

  public stopCurrentVoice() {
    try {
      this.activeSource?.stop();
    } catch {
      // Ignore if already stopped
    }
    this.activeSource = null;
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}
    this.voiceQueue = [];
    this.isPlayingVoice = false;
  }

  public playChime(key: string, volume = 0.5) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const recipe = CHIME_RECIPES[key] ?? CHIME_RECIPES.click;
    const now = ctx.currentTime;
    const peakGain = Math.max(0.005, Math.min(0.24, volume * 0.17));

    recipe.notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = recipe.wave;
      const t0 = now + idx * recipe.step;
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(peakGain, t0 + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + recipe.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + recipe.dur + 0.03);
    });
  }

  private enqueueVoice(key: string, volume: number) {
    // Coalesce identical back-to-back voice lines during rapid FSS scanning
    if (this.voiceQueue.some(item => item.key === key)) return;
    if (this.voiceQueue.length >= 6) {
      this.voiceQueue = this.voiceQueue.filter(i => HIGH_PRIORITY_KEYS.has(i.key)).slice(-4);
    }

    this.voiceQueue.push({ key, volume: Math.max(0, Math.min(1, volume)) });
    if (!this.isPlayingVoice) {
      void this.drainQueue();
    }
  }

  private async drainQueue() {
    if (this.isPlayingVoice) return;
    this.isPlayingVoice = true;
    try {
      while (this.voiceQueue.length > 0) {
        const next = this.voiceQueue.shift()!;
        const played =
          await this.playVoiceViaWebAudio(next.key, next.volume) ||
          await this.playVoiceViaHtmlAudio(next.key, next.volume) ||
          await this.playVoiceViaSpeechSynthesis(next.key, next.volume);

        if (!played) {
          this.playChime(next.key, next.volume);
        }
      }
    } finally {
      this.activeSource = null;
      this.isPlayingVoice = false;
    }
  }

  private async loadVoiceBuffer(key: string, ctx: AudioContext): Promise<AudioBuffer | null> {
    if (this.bufferCache.has(key)) {
      return this.bufferCache.get(key) ?? null;
    }

    // All bundled C.E.P.H.E.U.S. voice assets are .wav; check .wav first, then .mp3
    for (const ext of ['wav', 'mp3'] as const) {
      try {
        const resp = await fetch(`/voice/${key}.${ext}`, { cache: 'force-cache' });
        if (!resp.ok) continue;
        const ctype = (resp.headers.get('content-type') ?? '').toLowerCase();
        if (ctype.includes('text/html') || ctype.includes('application/json')) continue;
        const arr = await resp.arrayBuffer();
        if (arr.byteLength < 64) continue;
        const decoded = await ctx.decodeAudioData(arr.slice(0));
        this.bufferCache.set(key, decoded);
        return decoded;
      } catch {
        // Try next extension
      }
    }

    this.bufferCache.set(key, null);
    return null;
  }

  private async playVoiceViaWebAudio(key: string, volume: number): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const buffer = await this.loadVoiceBuffer(key, ctx);
      if (!buffer) return false;

      return await new Promise<boolean>(resolve => {
        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(guard);
          if (this.activeSource === src) this.activeSource = null;
          resolve(ok);
        };

        const src = ctx.createBufferSource();
        const gain = ctx.createGain();
        src.buffer = buffer;
        gain.gain.value = Math.max(0.01, Math.min(1, volume));
        src.connect(gain);
        gain.connect(ctx.destination);
        this.activeSource = src;

        // Safety timer guarantees queue can NEVER deadlock even if tab/context stalls
        const guard = window.setTimeout(() => finish(true), Math.ceil(buffer.duration * 1000) + 900);
        src.onended = () => finish(true);
        src.start(0);
      });
    } catch {
      return false;
    }
  }

  private async playVoiceViaHtmlAudio(key: string, volume: number): Promise<boolean> {
    for (const ext of ['wav', 'mp3'] as const) {
      const ok = await new Promise<boolean>(resolve => {
        let settled = false;
        const audio = new Audio(`/voice/${key}.${ext}`);
        audio.volume = Math.max(0.01, Math.min(1, volume));
        const finish = (res: boolean) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(guard);
          resolve(res);
        };
        const guard = window.setTimeout(() => finish(false), 6000);
        audio.onended = () => finish(true);
        audio.onerror = () => finish(false);
        audio.play().catch(() => finish(false));
      });
      if (ok) return true;
    }
    return false;
  }

  private pickFemaleSpeechVoice(): SpeechSynthesisVoice | null {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return null;

    // Prefer the exact same female ship-AI voices (Hazel / Zira / Sonia / Aria / Jenny / Libby)
    const preferredPatterns = [
      /hazel/i, /zira/i, /sonia/i, /libby/i, /aria/i, /jenny/i, /susan/i,
      /samantha/i, /victoria/i, /karen/i, /moira/i, /tessa/i,
      /google uk english female/i, /google us english/i, /female/i
    ];
    for (const pat of preferredPatterns) {
      const match = voices.find(v => pat.test(v.name) && /^en/i.test(v.lang));
      if (match) return match;
    }
    for (const pat of preferredPatterns) {
      const match = voices.find(v => pat.test(v.name));
      if (match) return match;
    }
    // Avoid explicitly male Windows voices (David, Mark, George, Richard, James) if any alternative exists
    const nonMaleEn = voices.find(v => /^en/i.test(v.lang) && !/(david|mark|george|richard|james|guy|ryan|male)/i.test(v.name));
    return nonMaleEn ?? null;
  }

  private playVoiceViaSpeechSynthesis(key: string, volume: number): Promise<boolean> {
    const script = VOICE_FALLBACK_SCRIPTS[key];
    if (!script || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return Promise.resolve(false);
    }
    return new Promise<boolean>(resolve => {
      let settled = false;
      let guard = 0;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(guard);
        resolve(ok);
      };
      try {
        const utt = new SpeechSynthesisUtterance(script);
        const femaleVoice = this.pickFemaleSpeechVoice();
        if (femaleVoice) utt.voice = femaleVoice;
        utt.volume = Math.max(0.05, Math.min(1, volume));
        utt.rate = 1.04;
        utt.pitch = 1.02;
        guard = window.setTimeout(() => finish(true), 6000);
        utt.onend = () => finish(true);
        utt.onerror = () => finish(false);
        window.speechSynthesis.speak(utt);
      } catch {
        finish(false);
      }
    });
  }
}

export const audioEngine = new SciFiAudioEngine();
