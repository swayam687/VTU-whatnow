"use client";

/**
 * Cybernetic Tactile Haptic Audio Engine
 * Zero external audio files — synthesized live via the Web Audio API.
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  public isMuted: boolean = false;

  constructor() {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("vtu_sfx_muted");
      this.isMuted = saved === "true";
    }
  }

  private initCtx() {
    if (!this.ctx && typeof window !== "undefined") {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume();
    }
  }

  public toggleMute(): boolean {
    this.isMuted = !this.isMuted;
    if (typeof window !== "undefined") {
      localStorage.setItem("vtu_sfx_muted", String(this.isMuted));
    }
    if (!this.isMuted) {
      this.playMechanicalClick();
    }
    return this.isMuted;
  }

  /**
   * Minimalist tactile mechanical click (12ms transient pulse).
   * Emulates a high-precision Cherry MX mechanical switch or Leica shutter.
   */
  public playMechanicalClick() {
    if (this.isMuted) return;
    try {
      this.initCtx();
      if (!this.ctx) return;

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();

      filter.type = "bandpass";
      filter.frequency.setValueAtTime(1900, this.ctx.currentTime);
      filter.Q.setValueAtTime(3.5, this.ctx.currentTime);

      osc.type = "sine";
      osc.frequency.setValueAtTime(1400, this.ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(300, this.ctx.currentTime + 0.014);

      gain.gain.setValueAtTime(0.08, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + 0.014);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start();
      osc.stop(this.ctx.currentTime + 0.015);
    } catch {
      // AudioContext policy suppression gracefully handled
    }
  }

  public playClick() {
    this.playMechanicalClick();
  }

  public playSonar() {
    this.playSonarChime();
  }

  /**
   * Quiet Geiger-counter tick for scraping updates or telemetry scanning.
   */
  public playGeigerTick() {
    if (this.isMuted) return;
    try {
      this.initCtx();
      if (!this.ctx) return;

      const bufferSize = this.ctx.sampleRate * 0.005; // 5ms burst
      const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const output = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        output[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.2));
      }

      const whiteNoise = this.ctx.createBufferSource();
      whiteNoise.buffer = buffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = "highpass";
      filter.frequency.setValueAtTime(2400 + Math.random() * 800, this.ctx.currentTime);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.06, this.ctx.currentTime);

      whiteNoise.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);

      whiteNoise.start();
    } catch {
      // AudioContext policy suppression
    }
  }

  /**
   * Low ethereal harmonic Sonar Chime (for toppers, ranks, or compare launch).
   */
  public playSonarChime() {
    if (this.isMuted) return;
    try {
      this.initCtx();
      if (!this.ctx) return;

      const now = this.ctx.currentTime;
      const freqs = [880, 1320, 1760]; // A5 harmonic triad

      freqs.forEach((freq, idx) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.04);

        const initialVol = 0.06 / (idx + 1);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(initialVol, now + idx * 0.04 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);

        osc.connect(gain);
        gain.connect(this.ctx.destination);

        osc.start(now + idx * 0.04);
        osc.stop(now + 0.5);
      });
    } catch {
      // AudioContext suppression
    }
  }

  /**
   * Plays custom meme audio (/sfx/fhaaaaaa.mp3 | .wav | .ogg) if present in public/sfx/,
   * falling back to a brief synthesized comical slide if no custom file is dropped in yet.
   * Resolves when playback finishes (capped safely at 6000ms).
   */
  public async playMemeFhaEffect(): Promise<void> {
    if (this.isMuted || typeof window === "undefined") return;

    const candidates = ["/sfx/fhaaaaaa.mp3", "/sfx/fhaaaaaa.wav", "/sfx/fhaaaaaa.ogg"];

    for (const src of candidates) {
      const played = await new Promise<boolean>((resolve) => {
        try {
          const audio = new Audio(src);
          let settled = false;
          const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(capTimer);
            resolve(ok);
          };

          const capTimer = window.setTimeout(() => {
            try {
              audio.pause();
            } catch {}
            finish(true);
          }, 6000);

          audio.onended = () => finish(true);
          audio.onerror = () => finish(false);
          const playPromise = audio.play();
          if (playPromise && typeof playPromise.catch === "function") {
            playPromise.catch(() => finish(false));
          }
        } catch {
          resolve(false);
        }
      });

      if (played) return;
    }

    // Fallback comical Web Audio slide when no custom audio file has been added yet
    try {
      this.initCtx();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(145, now + 0.75);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.08, now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.82);
    } catch {
      // ignore
    }
  }
}

export const sfx = new SoundEngine();

