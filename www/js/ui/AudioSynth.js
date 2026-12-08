/**
 * Reactive Web Audio Mixer & V2 Audio Settings Controller
 * Layer: ui/ (manages Music, SFX, and Ambience volume channels)
 *
 * Persists player volume preferences under 'mytholohiya_v2_audio_settings'
 * and provides restrained diegetic UI feedback routed through the SFX bus.
 */

export const AUDIO_STORAGE_KEY = 'mytholohiya_v2_audio_settings';

export const DEFAULT_AUDIO_SETTINGS = Object.freeze({
  music: 70,
  sfx: 80,
  ambience: 75,
});

export const AMBIENCE_WEATHER_PROFILES = Object.freeze({
  SUNSHINE: {
    cityGain: 0.22,
    cityLpFreq: 310,
    windHowlGain: 0.0,
    windHowlFreq: 420,
    leafScale: 0.78,
    leafLfoScale: 0.85,
    chatterScale: 1.18,
    rainBodyGain: 0.0,
    rainPatterGain: 0.0,
    rainFilterFreq: 1400,
  },
  PARTLY_CLOUDY: {
    cityGain: 0.24,
    cityLpFreq: 270,
    windHowlGain: 0.012,
    windHowlFreq: 410,
    leafScale: 1.0,
    leafLfoScale: 1.0,
    chatterScale: 1.0,
    rainBodyGain: 0.0,
    rainPatterGain: 0.0,
    rainFilterFreq: 1400,
  },
  CLOUDY: {
    cityGain: 0.25,
    cityLpFreq: 250,
    windHowlGain: 0.022,
    windHowlFreq: 400,
    leafScale: 1.12,
    leafLfoScale: 1.15,
    chatterScale: 0.85,
    rainBodyGain: 0.0,
    rainPatterGain: 0.0,
    rainFilterFreq: 1400,
  },
  OVERCAST: {
    cityGain: 0.25,
    cityLpFreq: 230,
    windHowlGain: 0.03,
    windHowlFreq: 380,
    leafScale: 1.15,
    leafLfoScale: 1.15,
    chatterScale: 0.62,
    rainBodyGain: 0.0,
    rainPatterGain: 0.0,
    rainFilterFreq: 1400,
  },
  WINDY: {
    cityGain: 0.28,
    cityLpFreq: 340,
    windHowlGain: 0.13,
    windHowlFreq: 520,
    leafScale: 2.05,
    leafLfoScale: 2.35,
    chatterScale: 0.55,
    rainBodyGain: 0.0,
    rainPatterGain: 0.0,
    rainFilterFreq: 1400,
  },
  HUMID_HAZE: {
    cityGain: 0.21,
    cityLpFreq: 210,
    windHowlGain: 0.0,
    windHowlFreq: 360,
    leafScale: 0.62,
    leafLfoScale: 0.72,
    chatterScale: 0.92,
    rainBodyGain: 0.0,
    rainPatterGain: 0.0,
    rainFilterFreq: 1400,
  },
  DRIZZLE: {
    cityGain: 0.22,
    cityLpFreq: 220,
    windHowlGain: 0.025,
    windHowlFreq: 390,
    leafScale: 1.1,
    leafLfoScale: 1.15,
    chatterScale: 0.46,
    rainBodyGain: 0.055,
    rainPatterGain: 0.048,
    rainFilterFreq: 2100,
  },
  RAINING: {
    cityGain: 0.2,
    cityLpFreq: 205,
    windHowlGain: 0.048,
    windHowlFreq: 420,
    leafScale: 1.32,
    leafLfoScale: 1.45,
    chatterScale: 0.24,
    rainBodyGain: 0.135,
    rainPatterGain: 0.1,
    rainFilterFreq: 1350,
  },
  HEAVY_DOWNPOUR: {
    cityGain: 0.18,
    cityLpFreq: 190,
    windHowlGain: 0.085,
    windHowlFreq: 450,
    leafScale: 1.65,
    leafLfoScale: 1.85,
    chatterScale: 0.1,
    rainBodyGain: 0.225,
    rainPatterGain: 0.165,
    rainFilterFreq: 960,
  },
  FOGGY: {
    cityGain: 0.17,
    cityLpFreq: 175,
    windHowlGain: 0.015,
    windHowlFreq: 340,
    leafScale: 0.45,
    leafLfoScale: 0.65,
    chatterScale: 0.28,
    rainBodyGain: 0.0,
    rainPatterGain: 0.0,
    rainFilterFreq: 1200,
  },
  MISTY: {
    cityGain: 0.19,
    cityLpFreq: 195,
    windHowlGain: 0.018,
    windHowlFreq: 355,
    leafScale: 0.65,
    leafLfoScale: 0.78,
    chatterScale: 0.48,
    rainBodyGain: 0.0,
    rainPatterGain: 0.0,
    rainFilterFreq: 1200,
  },
  THUNDERSTORM: {
    cityGain: 0.22,
    cityLpFreq: 195,
    windHowlGain: 0.135,
    windHowlFreq: 490,
    leafScale: 1.95,
    leafLfoScale: 2.25,
    chatterScale: 0.08,
    rainBodyGain: 0.235,
    rainPatterGain: 0.17,
    rainFilterFreq: 920,
  },
  SQUALL: {
    cityGain: 0.24,
    cityLpFreq: 240,
    windHowlGain: 0.16,
    windHowlFreq: 550,
    leafScale: 2.15,
    leafLfoScale: 2.55,
    chatterScale: 0.12,
    rainBodyGain: 0.185,
    rainPatterGain: 0.135,
    rainFilterFreq: 1180,
  },
  SNOWY: {
    cityGain: 0.16,
    cityLpFreq: 185,
    windHowlGain: 0.065,
    windHowlFreq: 430,
    leafScale: 0.42,
    leafLfoScale: 0.75,
    chatterScale: 0.22,
    rainBodyGain: 0.028,
    rainPatterGain: 0.0,
    rainFilterFreq: 1150,
  },
});

