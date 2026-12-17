import type { CardCategory, CardRarity, VfxType } from "@wordfactory/shared";

/**
 * Zero-dependency Web Audio API procedural sound synthesizer.
 * Generates tactile wooden dice rattles, ascending pentatonic tile chimes,
 * Yu-Gi-Oh card swooshes, dramatic trap stings, and elemental spell SFX.
 */
const SFX_NAMES = ["lightning", "glitch", "explosion", "cube-land"] as const;
type SfxName = (typeof SFX_NAMES)[number];

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Warm A-minor tabletop progression: Am9 - Fmaj7 - Cmaj9 - Gsus (one bar of 8 eighth-notes each). */
const BGM_CHORDS: { bass: number; arp: number[]; pad: number[] }[] = [
  { bass: 45, arp: [57, 60, 64, 67, 71], pad: [57, 64, 72] },
  { bass: 41, arp: [53, 57, 60, 64, 69], pad: [53, 60, 69] },
  { bass: 48, arp: [55, 60, 62, 64, 67], pad: [55, 64, 72] },
  { bass: 43, arp: [55, 59, 62, 64, 67], pad: [55, 62, 71] },
];
const BGM_ARP_PATTERN = [0, 1, 2, 3, 4, 3, 2, 1];
const BGM_VOLUME = 0.5;

/** Which looping track is wanted: the waiting room, or the match itself (countdown to the final bell). */
export type BgmScene = "room" | "game";
/** Per-scene file; /audio/bgm.mp3 is the all-round fallback if a scene's own file is missing. */
const BGM_FILES: Record<BgmScene, string> = { room: "/audio/bgm-room.mp3", game: "/audio/bgm-game.mp3" };
const BGM_FALLBACK_FILE = "/audio/bgm.mp3";
const BGM_FILE_VOLUME: Record<BgmScene, number> = { room: 0.28, game: 0.32 };

