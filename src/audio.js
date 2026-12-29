/**
 * Procedural Web Audio API engine for the flooded concrete labyrinth:
 * - Dark, slow cavernous ambient drone
 * - Very small water dripping noises with heavy, eerie multi-tap concrete echo
 * - Subtle water movement wash & dry leaf crumble sound
 */
export class DreamAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.reverbNode = null;
    this.swimGain = null;
    this.dripBus = null;
    this.dripFilter = null;
    this.dripGain = null;
    this.dripVisibility = 1.0;
    this.muted = false;
    this.started = false;
    this._dripTimer = null;
  }

  start() {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.85;
    this.masterGain.connect(this.ctx.destination);

    // Build a long, dark, cavernous concrete-chamber convolution reverb (5.8 seconds)
    this.reverbNode = this.ctx.createConvolver();
    this.reverbNode.buffer = this._createCavernImpulse(5.8, 2.9);

    const reverbFilter = this.ctx.createBiquadFilter();
    reverbFilter.type = 'lowpass';
    reverbFilter.frequency.value = 2600;

    const reverbGain = this.ctx.createGain();
    reverbGain.gain.value = 0.95;

    this.reverbNode.connect(reverbFilter);
    reverbFilter.connect(reverbGain);
    reverbGain.connect(this.masterGain);

    // Dedicated water-drip bus with underwater low-pass muffling & depth attenuation
    this.dripBus = this.ctx.createGain();
    this.dripBus.gain.value = 1.0;

    this.dripFilter = this.ctx.createBiquadFilter();
    this.dripFilter.type = 'lowpass';
    this.dripFilter.frequency.value = 9000;
    this.dripFilter.Q.value = 0.85;

    this.dripGain = this.ctx.createGain();
    this.dripGain.gain.value = 1.0;

    this.dripBus.connect(this.dripFilter);
    this.dripFilter.connect(this.dripGain);
    this.dripGain.connect(this.masterGain);
    this.dripGain.connect(this.reverbNode);

    this._startDarkAmbientDrone();
    this._startWaterWash();
    this._scheduleNextDrip();

    this.started = true;
  }

  /**
   * Muffle water drips immediately when submerged and fade them completely to silence
   * the deeper and further below the surface the player/camera goes.
   */
  updateDepth(cameraY, playerY) {
    if (!this.ctx || !this.dripFilter || !this.dripGain) return;
    const now = this.ctx.currentTime;
    const isUnderwater = cameraY < 0;
    const depth = Math.max(0, -cameraY, Math.max(0, -playerY) * 0.75);

    if (!isUnderwater) {
      // Crisp, bright echoing drips above the water surface
      this.dripVisibility = 1.0;
      this.dripFilter.frequency.setTargetAtTime(9000, now, 0.12);
      this.dripGain.gain.setTargetAtTime(1.0, now, 0.12);
    } else {
      // Immediately muffled in water (720 Hz -> 180 Hz) and fades completely to 0 by ~8.5m deep
      const fade = Math.max(0, 1.0 - depth / 8.5);
      const smoothFade = fade * fade; // Smooth quadratic falloff into complete silence
      this.dripVisibility = smoothFade;

      const cutoff = 180 + smoothFade * 540;
      this.dripFilter.frequency.setTargetAtTime(cutoff, now, 0.14);
      this.dripGain.gain.setTargetAtTime(smoothFade * 0.68, now, 0.14);
    }
  }

  toggleMute() {
    if (!this.masterGain || !this.ctx) return false;
    this.muted = !this.muted;
    this.masterGain.gain.setTargetAtTime(this.muted ? 0.0 : 0.85, this.ctx.currentTime, 0.12);
    return this.muted;
  }

  fadeOut() {
    if (!this.masterGain || !this.ctx) return;
    this.muted = true;
    this.masterGain.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.35);
  }

  _createCavernImpulse(duration, decay) {
    const rate = this.ctx.sampleRate;
    const length = Math.floor(rate * duration);
    const impulse = this.ctx.createBuffer(2, length, rate);

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      // Distinct early concrete reflections + long dark diffuse tail
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1.0 - t, decay);
        data[i] = (Math.random() * 2 - 1) * env * 0.65;
      }
      // Inject a few discrete concrete wall slap-echoes for realism
      const echoes = [0.09, 0.19, 0.34, 0.56, 0.84, 1.22];
      echoes.forEach((sec, idx) => {
        const sample = Math.floor(sec * rate);
        if (sample < length) {
          data[sample] += (ch === 0 ? 1 : -1) * (0.45 / (idx + 1));
        }
      });
    }
    return impulse;
  }

  _startDarkAmbientDrone() {
    const ctx = this.ctx;
    const droneBus = ctx.createGain();
    droneBus.gain.value = 0.18;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;
    lp.Q.value = 1.4;

    // Very slow ominous filter breathing (period ~28s)
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 0.036;
    lfoGain.gain.value = 110;
    lfo.connect(lfoGain);
    lfoGain.connect(lp.frequency);
    lfo.start();

    droneBus.connect(lp);
    lp.connect(this.masterGain);
    lp.connect(this.reverbNode);

    // Dark minor/suspended sub-bass & eerie hollow fifths (D1, A1, F2, E2)
    const freqs = [36.71, 55.0, 73.42, 87.31, 110.0];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx < 2 ? 'sine' : 'triangle';
      osc.frequency.value = f;
      osc.detune.value = (idx - 2) * 5.5;
      gain.gain.value = idx < 2 ? 0.32 : 0.09;

      // Subtle slow pitch drift
      const drift = ctx.createOscillator();
      const driftGain = ctx.createGain();
      drift.frequency.value = 0.02 + idx * 0.011;
      driftGain.gain.value = 3.2;
      drift.connect(driftGain);
      driftGain.connect(osc.detune);
      drift.start();

      osc.connect(gain);
      gain.connect(droneBus);
      osc.start();
    });
  }

  _startWaterWash() {
    const ctx = this.ctx;
    const bufferSize = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      data[i] = (last + 0.025 * white) / 1.025;
      last = data[i];
      data[i] *= 2.4;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 380;
    filter.Q.value = 0.9;

    this.swimGain = ctx.createGain();
    this.swimGain.gain.value = 0.015;

    noise.connect(filter);
    filter.connect(this.swimGain);
    this.swimGain.connect(this.masterGain);
    this.swimGain.connect(this.reverbNode);
    noise.start();
  }

  updateSwimSound(speed) {
    if (!this.swimGain || !this.ctx) return;
    const target = 0.012 + Math.min(1, speed / 4.5) * 0.065;
    this.swimGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.12);
  }

  _scheduleNextDrip() {
    // Random tiny isolated drips every 2.2 to 6.8 seconds
    const delayMs = 2200 + Math.random() * 4600;
    this._dripTimer = window.setTimeout(() => {
      if (this.ctx && this.ctx.state === 'running' && !this.muted && this.dripVisibility > 0.015) {
        this._playEchoingDrip();
      }
      this._scheduleNextDrip();
    }, delayMs);
  }

  /**
   * Synthesizes a very small, crisp water droplet ("plip") that echoes badly
   * across the dark flooded concrete halls via feedback delay + long cavern reverb.
   */
  _playEchoingDrip() {
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    const panner = ctx.createStereoPanner();

    // Small high-pitched droplet upward pitch chirp (classic bubble-cavity physics)
    const baseFreq = 1150 + Math.random() * 950;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq * 0.68, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.48, now + 0.045);

    const amp = 0.045 + Math.random() * 0.045;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(amp, now + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    panner.pan.value = (Math.random() - 0.5) * 1.5;

    // Multi-tap slapback echo into cavernous reverb ("echoes badly")
    const delay = ctx.createDelay(1.5);
    delay.delayTime.value = 0.28 + Math.random() * 0.24;

    const fb = ctx.createGain();
    fb.gain.value = 0.52;

    const echoFilter = ctx.createBiquadFilter();
    echoFilter.type = 'bandpass';
    echoFilter.frequency.value = baseFreq * 0.95;
    echoFilter.Q.value = 1.6;

    osc.connect(env);
    env.connect(panner);

    // Route dry droplet + concrete slapback echoes through the depth-muffled dripBus
    panner.connect(this.dripBus);
    panner.connect(delay);
    delay.connect(echoFilter);
    echoFilter.connect(fb);
    fb.connect(delay);
    echoFilter.connect(this.dripBus);

    osc.start(now);
    osc.stop(now + 0.08);

    // Clean up feedback loop after echo fades
    window.setTimeout(() => {
      try {
        fb.disconnect();
        delay.disconnect();
        echoFilter.disconnect();
      } catch (_) {}
    }, 6200);
  }

  /**
   * Subtle dry papery crumble sound when one of the rear leaves detaches.
   */
  playLeafCrumble() {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = 0.45;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) {
      const env = Math.sin((i / d.length) * Math.PI);
      d[i] = (Math.random() * 2 - 1) * env * (Math.random() > 0.72 ? 1.0 : 0.25);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 2400;
    hp.Q.value = 1.8;

    const g = ctx.createGain();
    g.gain.value = 0.09;

    src.connect(hp);
    hp.connect(g);
    g.connect(this.masterGain);
    g.connect(this.reverbNode);
    src.start(now);
  }
}