function clampPercent(value, fallback) {
  const num = Number(value);
  if (Number.isNaN(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export class AudioSynth {
  /**
   * @param {Object} [options]
   * @param {import('../core/EventBus.js').EventBus} [options.eventBus=null]
   * @param {Storage|null} [options.storage=null]
   */
  constructor(options = {}) {
    this._eventBus = options.eventBus || null;
    this._storage =
      options.storage !== undefined
        ? options.storage
        : typeof localStorage !== 'undefined'
          ? localStorage
          : null;

    this._settings = this._loadSettings();
    this._ctx = null;
    this._musicGain = null;
    this._sfxGain = null;
    this._ambienceGain = null;

    this._titleAmbienceActive = false;
    this._titleAmbienceNodes = null;
    this._titleAmbienceTimer = null;
    this._unlockHandler = null;
    this._currentWeatherKey = 'PARTLY_CLOUDY';
    this._currentChatterScale = 1.0;
    this._thunderTimeouts = [];
    this._thunderCurve = null;
  }

  /**
   * Return a copy of current { music, sfx, ambience } percentages (0..100).
   */
  getSettings() {
    return { ...this._settings };
  }

  /**
   * Update one or more audio channels ('music' | 'sfx' | 'ambience'), persist, and sync gains.
   * @param {Partial<{ music: number, sfx: number, ambience: number }>} patch
   */
  updateSettings(patch = {}) {
    if (!patch || typeof patch !== 'object') return this.getSettings();

    if (patch.music !== undefined) {
      this._settings.music = clampPercent(patch.music, this._settings.music);
    }
    if (patch.sfx !== undefined) {
      this._settings.sfx = clampPercent(patch.sfx, this._settings.sfx);
    }
    if (patch.ambience !== undefined) {
      this._settings.ambience = clampPercent(patch.ambience, this._settings.ambience);
    }

    this._saveSettings();
    this._syncGainNodes();

    if (this._eventBus) {
      this._eventBus.emit('audio:settings_changed', this.getSettings());
    }
    return this.getSettings();
  }

  /**
   * Subtle, restrained wooden/brass tick for player-facing UI interactions.
   * Safe to call only on user gestures so Web Audio policies are respected.
   * @param {'hover' | 'select' | 'back'} [kind='select']
   */
  playUiCue(kind = 'select') {
    if (this._settings.sfx <= 0) return;
    const ctx = this._ensureContext();
    if (!ctx || !this._sfxGain) return;

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    if (kind === 'hover') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(310, now);
      osc.frequency.exponentialRampToValueAtTime(240, now + 0.032);
      env.gain.setValueAtTime(0.045, now);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
      osc.connect(env);
      env.connect(this._sfxGain);
      osc.start(now);
      osc.stop(now + 0.04);
    } else if (kind === 'back') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(260, now);
      osc.frequency.exponentialRampToValueAtTime(175, now + 0.075);
      env.gain.setValueAtTime(0.09, now);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.connect(env);
      env.connect(this._sfxGain);
      osc.start(now);
      osc.stop(now + 0.085);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(360, now);
      osc.frequency.exponentialRampToValueAtTime(480, now + 0.065);
      env.gain.setValueAtTime(0.1, now);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      osc.connect(env);
      env.connect(this._sfxGain);
      osc.start(now);
      osc.stop(now + 0.08);
    }
  }

  /**
   * Generate a seamlessly loopable pink or white noise AudioBuffer.
   * @param {AudioContext} ctx
   * @param {number} [durationSec=6.0]
   * @param {'pink' | 'white'} [kind='pink']
   */
  _createNoiseBuffer(ctx, durationSec = 6.0, kind = 'pink') {
    const sampleRate = ctx.sampleRate || 44100;
    const length = Math.max(1024, Math.floor(sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;

    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      if (kind === 'white') {
        data[i] = white * 0.45;
      } else {
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.095;
        b6 = white * 0.115926;
      }
    }

    // Apply short head/tail crossfade overlap so looping produces zero clicks
    const fadeSamples = Math.min(2048, Math.floor(length * 0.05));
    for (let i = 0; i < fadeSamples; i++) {
      const t = i / fadeSamples;
      const tailIdx = length - fadeSamples + i;
      const mixed = data[tailIdx] * (1 - t) + data[i] * t;
      data[i] = mixed;
      data[tailIdx] = mixed;
    }

    return buffer;
  }

  _attachUnlockListener() {
    if (this._unlockHandler || typeof window === 'undefined') return;
    this._unlockHandler = () => {
      if (this._ctx && this._ctx.state === 'suspended') {
        this._ctx.resume().then(() => {
          if (this._ctx && this._ctx.state === 'running') {
            this._removeUnlockListener();
          }
        }).catch(() => {});
      } else if (this._ctx && this._ctx.state === 'running') {
        this._removeUnlockListener();
      }
    };
    window.addEventListener('pointerdown', this._unlockHandler, { passive: true });
    window.addEventListener('keydown', this._unlockHandler, { passive: true });
    window.addEventListener('touchstart', this._unlockHandler, { passive: true });
  }

  _removeUnlockListener() {
    if (!this._unlockHandler || typeof window === 'undefined') return;
    window.removeEventListener('pointerdown', this._unlockHandler);
    window.removeEventListener('keydown', this._unlockHandler);
    window.removeEventListener('touchstart', this._unlockHandler);
    this._unlockHandler = null;
  }

  /**
   * Start procedural Title Screen soundscape routed through the Ambience gain bus,
   * dynamically adapting city air, wind howl, forest leaf rustling, town chatter, and rainfall
   * to the active weather state.
   * @param {Object|string|null} [initialWeatherOrSnapshot=null]
   */
  startTitleAmbience(initialWeatherOrSnapshot = null) {
    if (initialWeatherOrSnapshot) {
      this._resolveWeatherKeyInput(initialWeatherOrSnapshot);
    }

    if (this._titleAmbienceActive && this._titleAmbienceNodes) {
      if (initialWeatherOrSnapshot) {
        this.setWeatherState(initialWeatherOrSnapshot, { immediate: false });
      }
      if (this._ctx && this._ctx.state === 'suspended') {
        this._ctx.resume().catch(() => {});
        this._attachUnlockListener();
      }
      return;
    }

    const ctx = this._ensureContext();
    if (!ctx || !this._ambienceGain) return;

    this._titleAmbienceActive = true;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
      this._attachUnlockListener();
    }

    const now = ctx.currentTime;
    const sources = [];
    const nodes = [];
    const intervals = [];

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.linearRampToValueAtTime(1.0, now + 1.8);
    masterGain.connect(this._ambienceGain);
    nodes.push(masterGain);

    const pinkBuf = this._createNoiseBuffer(ctx, 6.0, 'pink');
    const whiteBuf = this._createNoiseBuffer(ctx, 6.0, 'white');

    const makeLoopSource = (buffer, offsetSec = 0) => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.start(now, offsetSec % buffer.duration);
      sources.push(src);
      return src;
    };

    const makePanOrPassThrough = (panVal) => {
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(panVal, now);
        nodes.push(panner);
        return panner;
      }
      const g = ctx.createGain();
      nodes.push(g);
      return g;
    };

    // 1. City Outdoor Ambience + Weather Wind Howl
    const citySrc = makeLoopSource(pinkBuf, 0.0);
    const cityLowpass = ctx.createBiquadFilter();
    cityLowpass.type = 'lowpass';
    cityLowpass.frequency.setValueAtTime(270, now);
    cityLowpass.Q.setValueAtTime(0.65, now);

    const cityAirBand = ctx.createBiquadFilter();
    cityAirBand.type = 'bandpass';
    cityAirBand.frequency.setValueAtTime(420, now);
    cityAirBand.Q.setValueAtTime(0.7, now);

    const cityGain = ctx.createGain();
    cityGain.gain.setValueAtTime(0.24, now);

    const cityLfo = ctx.createOscillator();
    cityLfo.type = 'sine';
    cityLfo.frequency.setValueAtTime(0.07, now);
    const cityLfoDepth = ctx.createGain();
    cityLfoDepth.gain.setValueAtTime(0.05, now);
    cityLfo.connect(cityLfoDepth);
    cityLfoDepth.connect(cityGain.gain);
    cityLfo.start(now);
    sources.push(cityLfo);

    citySrc.connect(cityLowpass);
    cityLowpass.connect(cityGain);
    citySrc.connect(cityAirBand);
    cityAirBand.connect(cityGain);
    cityGain.connect(masterGain);
    nodes.push(cityLowpass, cityAirBand, cityGain, cityLfoDepth);

    // Sweeping outdoor wind howl layer (active on WINDY, SQUALL, THUNDERSTORM, SNOWY)
    const windSrc = makeLoopSource(pinkBuf, 4.1);
    const windHowlFilter = ctx.createBiquadFilter();
    windHowlFilter.type = 'bandpass';
    windHowlFilter.frequency.setValueAtTime(420, now);
    windHowlFilter.Q.setValueAtTime(2.6, now);

    const windHowlGain = ctx.createGain();
    windHowlGain.gain.setValueAtTime(0.012, now);

    const windSweepLfo = ctx.createOscillator();
    windSweepLfo.type = 'sine';
    windSweepLfo.frequency.setValueAtTime(0.11, now);
    const windSweepDepth = ctx.createGain();
    windSweepDepth.gain.setValueAtTime(115, now);
    windSweepLfo.connect(windSweepDepth);
    windSweepDepth.connect(windHowlFilter.frequency);
    windSweepLfo.start(now);
    sources.push(windSweepLfo);

    windSrc.connect(windHowlFilter);
    windHowlFilter.connect(windHowlGain);
    windHowlGain.connect(masterGain);
    nodes.push(windHowlFilter, windHowlGain, windSweepDepth);

    // 2. Audible Forest Leaves Rustling (two stereo breeze-swept foliage bands)
    const leafSpecs = [
      { pan: -0.45, offset: 0.7, bpFreq: 2050, bpQ: 1.05, lpFreq: 5600, lfoFreq: 0.13, baseGain: 0.11, lfoAmt: 0.065 },
      { pan: 0.45, offset: 3.2, bpFreq: 3100, bpQ: 1.25, lpFreq: 6200, lfoFreq: 0.19, baseGain: 0.09, lfoAmt: 0.055 },
    ];
    const leafItems = [];
    for (const spec of leafSpecs) {
      const leafSrc = makeLoopSource(whiteBuf, spec.offset);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(spec.bpFreq, now);
      bp.Q.setValueAtTime(spec.bpQ, now);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(spec.lpFreq, now);
      lp.Q.setValueAtTime(0.6, now);

      const leafGain = ctx.createGain();
      leafGain.gain.setValueAtTime(spec.baseGain, now);

      const windLfo = ctx.createOscillator();
      windLfo.type = 'sine';
      windLfo.frequency.setValueAtTime(spec.lfoFreq, now);
      const windLfoDepth = ctx.createGain();
      windLfoDepth.gain.setValueAtTime(spec.lfoAmt, now);
      windLfo.connect(windLfoDepth);
      windLfoDepth.connect(leafGain.gain);
      windLfo.start(now);
      sources.push(windLfo);

      const panner = makePanOrPassThrough(spec.pan);
      leafSrc.connect(bp);
      bp.connect(lp);
      lp.connect(leafGain);
      leafGain.connect(panner);
      panner.connect(masterGain);
      nodes.push(bp, lp, leafGain, windLfoDepth);
      leafItems.push({ spec, leafGain, windLfo, windLfoDepth });
    }

    // 3. Subtle Murmur & Distant Street Chatter (three vocal-formant bandpass bands)
    const chatterSrc = makeLoopSource(pinkBuf, 2.15);
    const chatterGain = ctx.createGain();
    chatterGain.gain.setValueAtTime(0.055, now);

    const formantConfigs = [
      { base: 340, span: 65, q: 3.2, weight: 0.85 },
      { base: 780, span: 140, q: 3.8, weight: 1.0 },
      { base: 1450, span: 220, q: 4.2, weight: 0.7 },
    ];
    const formantFilters = formantConfigs.map((cfg) => {
      const bf = ctx.createBiquadFilter();
      bf.type = 'bandpass';
      bf.frequency.setValueAtTime(cfg.base, now);
      bf.Q.setValueAtTime(cfg.q, now);

      const wGain = ctx.createGain();
      wGain.gain.setValueAtTime(cfg.weight, now);

      chatterSrc.connect(bf);
      bf.connect(wGain);
      wGain.connect(chatterGain);
      nodes.push(bf, wGain);
      return { filter: bf, cfg };
    });

    const chatterPan = makePanOrPassThrough(-0.18);
    chatterGain.connect(chatterPan);
    chatterPan.connect(masterGain);
    nodes.push(chatterGain);

    // 4. Weather Precipitation Layer (Rain body wash + cobblestone/eave droplet patter)
    const rainBodySrc = makeLoopSource(pinkBuf, 1.45);
    const rainBodyFilter = ctx.createBiquadFilter();
    rainBodyFilter.type = 'lowpass';
    rainBodyFilter.frequency.setValueAtTime(1350, now);
    rainBodyFilter.Q.setValueAtTime(0.7, now);

    const rainBodyGain = ctx.createGain();
    rainBodyGain.gain.setValueAtTime(0.0, now);

    rainBodySrc.connect(rainBodyFilter);
    rainBodyFilter.connect(rainBodyGain);
    rainBodyGain.connect(masterGain);
    nodes.push(rainBodyFilter, rainBodyGain);

    const rainPatterSrc = makeLoopSource(whiteBuf, 2.85);
    const rainPatterBp = ctx.createBiquadFilter();
    rainPatterBp.type = 'bandpass';
    rainPatterBp.frequency.setValueAtTime(2650, now);
    rainPatterBp.Q.setValueAtTime(0.95, now);

    const rainPatterLp = ctx.createBiquadFilter();
    rainPatterLp.type = 'lowpass';
    rainPatterLp.frequency.setValueAtTime(5200, now);
    rainPatterLp.Q.setValueAtTime(0.5, now);

    const rainPatterGain = ctx.createGain();
    rainPatterGain.gain.setValueAtTime(0.0, now);

    rainPatterSrc.connect(rainPatterBp);
    rainPatterBp.connect(rainPatterLp);
    rainPatterLp.connect(rainPatterGain);
    rainPatterGain.connect(masterGain);
    nodes.push(rainPatterBp, rainPatterLp, rainPatterGain);

    // Gentle randomized vocal cadence scheduler (scaled live by weather chatterScale)
    this._titleAmbienceTimer = setInterval(() => {
      if (!this._titleAmbienceActive || !this._ctx || this._ctx.state !== 'running') return;
      const t = this._ctx.currentTime;
      const cScale = this._currentChatterScale;
      const burst = (0.032 + Math.random() * 0.052) * cScale;
      chatterGain.gain.setTargetAtTime(burst, t, 0.16);
      for (const item of formantFilters) {
        const nextFreq = item.cfg.base + (Math.random() * 2 - 1) * item.cfg.span;
        item.filter.frequency.setTargetAtTime(nextFreq, t, 0.12);
      }
      if (Math.random() < 0.35) {
        chatterPan.pan?.setTargetAtTime(-0.38 + Math.random() * 0.76, t, 0.4);
      }
    }, 380);
    intervals.push(this._titleAmbienceTimer);

    this._titleAmbienceNodes = {
      masterGain,
      pinkBuf,
      whiteBuf,
      cityGain,
      cityLowpass,
      windHowlGain,
      windHowlFilter,
      leafItems,
      chatterGain,
      rainBodyGain,
      rainBodyFilter,
      rainPatterGain,
      sources,
      nodes,
      intervals,
    };

    this.setWeatherState(initialWeatherOrSnapshot || this._currentWeatherKey, { immediate: true });
  }

  _resolveWeatherKeyInput(weatherOrSnapshot) {
    if (!weatherOrSnapshot) return this._currentWeatherKey;
    if (typeof weatherOrSnapshot === 'string') {
      this._currentWeatherKey = weatherOrSnapshot;
      return this._currentWeatherKey;
    }
    if (typeof weatherOrSnapshot === 'object' && weatherOrSnapshot.weatherKey) {
      this._currentWeatherKey = String(weatherOrSnapshot.weatherKey);
    }
    return this._currentWeatherKey;
  }

  /**
   * Smoothly morph the active ambient soundscape to match a weather key or atmosphere snapshot
   * (including optional custom wind / precipDensity visualOverrides from Dev Tools).
   * @param {Object|string} weatherOrSnapshot
   * @param {{ immediate?: boolean }} [opts]
   */
  setWeatherState(weatherOrSnapshot, opts = {}) {
    const weatherKey = this._resolveWeatherKeyInput(weatherOrSnapshot);
    const baseProfile =
      AMBIENCE_WEATHER_PROFILES[weatherKey] || AMBIENCE_WEATHER_PROFILES.PARTLY_CLOUDY;

    let windScaleOverride = null;
    let precipOverride = null;
    let precipTypeOverride = null;
    if (weatherOrSnapshot && typeof weatherOrSnapshot === 'object') {
      const vo = weatherOrSnapshot.visualOverrides;
      if (vo && typeof vo === 'object') {
        if (typeof vo.wind === 'number' && !Number.isNaN(vo.wind)) {
          windScaleOverride = Math.max(0, Math.min(1.5, vo.wind));
        }
        if (typeof vo.precipDensity === 'number' && !Number.isNaN(vo.precipDensity)) {
          precipOverride = Math.max(0, Math.min(1, vo.precipDensity));
        }
        if (typeof vo.precipType === 'string') {
          precipTypeOverride = vo.precipType;
        }
      }
    }

    const leafScale =
      windScaleOverride !== null ? 0.45 + windScaleOverride * 1.85 : baseProfile.leafScale;
    const leafLfoScale =
      windScaleOverride !== null ? 0.65 + windScaleOverride * 2.0 : baseProfile.leafLfoScale;
    const windHowlGain =
      windScaleOverride !== null
        ? Math.max(0, (windScaleOverride - 0.25) * 0.19)
        : baseProfile.windHowlGain;

    let rainBodyGain = baseProfile.rainBodyGain;
    let rainPatterGain = baseProfile.rainPatterGain;
    if (precipTypeOverride === 'NONE') {
      rainBodyGain = 0;
      rainPatterGain = 0;
    } else if (precipOverride !== null) {
      const isSnow = precipTypeOverride === 'SNOW' || (weatherKey === 'SNOWY' && !precipTypeOverride);
      rainBodyGain = isSnow ? precipOverride * 0.04 : precipOverride * 0.24;
      rainPatterGain = isSnow ? 0 : precipOverride * 0.17;
    }

    let crowdChatterMult = 1.0;
    if (
      weatherOrSnapshot &&
      typeof weatherOrSnapshot === 'object' &&
      typeof weatherOrSnapshot.crowdChatterMultiplier === 'number' &&
      !Number.isNaN(weatherOrSnapshot.crowdChatterMultiplier)
    ) {
      crowdChatterMult = Math.max(0.0, Math.min(2.5, weatherOrSnapshot.crowdChatterMultiplier));
    }

    const effectiveChatterScale = baseProfile.chatterScale * crowdChatterMult;
    this._currentChatterScale = effectiveChatterScale;

    const bundle = this._titleAmbienceNodes;
    if (!this._titleAmbienceActive || !bundle || !this._ctx) return;

    const now = this._ctx.currentTime;
    const tau = opts.immediate ? 0.03 : 0.55;

    bundle.cityGain.gain.setTargetAtTime(baseProfile.cityGain, now, tau);
    bundle.cityLowpass.frequency.setTargetAtTime(baseProfile.cityLpFreq, now, tau);
    bundle.windHowlGain.gain.setTargetAtTime(windHowlGain, now, tau);
    bundle.windHowlFilter.frequency.setTargetAtTime(baseProfile.windHowlFreq, now, tau);

    for (const item of bundle.leafItems) {
      item.leafGain.gain.setTargetAtTime(item.spec.baseGain * leafScale, now, tau);
      item.windLfoDepth.gain.setTargetAtTime(item.spec.lfoAmt * Math.min(1.8, leafScale), now, tau);
      item.windLfo.frequency.setTargetAtTime(item.spec.lfoFreq * leafLfoScale, now, tau);
    }

    bundle.chatterGain.gain.setTargetAtTime(0.055 * effectiveChatterScale, now, tau);
    bundle.rainBodyFilter.frequency.setTargetAtTime(baseProfile.rainFilterFreq, now, tau);
    bundle.rainBodyGain.gain.setTargetAtTime(rainBodyGain, now, tau);
    bundle.rainPatterGain.gain.setTargetAtTime(rainPatterGain, now, tau);
  }

  /**
   * Build a reusable soft-saturation curve so loud thunder claps stay punchy and never hard-clip.
   */
  _getThunderShaperCurve() {
    if (this._thunderCurve) return this._thunderCurve;
    const samples = 1024;
    const curve = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / (samples - 1) - 1;
      curve[i] = Math.tanh(x * 1.45) / Math.tanh(1.45);
    }
    this._thunderCurve = curve;
    return curve;
  }

  /**
   * Synthesize a loud, punchy lightning crack + rolling thunder rumble routed through the
   * Ambience gain bus, triggered slightly after visual lightning flashes.
   * @param {number} [strength=0.92]
   */
  triggerThunderClap(strength = 0.92) {
    if (this._settings.ambience <= 0 || !this._titleAmbienceActive) return;
    const ctx = this._ensureContext();
    if (!ctx || !this._ambienceGain || ctx.state !== 'running') return;

    const clamped = Math.max(0.25, Math.min(1.25, Number(strength) || 0.92));
    const acousticDelayMs = Math.round(120 + Math.random() * 380);

    const tid = setTimeout(() => {
      this._thunderTimeouts = this._thunderTimeouts.filter((id) => id !== tid);
      if (!this._titleAmbienceActive || !this._ctx || this._ctx.state !== 'running') return;

      const t0 = this._ctx.currentTime;
      const dur = 3.8;
      const pinkBuf =
        this._titleAmbienceNodes?.pinkBuf || this._createNoiseBuffer(this._ctx, 4.0, 'pink');
      const whiteBuf =
        this._titleAmbienceNodes?.whiteBuf || this._createNoiseBuffer(this._ctx, 4.0, 'white');

      // Soft-saturated thunder bus so high-volume claps cut through rain without harsh clipping
      const shaper = this._ctx.createWaveShaper();
      shaper.curve = this._getThunderShaperCurve();
      shaper.oversample = '2x';

      const masterThunder = this._ctx.createGain();
      masterThunder.gain.setValueAtTime(0.95, t0);
      shaper.connect(masterThunder);
      masterThunder.connect(this._ambienceGain);

      // 1. Initial sharp lightning crack / mid-high snap (cuts clearly through heavy rain)
      const crackSrc = this._ctx.createBufferSource();
      crackSrc.buffer = whiteBuf;
      crackSrc.loop = true;

      const crackFilter = this._ctx.createBiquadFilter();
      crackFilter.type = 'lowpass';
      crackFilter.frequency.setValueAtTime(1850 * clamped, t0);
      crackFilter.frequency.exponentialRampToValueAtTime(210, t0 + 0.55);
      crackFilter.Q.setValueAtTime(1.35, t0);

      const crackEnv = this._ctx.createGain();
      const crackPeak = 0.88 * clamped;
      crackEnv.gain.setValueAtTime(0.0001, t0);
      crackEnv.gain.linearRampToValueAtTime(crackPeak, t0 + 0.014);
      crackEnv.gain.exponentialRampToValueAtTime(crackPeak * 0.34, t0 + 0.14);
      crackEnv.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.65);

      crackSrc.connect(crackFilter);
      crackFilter.connect(crackEnv);
      crackEnv.connect(shaper);

      crackSrc.start(t0, Math.random() * Math.max(0.1, whiteBuf.duration - 0.2));
      crackSrc.stop(t0 + 0.7);

      // 2. Loud rolling thunder body (mid-bass & low rumble with secondary echo swell)
      const rumbleSrc = this._ctx.createBufferSource();
      rumbleSrc.buffer = pinkBuf;
      rumbleSrc.loop = true;

      const lowBoost = this._ctx.createBiquadFilter();
      lowBoost.type = 'lowshelf';
      lowBoost.frequency.setValueAtTime(145, t0);
      lowBoost.gain.setValueAtTime(9.5, t0);

      const lp = this._ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(560 * clamped, t0);
      lp.frequency.exponentialRampToValueAtTime(75, t0 + dur);
      lp.Q.setValueAtTime(1.85, t0);

      const rumbleEnv = this._ctx.createGain();
      const rumblePeak = 2.15 * clamped;
      rumbleEnv.gain.setValueAtTime(0.0001, t0);
      rumbleEnv.gain.linearRampToValueAtTime(rumblePeak, t0 + 0.055);
      rumbleEnv.gain.exponentialRampToValueAtTime(rumblePeak * 0.55, t0 + 0.34);
      rumbleEnv.gain.linearRampToValueAtTime(rumblePeak * 0.86, t0 + 0.62);
      rumbleEnv.gain.exponentialRampToValueAtTime(rumblePeak * 0.36, t0 + 1.45);
      rumbleEnv.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);

      rumbleSrc.connect(lowBoost);
      lowBoost.connect(lp);
      lp.connect(rumbleEnv);
      rumbleEnv.connect(shaper);

      rumbleSrc.start(t0, Math.random() * Math.max(0.1, pinkBuf.duration - 0.2));
      rumbleSrc.stop(t0 + dur + 0.06);

      // 3. Low-end impact thump for physical weight on speakers & headphones
      const subOsc = this._ctx.createOscillator();
      subOsc.type = 'triangle';
      subOsc.frequency.setValueAtTime(96 * clamped, t0);
      subOsc.frequency.exponentialRampToValueAtTime(36, t0 + 0.72);

      const subEnv = this._ctx.createGain();
      const subPeak = 0.42 * clamped;
      subEnv.gain.setValueAtTime(0.0001, t0);
      subEnv.gain.linearRampToValueAtTime(subPeak, t0 + 0.025);
      subEnv.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.78);

      subOsc.connect(subEnv);
      subEnv.connect(shaper);

      subOsc.start(t0);
      subOsc.stop(t0 + 0.82);

      rumbleSrc.onended = () => {
        for (const node of [
          crackSrc,
          crackFilter,
          crackEnv,
          rumbleSrc,
          lowBoost,
          lp,
          rumbleEnv,
          subOsc,
          subEnv,
          shaper,
          masterThunder,
        ]) {
          try {
            node.disconnect();
          } catch {
            // Ignore disconnect errors
          }
        }
      };
    }, acousticDelayMs);

    this._thunderTimeouts.push(tid);
  }

  /**
   * Fade out and cleanly dispose procedural Title Screen ambience nodes.
   * @param {{ fadeSeconds?: number }} [opts]
   */
  stopTitleAmbience({ fadeSeconds = 0.5 } = {}) {
    this._titleAmbienceActive = false;
    this._removeUnlockListener();
    for (const tid of this._thunderTimeouts) {
      clearTimeout(tid);
    }
    this._thunderTimeouts = [];
    if (this._titleAmbienceTimer !== null) {
      clearInterval(this._titleAmbienceTimer);
      this._titleAmbienceTimer = null;
    }

    const bundle = this._titleAmbienceNodes;
    this._titleAmbienceNodes = null;
    if (!bundle) return;

    const cleanupNow = () => {
      for (const src of bundle.sources) {
        try {
          src.stop();
        } catch {
          // Ignore already stopped sources
        }
        try {
          src.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }
      for (const node of bundle.nodes) {
        try {
          node.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }
    };

    if (this._ctx && bundle.masterGain && fadeSeconds > 0.02) {
      const now = this._ctx.currentTime;
      try {
        bundle.masterGain.gain.cancelScheduledValues(now);
        bundle.masterGain.gain.setValueAtTime(bundle.masterGain.gain.value, now);
        bundle.masterGain.gain.linearRampToValueAtTime(0.0001, now + fadeSeconds);
      } catch {
        // Fallback to immediate cleanup
      }
      setTimeout(cleanupNow, Math.ceil(fadeSeconds * 1000) + 60);
    } else {
      cleanupNow();
    }
  }

  _ensureContext() {
    if (this._ctx) return this._ctx;
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      this._ctx = new AudioCtx();
      this._musicGain = this._ctx.createGain();
      this._sfxGain = this._ctx.createGain();
      this._ambienceGain = this._ctx.createGain();

      this._musicGain.connect(this._ctx.destination);
      this._sfxGain.connect(this._ctx.destination);
      this._ambienceGain.connect(this._ctx.destination);
      this._syncGainNodes();
      return this._ctx;
    } catch {
      return null;
    }
  }

  _syncGainNodes() {
    if (!this._ctx) return;
    const now = this._ctx.currentTime;
    if (this._musicGain) {
      this._musicGain.gain.setTargetAtTime(this._settings.music / 100, now, 0.02);
    }
    if (this._sfxGain) {
      this._sfxGain.gain.setTargetAtTime(this._settings.sfx / 100, now, 0.02);
    }
    if (this._ambienceGain) {
      this._ambienceGain.gain.setTargetAtTime(this._settings.ambience / 100, now, 0.02);
    }
  }

  _loadSettings() {
    if (!this._storage) {
      return { ...DEFAULT_AUDIO_SETTINGS };
    }
    try {
      const raw = this._storage.getItem(AUDIO_STORAGE_KEY);
      if (!raw) return { ...DEFAULT_AUDIO_SETTINGS };
      const parsed = JSON.parse(raw);
      return {
        music: clampPercent(parsed?.music, DEFAULT_AUDIO_SETTINGS.music),
        sfx: clampPercent(parsed?.sfx, DEFAULT_AUDIO_SETTINGS.sfx),
        ambience: clampPercent(parsed?.ambience, DEFAULT_AUDIO_SETTINGS.ambience),
      };
    } catch {
      return { ...DEFAULT_AUDIO_SETTINGS };
    }
  }

  _saveSettings() {
    if (!this._storage) return;
    try {
      this._storage.setItem(AUDIO_STORAGE_KEY, JSON.stringify(this._settings));
    } catch {
      // Ignore storage quota errors cleanly
    }
  }
}

export default AudioSynth;