class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  // --- sample-file SFX (optional /audio/sfx/{name}.mp3 | .wav), procedural fallback otherwise
  private noiseBuf: AudioBuffer | null = null;
  private sfxFiles = new Map<string, AudioBuffer | "none" | "loading">();
  private lastLandAt = 0;

  // --- background music
  private bgmEnabled = true;
  private bgmWanted = false;
  private bgmScene: BgmScene = "game";
  private bgmTense = false;
  private bgmMode: "none" | "file" | "synth" = "none";
  /** Resolved file for each scene ("" = none found, so the synth plays), probed once. */
  private bgmUrl = new Map<BgmScene, string>();
  private bgmProbing = false;
  private bgmAudio: HTMLAudioElement | null = null;
  private bgmAudioUrl = "";
  private bgmMaster: GainNode | null = null;
  private bgmBus: AudioNode | null = null;
  private bgmTimer: ReturnType<typeof setInterval> | null = null;
  private bgmStep = 0;
  private bgmNextTime = 0;
  private gestureHooked = false;

  // --- AOE announcer voice
  private voiceProbe = new Map<string, Promise<string>>();
  private voiceAudio: HTMLAudioElement | null = null;
  private voiceToken = 0;

  setMuted(m: boolean) {
    this.muted = m;
    if (m) this.stopVoice();
    this.refreshBgm();
  }

  isMuted(): boolean {
    return this.muted;
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      for (const name of SFX_NAMES) void this.loadSfx(name);
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  // ------------------------------------------------------------------ helpers
  private getNoise(ctx: AudioContext): AudioBuffer {
    if (!this.noiseBuf) {
      const len = Math.floor(ctx.sampleRate * 3);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
    }
    return this.noiseBuf;
  }

  private noiseBurst(
    ctx: AudioContext,
    t: number,
    dur: number,
    o: {
      type: BiquadFilterType;
      freq: number;
      freqEnd?: number;
      q?: number;
      peak: number;
      attack?: number;
      dest?: AudioNode;
    }
  ) {
    const src = ctx.createBufferSource();
    src.buffer = this.getNoise(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = o.type;
    filter.frequency.setValueAtTime(o.freq, t);
    if (o.freqEnd) filter.frequency.exponentialRampToValueAtTime(o.freqEnd, t + dur);
    filter.Q.value = o.q ?? 0.7;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(o.peak, t + (o.attack ?? 0.004));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(o.dest ?? ctx.destination);
    src.start(t, Math.random() * 1.6, dur + 0.02);
  }

  private tone(
    ctx: AudioContext,
    t: number,
    dur: number,
    o: {
      type: OscillatorType;
      freq: number;
      freqEnd?: number;
      peak: number;
      attack?: number;
      dest?: AudioNode;
    }
  ) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = o.type;
    osc.frequency.setValueAtTime(o.freq, t);
    if (o.freqEnd) osc.frequency.exponentialRampToValueAtTime(o.freqEnd, t + dur);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(o.peak, t + (o.attack ?? 0.006));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain);
    gain.connect(o.dest ?? ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  /** True when `url` serves real audio (the SPA fallback returns text/html for missing files). */
  private async probeAudioFile(url: string): Promise<boolean> {
    try {
      const res = await fetch(url);
      const ok = res.ok && (res.headers.get("content-type") ?? "").includes("audio");
      void res.body?.cancel().catch(() => {});
      return ok;
    } catch {
      return false;
    }
  }

  private async loadSfx(name: SfxName) {
    if (this.sfxFiles.has(name)) return;
    this.sfxFiles.set(name, "loading");
    const ctx = this.ctx;
    if (!ctx) {
      this.sfxFiles.delete(name);
      return;
    }
    for (const ext of ["mp3", "wav"]) {
      try {
        const res = await fetch(`/audio/sfx/${name}.${ext}`);
        if (!res.ok || !(res.headers.get("content-type") ?? "").includes("audio")) continue;
        const buf = await ctx.decodeAudioData(await res.arrayBuffer());
        this.sfxFiles.set(name, buf);
        return;
      } catch {
        /* try next extension */
      }
    }
    this.sfxFiles.set(name, "none");
  }

  /** Plays the optional sample for `name` if it was found; returns false to use the procedural fallback. */
  private playSfxFile(ctx: AudioContext, name: SfxName, volume = 0.9): boolean {
    const buf = this.sfxFiles.get(name);
    if (!buf || buf === "none" || buf === "loading") return false;
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buf;
    gain.gain.value = volume;
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start();
    return true;
  }

  // ------------------------------------------------------------------ cube landing
  /** Tactile wood-on-ceramic clack for sky-drop refilled cubes. Throttled so 6 landings never stack up. */
  playCubeLand() {
    const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (nowMs - this.lastLandAt < 45) return;
    this.lastLandAt = nowMs;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (this.playSfxFile(ctx, "cube-land", 0.7)) return;
    const t = ctx.currentTime;
    this.tone(ctx, t, 0.1, { type: "sine", freq: 190, freqEnd: 82, peak: 0.16 });
    this.noiseBurst(ctx, t, 0.055, {
      type: "bandpass",
      freq: 1500 + Math.random() * 450,
      q: 3,
      peak: 0.2,
      attack: 0.002,
    });
    this.tone(ctx, t + 0.004, 0.13, {
      type: "triangle",
      freq: 2300 + Math.random() * 450,
      peak: 0.045,
      attack: 0.002,
    });
  }

  // ------------------------------------------------------------------ BGM
  /**
   * Begin the looping background music for a scene (call from any user-gesture-driven flow). Calling it again with
   * another scene swaps tracks; calling it with the scene already playing does nothing.
   */
  startBgm(scene: BgmScene = "game") {
    const changed = this.bgmScene !== scene;
    this.bgmWanted = true;
    this.bgmScene = scene;
    this.hookGestureUnlock();
    if (changed && this.bgmMode !== "none") this.haltBgm();
    this.refreshBgm();
  }

  stopBgm() {
    this.bgmWanted = false;
    this.bgmTense = false;
    this.refreshBgm();
  }

  setBgmEnabled(on: boolean) {
    this.bgmEnabled = on;
    this.refreshBgm();
  }

  isBgmEnabled(): boolean {
    return this.bgmEnabled;
  }

  /** Slightly higher tension for the final 30 seconds. */
  setBgmTense(tense: boolean) {
    if (this.bgmTense === tense) return;
    this.bgmTense = tense;
    if (this.bgmMode === "file" && this.bgmAudio) {
      this.bgmAudio.playbackRate = tense ? 1.06 : 1;
    }
  }

  private hookGestureUnlock() {
    if (this.gestureHooked || typeof window === "undefined") return;
    this.gestureHooked = true;
    const retry = () => {
      if (this.bgmWanted && this.bgmMode === "none") this.refreshBgm();
    };
    window.addEventListener("pointerdown", retry, { passive: true });
    window.addEventListener("keydown", retry, { passive: true });
  }

  private refreshBgm() {
    if (typeof window === "undefined") return;
    const shouldPlay = this.bgmWanted && this.bgmEnabled && !this.muted;
    if (!shouldPlay) {
      this.haltBgm();
      return;
    }
    if (this.bgmMode !== "none") return;
    const url = this.bgmUrl.get(this.bgmScene);
    if (url === undefined) {
      if (this.bgmProbing) return;
      this.bgmProbing = true;
      const scene = this.bgmScene;
      void this.resolveBgmUrl(scene).then((found) => {
        this.bgmUrl.set(scene, found);
        this.bgmProbing = false;
        this.refreshBgm();
      });
      return;
    }
    if (url) this.startFileBgm(url);
    else this.startSynthBgm();
  }

  /** The scene's own file, else the all-round file, else "" (the synth plays). */
  private async resolveBgmUrl(scene: BgmScene): Promise<string> {
    for (const url of [BGM_FILES[scene], BGM_FALLBACK_FILE]) {
      if (await this.probeAudioFile(url)) return url;
    }
    return "";
  }

  private startFileBgm(url: string) {
    if (!this.bgmAudio || this.bgmAudioUrl !== url) {
      this.bgmAudio?.pause();
      const a = new Audio(url);
      a.loop = true;
      this.bgmAudio = a;
      this.bgmAudioUrl = url;
    }
    const a = this.bgmAudio;
    a.volume = BGM_FILE_VOLUME[this.bgmScene];
    a.playbackRate = this.bgmTense ? 1.06 : 1;
    this.bgmMode = "file";
    a.play().catch(() => {
      // Autoplay blocked until the next user gesture; the gesture hook retries.
      if (this.bgmMode === "file") this.bgmMode = "none";
    });
  }

  private startSynthBgm() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.bgmMode = "synth";

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, ctx.currentTime);
    master.gain.exponentialRampToValueAtTime(BGM_VOLUME, ctx.currentTime + 2.2);
    master.connect(ctx.destination);

    // Warm lowpass + a soft slap-back delay for a roomy, non-fatiguing tone
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 3400;
    tone.connect(master);
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.34;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.3;
    const wet = ctx.createGain();
    wet.gain.value = 0.28;
    tone.connect(delay);
    delay.connect(feedback);
    feedback.connect(delay);
    delay.connect(wet);
    wet.connect(master);

    this.bgmMaster = master;
    this.bgmBus = tone;
    this.bgmStep = 0;
    this.bgmNextTime = ctx.currentTime + 0.12;
    this.bgmTimer = setInterval(() => this.scheduleBgm(), 120);
    this.scheduleBgm();
  }

  private haltBgm() {
    if (this.bgmMode === "file" && this.bgmAudio) {
      this.bgmAudio.pause();
    }
    if (this.bgmMode === "synth") {
      if (this.bgmTimer) clearInterval(this.bgmTimer);
      this.bgmTimer = null;
      const master = this.bgmMaster;
      const ctx = this.ctx;
      if (master && ctx) {
        try {
          master.gain.cancelScheduledValues(ctx.currentTime);
          master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), ctx.currentTime);
          master.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
        } catch {
          /* ignore */
        }
        setTimeout(() => master.disconnect(), 600);
      }
      this.bgmMaster = null;
      this.bgmBus = null;
    }
    this.bgmMode = "none";
  }

  private scheduleBgm() {
    const ctx = this.ctx;
    const bus = this.bgmBus;
    if (!ctx || !bus || this.bgmMode !== "synth") return;
    // Catch up cleanly if the tab was throttled in the background
    if (this.bgmNextTime < ctx.currentTime - 0.5) this.bgmNextTime = ctx.currentTime + 0.05;
    while (this.bgmNextTime < ctx.currentTime + 0.45) {
      const bpm = this.bgmTense ? 108 : 90;
      this.playBgmStep(ctx, bus, this.bgmStep, this.bgmNextTime, 60 / bpm / 2);
      this.bgmNextTime += 60 / bpm / 2;
      this.bgmStep++;
    }
  }

  private playBgmStep(
    ctx: AudioContext,
    bus: AudioNode,
    step: number,
    t: number,
    stepDur: number
  ) {
    const barStep = step % 8;
    const chord = BGM_CHORDS[Math.floor(step / 8) % BGM_CHORDS.length];
    const accent = barStep === 0 || barStep === 4 ? 1 : 0.72;

    // Warm pad: a slow-swelling chord once per bar
    if (barStep === 0) {
      const barLen = stepDur * 8;
      for (const m of chord.pad) {
        for (const detune of [-5, 6]) {
          const osc = ctx.createOscillator();
          const lp = ctx.createBiquadFilter();
          const g = ctx.createGain();
          osc.type = "triangle";
          osc.frequency.value = midiHz(m);
          osc.detune.value = detune;
          lp.type = "lowpass";
          lp.frequency.value = 900;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(this.bgmTense ? 0.03 : 0.024, t + barLen * 0.35);
          g.gain.exponentialRampToValueAtTime(0.0001, t + barLen * 1.02);
          osc.connect(lp);
          lp.connect(g);
          g.connect(bus);
          osc.start(t);
          osc.stop(t + barLen * 1.05);
        }
      }
    }

    // Round bass on beats 1 and 3
    if (barStep === 0 || barStep === 4) {
      this.tone(ctx, t, stepDur * 3.4, {
        type: "sine",
        freq: midiHz(chord.bass),
        peak: 0.11,
        attack: 0.03,
        dest: bus,
      });
    }

    // Arpeggio: marimba mallet on even steps, harp pluck on odd steps
    const note = chord.arp[BGM_ARP_PATTERN[barStep] % chord.arp.length];
    const f = midiHz(note);
    if (barStep % 2 === 0) {
      this.tone(ctx, t, 0.42, { type: "sine", freq: f, peak: 0.085 * accent, attack: 0.004, dest: bus });
      this.tone(ctx, t, 0.09, { type: "sine", freq: f * 4, peak: 0.03 * accent, attack: 0.002, dest: bus });
    } else {
      this.tone(ctx, t, 0.85, { type: "triangle", freq: f * 2, peak: 0.05 * accent, attack: 0.004, dest: bus });
    }

    // Occasional celesta sparkle for the arcane feel
    if (barStep === 6 && (step >> 3) % 2 === 1) {
      this.tone(ctx, t, 1.1, { type: "sine", freq: midiHz(chord.arp[4] + 12), peak: 0.03, attack: 0.005, dest: bus });
    }

    // Final-30s tension: soft 3-3-2 heartbeat pulse and a higher shimmer
    if (this.bgmTense) {
      if (barStep === 0 || barStep === 3 || barStep === 6) {
        this.tone(ctx, t, 0.22, { type: "sine", freq: 62, freqEnd: 42, peak: 0.1, attack: 0.004, dest: bus });
      }
      if (barStep % 2 === 1) {
        this.tone(ctx, t, 0.3, { type: "triangle", freq: f * 4, peak: 0.018, attack: 0.004, dest: bus });
      }
    }
  }

  // ------------------------------------------------------------------ AOE announcer
  /**
   * Announces an AOE card (#081-#200). Plays /audio/aoe/{id}.mp3 (or .wav) when present,
   * otherwise speaks the card name with the browser's speech synthesis. A new announcement
   * always cancels the previous one so overlapping casts never talk over each other.
   */
  playAoeCardVoice(cardId: string, cardName: string) {
    if (this.muted || typeof window === "undefined") return;
    this.stopVoice();
    const token = this.voiceToken;
    void this.resolveVoiceUrl(cardId).then((url) => {
      if (token !== this.voiceToken || this.muted) return;
      if (!url) {
        this.speakFallback(cardName);
        return;
      }
      const a = new Audio(url);
      a.volume = 1;
      this.voiceAudio = a;
      a.onended = () => {
        if (this.voiceAudio === a) this.voiceAudio = null;
      };
      a.play().catch(() => {
        if (token === this.voiceToken) this.speakFallback(cardName);
      });
    });
  }

  private stopVoice() {
    this.voiceToken++;
    if (this.voiceAudio) {
      this.voiceAudio.pause();
      this.voiceAudio = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  private resolveVoiceUrl(cardId: string): Promise<string> {
    let p = this.voiceProbe.get(cardId);
    if (!p) {
      p = (async () => {
        for (const ext of ["mp3", "wav"]) {
          const url = `/audio/aoe/${cardId}.${ext}`;
          if (await this.probeAudioFile(url)) return url;
        }
        return "";
      })();
      this.voiceProbe.set(cardId, p);
    }
    return p;
  }

  private speakFallback(cardName: string) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(`${cardName}!`);
    u.rate = 0.82;
    u.pitch = 0.55;
    u.volume = 1;
    const voices = synth.getVoices();
    const pick =
      voices.find((v) => /^en/i.test(v.lang) && /daniel|alex|fred|male|david|george/i.test(v.name)) ??
      voices.find((v) => /^en/i.test(v.lang));
    if (pick) u.voice = pick;
    synth.speak(u);
  }

  playTileStep(stepIndex: number) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    // C major pentatonic climbing notes
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];
    const freq = scale[Math.min(stepIndex, scale.length - 1)];
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.14, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  playWordValid(combo: number) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const base = 440 * Math.pow(1.06, Math.min(combo, 7));
    const notes = [base, base * 1.25, base * 1.5, base * 2];

    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === 3 ? "sine" : "triangle";
      const t = now + i * 0.045;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.13, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  playWordInvalid() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.15);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  playDiceShake() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 7 crisp wooden clatter clicks simulating tumbling 3D cubes inside a tray
    for (let i = 0; i < 8; i++) {
      const t = now + i * 0.065 + Math.random() * 0.025;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(280 + Math.random() * 340, t);
      osc.frequency.exponentialRampToValueAtTime(90, t + 0.038);
      gain.gain.setValueAtTime(0.075, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.042);

      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 900 + Math.random() * 600;

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.05);
    }
  }

  /** Page transition, part 1: the wall of dice lands on the table with one heavy wooden slam. */
  playPageSlam() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(ctx, t, 0.24, { type: "sine", freq: 150, freqEnd: 44, peak: 0.34 });
    this.noiseBurst(ctx, t, 0.1, { type: "lowpass", freq: 1900, freqEnd: 380, peak: 0.28, attack: 0.002 });
    this.noiseBurst(ctx, t + 0.008, 0.05, { type: "bandpass", freq: 2400, q: 2.5, peak: 0.16, attack: 0.001 });
  }

  /** Page transition, part 2: a rolling wave of clacks as the dice flip away, with a rising sweep underneath. */
  playPageWave(spanSec = 0.6) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    for (let i = 0; i < 12; i++) {
      const k = i / 11;
      const at = t + k * spanSec + Math.random() * 0.03;
      this.noiseBurst(ctx, at, 0.05, {
        type: "bandpass",
        freq: 1300 + Math.random() * 700,
        q: 3,
        peak: 0.09 + 0.05 * Math.sin(Math.PI * k),
        attack: 0.002,
      });
      this.tone(ctx, at, 0.09, { type: "triangle", freq: 1900 + Math.random() * 500, peak: 0.028, attack: 0.002 });
    }
    this.tone(ctx, t, spanSec + 0.3, { type: "triangle", freq: 220, freqEnd: 440, peak: 0.045, attack: 0.14 });
  }

  /** Spellbook transition, part 1: a gust of paper that spirals in, rising, with fluttering page flicks. */
  playBookStorm() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.noiseBurst(ctx, t, 1.0, { type: "bandpass", freq: 260, freqEnd: 2600, q: 0.9, peak: 0.2, attack: 0.25 });
    this.tone(ctx, t, 1.05, { type: "sawtooth", freq: 70, freqEnd: 190, peak: 0.05, attack: 0.5 });
    for (let i = 0; i < 16; i++) {
      const at = t + 0.04 + (i / 15) * 0.8 + Math.random() * 0.03;
      this.noiseBurst(ctx, at, 0.045, { type: "bandpass", freq: 2400 + Math.random() * 2600, q: 5, peak: 0.05 + (i / 15) * 0.08, attack: 0.002 });
    }
  }

  /** Spellbook transition, part 2: the leather cover lands: deep thud, a gold shimmer. */
  playBookSlam() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(ctx, t, 0.5, { type: "sine", freq: 110, freqEnd: 34, peak: 0.5 });
    this.noiseBurst(ctx, t, 0.16, { type: "lowpass", freq: 1400, freqEnd: 200, peak: 0.32, attack: 0.002 });
    this.tone(ctx, t + 0.04, 0.9, { type: "triangle", freq: 988, peak: 0.05, attack: 0.02 });
    this.tone(ctx, t + 0.07, 1.1, { type: "sine", freq: 1319, peak: 0.045, attack: 0.02 });
    this.tone(ctx, t + 0.1, 1.2, { type: "sine", freq: 1976, peak: 0.03, attack: 0.02 });
  }

  /** Spellbook transition, part 3: the leaves burst away in a cascade of flicks and a bright sweep. */
  playBookBurst() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.noiseBurst(ctx, t, 0.7, { type: "bandpass", freq: 3200, freqEnd: 700, q: 0.8, peak: 0.16, attack: 0.02 });
    for (let i = 0; i < 18; i++) {
      const at = t + (i / 17) * 0.55 + Math.random() * 0.03;
      this.noiseBurst(ctx, at, 0.05, { type: "bandpass", freq: 1800 + Math.random() * 2400, q: 4, peak: 0.07, attack: 0.002 });
    }
    this.tone(ctx, t, 0.8, { type: "sine", freq: 392, freqEnd: 784, peak: 0.06, attack: 0.1 });
  }

  /**
   * A chaos relic resized the tray. Growing sounds like a rising whoosh with a rattle of cubes; shrinking is a
   * falling squeeze that ends in a tiny clack.
   */
  playTrayResize(grow: boolean) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    if (grow) {
      this.tone(ctx, t, 0.55, { type: "sawtooth", freq: 140, freqEnd: 720, peak: 0.07, attack: 0.04 });
      this.tone(ctx, t + 0.05, 0.5, { type: "sine", freq: 220, freqEnd: 880, peak: 0.1, attack: 0.03 });
      this.noiseBurst(ctx, t, 0.5, { type: "bandpass", freq: 600, freqEnd: 4200, q: 1.2, peak: 0.11, attack: 0.05 });
      for (let i = 0; i < 6; i++) {
        this.tone(ctx, t + 0.25 + i * 0.05, 0.06, { type: "square", freq: 300 + i * 90, peak: 0.04, attack: 0.002 });
      }
    } else {
      this.tone(ctx, t, 0.5, { type: "sawtooth", freq: 760, freqEnd: 120, peak: 0.07, attack: 0.02 });
      this.tone(ctx, t + 0.03, 0.45, { type: "sine", freq: 900, freqEnd: 150, peak: 0.1, attack: 0.02 });
      this.noiseBurst(ctx, t, 0.4, { type: "bandpass", freq: 4200, freqEnd: 500, q: 1.2, peak: 0.1, attack: 0.02 });
      this.tone(ctx, t + 0.42, 0.1, { type: "triangle", freq: 1200, freqEnd: 600, peak: 0.08, attack: 0.002 });
    }
  }

  /** A chaos relic reshuffled the letters: a quick riffle of ticks that climbs. */
  playLetterRiffle() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    for (let i = 0; i < 9; i++) {
      this.tone(ctx, t + i * 0.035, 0.045, { type: "square", freq: 320 + i * 55 + Math.random() * 40, peak: 0.035, attack: 0.002 });
    }
    this.noiseBurst(ctx, t, 0.3, { type: "bandpass", freq: 2600, q: 2, peak: 0.05, attack: 0.01 });
  }

  /** No Vowel Start: a dull ward thud with a falling hum, as the vowels are sealed shut. */
  playWardSeal() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(ctx, t, 0.34, { type: "sine", freq: 130, freqEnd: 52, peak: 0.3 });
    this.tone(ctx, t + 0.02, 0.5, { type: "triangle", freq: 392, freqEnd: 196, peak: 0.07, attack: 0.02 });
    this.noiseBurst(ctx, t, 0.12, { type: "lowpass", freq: 1500, freqEnd: 300, peak: 0.2, attack: 0.002 });
    for (let i = 0; i < 5; i++) {
      this.tone(ctx, t + 0.05 + i * 0.07, 0.07, { type: "square", freq: 170 - i * 14, peak: 0.05, attack: 0.002 });
    }
  }

  /** The ward breaks: a rising two-note chime. */
  playWardLift() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(ctx, t, 0.4, { type: "sine", freq: 523, peak: 0.1, attack: 0.01 });
    this.tone(ctx, t + 0.11, 0.5, { type: "sine", freq: 784, peak: 0.1, attack: 0.01 });
    this.noiseBurst(ctx, t, 0.16, { type: "highpass", freq: 3200, peak: 0.05, attack: 0.002 });
  }

  playCardDraw(rarity: CardRarity = 1) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Crisp swoosh + shimmer for Rare+
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(360, now);
    osc.frequency.exponentialRampToValueAtTime(520 + rarity * 140, now + 0.16);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.11, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);

    if (rarity >= 3) {
      const bell = ctx.createOscillator();
      const bGain = ctx.createGain();
      bell.type = "triangle";
      bell.frequency.setValueAtTime(rarity >= 5 ? 1567.98 : 1174.66, now + 0.06);
      bGain.gain.setValueAtTime(0.09, now + 0.06);
      bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      bell.connect(bGain);
      bGain.connect(ctx.destination);
      bell.start(now + 0.06);
      bell.stop(now + 0.45);
    }
  }

  playCardActivate(category: CardCategory) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const startFreq =
      category === "CURSE"
        ? 220
        : category === "TRAP"
        ? 311
        : category === "RELIC"
        ? 523
        : 440;
    const endFreq = category === "CURSE" ? 130 : startFreq * 2.2;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = category === "CURSE" ? "sawtooth" : "triangle";
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.28);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.36);
  }

  playTrapTrigger() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    // Iconic dramatic descending-then-rising metallic duel sting!
    const freqs = [622.25, 466.16, 932.33, 1244.5];
    freqs.forEach((f, idx) => {
      const t = now + idx * 0.06;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx < 2 ? "sawtooth" : "triangle";
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.35);
    });
  }

  /**
   * `selfCast` (the caster is the only target) swaps the harsh attack sounds for a soft charge-up
   * chime, so a self-buff never sounds like an incoming strike.
   */
  playSpellVfx(vfx: VfxType, opts?: { selfCast?: boolean }) {
    if (vfx === "NONE") return;
    if (
      opts?.selfCast &&
      (vfx === "LIGHTNING" || vfx === "GLITCH" || vfx === "EXPLOSION" || vfx === "METEOR" || vfx === "QUAKE")
    ) {
      const c = this.ensureContext();
      if (c) this.synthCharge(c, c.currentTime);
      return;
    }
    if (vfx === "QUAKE") {
      this.playDiceShake();
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (vfx === "TRAP_FLIP") {
      this.synthTrapFlip(ctx, now);
      return;
    }
    if (vfx === "INK") {
      this.synthInk(ctx, now);
      return;
    }
    if (vfx === "HEAL") {
      this.synthHeal(ctx, now);
      return;
    }
    if (vfx === "PRISM") {
      this.synthPrism(ctx, now);
      return;
    }
    if (vfx === "SHIELD") {
      this.synthShield(ctx, now);
      return;
    }

    if (vfx === "LIGHTNING") {
      if (!this.playSfxFile(ctx, "lightning")) this.synthLightning(ctx, now);
      return;
    }
    if (vfx === "GLITCH") {
      if (!this.playSfxFile(ctx, "glitch")) this.synthGlitch(ctx, now);
      return;
    }
    if (vfx === "EXPLOSION") {
      if (!this.playSfxFile(ctx, "explosion")) this.synthExplosion(ctx, now);
      return;
    }

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    if (vfx === "FROST_NOVA") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(1400, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.26);
    } else if (vfx === "METEOR" || vfx === "BLOOD_MOON" || vfx === "ECLIPSE") {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.35);
    } else {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(1040, now + 0.25);
    }

    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.37);
  }

  /** Soft charge-up: a rising airy swell that settles on a warm two-note chime. */
  private synthCharge(ctx: AudioContext, t: number) {
    this.tone(ctx, t, 0.55, { type: "sine", freq: 220, freqEnd: 440, peak: 0.1, attack: 0.18 });
    this.noiseBurst(ctx, t, 0.5, { type: "bandpass", freq: 600, freqEnd: 2200, q: 1.2, peak: 0.05, attack: 0.2 });
    this.tone(ctx, t + 0.38, 0.45, { type: "sine", freq: 659.25, peak: 0.07, attack: 0.01 });
    this.tone(ctx, t + 0.46, 0.5, { type: "sine", freq: 880, peak: 0.055, attack: 0.01 });
  }

  /** Low wet thump with a short squelchy splash and a few drips. */
  private synthInk(ctx: AudioContext, t: number) {
    this.tone(ctx, t, 0.28, { type: "sine", freq: 130, freqEnd: 48, peak: 0.3, attack: 0.004 });
    this.noiseBurst(ctx, t, 0.22, { type: "lowpass", freq: 900, freqEnd: 240, q: 1.2, peak: 0.22, attack: 0.004 });
    this.noiseBurst(ctx, t + 0.02, 0.1, { type: "bandpass", freq: 1500, freqEnd: 500, q: 3, peak: 0.1, attack: 0.002 });
    for (let i = 0; i < 3; i++) {
      const d = t + 0.2 + i * 0.09 + Math.random() * 0.03;
      this.tone(ctx, d, 0.07, { type: "sine", freq: 520 + Math.random() * 220, freqEnd: 190, peak: 0.07 - i * 0.015, attack: 0.002 });
    }
  }

  /** Rising soft chime: three bell partials climbing a major arpeggio. */
  private synthHeal(ctx: AudioContext, t: number) {
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((f, i) => {
      const s = t + i * 0.085;
      this.tone(ctx, s, 0.55, { type: "sine", freq: f, peak: 0.1, attack: 0.012 });
      this.tone(ctx, s, 0.35, { type: "sine", freq: f * 2, peak: 0.035, attack: 0.012 });
    });
    this.tone(ctx, t, 0.5, { type: "triangle", freq: 330, freqEnd: 660, peak: 0.04, attack: 0.05 });
  }

  /** Glassy shimmer: a high bandpassed sweep plus a cluster of tiny crystal pings. */
  private synthPrism(ctx: AudioContext, t: number) {
    this.noiseBurst(ctx, t, 0.5, { type: "bandpass", freq: 3000, freqEnd: 7800, q: 6, peak: 0.07, attack: 0.03 });
    const pings = [1760, 2349, 2794, 3520, 4186];
    pings.forEach((f, i) => {
      const s = t + 0.03 + i * 0.055;
      this.tone(ctx, s, 0.3 - i * 0.025, { type: "sine", freq: f, peak: 0.055, attack: 0.002 });
    });
  }

  /** Hollow ward hum: a swelling low fifth with a soft air whoosh and a bright rim tick. */
  private synthShield(ctx: AudioContext, t: number) {
    this.tone(ctx, t, 0.6, { type: "sine", freq: 196, freqEnd: 247, peak: 0.16, attack: 0.09 });
    this.tone(ctx, t, 0.6, { type: "triangle", freq: 294, freqEnd: 370, peak: 0.07, attack: 0.1 });
    this.noiseBurst(ctx, t, 0.5, { type: "bandpass", freq: 500, freqEnd: 1400, q: 1.4, peak: 0.1, attack: 0.12 });
    this.tone(ctx, t + 0.1, 0.18, { type: "sine", freq: 1320, freqEnd: 1760, peak: 0.04, attack: 0.004 });
  }

  /** Sharp card snap followed by a whoosh and a short rising rune tone. */
  private synthTrapFlip(ctx: AudioContext, t: number) {
    this.noiseBurst(ctx, t, 0.035, { type: "highpass", freq: 3000, peak: 0.22, attack: 0.001 });
    this.tone(ctx, t, 0.05, { type: "square", freq: 900, freqEnd: 300, peak: 0.07, attack: 0.001 });
    this.noiseBurst(ctx, t + 0.04, 0.38, { type: "bandpass", freq: 700, freqEnd: 3200, q: 1.1, peak: 0.16, attack: 0.1 });
    this.tone(ctx, t + 0.1, 0.4, { type: "triangle", freq: 311, freqEnd: 933, peak: 0.07, attack: 0.04 });
    this.tone(ctx, t + 0.2, 0.3, { type: "sine", freq: 1244, peak: 0.04, attack: 0.01 });
  }

  /** Sharp thunderclap: bright noise crack, low rolling boom, then electric crackle. */
  private synthLightning(ctx: AudioContext, t: number) {
    this.noiseBurst(ctx, t, 0.09, { type: "highpass", freq: 2600, peak: 0.28, attack: 0.001 });
    this.tone(ctx, t, 0.26, { type: "sawtooth", freq: 1200, freqEnd: 120, peak: 0.1, attack: 0.002 });
    this.noiseBurst(ctx, t + 0.03, 0.85, {
      type: "lowpass",
      freq: 520,
      freqEnd: 70,
      peak: 0.34,
      attack: 0.02,
    });
    this.tone(ctx, t + 0.03, 0.7, { type: "sine", freq: 78, freqEnd: 34, peak: 0.28, attack: 0.012 });
    for (let i = 0; i < 9; i++) {
      const c = t + 0.1 + i * 0.045 + Math.random() * 0.035;
      this.noiseBurst(ctx, c, 0.028, {
        type: "bandpass",
        freq: 2800 + Math.random() * 3600,
        q: 5,
        peak: 0.1 * (1 - i / 11),
        attack: 0.001,
      });
    }
  }

  /** Digital bitcrush glitch: stuttering stepped-pitch bursts over gated static. */
  private synthGlitch(ctx: AudioContext, t: number) {
    const steps = 9;
    for (let i = 0; i < steps; i++) {
      const s = t + i * 0.045 + (i % 3 === 2 ? 0.012 : 0);
      const f = 180 + Math.floor(Math.random() * 12) * 130;
      this.tone(ctx, s, 0.034, { type: "square", freq: f, peak: 0.075, attack: 0.001 });
      if (i % 2 === 0) {
        this.noiseBurst(ctx, s, 0.03, {
          type: "bandpass",
          freq: 3200 + Math.random() * 3800,
          q: 2.5,
          peak: 0.1,
          attack: 0.001,
        });
      }
    }
    this.tone(ctx, t, 0.4, { type: "sawtooth", freq: 1800, freqEnd: 90, peak: 0.05, attack: 0.002 });
  }

  /** Sub-bass detonation with a transient crack and falling debris crackle. */
  private synthExplosion(ctx: AudioContext, t: number) {
    this.tone(ctx, t, 0.75, { type: "sine", freq: 120, freqEnd: 28, peak: 0.55, attack: 0.004 });
    this.tone(ctx, t, 0.3, { type: "triangle", freq: 220, freqEnd: 50, peak: 0.22, attack: 0.002 });
    this.noiseBurst(ctx, t, 0.07, { type: "highpass", freq: 1800, peak: 0.26, attack: 0.001 });
    this.noiseBurst(ctx, t, 0.95, {
      type: "lowpass",
      freq: 1400,
      freqEnd: 90,
      peak: 0.4,
      attack: 0.008,
    });
    for (let i = 0; i < 14; i++) {
      const c = t + 0.14 + Math.random() * 0.8;
      this.noiseBurst(ctx, c, 0.02 + Math.random() * 0.02, {
        type: "bandpass",
        freq: 1200 + Math.random() * 3200,
        q: 4,
        peak: 0.07 * (1 - (c - t) / 1.1),
        attack: 0.001,
      });
    }
  }

  playChatMessage() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [659.25, 880]; // gentle E5 -> A5 wooden chime
    notes.forEach((f, i) => {
      const t = now + i * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.055, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.16);
    });
  }

  playCountdownTick(isGo = false) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(isGo ? 880 : 440, now);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.3 : 0.12));
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + (isGo ? 0.32 : 0.14));
  }

  playVictoryFanfare() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    notes.forEach((f, i) => {
      const t = now + i * 0.095;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.13, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.58);
    });
  }
}

export const soundEngine = new SoundEngine();
