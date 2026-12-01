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
