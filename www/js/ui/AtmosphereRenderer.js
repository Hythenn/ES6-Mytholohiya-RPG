/**
 * Three.js 2.5D Diorama Atmosphere & Layered Sprite Renderer
 * Layer: ui/ (browser WebGL2/Three.js renderer driven by ClockAndWeatherSys snapshots)
 *
 * Implements the Mytholohiya HD-2D Noir-Folklore visual pipeline:
 * - 3D perspective stage with sky dome gradient, tilted damp-reactive ground plane, and FogExp2
 * - Smooth interpolation across all 12 time-of-day phases and 13 weather configurations
 * - Crisp 2D pixel-art sprite cutouts (NearestFilter, zero mixels) placed at true 3D Z-depths
 *   across 4 planes (FOREGROUND, MIDGROUND, MID_BACKGROUND, HORIZON)
 * - Dynamic practical lantern/emissive masks, warm point lights with subtle flicker,
 *   planar wet ground reflections, interleaved 3D mist sheets, and depth-distributed precipitation
 * - Zero placeholder lore or props when world_environment_layers is empty
 */

import * as THREE from '../../vendor/three/three.module.js';

export const CANONICAL_PLAYER_ASPECT = 16 / 9;
export const MIN_PLAYER_ASPECT = 4 / 3;
export const MAX_PLAYER_ASPECT = 21 / 9;
export const CANONICAL_PLAYER_FOV = 36;
export const DEVTOOLS_OVERSCAN_FACTOR = 1.25;
export const SPRITE_DEFAULTS_STORAGE_KEY = 'mytholohiya_v2_sprite_defaults';
export const GRAPHICS_STORAGE_KEY = 'mytholohiya_v2_graphics_settings';
export const GRAPHICS_CALIBRATION_STORAGE_KEY = 'mytholohiya_v2_graphics_calibration';

export const SHADOW_QUALITIES = Object.freeze(['LOW', 'MEDIUM', 'HIGH']);
export const LIGHTING_EFFECT_TIERS = Object.freeze(['OFF', 'LOW', 'MEDIUM', 'HIGH']);
export const FOG_QUALITY_TIERS = Object.freeze(['LOW', 'MEDIUM', 'HIGH']);

/**
 * Developer-calibrated max baselines (saved from Dev Tools Effect Intensity sliders).
 * In-game HIGH / ON graphics options evaluate at 1.00x of these calibrated baselines,
 * while MEDIUM / LOW / OFF scale smoothly downward from them.
 */
export const DEFAULT_GRAPHICS_CALIBRATION = Object.freeze({
  fogIntensity: 1.0,
  bloomIntensity: 1.0,
  dofIntensity: 1.0,
  volumetricLightIntensity: 1.0,
  shadowStrength: 1.0,
});

export const DEFAULT_GRAPHICS_SETTINGS = Object.freeze({
  shadowQuality: 'HIGH',
  antiAliasing: true,
  lightingEffects: 'HIGH',
  depthOfField: true,
  atmosphericFog: 'HIGH',
  surfaceReflections: true,
  ...DEFAULT_GRAPHICS_CALIBRATION,
});

const SHADOW_TIER_MULTIPLIER = Object.freeze({
  LOW: 0.65,
  MEDIUM: 0.84,
  HIGH: 1.0,
});

const LIGHTING_TIER_MULTIPLIER = Object.freeze({
  OFF: 0.0,
  LOW: 0.36,
  MEDIUM: 0.68,
  HIGH: 1.0,
});

// Global fog baseline attenuation: sets HIGH (1.0) equal to the previous LOW (0.35) haze ceiling,
// while MEDIUM and LOW step down cleanly below it for crisp Noir-Folklore contrast.
const FOG_BASELINE_ATTENUATION = 0.35;

const FOG_TIER_MULTIPLIER = Object.freeze({
  LOW: 0.35,
  MEDIUM: 0.65,
  HIGH: 1.0,
});

export function sanitizeGraphicsCalibration(raw = {}, fallback = DEFAULT_GRAPHICS_CALIBRATION) {
  const base = { ...DEFAULT_GRAPHICS_CALIBRATION, ...(fallback || {}) };
  if (!raw || typeof raw !== 'object') return base;
  const clampNum = (val, min, max, def) => {
    const n = Number(val);
    return Number.isFinite(n) ? Number(Math.max(min, Math.min(max, n)).toFixed(3)) : def;
  };
  return {
    fogIntensity:
      raw.fogIntensity !== undefined
        ? clampNum(raw.fogIntensity, 0, 2.0, base.fogIntensity)
        : base.fogIntensity,
    bloomIntensity:
      raw.bloomIntensity !== undefined
        ? clampNum(raw.bloomIntensity, 0, 2.5, base.bloomIntensity)
        : base.bloomIntensity,
    dofIntensity:
      raw.dofIntensity !== undefined
        ? clampNum(raw.dofIntensity, 0, 2.5, base.dofIntensity)
        : base.dofIntensity,
    volumetricLightIntensity:
      raw.volumetricLightIntensity !== undefined
        ? clampNum(raw.volumetricLightIntensity, 0, 2.5, base.volumetricLightIntensity)
        : base.volumetricLightIntensity,
    shadowStrength:
      raw.shadowStrength !== undefined
        ? clampNum(raw.shadowStrength, 0, 2.0, base.shadowStrength)
        : base.shadowStrength,
  };
}

export function sanitizeGraphicsSettings(raw = {}, fallback = DEFAULT_GRAPHICS_SETTINGS) {
  const base = { ...DEFAULT_GRAPHICS_SETTINGS, ...(fallback || {}) };
  if (!raw || typeof raw !== 'object') return base;

  const cal = sanitizeGraphicsCalibration(raw, base);
  const out = { ...base, ...cal };
  if (typeof raw.shadowQuality === 'string') {
    const sq = raw.shadowQuality.toUpperCase();
    if (SHADOW_QUALITIES.includes(sq)) out.shadowQuality = sq;
  }
  if (raw.antiAliasing !== undefined) {
    out.antiAliasing = Boolean(raw.antiAliasing);
  }
  if (typeof raw.lightingEffects === 'string') {
    const le = raw.lightingEffects.toUpperCase();
    if (LIGHTING_EFFECT_TIERS.includes(le)) out.lightingEffects = le;
  }
  if (raw.depthOfField !== undefined) {
    out.depthOfField = Boolean(raw.depthOfField);
  }
  if (typeof raw.atmosphericFog === 'string') {
    const af = raw.atmosphericFog.toUpperCase();
    if (FOG_QUALITY_TIERS.includes(af)) out.atmosphericFog = af;
  }
  if (raw.surfaceReflections !== undefined) {
    out.surfaceReflections = Boolean(raw.surfaceReflections);
  }
  return out;
}
export const DEVTOOLS_OVERSCAN_FOV =
  THREE.MathUtils.radToDeg(
    2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(CANONICAL_PLAYER_FOV / 2)) * DEVTOOLS_OVERSCAN_FACTOR)
  );

/**
 * Derive the convention-based emissive mask path ('glow_<filename>') from a sprite path.
 * @param {string|null|undefined} spritePath
 * @returns {string|null}
 */
export function deriveGlowSpritePath(spritePath) {
  if (!spritePath || typeof spritePath !== 'string') return null;
  const trimmed = spritePath.trim();
  if (!trimmed) return null;
  const slashIdx = trimmed.lastIndexOf('/');
  const dir = slashIdx >= 0 ? trimmed.slice(0, slashIdx + 1) : '';
  const file = slashIdx >= 0 ? trimmed.slice(slashIdx + 1) : trimmed;
  if (!file) return null;
  if (file.toLowerCase().startsWith('glow_')) return trimmed;
  return `${dir}glow_${file}`;
}

function normalizeLegacyGlowPath(emissivePath) {
  if (!emissivePath || typeof emissivePath !== 'string') return null;
  const trimmed = emissivePath.trim();
  if (!trimmed) return null;
  if (trimmed.endsWith('_glow.png')) {
    const base = trimmed.replace(/_glow\.png$/i, '.png');
    return deriveGlowSpritePath(base);
  }
  return trimmed;
}

// Approved Noir-Folklore Palette Presets (strictly avoiding pure black and pure white)
// Calibrated for strong diurnal contrast: luminous sunlit days, blue-violet-gold twilights, and deep chiaroscuro nights.
const LIGHT_IRRADIANCE_SCALE = 2.35;
const GROUND_MODELS = Object.freeze([
  'FLAT_GROUND',
  'COBBLESTONE_STREET',
  'WATERFRONT_BRIDGE',
  'GRASSY_TRAIL',
  'RAINFOREST_FLOOR',
  'MOUNTAIN_RIDGE',
]);

function boostColorVibrance(color, satDelta = 0, lumScale = 1.0, minSat = 0.0) {
  const hsl = { h: 0, s: 0, l: 0 };
  color.getHSL(hsl, THREE.SRGBColorSpace);
  const nextS =
    satDelta >= 0
      ? Math.min(0.9, hsl.s + satDelta * (1.0 - hsl.s * 0.35))
      : Math.max(Math.min(hsl.s, minSat), hsl.s + satDelta);
  const nextL = Math.max(0.04, Math.min(0.94, hsl.l * lumScale));
  color.setHSL(hsl.h, nextS, nextL, THREE.SRGBColorSpace);
  return color;
}

export const TIME_PRESETS = Object.freeze({
  DAWN: {
    skyZenith: '#19233b',
    skyMid: '#3d385c',
    skyHorizon: '#7a525e',
    horizonGlow: '#d46c46',
    fogColor: '#33344a',
    fogDensity: 0.044,
    ambientColor: '#5c6280',
    ambientIntensity: 0.46,
    dirColor: '#d98862',
    dirIntensity: 0.48,
    dirPos: [-6.5, 4.2, 7.4],
    groundBase: '#21222b',
    lanternFactor: 0.6,
  },
  SUNRISE: {
    skyZenith: '#29486e',
    skyMid: '#7a5568',
    skyHorizon: '#cc6e47',
    horizonGlow: '#f5be62',
    fogColor: '#634c49',
    fogDensity: 0.034,
    ambientColor: '#9e8b82',
    ambientIntensity: 0.76,
    dirColor: '#f5c778',
    dirIntensity: 1.06,
    dirPos: [-7.2, 5.6, 7.8],
    groundBase: '#38302c',
    lanternFactor: 0.24,
  },
  EARLY_MORNING: {
    skyZenith: '#326091',
    skyMid: '#6893bd',
    skyHorizon: '#d8ccb8',
    horizonGlow: '#f5de9b',
    fogColor: '#8da3b8',
    fogDensity: 0.02,
    ambientColor: '#bccbd9',
    ambientIntensity: 0.98,
    dirColor: '#f7e4b4',
    dirIntensity: 1.34,
    dirPos: [-5.6, 8.0, 8.5],
    groundBase: '#4a453e',
    lanternFactor: 0.04,
  },
  LATE_MORNING: {
    skyZenith: '#3870ab',
    skyMid: '#76a7d4',
    skyHorizon: '#e3dccb',
    horizonGlow: '#f7e7b4',
    fogColor: '#a0b5c9',
    fogDensity: 0.015,
    ambientColor: '#d1dae3',
    ambientIntensity: 1.14,
    dirColor: '#f7ebd2',
    dirIntensity: 1.56,
    dirPos: [-2.8, 10.4, 8.8],
    groundBase: '#595248',
    lanternFactor: 0.0,
  },
  NOON: {
    skyZenith: '#3e7cb8',
    skyMid: '#84b6e0',
    skyHorizon: '#ebe5d5',
    horizonGlow: '#faf0cf',
    fogColor: '#b2c4d4',
    fogDensity: 0.012,
    ambientColor: '#e0ddd4',
    ambientIntensity: 1.25,
    dirColor: '#faf0d7',
    dirIntensity: 1.72,
    dirPos: [0.4, 11.8, 9.2],
    groundBase: '#635b4f',
    lanternFactor: 0.0,
  },
  EARLY_AFTERNOON: {
    skyZenith: '#396da6',
    skyMid: '#7ca3c7',
    skyHorizon: '#e6d2ad',
    horizonGlow: '#f7d588',
    fogColor: '#a8b2bd',
    fogDensity: 0.015,
    ambientColor: '#d9cdb8',
    ambientIntensity: 1.16,
    dirColor: '#f7d894',
    dirIntensity: 1.6,
    dirPos: [3.6, 10.0, 8.8],
    groundBase: '#5c5143',
    lanternFactor: 0.0,
  },
  LATE_AFTERNOON: {
    skyZenith: '#2e507a',
    skyMid: '#7a697c',
    skyHorizon: '#d48648',
    horizonGlow: '#f5be58',
    fogColor: '#8c7161',
    fogDensity: 0.024,
    ambientColor: '#c2a284',
    ambientIntensity: 0.92,
    dirColor: '#f5bc62',
    dirIntensity: 1.38,
    dirPos: [6.4, 6.8, 8.0],
    groundBase: '#473a30',
    lanternFactor: 0.16,
  },
  SUNSET: {
    skyZenith: '#243659',
    skyMid: '#594263',
    skyHorizon: '#c45636',
    horizonGlow: '#f5ab42',
    fogColor: '#5c424c',
    fogDensity: 0.036,
    ambientColor: '#8a6f80',
    ambientIntensity: 0.68,
    dirColor: '#f5a649',
    dirIntensity: 1.12,
    dirPos: [7.6, 4.6, 7.2],
    groundBase: '#34292a',
    lanternFactor: 0.66,
  },
  DUSK: {
    skyZenith: '#161f36',
    skyMid: '#372c4f',
    skyHorizon: '#6e3f4d',
    horizonGlow: '#ba5438',
    fogColor: '#262438',
    fogDensity: 0.048,
    ambientColor: '#4b4e6e',
    ambientIntensity: 0.42,
    dirColor: '#c47252',
    dirIntensity: 0.38,
    dirPos: [6.2, 3.6, 7.0],
    groundBase: '#1c1d26',
    lanternFactor: 0.9,
  },
  EVENING: {
    skyZenith: '#101624',
    skyMid: '#182236',
    skyHorizon: '#243147',
    horizonGlow: '#3d5169',
    fogColor: '#161c29',
    fogDensity: 0.056,
    ambientColor: '#394b63',
    ambientIntensity: 0.3,
    dirColor: '#86abba',
    dirIntensity: 0.3,
    dirPos: [-4.2, 8.5, 7.5],
    groundBase: '#141720',
    lanternFactor: 1.0,
  },
  MIDNIGHT: {
    skyZenith: '#0e1017',
    skyMid: '#131824',
    skyHorizon: '#1c2433',
    horizonGlow: '#29384a',
    fogColor: '#11151f',
    fogDensity: 0.062,
    ambientColor: '#2b394d',
    ambientIntensity: 0.22,
    dirColor: '#7ea3b5',
    dirIntensity: 0.24,
    dirPos: [0.0, 9.5, 7.6],
    groundBase: '#10131a',
    lanternFactor: 1.0,
  },
  WITCHING_HOUR: {
    skyZenith: '#0e0f14',
    skyMid: '#1b1726',
    skyHorizon: '#2d2029',
    horizonGlow: '#542927',
    fogColor: '#161520',
    fogDensity: 0.072,
    ambientColor: '#2d3342',
    ambientIntensity: 0.19,
    dirColor: '#7ca8a4',
    dirIntensity: 0.2,
    dirPos: [2.5, 8.0, 7.2],
    groundBase: '#0f1116',
    lanternFactor: 1.0,
  },
});

export const WEATHER_MODIFIERS = Object.freeze({
  SUNSHINE: {
    fogMult: 0.56,
    ambientMult: 1.14,
    dirMult: 1.3,
    skyLumScale: 1.04,
    satBoost: 0.14,
    wetness: 0.0,
    wind: 0.12,
    mistOpacity: 0.02,
    precipType: 'NONE',
    precipDensity: 0.0,
    lanternBoost: 0.0,
    lightning: false,
    tintColor: '#4c82ba',
    tintWeight: 0.06,
    sunsetZenithTint: '#254270',
    sunsetMidTint: '#614873',
    sunsetShadowTint: '#736287',
    sunsetAccentWeight: 0.24,
  },
  PARTLY_CLOUDY: {
    fogMult: 0.78,
    ambientMult: 1.04,
    dirMult: 1.1,
    skyLumScale: 1.0,
    satBoost: 0.06,
    wetness: 0.03,
    wind: 0.18,
    mistOpacity: 0.06,
    precipType: 'NONE',
    precipDensity: 0.0,
    lanternBoost: 0.0,
    lightning: false,
    tintColor: '#8ea4ba',
    tintWeight: 0.05,
    sunsetZenithTint: '#253c63',
    sunsetMidTint: '#5b446b',
    sunsetShadowTint: '#6e5e7d',
    sunsetAccentWeight: 0.12,
  },
  CLOUDY: {
    fogMult: 1.02,
    ambientMult: 0.94,
    dirMult: 0.78,
    skyLumScale: 0.93,
    satBoost: -0.03,
    skySatShift: -0.14,
    wetness: 0.1,
    wind: 0.24,
    mistOpacity: 0.15,
    precipType: 'NONE',
    precipDensity: 0.0,
    lanternBoost: 0.1,
    lightning: false,
    tintColor: '#828a96',
    tintWeight: 0.42,
  },
  OVERCAST: {
    fogMult: 1.2,
    ambientMult: 0.86,
    dirMult: 0.56,
    skyLumScale: 0.85,
    satBoost: -0.06,
    skySatShift: -0.22,
    wetness: 0.24,
    wind: 0.26,
    mistOpacity: 0.24,
    precipType: 'NONE',
    precipDensity: 0.0,
    lanternBoost: 0.22,
    lightning: false,
    tintColor: '#757d88',
    tintWeight: 0.68,
  },
  WINDY: {
    fogMult: 0.68,
    ambientMult: 1.02,
    dirMult: 1.12,
    skyLumScale: 1.0,
    satBoost: 0.12,
    wetness: 0.04,
    wind: 0.8,
    mistOpacity: 0.12,
    precipType: 'NONE',
    precipDensity: 0.0,
    lanternBoost: 0.04,
    lightning: false,
    tintColor: '#4f7c9c',
    tintWeight: 0.18,
  },
  HUMID_HAZE: {
    fogMult: 1.24,
    ambientMult: 1.02,
    dirMult: 0.9,
    skyLumScale: 0.96,
    satBoost: 0.12,
    wetness: 0.28,
    wind: 0.1,
    mistOpacity: 0.3,
    precipType: 'NONE',
    precipDensity: 0.0,
    lanternBoost: 0.14,
    lightning: false,
    tintColor: '#d48c46',
    tintWeight: 0.3,
  },
  DRIZZLE: {
    fogMult: 1.18,
    ambientMult: 0.88,
    dirMult: 0.62,
    skyLumScale: 0.87,
    satBoost: -0.02,
    skySatShift: -0.18,
    wetness: 0.62,
    wind: 0.28,
    mistOpacity: 0.24,
    precipType: 'RAIN',
    precipDensity: 0.38,
    lanternBoost: 0.22,
    lightning: false,
    tintColor: '#737b87',
    tintWeight: 0.58,
  },
  RAINING: {
    fogMult: 1.32,
    ambientMult: 0.82,
    dirMult: 0.5,
    skyLumScale: 0.8,
    satBoost: -0.03,
    skySatShift: -0.22,
    wetness: 0.86,
    wind: 0.45,
    mistOpacity: 0.3,
    precipType: 'RAIN',
    precipDensity: 0.72,
    lanternBoost: 0.32,
    lightning: false,
    tintColor: '#69727e',
    tintWeight: 0.68,
  },
  HEAVY_DOWNPOUR: {
    fogMult: 1.52,
    ambientMult: 0.74,
    dirMult: 0.38,
    skyLumScale: 0.72,
    satBoost: -0.04,
    skySatShift: -0.25,
    wetness: 0.98,
    wind: 0.68,
    mistOpacity: 0.4,
    precipType: 'RAIN',
    precipDensity: 1.0,
    lanternBoost: 0.42,
    lightning: false,
    tintColor: '#5c6470',
    tintWeight: 0.76,
  },
  FOGGY: {
    fogMult: 1.85,
    ambientMult: 0.86,
    dirMult: 0.48,
    skyLumScale: 0.86,
    satBoost: -0.06,
    skySatShift: -0.24,
    wetness: 0.38,
    wind: 0.12,
    mistOpacity: 0.58,
    precipType: 'NONE',
    precipDensity: 0.0,
    lanternBoost: 0.34,
    lightning: false,
    tintColor: '#818891',
    tintWeight: 0.72,
  },
  MISTY: {
    fogMult: 1.42,
    ambientMult: 0.92,
    dirMult: 0.68,
    skyLumScale: 0.91,
    satBoost: -0.02,
    skySatShift: -0.16,
    wetness: 0.34,
    wind: 0.16,
    mistOpacity: 0.42,
    precipType: 'NONE',
    precipDensity: 0.0,
    lanternBoost: 0.24,
    lightning: false,
    tintColor: '#788487',
    tintWeight: 0.52,
  },
  THUNDERSTORM: {
    fogMult: 1.56,
    ambientMult: 0.7,
    dirMult: 0.34,
    skyLumScale: 0.68,
    satBoost: -0.04,
    skySatShift: -0.24,
    wetness: 1.0,
    wind: 0.88,
    mistOpacity: 0.42,
    precipType: 'RAIN',
    precipDensity: 0.96,
    lanternBoost: 0.45,
    lightning: true,
    tintColor: '#545c69',
    tintWeight: 0.78,
  },
  SQUALL: {
    fogMult: 1.46,
    ambientMult: 0.76,
    dirMult: 0.42,
    skyLumScale: 0.75,
    satBoost: -0.03,
    skySatShift: -0.22,
    wetness: 0.92,
    wind: 1.0,
    mistOpacity: 0.38,
    precipType: 'RAIN',
    precipDensity: 0.86,
    lanternBoost: 0.38,
    lightning: false,
    tintColor: '#5d6673',
    tintWeight: 0.7,
  },
  SNOWY: {
    fogMult: 1.32,
    ambientMult: 1.02,
    dirMult: 0.72,
    skyLumScale: 0.94,
    satBoost: -0.02,
    skySatShift: -0.18,
    wetness: 0.26,
    wind: 0.32,
    mistOpacity: 0.34,
    precipType: 'SNOW',
    precipDensity: 0.68,
    lanternBoost: 0.28,
    lightning: false,
    tintColor: '#959fad',
    tintWeight: 0.66,
  },
});

const PLANE_TINT_MULTIPLIER = Object.freeze({
  FG_NEAR: 0.42,    // Closest dark framing silhouette
  FG_MID: 0.5,      // Mid foreground framing
  FG_FAR: 0.58,     // Inner foreground transition
  STAGE: 1.0,       // Walkway / actors: crisp focal detail
  STRUCTURES: 1.0,  // Buildings & stalls: crisp focal detail
  NEAR_BG: 0.85,    // Structures behind buildings
  FAR_BG: 0.76,     // Distant structures & terrain
  HORIZON: 0.7,     // Farthest vista silhouettes (veiled via aerial shader)
  // Legacy aliases
  FOREGROUND: 0.5,
  MIDGROUND: 1.0,
  MID_BACKGROUND: 0.85,
});

const PLANE_AERIAL_FLOOR = Object.freeze({
  FG_NEAR: 0.0,
  FG_MID: 0.0,
  FG_FAR: 0.0,
  STAGE: 0.0,
  STRUCTURES: 0.0,
  NEAR_BG: 0.07,
  FAR_BG: 0.22,
  HORIZON: 0.44,
  FOREGROUND: 0.0,
  MIDGROUND: 0.0,
  MID_BACKGROUND: 0.07,
});

const PLANE_EMISSIVE_ATTENUATION = Object.freeze({
  FG_NEAR: 1.0,
  FG_MID: 1.0,
  FG_FAR: 1.0,
  STAGE: 1.0,
  STRUCTURES: 0.96,
  NEAR_BG: 0.64,
  FAR_BG: 0.4,
  HORIZON: 0.22,
  FOREGROUND: 1.0,
  MIDGROUND: 1.0,
  MID_BACKGROUND: 0.64,
});

const PLANE_PARALLAX_WEIGHT = Object.freeze({
  FG_NEAR: 0.58,     // Closest to lens: foreground 3D parallax
  FG_MID: 0.34,      // Mid foreground 3D parallax
  FG_FAR: 0.18,      // Inner foreground 3D parallax
  STAGE: 0.0,        // Grounded on 3D street: zero gliding
  STRUCTURES: 0.025, // Minimal differential parallax so structures stay grounded
  NEAR_BG: -0.02,    // Subtle step back behind structures
  FAR_BG: -0.08,     // Distinct deeper separation behind near background
  HORIZON: -0.16,    // Deepest distant-horizon lag for strong spatial depth
  // Legacy aliases
  FOREGROUND: 0.36,
  MIDGROUND: 0.0,
  MID_BACKGROUND: 0.032,
});

// Foreground through Near Background cast defined directional shadows onto deeper layers & ground
const SHADOW_CASTER_PLANES = new Set([
  'FG_NEAR',
  'FG_MID',
  'FG_FAR',
  'STAGE',
  'STRUCTURES',
  'NEAR_BG',
  'FOREGROUND',
  'MIDGROUND',
  'MID_BACKGROUND',
]);

/**
 * Map normalized z_depth (0.0 .. 1.0) to 3D world Z coordinates so
 * foreground sub-layers sit right near the lens (+5.2..+2.2), STAGE sits on the
 * road/curb (+2.2..-1.6), and STRUCTURES sit right behind the curb (-1.6..-3.4).
 */
export function mapZNormToWorldZ(zNorm) {
  const z = Math.max(0, Math.min(1, Number(zNorm) || 0));
  if (z <= 0.22) {
    return 5.2 - (z / 0.22) * 3.0; // +5.2 .. +2.2
  }
  if (z <= 0.38) {
    return 2.2 - ((z - 0.22) / 0.16) * 3.8; // +2.2 .. -1.6
  }
  if (z <= 0.54) {
    return -1.6 - ((z - 0.38) / 0.16) * 1.8; // -1.6 .. -3.4
  }
  if (z <= 0.72) {
    return -3.4 - ((z - 0.54) / 0.18) * 4.2; // -3.4 .. -7.6
  }
  if (z <= 0.88) {
    return -7.6 - ((z - 0.72) / 0.16) * 5.6; // -7.6 .. -13.2
  }
  return -13.2 - ((z - 0.88) / 0.12) * 5.3; // -13.2 .. -18.5
}

function lerpColorSRGB(baseHexOrColor, targetColor, weight) {
  const w = Math.max(0, Math.min(1, Number(weight) || 0));
  const a = baseHexOrColor instanceof THREE.Color ? baseHexOrColor.clone() : new THREE.Color(baseHexOrColor);
  if (w <= 0) return a;
  const b = targetColor instanceof THREE.Color ? targetColor : new THREE.Color(targetColor);
  const aSrgb = { r: 0, g: 0, b: 0 };
  const bSrgb = { r: 0, g: 0, b: 0 };
  a.getRGB(aSrgb, THREE.SRGBColorSpace);
  b.getRGB(bSrgb, THREE.SRGBColorSpace);
  const out = new THREE.Color();
  out.setRGB(
    aSrgb.r + (bSrgb.r - aSrgb.r) * w,
    aSrgb.g + (bSrgb.g - aSrgb.g) * w,
    aSrgb.b + (bSrgb.b - aSrgb.b) * w,
    THREE.SRGBColorSpace
  );
  return out;
}

function resolveCombinedPreset(timeKey = 'SUNSET', weatherKey = 'PARTLY_CLOUDY') {
  const t = TIME_PRESETS[timeKey] || TIME_PRESETS.SUNSET;
  const w = WEATHER_MODIFIERS[weatherKey] || WEATHER_MODIFIERS.PARTLY_CLOUDY;

  const baseHorizonHsl = { h: 0, s: 0, l: 0 };
  new THREE.Color(t.skyHorizon).getHSL(baseHorizonHsl, THREE.SRGBColorSpace);
  // Adapt weather tint lightness to the active time-of-day envelope:
  // keeps nocturnal skies genuinely dark while preventing storm tints from dragging bright daytime skies down to night
  const isNocturnal = baseHorizonHsl.l < 0.36;
  const nightEnvelope = Math.max(0.08, Math.min(1.0, Math.pow(baseHorizonHsl.l / 0.36, 1.45)));
  const dayLift = Math.max(0.0, (baseHorizonHsl.l - 0.45) * 0.55);

  const tint = new THREE.Color(w.tintColor);
  const tintHsl = { h: 0, s: 0, l: 0 };
  tint.getHSL(tintHsl, THREE.SRGBColorSpace);
  const adaptedTintL = isNocturnal
    ? Math.min(tintHsl.l, tintHsl.l * nightEnvelope + 0.005)
    : Math.min(0.72, Math.max(tintHsl.l, tintHsl.l + dayLift));
  tint.setHSL(tintHsl.h, tintHsl.s, adaptedTintL, THREE.SRGBColorSpace);

  const satBoost = Number(w.satBoost || 0);
  const skySat = w.skySatShift !== undefined ? Number(w.skySatShift) : satBoost;
  const skyLumScale = Number(w.skyLumScale ?? 1.0);
  const ambMult = Number(w.ambientMult ?? w.lightMult ?? 1.0);
  const dirMult = Number(w.dirMult ?? w.lightMult ?? 1.0);

  const zenithTintScale = isNocturnal ? 0.56 : 0.88;
  const midTintScale = isNocturnal ? 0.74 : 0.92;
  const skyZenith = lerpColorSRGB(t.skyZenith, tint, Math.min(0.95, w.tintWeight * zenithTintScale));
  const skyMid = lerpColorSRGB(t.skyMid || t.skyHorizon, tint, Math.min(0.95, w.tintWeight * midTintScale));
  const skyHorizon = lerpColorSRGB(t.skyHorizon, tint, Math.min(0.96, w.tintWeight * 0.92));
  const horizonGlow = lerpColorSRGB(t.horizonGlow, tint, Math.min(0.96, w.tintWeight * 0.92));
  const fogColor = lerpColorSRGB(t.fogColor, tint, Math.min(0.9, w.tintWeight * 0.8));
  const ambientColor = lerpColorSRGB(t.ambientColor, tint, w.tintWeight * 0.52);
  const dirColor = lerpColorSRGB(t.dirColor, tint, w.tintWeight * 0.4);
  const groundColor = lerpColorSRGB(t.groundBase, tint, w.tintWeight * 0.28).multiplyScalar(
    1.0 - w.wetness * 0.24
  );

  // Subtle twilight blue and purple accent on clear/sunshine sunset (and light echo at dusk/dawn)
  const sunsetWeight = Number(w.sunsetAccentWeight || 0);
  if (sunsetWeight > 0 && (timeKey === 'SUNSET' || timeKey === 'DUSK' || timeKey === 'DAWN')) {
    const phaseScale = timeKey === 'SUNSET' ? 1.0 : 0.45;
    const eff = sunsetWeight * phaseScale;
    if (w.sunsetZenithTint) {
      skyZenith.copy(lerpColorSRGB(skyZenith, w.sunsetZenithTint, eff * 0.9));
    }
    if (w.sunsetMidTint) {
      skyMid.copy(lerpColorSRGB(skyMid, w.sunsetMidTint, eff));
    }
    if (w.sunsetShadowTint) {
      fogColor.copy(lerpColorSRGB(fogColor, w.sunsetShadowTint, eff * 0.6));
      ambientColor.copy(lerpColorSRGB(ambientColor, w.sunsetShadowTint, eff * 0.68));
    }
  }

  const minSkySat = skySat < 0 ? 0.06 : 0.0;
  boostColorVibrance(skyZenith, skySat * 0.95, skyLumScale, minSkySat);
  boostColorVibrance(skyMid, skySat, skyLumScale, minSkySat);
  boostColorVibrance(skyHorizon, skySat, skyLumScale, minSkySat);
  boostColorVibrance(horizonGlow, skySat * 1.05, skyLumScale, minSkySat);
  boostColorVibrance(fogColor, skySat * 0.85, skyLumScale * 0.98, minSkySat);
  // Harmonize fogColor with skyHorizon so distant haze and horizon sky always belong to one continuous atmosphere
  fogColor.copy(lerpColorSRGB(fogColor, skyHorizon, 0.38));
  boostColorVibrance(ambientColor, satBoost * 0.65, 1.0);
  boostColorVibrance(dirColor, satBoost * 0.55, 1.0);

  return {
    skyZenith,
    skyMid,
    skyHorizon,
    horizonGlow,
    fogColor,
    fogDensity: t.fogDensity * w.fogMult,
    ambientColor,
    ambientIntensity: t.ambientIntensity * ambMult,
    dirColor,
    dirIntensity: t.dirIntensity * dirMult,
    dirPos: new THREE.Vector3(...t.dirPos),
    groundColor,
    wetness: w.wetness,
    wind: w.wind,
    mistOpacity: w.mistOpacity,
    precipType: w.precipType,
    precipDensity: w.precipDensity,
    lanternFactor: Math.min(1.0, t.lanternFactor + w.lanternBoost * 0.55),
    lightning: Boolean(w.lightning),
  };
}

function createRadialGlowTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(255, 240, 196, 0.95)');
  grad.addColorStop(0.28, 'rgba(242, 201, 125, 0.55)');
  grad.addColorStop(0.65, 'rgba(217, 155, 67, 0.18)');
  grad.addColorStop(1.0, 'rgba(21, 23, 28, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(14, 15, 18, 0.92)');
  grad.addColorStop(0.42, 'rgba(14, 15, 18, 0.62)');
  grad.addColorStop(0.76, 'rgba(21, 23, 28, 0.22)');
  grad.addColorStop(1.0, 'rgba(21, 23, 28, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createVolumetricConeTexture() {
  const w = 64;
  const h = 96;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const img = ctx.createImageData(w, h);
  const data = img.data;
  for (let y = 0; y < h; y++) {
    const tY = y / (h - 1); // 0 = top lantern source, 1 = bottom ground fade
    const sigma = 0.085 + tY * 0.14;
    const topSoft = Math.sin(Math.min(1, tY * 3.6) * (Math.PI * 0.5));
    const vertFade = topSoft * topSoft * Math.pow(1.0 - tY, 1.75);
    for (let x = 0; x < w; x++) {
      const u = Math.abs(x / (w - 1) - 0.5);
      // Smooth bell-curve Gaussian falloff + smooth edge window (zero polygonal/triangular crease lines)
      const gauss = Math.exp(-(u * u) / (2.0 * sigma * sigma));
      const edgeWin = Math.max(0, 1.0 - Math.pow(u / 0.49, 2.4));
      const alpha = gauss * edgeWin * edgeWin * vertFade;
      const idx = (y * w + x) * 4;
      data[idx] = 242;
      data[idx + 1] = 201;
      data[idx + 2] = 125;
      data[idx + 3] = Math.round(Math.min(1, alpha * 0.72) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLightShaftTexture() {
  const w = 64;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const img = ctx.createImageData(w, h);
  const data = img.data;
  for (let y = 0; y < h; y++) {
    const tY = y / (h - 1);
    const vertEnv = Math.sin(tY * Math.PI) * Math.pow(1.0 - tY * 0.65, 0.95);
    for (let x = 0; x < w; x++) {
      const u = (x / (w - 1) - 0.5) * 2.0;
      const edgeWin = Math.max(0, 1.0 - u * u);
      const streak = Math.exp(-u * u * 3.4) * edgeWin * edgeWin;
      const alpha = Math.max(0, streak * vertEnv * 0.58);
      const idx = (y * w + x) * 4;
      data[idx] = 242;
      data[idx + 1] = 208;
      data[idx + 2] = 148;
      data[idx + 3] = Math.round(Math.min(1, alpha) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Scan frame 0 of a glow_ emissive mask image to find the actual glowing pixel
 * clusters in normalized sprite coordinates:
 *   u in [-0.5, +0.5] (horizontal center = 0)
 *   v in [0.0, 1.0]   (bottom = 0, top = 1)
 */
export function extractGlowAnchorsFromImage(image, frameCount = 1) {
  if (!image || typeof document === 'undefined' || !image.width || !image.height) {
    return [{ u: 0, v: 0.58, span: 0.4 }];
  }
  const grid = 32;
  const canvas = document.createElement('canvas');
  canvas.width = grid;
  canvas.height = grid;
  const ctx = canvas.getContext('2d');
  if (!ctx) return [{ u: 0, v: 0.58, span: 0.4 }];

  const frames = Math.max(1, Math.floor(Number(frameCount || 1)));
  const srcW = Math.max(1, Math.floor(image.width / frames));
  const srcH = image.height;
  ctx.clearRect(0, 0, grid, grid);
  ctx.drawImage(image, 0, 0, srcW, srcH, 0, 0, grid, grid);

  const data = ctx.getImageData(0, 0, grid, grid).data;
  const weights = new Float32Array(grid * grid);
  for (let i = 0; i < grid * grid; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const a = data[i * 4 + 3] / 255;
    weights[i] = ((r + g + b) / 3) * a;
  }

  const visited = new Uint8Array(grid * grid);
  const clusters = [];
  const threshold = 22;

  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const startIdx = y * grid + x;
      if (visited[startIdx] || weights[startIdx] < threshold) continue;

      const queue = [startIdx];
      visited[startIdx] = 1;
      let sumW = 0;
      let sumX = 0;
      let sumY = 0;
      let count = 0;

      while (queue.length > 0) {
        const idx = queue.pop();
        const cx = idx % grid;
        const cy = (idx - cx) / grid;
        const w = weights[idx];
        sumW += w;
        sumX += (cx + 0.5) * w;
        sumY += (cy + 0.5) * w;
        count += 1;

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || nx >= grid || ny < 0 || ny >= grid) continue;
            const nIdx = ny * grid + nx;
            if (!visited[nIdx] && weights[nIdx] >= threshold) {
              visited[nIdx] = 1;
              queue.push(nIdx);
            }
          }
        }
      }

      if (sumW > 0) {
        const u = sumX / sumW / grid - 0.5;
        const v = 1 - sumY / sumW / grid;
        const span = Math.sqrt(count / (grid * grid));
        clusters.push({ u, v, span, sumW });
      }
    }
  }

  if (clusters.length === 0) {
    return [{ u: 0, v: 0.58, span: 0.4 }];
  }

  clusters.sort((a, b) => b.sumW - a.sumW);
  return clusters.slice(0, 4).map(({ u, v, span }) => ({ u, v, span }));
}

function createMistSheetTexture() {
  const w = 128;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, w, h);
  for (let i = 0; i < 26; i++) {
    const cx = (i * 37) % w;
    const cy = 14 + ((i * 19) % (h - 28));
    const rx = 18 + ((i * 13) % 28);
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, rx);
    g.addColorStop(0, 'rgba(154, 163, 173, 0.26)');
    g.addColorStop(0.6, 'rgba(115, 127, 142, 0.10)');
    g.addColorStop(1, 'rgba(74, 85, 100, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rx, 0, Math.PI * 2);
    ctx.fill();
  }

  // Soft vertical edge fade so mist ribbons never show hard borders
  const mask = ctx.createLinearGradient(0, 0, 0, h);
  mask.addColorStop(0.0, 'rgba(14, 15, 18, 1)');
  mask.addColorStop(0.2, 'rgba(14, 15, 18, 0)');
  mask.addColorStop(0.8, 'rgba(14, 15, 18, 0)');
  mask.addColorStop(1.0, 'rgba(14, 15, 18, 1)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWeatheredGroundTexture() {
  // Crisp low-res pixel grain so the 3D ground plane respects HD-2D pixel density
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const n = rand();
      const puddlePatch = Math.sin(x * 0.17) * Math.cos(y * 0.13) > 0.38 ? 0.84 : 1.0;
      const shade = Math.floor((192 + n * 44) * puddlePatch);
      data[idx] = shade;
      data[idx + 1] = Math.floor(shade * 0.97);
      data[idx + 2] = Math.floor(shade * 0.94);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 10);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  return tex;
}

function makeSeededRand(seedInit = 4099) {
  let seed = seedInit;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function createTiledPixelTexture(size, repeatX, repeatY, paintFn) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  paintFn(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGrassyGroundTexture(repeatX = 18, repeatY = 8) {
  return createTiledPixelTexture(64, repeatX, repeatY, (ctx, size) => {
    const rand = makeSeededRand(2113);
    const tones = ['#242d20', '#2b3624', '#3d4a2d', '#343f27', '#3d241d'];
    ctx.fillStyle = '#283222';
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 2) {
      for (let x = 0; x < size; x += 2) {
        const r = rand();
        if (r < 0.16) {
          ctx.fillStyle = tones[4]; // Damp earth fleck
          ctx.fillRect(x, y, 2, 2);
        } else if (r < 0.72) {
          ctx.fillStyle = tones[Math.floor(rand() * 4)];
          ctx.fillRect(x, y, 2, 2);
        }
      }
    }
    // Crisp pixel grass blade specks
    for (let i = 0; i < 90; i++) {
      const gx = Math.floor(rand() * size);
      const gy = Math.floor(rand() * size);
      ctx.fillStyle = rand() > 0.45 ? '#3d4a2d' : '#4d5d38';
      ctx.fillRect(gx, gy, 1, 3);
    }
  });
}

function createRainforestFloorTexture(repeatX = 18, repeatY = 10) {
  return createTiledPixelTexture(64, repeatX, repeatY, (ctx, size) => {
    const rand = makeSeededRand(5501);
    const mossTones = ['#1e271b', '#242d20', '#2f3d26', '#3d4a2d', '#495b36'];
    ctx.fillStyle = '#1f281c';
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 2) {
      for (let x = 0; x < size; x += 2) {
        const r = rand();
        if (r < 0.1) {
          ctx.fillStyle = '#2d1c17'; // Dark wet forest loam
          ctx.fillRect(x, y, 2, 2);
        } else {
          ctx.fillStyle = mossTones[Math.floor(rand() * mossTones.length)];
          ctx.fillRect(x, y, 2, 2);
        }
      }
    }
    // Dense overlapping fern/clover dapple clusters
    for (let i = 0; i < 150; i++) {
      const fx = Math.floor(rand() * (size - 3));
      const fy = Math.floor(rand() * (size - 3));
      ctx.fillStyle = rand() > 0.35 ? '#3d4a2d' : '#4f6239';
      ctx.fillRect(fx, fy, 3, 2);
      ctx.fillRect(fx + 1, fy - 1, 1, 4);
    }
  });
}

function createMountainRockTexture(repeatX = 16, repeatY = 8) {
  return createTiledPixelTexture(64, repeatX, repeatY, (ctx, size) => {
    const rand = makeSeededRand(7919);
    const rockTones = ['#1e2128', '#282d36', '#353d48', '#4a5564'];
    ctx.fillStyle = '#282d36';
    ctx.fillRect(0, 0, size, size);
    // Layered fractured slate stone blocks & scree
    for (let y = 0; y < size; y += 4) {
      const rowShift = (y / 4) % 2 === 0 ? 0 : 4;
      for (let x = -4; x < size; x += 8) {
        const tone = rockTones[Math.floor(rand() * rockTones.length)];
        ctx.fillStyle = tone;
        ctx.fillRect(x + rowShift, y, 7, 3);
        ctx.fillStyle = '#15171c';
        ctx.fillRect(x + rowShift, y + 3, 8, 1);
      }
    }
    // Sparse highland moss & gravel flecks
    for (let i = 0; i < 85; i++) {
      const rx = Math.floor(rand() * size);
      const ry = Math.floor(rand() * size);
      ctx.fillStyle = rand() > 0.72 ? '#242d20' : '#737f8e';
      ctx.fillRect(rx, ry, 2, 1);
    }
  });
}

function createFoliageTuftTexture(lush = false) {
  const w = 24;
  const h = 16;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const blades = lush
    ? [
      [2, 5, 11], [4, 3, 13], [6, 1, 15], [9, 2, 14], [11, 0, 16],
      [14, 2, 14], [16, 1, 15], [19, 3, 13], [21, 6, 10],
    ]
    : [
      [3, 7, 9], [6, 4, 12], [10, 2, 14], [14, 4, 12], [18, 6, 10],
    ];

  for (let i = 0; i < blades.length; i++) {
    const [bx, topY, len] = blades[i];
    ctx.fillStyle = i % 2 === 0 ? '#242d20' : '#3d4a2d';
    ctx.fillRect(bx, topY + 2, 2, len - 2);
    ctx.fillStyle = i % 3 === 0 ? '#4d5d38' : '#3d4a2d';
    ctx.fillRect(bx, topY, 1, Math.max(2, len - 5));
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class AtmosphereRenderer {
  /**
   * @param {Object} [options]
   * @param {HTMLElement|null} [options.container=null]
   * @param {boolean} [options.overscanMode=false] - When true (Dev Tools preview), shows 25% overscan with a 16:9 player safe-frame border
   */
  constructor(options = {}) {
    this._container = null;
    this._stageBoxEl = null;
    this._overscanMode = Boolean(options.overscanMode);
    this._renderer = null;
    this._scene = null;
    this._camera = null;
    this._rafId = null;
    this._resizeObserver = null;
    this._disposed = false;
    this._webglSupported = true;

    this._lastFrameMs = 0;
    this._elapsed = 0;
    this._pointer = { x: 0, y: 0, targetX: 0, targetY: 0 };
    this._onPointerMove = this._handlePointerMove.bind(this);

    this._textureLoader = new THREE.TextureLoader();
    this._textureCache = new Map();
    this._glowTexture = null;
    this._contactShadowTexture = null;
    this._volumetricConeTexture = null;
    this._lightShaftTexture = null;
    this._mistTexture = null;
    this._groundTexture = null;

    // Shared live aerial-perspective & 2.5D lighting uniforms bound across cutout and ground shaders
    this._aerialUniforms = {
      uAerialSkyZenith: { value: new THREE.Color('#233457') },
      uAerialSkyMid: { value: new THREE.Color('#563e66') },
      uAerialSkyHorizon: { value: new THREE.Color('#bf5334') },
      uAerialHorizonGlow: { value: new THREE.Color('#f5aa42') },
      uAerialFogColor: { value: new THREE.Color('#282d36') },
      uAerialFogDensity: { value: 0.04 },
      uAerialMistOpacity: { value: 0.15 },
      uAerialFogScale: { value: 1.0 },
      uAerialSubpixelAA: { value: 1.0 },
      uAerialRimScale: { value: 1.0 },
      uAerialDirColor: { value: new THREE.Color('#f5a447') },
      uAerialFlash: { value: 0.0 },
    };

    // Scene graph groups
    this._skyMesh = null;
    this._groundMesh = null;
    this._streetGroup = null;
    this._bridgeGroup = null;
    this._grassyGroup = null;
    this._rainforestGroup = null;
    this._mountainGroup = null;
    this._waterMaterial = null;
    this._streetMaterials = [];
    this._streetTextures = [];
    this._groundModel = 'FLAT_GROUND';
    this._ambientLight = null;
    this._dirLight = null;
    this._mistPlanes = [];
    this._lightShaftGroup = null;
    this._lightShaftMeshes = [];
    this._precipPoints = null;
    this._precipVelocities = null;
    this._contactShadowGroup = null;
    this._actorContactShadowGroup = null;
    this._lightPoolGroup = null;
    this._layerGroup = null;
    this._reflectionGroup = null;
    this._actorGroup = null;
    this._actorReflectionGroup = null;
    this._shelterHelperGroup = null;
    this._activeLayerNodes = [];
    this._activeActorNodes = [];
    this._layerSignature = '';
    this._actorSignature = '';
    this._lastLayers = [];
    this._lastActors = [];
    this._lastActorSeed = 1;
    this._crowdBudget = null;
    this._onActorStatsChanged = null;
    this._lastActorStatsSig = '';
    this._lastShelterZones = [];
    this._showShelterZones = false;
    this._spriteDefaults = {};

    // Post-processing state (Depth-aware separable Gaussian blur + warm soft bloom + HD-2D anti-aliasing)
    this._postEnabled = false;
    this._sceneRT = null;
    this._bloomRT1 = null;
    this._bloomRT2 = null;
    this._dofHorizontalRT = null;
    this._compositeRT = null;
    this._postCamera = null;
    this._postScene = null;
    this._postQuad = null;
    this._bloomExtractHMat = null;
    this._bloomBlurVMat = null;
    this._dofBlurHMat = null;
    this._finalCompositeMat = null;
    this._aaPassMat = null;

    this._graphicsCalibration = { ...DEFAULT_GRAPHICS_CALIBRATION };
    this._graphicsSettings = { ...DEFAULT_GRAPHICS_SETTINGS };
    this._activeEffBloom = 0.0;
    this._activeEffDofRadius = 0.0;

    this._loadSpriteDefaults();
    this._loadGraphicsSettings();

    // Smoothly interpolated atmospheric state
    this._current = this._computeTargetVisuals('SUNSET', 'PARTLY_CLOUDY', null);
    this._target = this._computeTargetVisuals('SUNSET', 'PARTLY_CLOUDY', null);
    this._lightningFlash = 0;
    this._nextLightningTimer = 4.5;
    this._onLightning = null;

    if (options.container) {
      this.mount(options.container);
    }
  }

  /**
   * Mount (or re-parent) the WebGL canvas into a DOM container element.
   * @param {HTMLElement} container
   */
  mount(container) {
    if (!container || typeof document === 'undefined') {
      return;
    }

    if (!this._renderer && this._webglSupported) {
      this._initThree();
    }

    if (!this._renderer) {
      return;
    }

    if (this._container !== container) {
      if (this._resizeObserver && this._container) {
        this._resizeObserver.unobserve(this._container);
      }
      if (this._container) {
        if (typeof window !== 'undefined') {
          window.removeEventListener('pointermove', this._onPointerMove);
        }
        this._container.removeEventListener('pointermove', this._onPointerMove);
      }

      this._container = container;
      this._container.innerHTML = '';
      this._container.classList.add('env-wood-backdrop');
      this._container.style.display = 'flex';
      this._container.style.alignItems = 'center';
      this._container.style.justifyContent = 'center';
      this._container.style.overflow = 'hidden';

      if (!this._stageBoxEl) {
        this._stageBoxEl = document.createElement('div');
        this._stageBoxEl.className = 'env-stage-box';
        this._stageBoxEl.style.position = 'relative';
        this._stageBoxEl.style.overflow = 'hidden';
        this._stageBoxEl.style.flexShrink = '0';
        this._stageBoxEl.style.backgroundColor = '#0e0f12';
      }
      this._stageBoxEl.innerHTML = '';
      this._renderer.domElement.style.transform = '';
      this._stageBoxEl.appendChild(this._renderer.domElement);

      if (this._overscanMode) {
        const frameGuide = document.createElement('div');
        frameGuide.className = 'env-player-frame-guide';
        frameGuide.innerHTML = `<span class="env-player-frame-tag">PLAYER SCREEN (16:9)</span>`;
        this._stageBoxEl.appendChild(frameGuide);
      }

      this._container.appendChild(this._stageBoxEl);
      if (!this._overscanMode) {
        // Listen on window so pointer movement over Title Screen UI layers still drives crop-shake
        if (typeof window !== 'undefined') {
          window.addEventListener('pointermove', this._onPointerMove, { passive: true });
        } else {
          this._container.addEventListener('pointermove', this._onPointerMove, { passive: true });
        }
      }

      if (typeof ResizeObserver !== 'undefined') {
        if (!this._resizeObserver) {
          this._resizeObserver = new ResizeObserver(() => this.resize());
        }
        this._resizeObserver.observe(this._container);
      }
    }

    this.resize();
    this.startLoop();
  }

  /**
   * Detach the canvas from the current DOM container without destroying GPU resources,
   * so re-renders of the active run view stay instantaneous and flicker-free.
   */
  unmount() {
    this.stopLoop();
    if (this._resizeObserver && this._container) {
      this._resizeObserver.unobserve(this._container);
    }
    if (this._container) {
      if (typeof window !== 'undefined') {
        window.removeEventListener('pointermove', this._onPointerMove);
      }
      this._container.removeEventListener('pointermove', this._onPointerMove);
      if (this._stageBoxEl && this._stageBoxEl.parentNode === this._container) {
        this._container.removeChild(this._stageBoxEl);
      }
      this._container = null;
    }
  }

  /**
   * Compute plain serializable hex/number baseline values for a (timeKey, weatherKey) pair.
   * Useful for populating Dev Tools simulator controls before custom overrides are applied.
   */
  static computePresetBaseline(timeKey = 'SUNSET', weatherKey = 'PARTLY_CLOUDY') {
    const resolved = resolveCombinedPreset(timeKey, weatherKey);

    return {
      skyZenith: `#${resolved.skyZenith.getHexString()}`,
      skyMid: `#${resolved.skyMid.getHexString()}`,
      skyHorizon: `#${resolved.skyHorizon.getHexString()}`,
      horizonGlow: `#${resolved.horizonGlow.getHexString()}`,
      fogColor: `#${resolved.fogColor.getHexString()}`,
      fogDensity: Number(resolved.fogDensity.toFixed(4)),
      ambientColor: `#${resolved.ambientColor.getHexString()}`,
      ambientIntensity: Number(resolved.ambientIntensity.toFixed(3)),
      dirColor: `#${resolved.dirColor.getHexString()}`,
      dirIntensity: Number(resolved.dirIntensity.toFixed(3)),
      groundColor: `#${resolved.groundColor.getHexString()}`,
      wetness: Number(resolved.wetness.toFixed(2)),
      wind: Number(resolved.wind.toFixed(2)),
      mistOpacity: Number(resolved.mistOpacity.toFixed(2)),
      precipType: resolved.precipType,
      precipDensity: Number(resolved.precipDensity.toFixed(2)),
      lanternFactor: Number(resolved.lanternFactor.toFixed(2)),
      lightning: Boolean(resolved.lightning),
    };
  }

  /**
   * Register an optional listener invoked whenever a lightning flash fires (auto or manual).
   * @param {((strength: number) => void)|null} callback
   */
  setLightningCallback(callback) {
    this._onLightning = typeof callback === 'function' ? callback : null;
  }

  /**
   * Trigger an immediate atmospheric lightning flash for testing or scripted moments.
   * @param {number} [strength=0.92]
   */
  triggerLightningFlash(strength = 0.92) {
    this._lightningFlash = Math.max(0, Math.min(1.25, Number(strength) || 0.92));
    this._onLightning?.(this._lightningFlash);
  }

  _loadSpriteDefaults() {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(SPRITE_DEFAULTS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            this._spriteDefaults = parsed;
          }
        }
      }
    } catch {
      // Ignore malformed localStorage cache
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', (ev) => {
        if (ev.key === SPRITE_DEFAULTS_STORAGE_KEY && ev.newValue) {
          try {
            const parsed = JSON.parse(ev.newValue);
            if (parsed && typeof parsed === 'object') {
              this.setSpriteDefaults(parsed);
            }
          } catch {
            // Ignore malformed storage payload
          }
        }
      });
    }
    if (typeof fetch === 'function' && typeof window !== 'undefined') {
      fetch('./assets/sprites/sprite_defaults.json', { cache: 'no-cache' })
        .then((res) => (res.ok ? res.json() : null))
        .then((diskDefaults) => {
          if (diskDefaults && typeof diskDefaults === 'object') {
            this._spriteDefaults = { ...this._spriteDefaults, ...diskDefaults };
            if (this._scene && this._lastLayers.length > 0) {
              this._layerSignature = '';
              this._rebuildSpriteLayers(this._lastLayers);
            }
            if (this._scene && this._lastActors.length > 0) {
              this._actorSignature = '';
              this._rebuildActorNodes(this._lastActors, this._lastActorSeed);
            }
          }
        })
        .catch(() => { });
    }
  }

  getSpriteDefaults() {
    return { ...this._spriteDefaults };
  }

  _loadGraphicsSettings() {
    try {
      if (typeof localStorage !== 'undefined') {
        const rawCal = localStorage.getItem(GRAPHICS_CALIBRATION_STORAGE_KEY);
        if (rawCal) {
          this._graphicsCalibration = sanitizeGraphicsCalibration(JSON.parse(rawCal));
        }
        const raw = localStorage.getItem(GRAPHICS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          this._graphicsSettings = sanitizeGraphicsSettings(parsed, {
            ...DEFAULT_GRAPHICS_SETTINGS,
            ...this._graphicsCalibration,
          });
        } else {
          this._graphicsSettings = {
            ...DEFAULT_GRAPHICS_SETTINGS,
            ...this._graphicsCalibration,
          };
        }
      }
    } catch {
      // Ignore malformed graphics settings cache
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', (ev) => {
        if (ev.key === GRAPHICS_CALIBRATION_STORAGE_KEY && ev.newValue) {
          try {
            this.updateGraphicsCalibration(JSON.parse(ev.newValue), { persist: false });
          } catch {
            // Ignore malformed storage payload
          }
        } else if (ev.key === GRAPHICS_STORAGE_KEY && ev.newValue) {
          try {
            this.updateGraphicsSettings(JSON.parse(ev.newValue), { persist: false });
          } catch {
            // Ignore malformed storage payload
          }
        }
      });
    }
    if (typeof fetch === 'function' && typeof window !== 'undefined') {
      fetch('./assets/graphics_calibration.json', { cache: 'no-cache' })
        .then((res) => (res.ok ? res.json() : null))
        .then((diskCal) => {
          if (diskCal && typeof diskCal === 'object') {
            this.updateGraphicsCalibration(diskCal, { persist: true });
          }
        })
        .catch(() => { });
    }
  }

  getGraphicsCalibration() {
    return { ...this._graphicsCalibration };
  }

  updateGraphicsCalibration(patch = {}, opts = {}) {
    this._graphicsCalibration = sanitizeGraphicsCalibration(patch, this._graphicsCalibration);
    this._graphicsSettings = {
      ...this._graphicsSettings,
      ...this._graphicsCalibration,
    };
    if (opts.persist !== false && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(
          GRAPHICS_CALIBRATION_STORAGE_KEY,
          JSON.stringify(this._graphicsCalibration)
        );
      } catch {
        // Ignore storage quota issues
      }
    }
    return this.getGraphicsSettings();
  }

  resetGraphicsCalibration(opts = {}) {
    return this.updateGraphicsCalibration({ ...DEFAULT_GRAPHICS_CALIBRATION }, opts);
  }

  getGraphicsSettings() {
    return {
      ...this._graphicsSettings,
      ...this._graphicsCalibration,
    };
  }

  updateGraphicsSettings(patch = {}, opts = {}) {
    const prevShadowQuality = this._graphicsSettings.shadowQuality;
    const calKeys = [
      'fogIntensity',
      'bloomIntensity',
      'dofIntensity',
      'volumetricLightIntensity',
      'shadowStrength',
    ];
    if (patch && typeof patch === 'object' && calKeys.some((k) => patch[k] !== undefined)) {
      this._graphicsCalibration = sanitizeGraphicsCalibration(patch, this._graphicsCalibration);
      if (opts.persist !== false && typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(
            GRAPHICS_CALIBRATION_STORAGE_KEY,
            JSON.stringify(this._graphicsCalibration)
          );
        } catch {
          // Ignore storage quota issues
        }
      }
    }
    this._graphicsSettings = sanitizeGraphicsSettings(patch, {
      ...this._graphicsSettings,
      ...this._graphicsCalibration,
    });
    this._graphicsSettings = {
      ...this._graphicsSettings,
      ...this._graphicsCalibration,
    };
    if (opts.persist !== false && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(
          GRAPHICS_STORAGE_KEY,
          JSON.stringify({
            shadowQuality: this._graphicsSettings.shadowQuality,
            antiAliasing: this._graphicsSettings.antiAliasing,
            lightingEffects: this._graphicsSettings.lightingEffects,
            depthOfField: this._graphicsSettings.depthOfField,
            atmosphericFog: this._graphicsSettings.atmosphericFog,
            surfaceReflections: this._graphicsSettings.surfaceReflections,
          })
        );
      } catch {
        // Ignore storage quota issues
      }
    }
    this._syncGraphicsHardwareState(prevShadowQuality !== this._graphicsSettings.shadowQuality);
    return this.getGraphicsSettings();
  }

  /**
   * Reset player-facing graphics quality tiers back to defaults (HIGH / ON)
   * while preserving the developer's calibrated max Effect Intensity baselines.
   */
  resetGraphicsSettings(opts = {}) {
    this._graphicsSettings = {
      ...DEFAULT_GRAPHICS_SETTINGS,
      ...this._graphicsCalibration,
    };
    if (opts.persist !== false && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(
          GRAPHICS_STORAGE_KEY,
          JSON.stringify({
            shadowQuality: this._graphicsSettings.shadowQuality,
            antiAliasing: this._graphicsSettings.antiAliasing,
            lightingEffects: this._graphicsSettings.lightingEffects,
            depthOfField: this._graphicsSettings.depthOfField,
            atmosphericFog: this._graphicsSettings.atmosphericFog,
            surfaceReflections: this._graphicsSettings.surfaceReflections,
          })
        );
      } catch {
        // Ignore storage quota issues
      }
    }
    this._syncGraphicsHardwareState(true);
    return this.getGraphicsSettings();
  }

  _syncGraphicsHardwareState(shadowQualityChanged = false) {
    const gs = this._graphicsSettings;
    if (this._reflectionGroup) {
      this._reflectionGroup.visible = Boolean(gs.surfaceReflections);
    }
    if (this._actorReflectionGroup) {
      this._actorReflectionGroup.visible = Boolean(gs.surfaceReflections);
    }

    if (this._renderer && this._dirLight) {
      const targetShadowType =
        gs.shadowQuality === 'LOW' ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
      if (this._renderer.shadowMap.type !== targetShadowType) {
        this._renderer.shadowMap.type = targetShadowType;
        this._renderer.shadowMap.needsUpdate = true;
      }

      const targetMapSize =
        gs.shadowQuality === 'LOW' ? 512 : gs.shadowQuality === 'MEDIUM' ? 1024 : 2048;
      if (
        this._dirLight.shadow.mapSize.x !== targetMapSize ||
        shadowQualityChanged
      ) {
        this._dirLight.shadow.mapSize.set(targetMapSize, targetMapSize);
        if (this._dirLight.shadow.map) {
          this._dirLight.shadow.map.dispose();
          this._dirLight.shadow.map = null;
        }
      }

      // Toggle point-light shadows on primary STAGE lights (only enabled on HIGH shadow quality)
      let stageBudget = gs.shadowQuality === 'HIGH' ? 2 : 0;
      for (const node of this._activeLayerNodes) {
        if (!node.pointLight) continue;
        const isStage = node.planeKey === 'STAGE' || node.planeKey === 'MIDGROUND';
        const allowCast = isStage && stageBudget > 0;
        if (allowCast) stageBudget -= 1;
        if (node.pointLight.castShadow !== allowCast) {
          node.pointLight.castShadow = allowCast;
          if (allowCast) {
            node.pointLight.shadow.mapSize.set(512, 512);
            node.pointLight.shadow.bias = -0.002;
            node.pointLight.shadow.radius = 2.0;
          } else if (node.pointLight.shadow?.map) {
            node.pointLight.shadow.map.dispose();
            node.pointLight.shadow.map = null;
          }
        }
      }
    }
  }

  setShowShelterZones(enabled) {
    this._showShelterZones = Boolean(enabled);
    if (this._scene) {
      this._rebuildShelterHelpers(this._lastShelterZones);
    }
  }

  /**
   * Register a listener notified whenever live on-screen vs off-screen actor counts change.
   * @param {((stats: Object) => void)|null} listener
   */
  setActorStatsListener(listener) {
    this._onActorStatsChanged = typeof listener === 'function' ? listener : null;
  }

  /**
   * Return live runtime actor counts (on-screen right now vs waiting off-screen in pool).
   */
  getActorRuntimeStats() {
    let onScreenStage = 0;
    let onScreenBg = 0;
    let onScreenStationary = 0;
    let onScreenWalking = 0;
    let poolStage = 0;
    let poolBg = 0;

    for (const node of this._activeActorNodes) {
      if (node.isStage) poolStage += 1;
      else poolBg += 1;

      const isOnScreen = !node.isMobile || Boolean(node.activeWalking);
      if (isOnScreen) {
        if (node.isStage) onScreenStage += 1;
        else onScreenBg += 1;
        if (node.isMobile) onScreenWalking += 1;
        else onScreenStationary += 1;
      }
    }

    const onScreenTotal = onScreenStage + onScreenBg;
    const poolTotal = poolStage + poolBg;
    return {
      onScreenTotal,
      onScreenStage,
      onScreenBg,
      onScreenStationary,
      onScreenWalking,
      offScreenWaiting: Math.max(0, poolTotal - onScreenTotal),
      poolTotal,
      poolStage,
      poolBg,
    };
  }

  _notifyActorStatsIfChanged() {
    if (!this._onActorStatsChanged) return;
    const stats = this.getActorRuntimeStats();
    const sig = `${stats.onScreenTotal}|${stats.onScreenStage}|${stats.onScreenBg}|${stats.onScreenWalking}|${stats.poolTotal}|${stats.poolStage}|${stats.poolBg}`;
    if (sig !== this._lastActorStatsSig) {
      this._lastActorStatsSig = sig;
      this._onActorStatsChanged(stats);
    }
  }

  setSpriteDefaults(defaultsMap) {
    if (!defaultsMap || typeof defaultsMap !== 'object') return;
    this._spriteDefaults = { ...defaultsMap };
    if (this._scene && this._lastLayers.length > 0) {
      this._layerSignature = '';
      this._rebuildSpriteLayers(this._lastLayers);
    }
    if (this._scene && this._lastActors.length > 0) {
      this._actorSignature = '';
      this._rebuildActorNodes(this._lastActors, this._lastActorSeed);
    }
  }

  _getAssetDefault(spritePath) {
    if (!spritePath || !this._spriteDefaults) return null;
    const direct = this._spriteDefaults[spritePath];
    if (direct) return direct;
    const filename = String(spritePath).split('/').pop();
    return filename ? this._spriteDefaults[filename] || null : null;
  }

  /**
   * Apply a resolved snapshot from ClockAndWeatherSys (including optional sandbox visualOverrides).
   * @param {Object} snapshot
   * @param {{ immediate?: boolean }} [opts]
   */
  applySnapshot(snapshot, opts = {}) {
    if (!snapshot) return;

    const nextTarget = this._computeTargetVisuals(
      snapshot.timeOfDayKey || 'SUNSET',
      snapshot.weatherKey || 'PARTLY_CLOUDY',
      snapshot.visualOverrides || null
    );
    this._target = nextTarget;

    if (opts.immediate) {
      this._current = this._cloneVisualState(nextTarget);
    }

    const nextGroundModel = GROUND_MODELS.includes(snapshot.groundModel)
      ? snapshot.groundModel
      : 'FLAT_GROUND';
    const groundModelChanged = nextGroundModel !== this._groundModel;
    this._groundModel = nextGroundModel;
    this._syncGroundVisibility();

    if (snapshot.spriteDefaults && typeof snapshot.spriteDefaults === 'object') {
      this._spriteDefaults = { ...this._spriteDefaults, ...snapshot.spriteDefaults };
    }

    const layers = Array.isArray(snapshot.layers) ? snapshot.layers : [];
    this._lastLayers = layers;
    const sig = JSON.stringify([
      this._groundModel,
      this._spriteDefaults,
      ...layers.map((l) => [
        l.layer_id,
        l.parent_layer_id,
        l.depth_plane,
        l._world_z_depth ?? l.z_depth,
        l._world_x ?? l.x_offset,
        l._world_y ?? l.y_offset,
        l._world_scale ?? l.scale,
        l.sort_order,
        l.sprite_path,
        l.emissive_path,
        l.glow_enabled,
        l.frame_count,
        l.anim_fps,
        l.light_color,
        l.light_intensity,
        l.sway_factor,
        l.casts_reflection,
        l.flip_x,
        l.brightness,
        l.opacity,
      ]),
    ]);

    if ((sig !== this._layerSignature || groundModelChanged) && this._scene) {
      this._layerSignature = sig;
      this._rebuildSpriteLayers(layers);
    }

    const shelterZones = Array.isArray(snapshot.shelterZones) ? snapshot.shelterZones : [];
    this._lastShelterZones = shelterZones;
    if (this._scene) {
      this._rebuildShelterHelpers(shelterZones);
    }

    const actors = Array.isArray(snapshot.actors) ? snapshot.actors : [];
    const actorSeed = Number(snapshot.actorSeed ?? 1);
    this._lastActors = actors;
    this._lastActorSeed = actorSeed;
    this._crowdBudget = snapshot.crowdBudget || null;
    const actorSig = JSON.stringify([
      this._groundModel,
      this._spriteDefaults,
      actorSeed,
      snapshot.crowdTier || 'NORMAL',
      this._crowdBudget,
      ...actors.map((a) => [
        a.actor_id,
        a.actor_category,
        a.spawner_mode,
        a.depth_plane,
        a.z_depth,
        a.x_offset,
        a.y_offset,
        a.scale,
        a.sort_order,
        a.sprite_path,
        a.emissive_path,
        a.glow_enabled,
        a.light_color,
        a.light_intensity,
        a.frame_count,
        a.anim_fps,
        a.sprite_pool,
        a._effective_concurrent ?? a.max_concurrent,
        a.spread_x,
        a.direction_mode,
        a.walk_speed,
        a.respawn_min_sec,
        a.respawn_max_sec,
        a.use_custom_bounds,
        a.min_x,
        a.max_x,
        a.flip_x,
        a.casts_reflection,
        a.brightness,
        a.opacity,
      ]),
    ]);

    if ((actorSig !== this._actorSignature || groundModelChanged) && this._scene) {
      this._actorSignature = actorSig;
      this._rebuildActorNodes(actors, actorSeed);
    }
  }

  resize() {
    if (!this._renderer || !this._camera || !this._container) return;
    const cw = Math.max(1, this._container.clientWidth || 640);
    const ch = Math.max(1, this._container.clientHeight || 360);
    const containerAspect = cw / ch;

    let targetAspect = CANONICAL_PLAYER_ASPECT;
    let boxW = cw;
    let boxH = ch;
    let isFramed = false;

    if (this._overscanMode) {
      // Dev Tools overscan preview stays locked to 16:9 so the inner 10%-inset guide matches core 16:9
      targetAspect = CANONICAL_PLAYER_ASPECT;
      boxH = Math.max(1, Math.round(cw / targetAspect));
      if (boxH > ch) {
        boxH = ch;
        boxW = Math.max(1, Math.round(ch * targetAspect));
      }
      isFramed = boxW < cw - 2 || boxH < ch - 2;
    } else {
      // Player viewport allows aspect ratios between 4:3 and 21:9 (preserving vertical FOV)
      // and clamps to the wood-paneled frame only when the window exceeds the allowance.
      targetAspect = Math.max(MIN_PLAYER_ASPECT, Math.min(MAX_PLAYER_ASPECT, containerAspect));
      if (containerAspect > MAX_PLAYER_ASPECT) {
        boxH = ch;
        boxW = Math.max(1, Math.round(ch * MAX_PLAYER_ASPECT));
        isFramed = true;
      } else if (containerAspect < MIN_PLAYER_ASPECT) {
        boxW = cw;
        boxH = Math.max(1, Math.round(cw / MIN_PLAYER_ASPECT));
        isFramed = true;
      }
    }

    if (this._stageBoxEl) {
      this._stageBoxEl.style.width = `${boxW}px`;
      this._stageBoxEl.style.height = `${boxH}px`;
      this._stageBoxEl.classList.toggle('is-framed', isFramed);
    }

    this._camera.aspect = boxW / boxH;
    this._camera.fov = this._overscanMode ? DEVTOOLS_OVERSCAN_FOV : CANONICAL_PLAYER_FOV;
    this._camera.updateProjectionMatrix();
    this._renderer.setSize(boxW, boxH, false);
    this._resizePostProcessing(boxW, boxH);
  }

  startLoop() {
    if (this._rafId !== null || !this._renderer || this._disposed) return;
    this._lastFrameMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tick = () => {
      if (this._disposed || !this._container) {
        this._rafId = null;
        return;
      }
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const dt = Math.min(0.1, Math.max(0.001, (now - this._lastFrameMs) / 1000));
      this._lastFrameMs = now;
      this._update(dt);
      this._renderScene();
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  stopLoop() {
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  dispose() {
    this._disposed = true;
    this.unmount();
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    this._clearLayerNodes();
    this._clearActorNodes();
    this._clearShelterHelpers();
    this._disposePostProcessing();
    for (const entry of this._textureCache.values()) {
      if (entry && entry.tex && typeof entry.tex.dispose === 'function') {
        entry.tex.dispose();
      } else if (entry && typeof entry.dispose === 'function') {
        entry.dispose();
      }
    }
    this._textureCache.clear();
    if (this._glowTexture) this._glowTexture.dispose();
    if (this._contactShadowTexture) this._contactShadowTexture.dispose();
    if (this._volumetricConeTexture) this._volumetricConeTexture.dispose();
    if (this._lightShaftTexture) this._lightShaftTexture.dispose();
    if (this._mistTexture) this._mistTexture.dispose();
    if (this._groundTexture) this._groundTexture.dispose();
    for (const m of this._mistPlanes) {
      m.mesh.geometry.dispose();
      m.mat.dispose();
      m.tex.dispose();
    }
    this._mistPlanes = [];
    for (const shaft of this._lightShaftMeshes) {
      shaft.mesh.geometry.dispose();
      shaft.mat.dispose();
    }
    this._lightShaftMeshes = [];
    for (const st of this._streetTextures) {
      st.dispose();
    }
    this._streetTextures = [];
    for (const sm of this._streetMaterials) {
      sm.dispose();
    }
    this._streetMaterials = [];
    if (this._waterMaterial) {
      this._waterMaterial.dispose();
      this._waterMaterial = null;
    }
    if (this._renderer) {
      this._renderer.dispose();
      this._renderer = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Internal Three.js Stage Construction
  // ---------------------------------------------------------------------------
  _initThree() {
    try {
      this._renderer = new THREE.WebGLRenderer({
        antialias: false,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      this._webglSupported = false;
      return;
    }

    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    this._renderer.setPixelRatio(dpr);
    this._renderer.outputColorSpace = THREE.SRGBColorSpace;
    this._renderer.setClearColor(new THREE.Color('#0e0f12'), 1);
    this._renderer.shadowMap.enabled = true;
    this._renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this._scene = new THREE.Scene();
    this._scene.fog = new THREE.FogExp2('#1e2128', 0.05);

    // Widescreen diorama camera locked to canonical 16:9 framing
    const initialFov = this._overscanMode ? DEVTOOLS_OVERSCAN_FOV : CANONICAL_PLAYER_FOV;
    this._camera = new THREE.PerspectiveCamera(initialFov, CANONICAL_PLAYER_ASPECT, 0.2, 60);
    this._camera.position.set(0, 1.85, 7.6);
    this._camera.lookAt(0, 1.25, -4.0);

    this._glowTexture = createRadialGlowTexture();
    this._contactShadowTexture = createContactShadowTexture();
    this._volumetricConeTexture = createVolumetricConeTexture();
    this._lightShaftTexture = createLightShaftTexture();
    this._mistTexture = createMistSheetTexture();
    this._groundTexture = createWeatheredGroundTexture();

    // 1. Atmospheric Sky Backdrop (world-elevation horizon -> mid-sky -> zenith gradient + sun/moon glow)
    const skyGeo = new THREE.PlaneGeometry(82, 36);
    const skyMat = new THREE.ShaderMaterial({
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenith: { value: new THREE.Color('#233457') },
        uMidSky: { value: new THREE.Color('#563e66') },
        uHorizon: { value: new THREE.Color('#bf5334') },
        uFogColor: { value: new THREE.Color('#282d36') },
        uGlow: { value: new THREE.Color('#f5aa42') },
        uFlash: { value: 0.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        varying float vWorldY;
        void main() {
          vUv = uv;
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldY = worldPos.y;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uZenith;
        uniform vec3 uMidSky;
        uniform vec3 uHorizon;
        uniform vec3 uFogColor;
        uniform vec3 uGlow;
        uniform float uFlash;
        varying vec2 vUv;
        varying float vWorldY;
        void main() {
          vec3 baseHaze = mix(uFogColor, uHorizon, smoothstep(-0.4, 1.35, vWorldY));
          vec3 lower = mix(baseHaze, uMidSky, smoothstep(0.85, 4.8, vWorldY));
          vec3 col = mix(lower, uZenith, smoothstep(4.0, 10.6, vWorldY));
          float glowElev = exp(-pow((vWorldY - 1.35) / 2.35, 2.0));
          float radial = exp(-pow((vUv.x - 0.5) * 2.05, 2.0));
          float horizonRibbon = exp(-pow((vWorldY - 0.85) / 1.45, 2.0)) * 0.26;
          col = mix(col, uGlow, clamp(glowElev * radial * 0.58 + horizonRibbon, 0.0, 0.74));
          col = mix(col, vec3(0.58, 0.68, 0.78), uFlash * 0.52);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }
      `,
    });
    this._skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this._skyMesh.position.set(0, 5.5, -24.0);
    this._skyMesh.renderOrder = -20;
    this._scene.add(this._skyMesh);

    // 2. Tilted 3D Perspective Ground Plane (weathered damp surface + specular sheen)
    const groundGeo = new THREE.PlaneGeometry(68, 30, 1, 1);
    const groundMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#16181d'),
      map: this._groundTexture,
      roughness: 0.65,
      metalness: 0.12,
      transparent: true,
      opacity: 0.96,
    });
    this._applyGroundAtmosphereShader(groundMat);
    this._groundMesh = new THREE.Mesh(groundGeo, groundMat);
    this._groundMesh.rotation.x = -Math.PI / 2;
    this._groundMesh.position.set(0, 0, -5.5);
    this._groundMesh.renderOrder = -5;
    this._groundMesh.receiveShadow = true;
    this._groundMesh.visible = this._groundModel === 'FLAT_GROUND';
    this._scene.add(this._groundMesh);

    // 2B. 3D Colonial Cobblestone Road + Raised Stone Sidewalk Curb Model
    this._initCobblestoneStreetModel();

    // 2C. 3D Waterfront Bridge Promenade + Animated Background Water Model
    this._initWaterfrontBridgeModel();

    // 2D. 3D Grassy Trail, Rainforest Floor, and Mountain Ridge Ground Models
    this._initGrassyTrailModel();
    this._initRainforestFloorModel();
    this._initMountainRidgeModel();
    this._syncGroundVisibility();

    // 3. Planar Reflection, Contact Grounding Shadow, and Practical Ground Light Pool Groups
    this._reflectionGroup = new THREE.Group();
    this._reflectionGroup.position.set(0, 0.01, 0);
    this._scene.add(this._reflectionGroup);

    this._actorReflectionGroup = new THREE.Group();
    this._actorReflectionGroup.position.set(0, 0.01, 0);
    this._scene.add(this._actorReflectionGroup);

    this._contactShadowGroup = new THREE.Group();
    this._scene.add(this._contactShadowGroup);

    this._actorContactShadowGroup = new THREE.Group();
    this._scene.add(this._actorContactShadowGroup);

    this._lightPoolGroup = new THREE.Group();
    this._scene.add(this._lightPoolGroup);

    // 4. Cutout Sprite Group (8 depth planes sorted by real Z coordinates) + Actors + Debug Shelter Wireframes
    this._layerGroup = new THREE.Group();
    this._scene.add(this._layerGroup);

    this._actorGroup = new THREE.Group();
    this._scene.add(this._actorGroup);

    this._shelterHelperGroup = new THREE.Group();
    this._scene.add(this._shelterHelperGroup);

    // 5. Lights (tightened high-density directional shadow frustum for crisp silhouettes + moonlight definition)
    this._ambientLight = new THREE.AmbientLight('#4a5564', 1.0);
    this._scene.add(this._ambientLight);

    this._dirLight = new THREE.DirectionalLight('#f5a447', 1.2);
    this._dirLight.position.set(7.6, 4.6, 7.2);
    this._dirLight.target.position.set(0, 1.0, -3.2);
    this._dirLight.castShadow = true;
    this._dirLight.shadow.mapSize.set(2048, 2048);
    this._dirLight.shadow.camera.left = -11.5;
    this._dirLight.shadow.camera.right = 11.5;
    this._dirLight.shadow.camera.top = 9.2;
    this._dirLight.shadow.camera.bottom = -3.2;
    this._dirLight.shadow.camera.near = 0.8;
    this._dirLight.shadow.camera.far = 28.0;
    this._dirLight.shadow.bias = -0.0005;
    this._dirLight.shadow.normalBias = 0.012;
    this._dirLight.shadow.radius = 1.65;
    this._dirLight.shadow.intensity = 0.58;
    this._scene.add(this._dirLight);
    this._scene.add(this._dirLight.target);

    // 6. Subtle Ground-Hugging Interleaved 3D Mist Ribbons (natural depth sorting, no mid-air grey cutouts)
    const mistDepths = [
      { z: -13.4, y: 1.05, w: 46, h: 3.1, speed: 0.008, factor: 0.52 },
      { z: -6.9, y: 0.88, w: 32, h: 2.6, speed: -0.013, factor: 0.46 },
      { z: -1.9, y: 0.68, w: 22, h: 2.1, speed: 0.019, factor: 0.34 },
      { z: 2.0, y: 0.52, w: 16, h: 1.7, speed: -0.025, factor: 0.24 },
    ];
    for (const cfg of mistDepths) {
      const tex = this._mistTexture.clone();
      tex.needsUpdate = true;
      tex.repeat.set(2.5, 1);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        color: new THREE.Color('#4a5564'),
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
        fog: false,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(cfg.w, cfg.h), mat);
      mesh.position.set(0, cfg.y, cfg.z);
      this._scene.add(mesh);
      this._mistPlanes.push({ mesh, mat, tex, speed: cfg.speed, factor: cfg.factor });
    }

    // 6B. Atmospheric Directional Sun / Moon Crepuscular Light Shafts (positioned in mid/back canyon behind STAGE actors)
    this._lightShaftGroup = new THREE.Group();
    const shaftConfigs = [
      { x: -3.2, y: 4.6, z: -6.2, w: 4.8, h: 12.0, weight: 0.85 },
      { x: 0.8, y: 5.0, z: -9.6, w: 6.0, h: 13.4, weight: 1.0 },
      { x: 4.4, y: 5.4, z: -13.2, w: 7.4, h: 14.8, weight: 0.72 },
    ];
    for (const sc of shaftConfigs) {
      const sMat = new THREE.MeshBasicMaterial({
        map: this._lightShaftTexture,
        color: new THREE.Color('#f2c97d'),
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        side: THREE.DoubleSide,
      });
      const sMesh = new THREE.Mesh(new THREE.PlaneGeometry(sc.w, sc.h), sMat);
      sMesh.position.set(sc.x, sc.y, sc.z);
      this._lightShaftGroup.add(sMesh);
      this._lightShaftMeshes.push({ mesh: sMesh, mat: sMat, baseX: sc.x, weight: sc.weight });
    }
    this._scene.add(this._lightShaftGroup);

    // 7. 3D Depth-Distributed Precipitation (Rain streaks / Snow particles)
    this._initPrecipitation();

    // 8. HD-2D Post-Processing Pipeline (Depth-of-Field Separable Gaussian Blur + Soft Warm Bloom + Anti-Aliasing)
    this._initPostProcessing();
    this._syncGraphicsHardwareState(true);
  }

  _applyGroundAtmosphereShader(material) {
    const shared = this._aerialUniforms;
    material.customProgramCacheKey = () => 'mytholohiya-ground-aerial-v2';
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uAerialSkyZenith = shared.uAerialSkyZenith;
      shader.uniforms.uAerialSkyMid = shared.uAerialSkyMid;
      shader.uniforms.uAerialSkyHorizon = shared.uAerialSkyHorizon;
      shader.uniforms.uAerialHorizonGlow = shared.uAerialHorizonGlow;
      shader.uniforms.uAerialFogColor = shared.uAerialFogColor;
      shader.uniforms.uAerialFogDensity = shared.uAerialFogDensity;
      shader.uniforms.uAerialMistOpacity = shared.uAerialMistOpacity;
      shader.uniforms.uAerialFogScale = shared.uAerialFogScale;
      shader.uniforms.uAerialFlash = shared.uAerialFlash;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vAerialWorldPos;
          varying float vAerialViewZ;`
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          vec4 aerialLocal = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            aerialLocal = instanceMatrix * aerialLocal;
          #endif
          vAerialWorldPos = ( modelMatrix * aerialLocal ).xyz;
          vAerialViewZ = - mvPosition.z;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uAerialSkyZenith;
          uniform vec3 uAerialSkyMid;
          uniform vec3 uAerialSkyHorizon;
          uniform vec3 uAerialHorizonGlow;
          uniform vec3 uAerialFogColor;
          uniform float uAerialFogDensity;
          uniform float uAerialMistOpacity;
          uniform float uAerialFogScale;
          uniform float uAerialFlash;
          varying vec3 vAerialWorldPos;
          varying float vAerialViewZ;`
        )
        .replace(
          '#include <opaque_fragment>',
          `#include <opaque_fragment>
          {
            vec3 baseHaze = mix(uAerialFogColor, uAerialSkyHorizon, smoothstep(-0.4, 1.35, vAerialWorldPos.y));
            vec3 lowerSky = mix(baseHaze, uAerialSkyMid, smoothstep(0.85, 4.8, vAerialWorldPos.y));
            vec3 aerialTarget = mix(lowerSky, uAerialSkyZenith, smoothstep(4.0, 10.6, vAerialWorldPos.y));
            float glowElev = exp(-pow((vAerialWorldPos.y - 1.35) / 2.35, 2.0));
            float glowRad = exp(-pow(vAerialWorldPos.x / 18.5, 2.0));
            float glowRib = exp(-pow((vAerialWorldPos.y - 0.85) / 1.45, 2.0)) * 0.22;
            aerialTarget = mix(aerialTarget, uAerialHorizonGlow, clamp(glowElev * glowRad * 0.44 + glowRib, 0.0, 0.56));
            aerialTarget = mix(aerialTarget, vec3(0.58, 0.68, 0.78), uAerialFlash * 0.52);

            float distFog = 1.0 - exp(-pow(max(0.0, vAerialViewZ - 6.5) * uAerialFogDensity * 0.62 * uAerialFogScale, 1.85));
            float farHorizonFade = smoothstep(20.5, 31.0, vAerialViewZ) * min(1.0, 0.35 + uAerialFogScale * 0.65);
            float groundFactor = clamp(max(distFog, farHorizonFade) + smoothstep(12.0, 25.0, vAerialViewZ) * uAerialMistOpacity * 0.22 * uAerialFogScale, 0.0, 1.0);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, aerialTarget, groundFactor);
          }`
        )
        .replace('#include <fog_fragment>', '');
    };
  }

  _applyCutoutAtmosphereShader(
    material,
    {
      planeAerialMin = 0.0,
      elevatedFeather = 0.0,
      groundingShade = 0.0,
      rimStrength = 0.0,
      allowMipMinify = 1.0,
    } = {}
  ) {
    const shared = this._aerialUniforms;
    const perMat = {
      uPlaneAerialMin: { value: planeAerialMin },
      uElevatedFeather: { value: elevatedFeather },
      uGroundingShade: { value: groundingShade },
      uRimStrength: { value: rimStrength },
      uAllowMipMinify: { value: allowMipMinify },
    };
    material.userData.aerialPerMat = perMat;
    material.customProgramCacheKey = () => 'mytholohiya-cutout-aerial-aa-v3';
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uAerialSkyZenith = shared.uAerialSkyZenith;
      shader.uniforms.uAerialSkyMid = shared.uAerialSkyMid;
      shader.uniforms.uAerialSkyHorizon = shared.uAerialSkyHorizon;
      shader.uniforms.uAerialHorizonGlow = shared.uAerialHorizonGlow;
      shader.uniforms.uAerialFogColor = shared.uAerialFogColor;
      shader.uniforms.uAerialFogDensity = shared.uAerialFogDensity;
      shader.uniforms.uAerialMistOpacity = shared.uAerialMistOpacity;
      shader.uniforms.uAerialFogScale = shared.uAerialFogScale;
      shader.uniforms.uAerialSubpixelAA = shared.uAerialSubpixelAA;
      shader.uniforms.uAerialRimScale = shared.uAerialRimScale;
      shader.uniforms.uAerialDirColor = shared.uAerialDirColor;
      shader.uniforms.uAerialFlash = shared.uAerialFlash;
      shader.uniforms.uPlaneAerialMin = perMat.uPlaneAerialMin;
      shader.uniforms.uElevatedFeather = perMat.uElevatedFeather;
      shader.uniforms.uGroundingShade = perMat.uGroundingShade;
      shader.uniforms.uRimStrength = perMat.uRimStrength;
      shader.uniforms.uAllowMipMinify = perMat.uAllowMipMinify;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vAerialWorldPos;
          varying float vAerialViewZ;
          varying vec2 vAerialLocalUv;`
        )
        .replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>
          vAerialLocalUv = uv;`
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          vec4 aerialLocal = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            aerialLocal = instanceMatrix * aerialLocal;
          #endif
          vAerialWorldPos = ( modelMatrix * aerialLocal ).xyz;
          vAerialViewZ = - mvPosition.z;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uAerialSkyZenith;
          uniform vec3 uAerialSkyMid;
          uniform vec3 uAerialSkyHorizon;
          uniform vec3 uAerialHorizonGlow;
          uniform vec3 uAerialFogColor;
          uniform float uAerialFogDensity;
          uniform float uAerialMistOpacity;
          uniform float uAerialFogScale;
          uniform float uAerialSubpixelAA;
          uniform float uAerialRimScale;
          uniform vec3 uAerialDirColor;
          uniform float uAerialFlash;
          uniform float uPlaneAerialMin;
          uniform float uElevatedFeather;
          uniform float uGroundingShade;
          uniform float uRimStrength;
          uniform float uAllowMipMinify;
          varying vec3 vAerialWorldPos;
          varying float vAerialViewZ;
          varying vec2 vAerialLocalUv;

          // Alpha-weighted bandlimited sub-pixel texel anti-aliasing + crisp Nearest fallback when AA is OFF
          vec4 sampleSubpixelPixelArt(sampler2D tex, vec2 uvCoord, float allowMip, float enableAA) {
            ivec2 iDims = textureSize(tex, 0);
            vec2 dims = max(vec2(iDims), vec2(1.0));
            ivec2 maxC = max(iDims - ivec2(1), ivec2(0));
            if (enableAA < 0.5) {
              ivec2 nearestCoord = clamp(ivec2(floor(uvCoord * dims)), ivec2(0), maxC);
              return texelFetch(tex, nearestCoord, 0);
            }

            vec2 uvDx = dFdx(uvCoord);
            vec2 uvDy = dFdy(uvCoord);
            vec2 texelPos = uvCoord * dims - 0.5;
            vec2 fw = max(fwidth(uvCoord * dims), vec2(0.0001));

            ivec2 i0 = ivec2(floor(texelPos));
            vec2 frac = texelPos - vec2(i0);
            vec2 w = clamp((frac - 0.5) / fw + 0.5, 0.0, 1.0);

            vec4 c00 = texelFetch(tex, clamp(i0, ivec2(0), maxC), 0);
            vec4 c10 = texelFetch(tex, clamp(i0 + ivec2(1, 0), ivec2(0), maxC), 0);
            vec4 c01 = texelFetch(tex, clamp(i0 + ivec2(0, 1), ivec2(0), maxC), 0);
            vec4 c11 = texelFetch(tex, clamp(i0 + ivec2(1, 1), ivec2(0), maxC), 0);

            float b00 = (1.0 - w.x) * (1.0 - w.y);
            float b10 = w.x * (1.0 - w.y);
            float b01 = (1.0 - w.x) * w.y;
            float b11 = w.x * w.y;

            float outA = c00.a * b00 + c10.a * b10 + c01.a * b01 + c11.a * b11;
            float awSum = max(outA, 0.0001);
            vec3 outRgb = (
              c00.rgb * (c00.a * b00) +
              c10.rgb * (c10.a * b10) +
              c01.rgb * (c01.a * b01) +
              c11.rgb * (c11.a * b11)
            ) / awSum;
            vec4 sharpSample = vec4(outRgb, outA);

            if (allowMip > 0.5) {
              float minifyBlend = smoothstep(0.92, 1.58, max(fw.x, fw.y));
              if (minifyBlend > 0.001) {
                vec4 mipSample = textureGrad(tex, uvCoord, uvDx, uvDy);
                return mix(sharpSample, mipSample, minifyBlend);
              }
            }
            return sharpSample;
          }`
        )
        .replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP
            vec4 sampledDiffuseColor = sampleSubpixelPixelArt( map, vMapUv, uAllowMipMinify, uAerialSubpixelAA );
            #ifdef DECODE_VIDEO_TEXTURE
              sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
            #endif
            diffuseColor *= sampledDiffuseColor;
          #endif`
        )
        .replace(
          '#include <opaque_fragment>',
          `#include <opaque_fragment>
          {
            float groundOcc = mix(1.0 - uGroundingShade, 1.0, smoothstep(0.0, 0.16, vAerialLocalUv.y));
            float texLum = max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b));
            float shadowGuard = smoothstep(0.025, 0.22, texLum);
            float topCatch = smoothstep(0.62, 1.0, vAerialLocalUv.y) * uRimStrength * min(1.5, uAerialRimScale) * shadowGuard;
            gl_FragColor.rgb *= groundOcc;
            gl_FragColor.rgb += uAerialDirColor * topCatch * 0.016;

            vec3 baseHaze = mix(uAerialFogColor, uAerialSkyHorizon, smoothstep(-0.4, 1.35, vAerialWorldPos.y));
            vec3 lowerSky = mix(baseHaze, uAerialSkyMid, smoothstep(0.85, 4.8, vAerialWorldPos.y));
            vec3 aerialTarget = mix(lowerSky, uAerialSkyZenith, smoothstep(4.0, 10.6, vAerialWorldPos.y));
            float glowElev = exp(-pow((vAerialWorldPos.y - 1.35) / 2.35, 2.0));
            float glowRad = exp(-pow(vAerialWorldPos.x / 18.5, 2.0));
            float glowRib = exp(-pow((vAerialWorldPos.y - 0.85) / 1.45, 2.0)) * 0.24;
            aerialTarget = mix(aerialTarget, uAerialHorizonGlow, clamp(glowElev * glowRad * 0.52 + glowRib, 0.0, 0.68));
            aerialTarget = mix(aerialTarget, vec3(0.58, 0.68, 0.78), uAerialFlash * 0.52);

            // Crisp restrained aerial perspective: preserves deep STAGE/STRUCTURES/NEAR_BG shadows while smoothly blending FAR_BG & HORIZON
            float distFog = 1.0 - exp(-pow(max(0.0, vAerialViewZ - 6.5) * uAerialFogDensity * 0.56 * uAerialFogScale, 1.85));
            float valleyMist = exp(-max(0.0, vAerialWorldPos.y - 0.1) * 0.9) * smoothstep(11.5, 23.0, vAerialViewZ) * (uAerialMistOpacity * 0.24 * uAerialFogScale);
            float planeFloor = uPlaneAerialMin * (0.68 + min(0.32, uAerialFogDensity * 3.5)) * uAerialFogScale;
            float aerialFactor = clamp(max(distFog, planeFloor) + valleyMist, 0.0, 0.88);

            vec3 liftedRgb = max(gl_FragColor.rgb, aerialTarget * (aerialFactor * aerialFactor * 0.18));
            gl_FragColor.rgb = mix(liftedRgb, aerialTarget, aerialFactor);

            if (uElevatedFeather > 0.001) {
              float baseSoft = smoothstep(0.0, uElevatedFeather, vAerialLocalUv.y);
              gl_FragColor.rgb = mix(aerialTarget, gl_FragColor.rgb, baseSoft);
              gl_FragColor.a *= mix(0.22, 1.0, baseSoft);
            }
          }`
        )
        .replace('#include <fog_fragment>', '');
    };
  }

  _resolveSurfaceElevation(zWorld) {
    if (this._groundModel === 'COBBLESTONE_STREET' && zWorld <= -1.55 && zWorld >= -9.52) {
      return 0.2;
    }
    if (this._groundModel === 'WATERFRONT_BRIDGE' && zWorld <= -1.55 && zWorld >= -4.07) {
      return 0.2;
    }
    if (this._groundModel === 'GRASSY_TRAIL' && zWorld <= -1.8) {
      return 0.08;
    }
    if (this._groundModel === 'RAINFOREST_FLOOR' && zWorld <= -2.2) {
      return 0.12;
    }
    if (this._groundModel === 'MOUNTAIN_RIDGE' && zWorld <= -1.8 && zWorld >= -6.2) {
      return 0.22;
    }
    return 0.0;
  }

  _initPostProcessing() {
    if (!this._renderer) return;
    try {
      const rtType = THREE.HalfFloatType;
      const depthTex = new THREE.DepthTexture(64, 64);
      depthTex.type = THREE.UnsignedIntType;
      depthTex.minFilter = THREE.NearestFilter;
      depthTex.magFilter = THREE.NearestFilter;

      this._sceneRT = new THREE.WebGLRenderTarget(64, 64, {
        type: rtType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        depthTexture: depthTex,
      });

      this._dofHorizontalRT = new THREE.WebGLRenderTarget(64, 64, {
        type: rtType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
      });

      this._compositeRT = new THREE.WebGLRenderTarget(64, 64, {
        type: rtType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
      });

      this._bloomRT1 = new THREE.WebGLRenderTarget(32, 32, {
        type: rtType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
      });

      this._bloomRT2 = new THREE.WebGLRenderTarget(32, 32, {
        type: rtType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
      });

      const fsVert = `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `;

      // Pass 1: Soft highlight extraction + 9-tap horizontal Gaussian bloom blur
      this._bloomExtractHMat = new THREE.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: {
          tScene: { value: this._sceneRT.texture },
          uTexelSize: { value: new THREE.Vector2(1 / 32, 1 / 32) },
          uThreshold: { value: 0.85 },
          uSoftKnee: { value: 0.24 },
        },
        vertexShader: fsVert,
        fragmentShader: `
          uniform sampler2D tScene;
          uniform vec2 uTexelSize;
          uniform float uThreshold;
          uniform float uSoftKnee;
          varying vec2 vUv;

          vec3 extractBright(vec3 c) {
            float br = max(c.r, max(c.g, c.b));
            float knee = uThreshold * uSoftKnee + 0.0001;
            float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
            soft = (soft * soft) / (4.0 * knee);
            float contrib = max(soft, br - uThreshold) / max(br, 0.0001);
            return c * clamp(contrib, 0.0, 1.5);
          }

          void main() {
            float dx = 1.45 * uTexelSize.x;
            vec3 sum = extractBright(texture2D(tScene, vUv).rgb) * 0.227027;
            sum += (extractBright(texture2D(tScene, vUv + vec2(dx, 0.0)).rgb) + extractBright(texture2D(tScene, vUv - vec2(dx, 0.0)).rgb)) * 0.1945946;
            sum += (extractBright(texture2D(tScene, vUv + vec2(dx * 2.0, 0.0)).rgb) + extractBright(texture2D(tScene, vUv - vec2(dx * 2.0, 0.0)).rgb)) * 0.1216216;
            sum += (extractBright(texture2D(tScene, vUv + vec2(dx * 3.0, 0.0)).rgb) + extractBright(texture2D(tScene, vUv - vec2(dx * 3.0, 0.0)).rgb)) * 0.054054;
            sum += (extractBright(texture2D(tScene, vUv + vec2(dx * 4.0, 0.0)).rgb) + extractBright(texture2D(tScene, vUv - vec2(dx * 4.0, 0.0)).rgb)) * 0.016216;
            gl_FragColor = vec4(sum, 1.0);
          }
        `,
      });

      // Pass 2: 9-tap vertical Gaussian bloom blur
      this._bloomBlurVMat = new THREE.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: {
          tBloom: { value: this._bloomRT1.texture },
          uTexelSize: { value: new THREE.Vector2(1 / 32, 1 / 32) },
        },
        vertexShader: fsVert,
        fragmentShader: `
          uniform sampler2D tBloom;
          uniform vec2 uTexelSize;
          varying vec2 vUv;
          void main() {
            float dy = 1.45 * uTexelSize.y;
            vec3 sum = texture2D(tBloom, vUv).rgb * 0.227027;
            sum += (texture2D(tBloom, vUv + vec2(0.0, dy)).rgb + texture2D(tBloom, vUv - vec2(0.0, dy)).rgb) * 0.1945946;
            sum += (texture2D(tBloom, vUv + vec2(0.0, dy * 2.0)).rgb + texture2D(tBloom, vUv - vec2(0.0, dy * 2.0)).rgb) * 0.1216216;
            sum += (texture2D(tBloom, vUv + vec2(0.0, dy * 3.0)).rgb + texture2D(tBloom, vUv - vec2(0.0, dy * 3.0)).rgb) * 0.054054;
            sum += (texture2D(tBloom, vUv + vec2(0.0, dy * 4.0)).rgb + texture2D(tBloom, vUv - vec2(0.0, dy * 4.0)).rgb) * 0.016216;
            gl_FragColor = vec4(sum, 1.0);
          }
        `,
      });

      const dofSharedChunk = `
        float linearizeViewZ(float depth, float nearZ, float farZ) {
          float zNdc = depth * 2.0 - 1.0;
          return (2.0 * nearZ * farZ) / max(0.0001, farZ + nearZ - zNdc * (farZ - nearZ));
        }

        // Returns vec2(farCoC, nearCoC) where STAGE, STRUCTURES, and NEAR_BG stay crisp
        vec2 computeDepthCoC(float viewZ, float fogBoost) {
          float farCoC = smoothstep(14.0, 24.5, viewZ) * (0.72 + fogBoost * 0.18);
          float nearCoC = smoothstep(4.2, 2.2, viewZ) * 0.32;
          return clamp(vec2(farCoC, nearCoC), 0.0, 1.0);
        }
      `;

      // Pass 3: Depth-aware horizontal Gaussian blur
      this._dofBlurHMat = new THREE.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: {
          tInput: { value: this._sceneRT.texture },
          tDepth: { value: this._sceneRT.depthTexture },
          uTexelSize: { value: new THREE.Vector2(1 / 64, 1 / 64) },
          uNear: { value: 0.2 },
          uFar: { value: 60.0 },
          uBlurRadius: { value: 1.95 },
          uFogBoost: { value: 0.2 },
        },
        vertexShader: fsVert,
        fragmentShader: `
          uniform sampler2D tInput;
          uniform sampler2D tDepth;
          uniform vec2 uTexelSize;
          uniform float uNear;
          uniform float uFar;
          uniform float uBlurRadius;
          uniform float uFogBoost;
          varying vec2 vUv;
          ${dofSharedChunk}

          void sampleTapH(vec2 baseUv, float offsetX, float gaussW, bool isNearLens, inout vec3 sum, inout float weightSum) {
            vec2 uvS = clamp(baseUv + vec2(offsetX, 0.0), vec2(0.001), vec2(0.999));
            float zS = linearizeViewZ(texture2D(tDepth, uvS).r, uNear, uFar);
            vec2 cocS = computeDepthCoC(zS, uFogBoost);
            float allowS = isNearLens ? 1.0 : mix(0.12, 1.0, smoothstep(0.02, 0.28, cocS.x));
            float wS = gaussW * allowS;
            sum += texture2D(tInput, uvS).rgb * wS;
            weightSum += wS;
          }

          void main() {
            vec4 centerCol = texture2D(tInput, vUv);
            float centerViewZ = linearizeViewZ(texture2D(tDepth, vUv).r, uNear, uFar);
            vec2 centerCoC = computeDepthCoC(centerViewZ, uFogBoost);
            float totalCoC = max(centerCoC.x, centerCoC.y);
            if (totalCoC < 0.015) {
              gl_FragColor = centerCol;
              return;
            }

            float stepPx = totalCoC * uBlurRadius * uTexelSize.x;
            vec3 sum = centerCol.rgb * 0.227027;
            float weightSum = 0.227027;
            bool isNearLens = centerCoC.y > centerCoC.x;

            sampleTapH(vUv, stepPx, 0.1945946, isNearLens, sum, weightSum);
            sampleTapH(vUv, -stepPx, 0.1945946, isNearLens, sum, weightSum);
            sampleTapH(vUv, stepPx * 2.0, 0.1216216, isNearLens, sum, weightSum);
            sampleTapH(vUv, -stepPx * 2.0, 0.1216216, isNearLens, sum, weightSum);
            sampleTapH(vUv, stepPx * 3.0, 0.054054, isNearLens, sum, weightSum);
            sampleTapH(vUv, -stepPx * 3.0, 0.054054, isNearLens, sum, weightSum);
            sampleTapH(vUv, stepPx * 4.0, 0.016216, isNearLens, sum, weightSum);
            sampleTapH(vUv, -stepPx * 4.0, 0.016216, isNearLens, sum, weightSum);

            gl_FragColor = vec4(sum / max(0.0001, weightSum), centerCol.a);
          }
        `,
      });

      // Pass 4: Depth-aware vertical Gaussian blur + warm bloom composite + subtle atmospheric vignette (linear HDR)
      this._finalCompositeMat = new THREE.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: {
          tDofH: { value: this._dofHorizontalRT.texture },
          tBloom: { value: this._bloomRT2.texture },
          tDepth: { value: this._sceneRT.depthTexture },
          uTexelSize: { value: new THREE.Vector2(1 / 64, 1 / 64) },
          uNear: { value: 0.2 },
          uFar: { value: 60.0 },
          uBlurRadius: { value: 1.95 },
          uFogBoost: { value: 0.2 },
          uBloomStrength: { value: 0.34 },
          uVignetteVoid: { value: new THREE.Color('#0e0f12') },
        },
        vertexShader: fsVert,
        fragmentShader: `
          uniform sampler2D tDofH;
          uniform sampler2D tBloom;
          uniform sampler2D tDepth;
          uniform vec2 uTexelSize;
          uniform float uNear;
          uniform float uFar;
          uniform float uBlurRadius;
          uniform float uFogBoost;
          uniform float uBloomStrength;
          uniform vec3 uVignetteVoid;
          varying vec2 vUv;
          ${dofSharedChunk}

          void sampleTapV(vec2 baseUv, float offsetY, float gaussW, bool isNearLens, inout vec3 sum, inout float weightSum) {
            vec2 uvS = clamp(baseUv + vec2(0.0, offsetY), vec2(0.001), vec2(0.999));
            float zS = linearizeViewZ(texture2D(tDepth, uvS).r, uNear, uFar);
            vec2 cocS = computeDepthCoC(zS, uFogBoost);
            float allowS = isNearLens ? 1.0 : mix(0.12, 1.0, smoothstep(0.02, 0.28, cocS.x));
            float wS = gaussW * allowS;
            sum += texture2D(tDofH, uvS).rgb * wS;
            weightSum += wS;
          }

          void main() {
            vec3 col = texture2D(tDofH, vUv).rgb;
            if (uBlurRadius > 0.01) {
              float centerViewZ = linearizeViewZ(texture2D(tDepth, vUv).r, uNear, uFar);
              vec2 centerCoC = computeDepthCoC(centerViewZ, uFogBoost);
              float totalCoC = max(centerCoC.x, centerCoC.y);

              if (totalCoC >= 0.015) {
                float stepPx = totalCoC * uBlurRadius * uTexelSize.y;
                vec3 sum = col * 0.227027;
                float weightSum = 0.227027;
                bool isNearLens = centerCoC.y > centerCoC.x;

                sampleTapV(vUv, stepPx, 0.1945946, isNearLens, sum, weightSum);
                sampleTapV(vUv, -stepPx, 0.1945946, isNearLens, sum, weightSum);
                sampleTapV(vUv, stepPx * 2.0, 0.1216216, isNearLens, sum, weightSum);
                sampleTapV(vUv, -stepPx * 2.0, 0.1216216, isNearLens, sum, weightSum);
                sampleTapV(vUv, stepPx * 3.0, 0.054054, isNearLens, sum, weightSum);
                sampleTapV(vUv, -stepPx * 3.0, 0.054054, isNearLens, sum, weightSum);
                sampleTapV(vUv, stepPx * 4.0, 0.016216, isNearLens, sum, weightSum);
                sampleTapV(vUv, -stepPx * 4.0, 0.016216, isNearLens, sum, weightSum);
                col = sum / max(0.0001, weightSum);
              }
            }

            // Soft warm halation bloom from practical gasera lamps and capiz windows
            if (uBloomStrength > 0.004) {
              vec3 bloom = texture2D(tBloom, vUv).rgb;
              col += bloom * uBloomStrength;
            }

            // Restrained noir-folklore lens vignette anchored in approved #0e0f12 void token
            vec2 centered = (vUv - 0.5) * vec2(1.12, 1.0);
            float vig = smoothstep(0.5, 0.94, length(centered)) * 0.12;
            col = mix(col, uVignetteVoid, vig);

            gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
          }
        `,
      });

      // Pass 5: HD-2D Tuned Directional Edge & Sub-Pixel Shimmer Anti-Aliasing (FXAA 3.11 Quality) + sRGB Output
      this._aaPassMat = new THREE.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: {
          tComposite: { value: this._compositeRT.texture },
          uTexelSize: { value: new THREE.Vector2(1 / 64, 1 / 64) },
          uEnableAA: { value: 1.0 },
        },
        vertexShader: fsVert,
        fragmentShader: `
          uniform sampler2D tComposite;
          uniform vec2 uTexelSize;
          uniform float uEnableAA;
          varying vec2 vUv;

          // Perceptual gamma-2.0 luma from linear RGB (FXAA 3.11 HDR perceptual luma)
          float perceptualLuma(vec3 lin) {
            return sqrt(max(0.0, dot(max(lin, vec3(0.0)), vec3(0.299, 0.587, 0.114))));
          }

          void main() {
            vec2 px = uTexelSize;
            vec3 rgbM = texture2D(tComposite, vUv).rgb;
            if (uEnableAA < 0.5) {
              gl_FragColor = vec4(max(rgbM, vec3(0.0)), 1.0);
              #include <colorspace_fragment>
              return;
            }
            float lumaM = perceptualLuma(rgbM);

            float lumaN = perceptualLuma(texture2D(tComposite, vUv + vec2(0.0, px.y)).rgb);
            float lumaS = perceptualLuma(texture2D(tComposite, vUv - vec2(0.0, px.y)).rgb);
            float lumaE = perceptualLuma(texture2D(tComposite, vUv + vec2(px.x, 0.0)).rgb);
            float lumaW = perceptualLuma(texture2D(tComposite, vUv - vec2(px.x, 0.0)).rgb);

            float lumaMin = min(lumaM, min(min(lumaN, lumaS), min(lumaE, lumaW)));
            float lumaMax = max(lumaM, max(max(lumaN, lumaS), max(lumaE, lumaW)));
            float lumaRange = lumaMax - lumaMin;

            // Early exit on flat or low-contrast pixel-art interiors so crisp textures stay razor-sharp
            if (lumaRange < max(0.0312, lumaMax * 0.125)) {
              gl_FragColor = vec4(rgbM, 1.0);
              #include <colorspace_fragment>
              return;
            }

            vec3 rgbNW = texture2D(tComposite, vUv + vec2(-px.x, px.y)).rgb;
            vec3 rgbNE = texture2D(tComposite, vUv + vec2(px.x, px.y)).rgb;
            vec3 rgbSW = texture2D(tComposite, vUv + vec2(-px.x, -px.y)).rgb;
            vec3 rgbSE = texture2D(tComposite, vUv + vec2(px.x, -px.y)).rgb;

            float lumaNW = perceptualLuma(rgbNW);
            float lumaNE = perceptualLuma(rgbNE);
            float lumaSW = perceptualLuma(rgbSW);
            float lumaSE = perceptualLuma(rgbSE);

            float lumaNS = lumaN + lumaS;
            float lumaWE = lumaW + lumaE;
            float lumaNWSW = lumaNW + lumaSW;
            float lumaNESE = lumaNE + lumaSE;
            float lumaNWNE = lumaNW + lumaNE;
            float lumaSWSE = lumaSW + lumaSE;

            float edgeHorz =
              abs(-2.0 * lumaW + lumaNWSW) +
              abs(-2.0 * lumaM + lumaNS) * 2.0 +
              abs(-2.0 * lumaE + lumaNESE);
            float edgeVert =
              abs(-2.0 * lumaN + lumaNWNE) +
              abs(-2.0 * lumaM + lumaWE) * 2.0 +
              abs(-2.0 * lumaS + lumaSWSE);
            bool isHorizontal = edgeHorz >= edgeVert;

            float luma1 = isHorizontal ? lumaS : lumaW;
            float luma2 = isHorizontal ? lumaN : lumaE;
            float grad1 = abs(luma1 - lumaM);
            float grad2 = abs(luma2 - lumaM);
            bool is1Steepest = grad1 >= grad2;
            float gradScaled = 0.25 * max(grad1, grad2);

            float stepLen = isHorizontal ? px.y : px.x;
            float lumaLocalAvg = 0.5 * ((is1Steepest ? luma1 : luma2) + lumaM);
            if (is1Steepest) {
              stepLen = -stepLen;
            }

            vec2 curUv = vUv;
            if (isHorizontal) {
              curUv.y += stepLen * 0.5;
            } else {
              curUv.x += stepLen * 0.5;
            }

            vec2 edgeStep = isHorizontal ? vec2(px.x, 0.0) : vec2(0.0, px.y);
            vec2 uv1 = curUv - edgeStep;
            vec2 uv2 = curUv + edgeStep;
            float end1 = perceptualLuma(texture2D(tComposite, uv1).rgb) - lumaLocalAvg;
            float end2 = perceptualLuma(texture2D(tComposite, uv2).rgb) - lumaLocalAvg;
            bool reached1 = abs(end1) >= gradScaled;
            bool reached2 = abs(end2) >= gradScaled;

            // Walk along edge tangent to smooth long diagonal rooflines, curbs, branches, and railings
            if (!reached1) uv1 -= edgeStep * 1.0;
            if (!reached2) uv2 += edgeStep * 1.0;

            if (!reached1) {
              end1 = perceptualLuma(texture2D(tComposite, uv1).rgb) - lumaLocalAvg;
              reached1 = abs(end1) >= gradScaled;
              if (!reached1) uv1 -= edgeStep * 1.5;
            }
            if (!reached2) {
              end2 = perceptualLuma(texture2D(tComposite, uv2).rgb) - lumaLocalAvg;
              reached2 = abs(end2) >= gradScaled;
              if (!reached2) uv2 += edgeStep * 1.5;
            }

            if (!reached1) {
              end1 = perceptualLuma(texture2D(tComposite, uv1).rgb) - lumaLocalAvg;
              reached1 = abs(end1) >= gradScaled;
              if (!reached1) uv1 -= edgeStep * 2.0;
            }
            if (!reached2) {
              end2 = perceptualLuma(texture2D(tComposite, uv2).rgb) - lumaLocalAvg;
              reached2 = abs(end2) >= gradScaled;
              if (!reached2) uv2 += edgeStep * 2.0;
            }

            if (!reached1) {
              end1 = perceptualLuma(texture2D(tComposite, uv1).rgb) - lumaLocalAvg;
              reached1 = abs(end1) >= gradScaled;
              if (!reached1) uv1 -= edgeStep * 3.0;
            }
            if (!reached2) {
              end2 = perceptualLuma(texture2D(tComposite, uv2).rgb) - lumaLocalAvg;
              reached2 = abs(end2) >= gradScaled;
              if (!reached2) uv2 += edgeStep * 3.0;
            }

            if (!reached1) {
              end1 = perceptualLuma(texture2D(tComposite, uv1).rgb) - lumaLocalAvg;
              reached1 = abs(end1) >= gradScaled;
              if (!reached1) uv1 -= edgeStep * 5.0;
            }
            if (!reached2) {
              end2 = perceptualLuma(texture2D(tComposite, uv2).rgb) - lumaLocalAvg;
              reached2 = abs(end2) >= gradScaled;
              if (!reached2) uv2 += edgeStep * 5.0;
            }

            float dist1 = isHorizontal ? (vUv.x - uv1.x) : (vUv.y - uv1.y);
            float dist2 = isHorizontal ? (uv2.x - vUv.x) : (uv2.y - vUv.y);
            float distMin = min(dist1, dist2);
            float spanLen = max(dist1 + dist2, 0.0001);
            float edgeOffset = -distMin / spanLen + 0.5;

            bool isLumaMSmaller = lumaM < lumaLocalAvg;
            bool correctVar = ((dist1 < dist2 ? end1 : end2) < 0.0) != isLumaMSmaller;
            float finalOffset = correctVar ? edgeOffset : 0.0;

            // Restrained sub-pixel Moire/shimmer filter (0.42 quality preserves crisp pixel-art texel contrast)
            float lumaAvg = (1.0 / 12.0) * (2.0 * (lumaNS + lumaWE) + lumaNWSW + lumaNESE);
            float subPix1 = clamp(abs(lumaAvg - lumaM) / max(lumaRange, 0.0001), 0.0, 1.0);
            float subPix2 = (-2.0 * subPix1 + 3.0) * subPix1 * subPix1;
            float subPixOffset = subPix2 * subPix2 * 0.42;

            float totalOffset = max(finalOffset, subPixOffset);
            vec2 finalUv = vUv;
            if (isHorizontal) {
              finalUv.y += totalOffset * stepLen;
            } else {
              finalUv.x += totalOffset * stepLen;
            }

            vec3 aaColor = texture2D(tComposite, finalUv).rgb;
            gl_FragColor = vec4(max(aaColor, vec3(0.0)), 1.0);
            #include <colorspace_fragment>
          }
        `,
      });

      this._postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      this._postScene = new THREE.Scene();
      this._postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this._finalCompositeMat);
      this._postQuad.frustumCulled = false;
      this._postScene.add(this._postQuad);
      this._postEnabled = true;
    } catch {
      this._postEnabled = false;
    }
  }

  _resizePostProcessing(boxW, boxH) {
    if (!this._postEnabled || !this._renderer) return;
    const dpr = this._renderer.getPixelRatio();
    const rtW = Math.max(2, Math.round(boxW * dpr));
    const rtH = Math.max(2, Math.round(boxH * dpr));
    const bloomW = Math.max(2, Math.round(rtW * 0.5));
    const bloomH = Math.max(2, Math.round(rtH * 0.5));

    this._sceneRT.setSize(rtW, rtH);
    this._dofHorizontalRT.setSize(rtW, rtH);
    this._compositeRT.setSize(rtW, rtH);
    this._bloomRT1.setSize(bloomW, bloomH);
    this._bloomRT2.setSize(bloomW, bloomH);

    this._bloomExtractHMat.uniforms.uTexelSize.value.set(1 / bloomW, 1 / bloomH);
    this._bloomBlurVMat.uniforms.uTexelSize.value.set(1 / bloomW, 1 / bloomH);
    this._dofBlurHMat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
    this._finalCompositeMat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
    this._aaPassMat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
  }

  _disposePostProcessing() {
    this._postEnabled = false;
    if (this._sceneRT) {
      if (this._sceneRT.depthTexture) this._sceneRT.depthTexture.dispose();
      this._sceneRT.dispose();
      this._sceneRT = null;
    }
    if (this._dofHorizontalRT) {
      this._dofHorizontalRT.dispose();
      this._dofHorizontalRT = null;
    }
    if (this._compositeRT) {
      this._compositeRT.dispose();
      this._compositeRT = null;
    }
    if (this._bloomRT1) {
      this._bloomRT1.dispose();
      this._bloomRT1 = null;
    }
    if (this._bloomRT2) {
      this._bloomRT2.dispose();
      this._bloomRT2 = null;
    }
    if (this._postQuad) {
      this._postQuad.geometry.dispose();
      this._postQuad = null;
    }
    if (this._bloomExtractHMat) {
      this._bloomExtractHMat.dispose();
      this._bloomExtractHMat = null;
    }
    if (this._bloomBlurVMat) {
      this._bloomBlurVMat.dispose();
      this._bloomBlurVMat = null;
    }
    if (this._dofBlurHMat) {
      this._dofBlurHMat.dispose();
      this._dofBlurHMat = null;
    }
    if (this._finalCompositeMat) {
      this._finalCompositeMat.dispose();
      this._finalCompositeMat = null;
    }
    if (this._aaPassMat) {
      this._aaPassMat.dispose();
      this._aaPassMat = null;
    }
    this._postScene = null;
    this._postCamera = null;
  }

  _renderScene() {
    if (!this._renderer || !this._scene || !this._camera) return;
    const gs = this._graphicsSettings;
    const needBloom = this._activeEffBloom > 0.004;
    const needDof = Boolean(gs.depthOfField) && this._activeEffDofRadius > 0.01;
    const needAA = Boolean(gs.antiAliasing);

    if (
      !this._postEnabled ||
      !this._sceneRT ||
      !this._compositeRT ||
      (!needBloom && !needDof && !needAA)
    ) {
      this._renderer.setRenderTarget(null);
      this._renderer.render(this._scene, this._camera);
      return;
    }

    // 1. Render 3D diorama + sprites into linear HDR sceneRT + hardware depth texture
    this._renderer.setRenderTarget(this._sceneRT);
    this._renderer.clear();
    this._renderer.render(this._scene, this._camera);

    // 2. Half-res separable Gaussian bloom (skipped when Lighting Effects = OFF or bloomIntensity = 0)
    if (needBloom) {
      this._postQuad.material = this._bloomExtractHMat;
      this._renderer.setRenderTarget(this._bloomRT1);
      this._renderer.render(this._postScene, this._postCamera);

      this._postQuad.material = this._bloomBlurVMat;
      this._renderer.setRenderTarget(this._bloomRT2);
      this._renderer.render(this._postScene, this._postCamera);
    }

    // 3. Depth-aware separable Gaussian blur (skipped when Depth of Field = OFF)
    if (needDof) {
      this._postQuad.material = this._dofBlurHMat;
      this._renderer.setRenderTarget(this._dofHorizontalRT);
      this._renderer.render(this._postScene, this._postCamera);
      this._finalCompositeMat.uniforms.tDofH.value = this._dofHorizontalRT.texture;
    } else {
      this._finalCompositeMat.uniforms.tDofH.value = this._sceneRT.texture;
    }

    // 4. Composite linear HDR frame
    this._postQuad.material = this._finalCompositeMat;
    this._renderer.setRenderTarget(this._compositeRT);
    this._renderer.render(this._postScene, this._postCamera);

    // 5. HD-2D Directional Edge & Anti-Moire Pass (or fast sRGB pass-through when AA = OFF) -> Screen
    this._aaPassMat.uniforms.uEnableAA.value = needAA ? 1.0 : 0.0;
    this._postQuad.material = this._aaPassMat;
    this._renderer.setRenderTarget(null);
    this._renderer.render(this._postScene, this._postCamera);
  }

  _loadTiledSurfaceTexture(url, repeatX, repeatY) {
    const maxAniso = this._renderer
      ? Math.min(8, this._renderer.capabilities.getMaxAnisotropy() || 4)
      : 4;
    const tex = this._textureLoader.load(
      url,
      (loaded) => {
        loaded.wrapS = THREE.RepeatWrapping;
        loaded.wrapT = THREE.RepeatWrapping;
        loaded.repeat.set(repeatX, repeatY);
        loaded.magFilter = THREE.NearestFilter;
        loaded.minFilter = THREE.LinearMipmapLinearFilter;
        loaded.generateMipmaps = true;
        loaded.anisotropy = maxAniso;
        loaded.colorSpace = THREE.SRGBColorSpace;
        loaded.needsUpdate = true;
      },
      undefined,
      () => { }
    );
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = maxAniso;
    tex.colorSpace = THREE.SRGBColorSpace;
    this._streetTextures.push(tex);
    return tex;
  }

  _initCobblestoneStreetModel() {
    this._streetGroup = new THREE.Group();
    this._streetGroup.visible = this._groundModel === 'COBBLESTONE_STREET';

    const cobbleRoadTex = this._loadTiledSurfaceTexture(
      './assets/textures/street_cobble_001.png',
      20,
      2.8
    );
    const cobbleFarTex = this._loadTiledSurfaceTexture(
      './assets/textures/street_cobble_001.png',
      24,
      4.5
    );
    const sidewalkSlabTex = this._loadTiledSurfaceTexture(
      './assets/textures/street_curb_001.png',
      23,
      2.8
    );
    const curbRiserTex = this._loadTiledSurfaceTexture(
      './assets/textures/street_curb_001.png',
      31,
      0.45
    );

    const makeStreetMat = (map, tintMult = 1.0) => {
      const m = new THREE.MeshStandardMaterial({
        color: new THREE.Color('#d4ccb8'),
        map,
        roughness: 0.78,
        metalness: 0.1,
      });
      m.userData.tintMult = tintMult;
      this._applyGroundAtmosphereShader(m);
      this._streetMaterials.push(m);
      return m;
    };

    // Foreground / Carriage Cobblestone Roadbed (y = 0.0, z = +7.5 to -1.55)
    const roadMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(68, 9.05),
      makeStreetMat(cobbleRoadTex, 0.94)
    );
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.position.set(0, 0.0, 2.975);
    roadMesh.renderOrder = -5;
    roadMesh.receiveShadow = true;
    this._streetGroup.add(roadMesh);

    // Recessed Gutter Contact Shadow Seam at base of sidewalk curb
    const gutterMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#0e0f12'),
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this._streetMaterials.push(gutterMat);
    const gutterMesh = new THREE.Mesh(new THREE.PlaneGeometry(68, 0.36), gutterMat);
    gutterMesh.rotation.x = -Math.PI / 2;
    gutterMesh.position.set(0, 0.005, -1.36);
    gutterMesh.renderOrder = -4;
    this._streetGroup.add(gutterMesh);

    // Raised Stone Sidewalk Curb Step / Coping Lip (height = 0.20 at z = -1.55)
    const curbMesh = new THREE.Mesh(
      new THREE.BoxGeometry(68, 0.2, 0.34),
      makeStreetMat(curbRiserTex, 1.06)
    );
    curbMesh.position.set(0, 0.1, -1.55);
    curbMesh.renderOrder = -4;
    curbMesh.receiveShadow = true;
    this._streetGroup.add(curbMesh);

    // Elevated Colonial Flagstone Sidewalk Terrace (y = 0.20, z = -1.72 to -9.52)
    const sidewalkMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(68, 7.8),
      makeStreetMat(sidewalkSlabTex, 1.0)
    );
    sidewalkMesh.rotation.x = -Math.PI / 2;
    sidewalkMesh.position.set(0, 0.2, -5.62);
    sidewalkMesh.renderOrder = -5;
    sidewalkMesh.receiveShadow = true;
    this._streetGroup.add(sidewalkMesh);

    // Distant Plaza Ground Apron fading into horizon fog (y = 0.0, z = -9.5 to -24.0)
    const farRoadMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(74, 14.5),
      makeStreetMat(cobbleFarTex, 0.86)
    );
    farRoadMesh.rotation.x = -Math.PI / 2;
    farRoadMesh.position.set(0, 0.0, -16.75);
    farRoadMesh.renderOrder = -6;
    farRoadMesh.receiveShadow = true;
    this._streetGroup.add(farRoadMesh);

    this._scene.add(this._streetGroup);
  }

  _initWaterfrontBridgeModel() {
    this._bridgeGroup = new THREE.Group();
    this._bridgeGroup.visible = this._groundModel === 'WATERFRONT_BRIDGE';

    const cobbleRoadTex = this._loadTiledSurfaceTexture(
      './assets/textures/street_cobble_001.png',
      20,
      2.8
    );
    const walkwaySlabTex = this._loadTiledSurfaceTexture(
      './assets/textures/street_curb_001.png',
      23,
      0.95
    );
    const curbRiserTex = this._loadTiledSurfaceTexture(
      './assets/textures/street_curb_001.png',
      31,
      0.45
    );
    const parapetTex = this._loadTiledSurfaceTexture(
      './assets/textures/street_curb_001.png',
      28,
      0.4
    );

    const makeBridgeMat = (map, tintMult = 1.0) => {
      const m = new THREE.MeshStandardMaterial({
        color: new THREE.Color('#d4ccb8'),
        map,
        roughness: 0.78,
        metalness: 0.1,
      });
      m.userData.tintMult = tintMult;
      this._applyGroundAtmosphereShader(m);
      this._streetMaterials.push(m);
      return m;
    };

    // 1. Foreground Cobblestone Bridge Roadway (y = 0.0, z = +7.5 to -1.55)
    const roadMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(68, 9.05),
      makeBridgeMat(cobbleRoadTex, 0.92)
    );
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.position.set(0, 0.0, 2.975);
    roadMesh.renderOrder = -5;
    roadMesh.receiveShadow = true;
    this._bridgeGroup.add(roadMesh);

    // 2. Recessed Gutter Contact Shadow Seam at base of bridge walkway curb
    const gutterMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#0e0f12'),
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this._streetMaterials.push(gutterMat);
    const gutterMesh = new THREE.Mesh(new THREE.PlaneGeometry(68, 0.36), gutterMat);
    gutterMesh.rotation.x = -Math.PI / 2;
    gutterMesh.position.set(0, 0.005, -1.36);
    gutterMesh.renderOrder = -4;
    this._bridgeGroup.add(gutterMesh);

    // 3. Raised Stone Bridge Curb Step (height = 0.20 at z = -1.55)
    const curbMesh = new THREE.Mesh(
      new THREE.BoxGeometry(68, 0.2, 0.34),
      makeBridgeMat(curbRiserTex, 1.06)
    );
    curbMesh.position.set(0, 0.1, -1.55);
    curbMesh.renderOrder = -4;
    curbMesh.receiveShadow = true;
    this._bridgeGroup.add(curbMesh);

    // 4. Bridge Promenade Stone Walkway Deck (y = 0.20, z = -1.72 to -4.07)
    const walkwayMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(68, 2.35),
      makeBridgeMat(walkwaySlabTex, 1.0)
    );
    walkwayMesh.rotation.x = -Math.PI / 2;
    walkwayMesh.position.set(0, 0.2, -2.895);
    walkwayMesh.renderOrder = -5;
    walkwayMesh.receiveShadow = true;
    this._bridgeGroup.add(walkwayMesh);

    // 5. Bridge Back Edge Stone Parapet Plinth + Vertical Drop Wall down into water
    const plinthMesh = new THREE.Mesh(
      new THREE.BoxGeometry(68, 0.28, 0.26),
      makeBridgeMat(parapetTex, 0.94)
    );
    plinthMesh.position.set(0, 0.34, -4.02);
    plinthMesh.renderOrder = -4;
    plinthMesh.receiveShadow = true;
    this._bridgeGroup.add(plinthMesh);

    const dropWallMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#15171c'),
      roughness: 0.9,
      metalness: 0.08,
    });
    dropWallMat.userData.tintMult = 0.72;
    this._applyGroundAtmosphereShader(dropWallMat);
    this._streetMaterials.push(dropWallMat);
    const dropWallMesh = new THREE.Mesh(
      new THREE.BoxGeometry(68, 0.85, 0.24),
      dropWallMat
    );
    dropWallMesh.position.set(0, -0.225, -4.03);
    dropWallMesh.renderOrder = -5;
    dropWallMesh.receiveShadow = true;
    this._bridgeGroup.add(dropWallMesh);

    // 6. Weathered Iron Waterfront Railing along the bridge back edge (z = -4.02)
    const ironMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1e2128'),
      roughness: 0.62,
      metalness: 0.38,
    });
    ironMat.userData.tintMult = 0.78;
    this._applyGroundAtmosphereShader(ironMat);
    this._streetMaterials.push(ironMat);

    const topRail = new THREE.Mesh(new THREE.BoxGeometry(68, 0.065, 0.08), ironMat);
    topRail.position.set(0, 1.18, -4.02);
    topRail.renderOrder = -3;
    this._bridgeGroup.add(topRail);

    const midRail = new THREE.Mesh(new THREE.BoxGeometry(68, 0.04, 0.055), ironMat);
    midRail.position.set(0, 0.98, -4.02);
    midRail.renderOrder = -3;
    this._bridgeGroup.add(midRail);

    const balusterGeo = new THREE.BoxGeometry(0.035, 0.72, 0.035);
    const balusterPositions = [];
    for (let x = -26.0; x <= 26.0 + 0.001; x += 0.42) {
      balusterPositions.push(x);
    }
    const balusterInstanced = new THREE.InstancedMesh(
      balusterGeo,
      ironMat,
      balusterPositions.length
    );
    const balusterDummy = new THREE.Object3D();
    balusterPositions.forEach((x, idx) => {
      balusterDummy.position.set(x, 0.82, -4.02);
      balusterDummy.updateMatrix();
      balusterInstanced.setMatrixAt(idx, balusterDummy.matrix);
    });
    balusterInstanced.instanceMatrix.needsUpdate = true;
    balusterInstanced.renderOrder = -3;
    this._bridgeGroup.add(balusterInstanced);

    const pierGeo = new THREE.BoxGeometry(0.28, 1.04, 0.3);
    const pierMat = makeBridgeMat(parapetTex, 0.9);
    for (let x = -24.0; x <= 24.0 + 0.001; x += 6.0) {
      const pierMesh = new THREE.Mesh(pierGeo, pierMat);
      pierMesh.position.set(x, 0.72, -4.02);
      pierMesh.renderOrder = -3;
      pierMesh.receiveShadow = true;
      this._bridgeGroup.add(pierMesh);
    }

    // 7. Animated 3D Background Water Plane behind the bridge stretching to horizon fog
    this._waterMaterial = new THREE.ShaderMaterial({
      fog: false,
      uniforms: {
        uTime: { value: 0.0 },
        uWind: { value: 0.25 },
        uWaterDeep: { value: new THREE.Color('#15171c') },
        uSkyHorizon: { value: new THREE.Color('#bf5334') },
        uSkyMid: { value: new THREE.Color('#563e66') },
        uHorizonGlow: { value: new THREE.Color('#f5aa42') },
        uFogColor: { value: new THREE.Color('#282d36') },
        uFogDensity: { value: 0.025 },
      },
      vertexShader: `
        varying vec2 vUv;
        varying float vCamDist;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vCamDist = length(mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uWind;
        uniform vec3 uWaterDeep;
        uniform vec3 uSkyHorizon;
        uniform vec3 uSkyMid;
        uniform vec3 uHorizonGlow;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying vec2 vUv;
        varying float vCamDist;

        void main() {
          vec2 pUv = vec2(
            floor(vUv.x * 260.0) / 260.0,
            floor(vUv.y * 110.0) / 110.0
          );
          float depthT = clamp(pUv.y, 0.0, 1.0);
          float speed = 0.65 + uWind * 1.65;
          float waveA = sin(pUv.y * 130.0 - uTime * speed + sin(pUv.x * 42.0 + uTime * 0.45) * 1.4);
          float waveB = cos(pUv.x * 95.0 + pUv.y * 55.0 + uTime * (0.4 + uWind * 1.1));
          float ripple = smoothstep(0.18, 0.85, waveA * 0.5 + waveB * 0.25 + 0.35);

          vec3 skyRef = mix(uSkyMid, uSkyHorizon, smoothstep(0.12, 0.92, depthT));
          vec3 waterCol = mix(uWaterDeep, skyRef, 0.34 + depthT * 0.32);

          float centerGlow = exp(-pow((pUv.x - 0.5) * 3.1, 2.0));
          float shimmerMask = ripple * centerGlow * (0.28 + depthT * 0.52);
          waterCol = mix(waterCol, uHorizonGlow, clamp(shimmerMask * 0.46, 0.0, 0.58));
          waterCol *= 0.88 + ripple * 0.16;

          float fogFactor = 1.0 - exp(-pow(vCamDist * uFogDensity, 2.0));
          vec3 finalCol = mix(waterCol, uFogColor, clamp(fogFactor, 0.0, 0.96));
          gl_FragColor = vec4(finalCol, 1.0);
          #include <colorspace_fragment>
        }
      `,
    });

    const waterMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(76, 20.5),
      this._waterMaterial
    );
    waterMesh.rotation.x = -Math.PI / 2;
    waterMesh.position.set(0, -0.45, -14.2);
    waterMesh.renderOrder = -6;
    this._bridgeGroup.add(waterMesh);

    this._scene.add(this._bridgeGroup);
  }

  _syncGroundVisibility() {
    if (this._groundMesh) this._groundMesh.visible = this._groundModel === 'FLAT_GROUND';
    if (this._streetGroup) this._streetGroup.visible = this._groundModel === 'COBBLESTONE_STREET';
    if (this._bridgeGroup) this._bridgeGroup.visible = this._groundModel === 'WATERFRONT_BRIDGE';
    if (this._grassyGroup) this._grassyGroup.visible = this._groundModel === 'GRASSY_TRAIL';
    if (this._rainforestGroup) {
      this._rainforestGroup.visible = this._groundModel === 'RAINFOREST_FLOOR';
    }
    if (this._mountainGroup) this._mountainGroup.visible = this._groundModel === 'MOUNTAIN_RIDGE';
  }

  _makeGroundMat(map, tintMult = 1.0, extra = {}) {
    if (map) this._streetTextures.push(map);
    const m = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#d4ccb8'),
      map,
      roughness: 0.88,
      metalness: 0.04,
      ...extra,
    });
    m.userData.tintMult = tintMult;
    this._applyGroundAtmosphereShader(m);
    this._streetMaterials.push(m);
    return m;
  }

  _addInstancedTufts(group, { count, zMin, zMax, baseY, xSpan, lush, seed, minScale = 0.28, maxScale = 0.52 }) {
    const tex = createFoliageTuftTexture(lush);
    this._streetTextures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#cfd8c0'),
      map: tex,
      alphaTest: 0.45,
      transparent: false,
      side: THREE.DoubleSide,
      roughness: 0.9,
      metalness: 0.02,
    });
    mat.userData.tintMult = 0.96;
    this._applyGroundAtmosphereShader(mat);
    this._streetMaterials.push(mat);

    const geo = new THREE.PlaneGeometry(0.55, 0.36);
    geo.translate(0, 0.18, 0);
    const inst = new THREE.InstancedMesh(geo, mat, count);
    const dummy = new THREE.Object3D();
    const rand = makeSeededRand(seed);

    for (let i = 0; i < count; i++) {
      const tx = (rand() - 0.5) * xSpan;
      const tz = zMin + rand() * (zMax - zMin);
      const sx = minScale + rand() * (maxScale - minScale);
      const sy = sx * (0.85 + rand() * 0.45);
      dummy.position.set(tx, baseY, tz);
      dummy.rotation.set(-0.12, (rand() - 0.5) * 0.22, 0);
      dummy.scale.set(sx, sy, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.renderOrder = -3;
    inst.receiveShadow = true;
    group.add(inst);
  }

  _initGrassyTrailModel() {
    this._grassyGroup = new THREE.Group();
    this._grassyGroup.visible = this._groundModel === 'GRASSY_TRAIL';

    const trailTex = createGrassyGroundTexture(18, 5);
    const meadowTex = createGrassyGroundTexture(22, 9);

    // Foreground damp earthy trail with sparse grass patches (y = 0.0, z = +7.5 to -1.8)
    const trailMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(68, 9.3),
      this._makeGroundMat(trailTex, 0.92)
    );
    trailMesh.rotation.x = -Math.PI / 2;
    trailMesh.position.set(0, 0.0, 2.85);
    trailMesh.renderOrder = -5;
    trailMesh.receiveShadow = true;
    this._grassyGroup.add(trailMesh);

    // Subtle mossy grass bank rising behind the path (y = 0.08, z = -1.8 to -24.0)
    const slopeStep = new THREE.Mesh(
      new THREE.BoxGeometry(68, 0.08, 0.45),
      this._makeGroundMat(createGrassyGroundTexture(20, 1), 0.84)
    );
    slopeStep.position.set(0, 0.04, -1.8);
    slopeStep.renderOrder = -4;
    slopeStep.receiveShadow = true;
    this._grassyGroup.add(slopeStep);

    const meadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(74, 22.2),
      this._makeGroundMat(meadowTex, 1.0)
    );
    meadowMesh.rotation.x = -Math.PI / 2;
    meadowMesh.position.set(0, 0.08, -12.9);
    meadowMesh.renderOrder = -5;
    meadowMesh.receiveShadow = true;
    this._grassyGroup.add(meadowMesh);

    // Scatter grassy verge tufts along the trail edge & midground field
    this._addInstancedTufts(this._grassyGroup, {
      count: 110,
      zMin: -6.2,
      zMax: -1.55,
      baseY: 0.08,
      xSpan: 28,
      lush: false,
      seed: 3187,
      minScale: 0.65,
      maxScale: 1.15,
    });

    this._scene.add(this._grassyGroup);
  }

  _initRainforestFloorModel() {
    this._rainforestGroup = new THREE.Group();
    this._rainforestGroup.visible = this._groundModel === 'RAINFOREST_FLOOR';

    const forestTexFront = createRainforestFloorTexture(20, 6);
    const forestTexMid = createRainforestFloorTexture(24, 10);

    // Lush mossy foreground bed (y = 0.0, z = +7.5 to -2.2)
    const floorFront = new THREE.Mesh(
      new THREE.PlaneGeometry(68, 9.7),
      this._makeGroundMat(forestTexFront, 0.94)
    );
    floorFront.rotation.x = -Math.PI / 2;
    floorFront.position.set(0, 0.0, 2.65);
    floorFront.renderOrder = -5;
    floorFront.receiveShadow = true;
    this._rainforestGroup.add(floorFront);

    // Elevated dense undergrowth terrace (y = 0.12, z = -2.2 to -24.0)
    const floorBack = new THREE.Mesh(
      new THREE.PlaneGeometry(74, 21.8),
      this._makeGroundMat(forestTexMid, 1.02)
    );
    floorBack.rotation.x = -Math.PI / 2;
    floorBack.position.set(0, 0.12, -13.1);
    floorBack.renderOrder = -5;
    floorBack.receiveShadow = true;
    this._rainforestGroup.add(floorBack);

    // Soft mossy root/bank riser
    const mossBank = new THREE.Mesh(
      new THREE.BoxGeometry(68, 0.12, 0.5),
      this._makeGroundMat(createRainforestFloorTexture(22, 1), 0.85)
    );
    mossBank.position.set(0, 0.06, -2.2);
    mossBank.renderOrder = -4;
    mossBank.receiveShadow = true;
    this._rainforestGroup.add(mossBank);

    // Even grassier multi-row dense fern/grass tufts across foreground verge and deep forest floor
    this._addInstancedTufts(this._rainforestGroup, {
      count: 140,
      zMin: 0.4,
      zMax: 3.4,
      baseY: 0.0,
      xSpan: 24,
      lush: true,
      seed: 6421,
      minScale: 0.75,
      maxScale: 1.35,
    });
    this._addInstancedTufts(this._rainforestGroup, {
      count: 220,
      zMin: -9.5,
      zMax: -2.0,
      baseY: 0.12,
      xSpan: 32,
      lush: true,
      seed: 8831,
      minScale: 0.9,
      maxScale: 1.65,
    });

    this._scene.add(this._rainforestGroup);
  }

  _initMountainRidgeModel() {
    this._mountainGroup = new THREE.Group();
    this._mountainGroup.visible = this._groundModel === 'MOUNTAIN_RIDGE';

    const frontRockTex = createMountainRockTexture(18, 5);
    const ledgeRockTex = createMountainRockTexture(20, 4);
    const farRockTex = createMountainRockTexture(24, 8);

    // Foreground slate scree trail (y = 0.0, z = +7.5 to -1.8)
    const screeMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(68, 9.3),
      this._makeGroundMat(frontRockTex, 0.9)
    );
    screeMesh.rotation.x = -Math.PI / 2;
    screeMesh.position.set(0, 0.0, 2.85);
    screeMesh.renderOrder = -5;
    screeMesh.receiveShadow = true;
    this._mountainGroup.add(screeMesh);

    // Stepped rock cliff face riser (height = 0.22 at z = -1.8)
    const ridgeStep = new THREE.Mesh(
      new THREE.BoxGeometry(68, 0.22, 0.42),
      this._makeGroundMat(createMountainRockTexture(24, 1), 1.04)
    );
    ridgeStep.position.set(0, 0.11, -1.8);
    ridgeStep.renderOrder = -4;
    ridgeStep.receiveShadow = true;
    this._mountainGroup.add(ridgeStep);

    // Raised mountain granite/slate ledge terrace (y = 0.22, z = -1.8 to -6.2)
    const ledgeMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(68, 4.4),
      this._makeGroundMat(ledgeRockTex, 1.0)
    );
    ledgeMesh.rotation.x = -Math.PI / 2;
    ledgeMesh.position.set(0, 0.22, -4.0);
    ledgeMesh.renderOrder = -5;
    ledgeMesh.receiveShadow = true;
    this._mountainGroup.add(ledgeMesh);

    // Distant rocky highland apron fading into fog (y = -0.1, z = -6.2 to -24.0)
    const highlandApron = new THREE.Mesh(
      new THREE.PlaneGeometry(76, 17.8),
      this._makeGroundMat(farRockTex, 0.82)
    );
    highlandApron.rotation.x = -Math.PI / 2;
    highlandApron.position.set(0, -0.1, -15.1);
    highlandApron.renderOrder = -6;
    highlandApron.receiveShadow = true;
    this._mountainGroup.add(highlandApron);

    // Instanced craggy boulders & ridge stones along the mountain shelf
    const boulderMat = this._makeGroundMat(createMountainRockTexture(4, 4), 0.94, {
      roughness: 0.92,
      metalness: 0.06,
    });
    const boulderGeo = new THREE.DodecahedronGeometry(0.28, 0);
    const boulderCount = 68;
    const boulderInst = new THREE.InstancedMesh(boulderGeo, boulderMat, boulderCount);
    const dummy = new THREE.Object3D();
    const rand = makeSeededRand(9173);
    for (let i = 0; i < boulderCount; i++) {
      const rx = (rand() - 0.5) * 32;
      const rz = i % 3 === 0 ? -1.45 - rand() * 0.45 : -5.6 - rand() * 1.4;
      const onShelf = rz < -1.8 && rz > -6.2;
      const ry = (onShelf ? 0.22 : 0.0) + 0.08 * rand();
      const s = 0.55 + rand() * 1.15;
      dummy.position.set(rx, ry, rz);
      dummy.rotation.set(rand() * 0.6, rand() * Math.PI, rand() * 0.6);
      dummy.scale.set(s * (1.1 + rand() * 0.4), s * 0.65, s);
      dummy.updateMatrix();
      boulderInst.setMatrixAt(i, dummy.matrix);
    }
    boulderInst.instanceMatrix.needsUpdate = true;
    boulderInst.renderOrder = -4;
    boulderInst.receiveShadow = true;
    this._mountainGroup.add(boulderInst);

    this._scene.add(this._mountainGroup);
  }

  _initPrecipitation() {
    const count = 420;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 24;
      positions[i * 3 + 1] = Math.random() * 9.5;
      positions[i * 3 + 2] = 3.8 - Math.random() * 16.5;
      velocities[i] = 0.75 + Math.random() * 0.55;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const mat = new THREE.PointsMaterial({
      color: new THREE.Color('#9aa3ad'),
      size: 0.065,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });

    this._precipPoints = new THREE.Points(geo, mat);
    this._precipPoints.renderOrder = 12;
    this._precipVelocities = velocities;
    this._scene.add(this._precipPoints);
  }

  // ---------------------------------------------------------------------------
  // 2.5D Layer Reconstruction (from world_environment_layers)
  // ---------------------------------------------------------------------------
  _clearLayerNodes() {
    for (const node of this._activeLayerNodes) {
      if (node.mesh) {
        node.mesh.geometry.dispose();
        node.mesh.material.dispose();
        if (node.mesh.customDepthMaterial) {
          node.mesh.customDepthMaterial.dispose();
        }
      }
      if (node.emissiveMesh) {
        node.emissiveMesh.geometry.dispose();
        node.emissiveMesh.material.dispose();
      }
      if (Array.isArray(node.haloSprites)) {
        for (const h of node.haloSprites) h.material.dispose();
      } else if (node.haloSprite) {
        node.haloSprite.material.dispose();
      }
      if (Array.isArray(node.lightCones)) {
        for (const c of node.lightCones) {
          c.geometry.dispose();
          c.material.dispose();
        }
      }
      if (Array.isArray(node.lightPools)) {
        for (const p of node.lightPools) {
          p.geometry.dispose();
          p.material.dispose();
        }
      }
      if (node.contactShadowMesh) {
        node.contactShadowMesh.geometry.dispose();
        node.contactShadowMesh.material.dispose();
      }
      if (node.reflectionMesh) {
        node.reflectionMesh.geometry.dispose();
        node.reflectionMesh.material.dispose();
      }
      if (Array.isArray(node.ownedTextures)) {
        for (const t of node.ownedTextures) t.dispose();
      }
    }
    this._activeLayerNodes = [];
    if (this._layerGroup) this._layerGroup.clear();
    if (this._reflectionGroup) this._reflectionGroup.clear();
    if (this._contactShadowGroup) this._contactShadowGroup.clear();
    if (this._lightPoolGroup) this._lightPoolGroup.clear();
  }

  _loadPixelTexture(url, onReady) {
    let entry = this._textureCache.get(url);
    if (!entry) {
      const maxAniso = this._renderer
        ? Math.min(4, this._renderer.capabilities.getMaxAnisotropy() || 2)
        : 2;
      const tex = this._textureLoader.load(
        url,
        (loaded) => {
          loaded.wrapS = THREE.ClampToEdgeWrapping;
          loaded.wrapT = THREE.ClampToEdgeWrapping;
          loaded.magFilter = THREE.LinearFilter;
          loaded.minFilter = THREE.LinearMipmapLinearFilter;
          loaded.generateMipmaps = true;
          loaded.anisotropy = maxAniso;
          loaded.colorSpace = THREE.SRGBColorSpace;
          loaded.needsUpdate = true;
          entry.aspect =
            loaded.image && loaded.image.height > 0
              ? loaded.image.width / loaded.image.height
              : 1;
          for (const cb of entry.waiters) cb(entry.aspect, loaded);
          entry.waiters.length = 0;
        },
        undefined,
        () => {
          // Missing asset path: leave transparent rather than throwing
        }
      );
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = maxAniso;
      tex.colorSpace = THREE.SRGBColorSpace;
      entry = { tex, aspect: null, waiters: [] };
      this._textureCache.set(url, entry);
    }

    if (entry.aspect !== null) {
      onReady(entry.aspect, entry.tex);
    } else {
      entry.waiters.push(onReady);
    }
    return entry.tex;
  }

  _loadSpriteOrSheetTexture(url, frameCount, ownedTextures, onFrameAspectReady) {
    const frames = Math.max(1, Math.floor(Number(frameCount || 1)));
    if (frames <= 1) {
      return this._loadPixelTexture(url, (fullAspect) => {
        onFrameAspectReady(fullAspect);
      });
    }

    // Multi-frame horizontal spritesheet: disable mipmaps so adjacent frames never bleed;
    // sub-pixel texel anti-aliasing in _applyCutoutAtmosphereShader handles crisp non-crawling pixels
    const sheetTex = new THREE.Texture();
    sheetTex.wrapS = THREE.RepeatWrapping;
    sheetTex.wrapT = THREE.ClampToEdgeWrapping;
    sheetTex.repeat.set(1 / frames, 1);
    sheetTex.offset.set(0, 0);
    sheetTex.magFilter = THREE.LinearFilter;
    sheetTex.minFilter = THREE.LinearFilter;
    sheetTex.generateMipmaps = false;
    sheetTex.colorSpace = THREE.SRGBColorSpace;
    ownedTextures.push(sheetTex);

    this._loadPixelTexture(url, (fullAspect, loadedTex) => {
      if (loadedTex && loadedTex.image) {
        sheetTex.image = loadedTex.image;
        sheetTex.needsUpdate = true;
      }
      onFrameAspectReady(fullAspect / frames);
    });

    return sheetTex;
  }

  _rebuildSpriteLayers(layers) {
    this._clearLayerNodes();
    if (!this._layerGroup || layers.length === 0) {
      return;
    }

    let stageShadowLightBudget = this._graphicsSettings.shadowQuality === 'HIGH' ? 2 : 0;

    layers.forEach((layer, idx) => {
      if (!layer || !layer.sprite_path || !String(layer.sprite_path).trim()) {
        return;
      }
      const zNorm = Math.max(
        0,
        Math.min(1, Number(layer._world_z_depth ?? layer.z_depth ?? 0.47))
      );
      const zWorld = mapZNormToWorldZ(zNorm) - idx * 0.002;
      const worldScale = Math.max(0.01, Number(layer._world_scale ?? layer.scale ?? 1.0));
      const assetDef = this._getAssetDefault(layer.sprite_path);
      const assetBaseScale = Math.max(0.05, Number(assetDef?.baseScale ?? 1.0));
      const assetDefX = Number(assetDef?.defaultX ?? 0.0);
      const assetDefY = Number(assetDef?.defaultY ?? 0.0);
      const baseHeight = 4.2 * assetBaseScale * worldScale; // 1.75x default world scale baseline * per-asset baseScale
      const xWorld = Number(layer._world_x ?? layer.x_offset ?? 0.0) + assetDefX * worldScale;
      const yBase = Number(layer._world_y ?? layer.y_offset ?? 0.0) + assetDefY * worldScale;
      const planeKey = layer.depth_plane || 'STRUCTURES';
      const planeMult = PLANE_TINT_MULTIPLIER[planeKey] ?? 1.0;
      const brightnessMult = Math.max(0, Math.min(100, Number(layer.brightness ?? 50))) / 50;
      const layerOpacity = Math.max(0, Math.min(1, Number(layer.opacity ?? 1.0)));
      const frameCount = Math.max(1, Math.floor(Number(layer.frame_count ?? 1)));

      const surfaceY = this._resolveSurfaceElevation(zWorld);
      const isGrounded = Math.abs(yBase - surfaceY) <= 0.42;
      const isDistantElevated =
        (planeKey === 'FAR_BG' || planeKey === 'HORIZON') && yBase > 0.35;
      const isFocalOrMid =
        planeKey === 'STAGE' ||
        planeKey === 'STRUCTURES' ||
        planeKey === 'MIDGROUND';
      const isNearBg = planeKey === 'NEAR_BG' || planeKey === 'MID_BACKGROUND';

      // Anchor geometry at bottom-center (y = 0..1) so sprites sit cleanly on the 3D ground plane
      const geo = new THREE.PlaneGeometry(1, 1);
      geo.translate(0, 0.5, 0);

      const useTransparent = layerOpacity < 0.995 || isDistantElevated;
      const mat = new THREE.MeshLambertMaterial({
        color: new THREE.Color('#f5f2eb').multiplyScalar(planeMult * brightnessMult),
        transparent: useTransparent,
        opacity: layerOpacity,
        alphaTest: layerOpacity < 0.08 ? 0 : 0.22,
        depthWrite: layerOpacity >= 0.45,
        side: THREE.DoubleSide,
      });
      this._applyCutoutAtmosphereShader(mat, {
        planeAerialMin: PLANE_AERIAL_FLOOR[planeKey] ?? 0.0,
        elevatedFeather: isDistantElevated ? 0.22 : 0.0,
        groundingShade: isGrounded && (isFocalOrMid || isNearBg) ? 0.16 : 0.0,
        rimStrength: isFocalOrMid ? 1.0 : isNearBg ? 0.45 : 0.0,
        allowMipMinify: frameCount <= 1 ? 1.0 : 0.0,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(xWorld, yBase, zWorld);
      mesh.scale.set(baseHeight, baseHeight, 1);
      this._layerGroup.add(mesh);

      const animFps = Math.max(0, Number(layer.anim_fps ?? 6.0));
      const flipSign = Number(layer.flip_x ?? 0) === 1 ? -1 : 1;
      const ownedTextures = [];

      const planeWeight = PLANE_PARALLAX_WEIGHT[planeKey] ?? 0.0;
      const isForegroundPlane =
        planeKey === 'FG_NEAR' ||
        planeKey === 'FG_MID' ||
        planeKey === 'FG_FAR' ||
        planeKey === 'FOREGROUND';
      const parallaxFactor = isForegroundPlane
        ? planeWeight * Math.pow(Math.max(0, 1 - zNorm), 1.35)
        : planeWeight;

      const node = {
        layer,
        planeKey,
        surfaceY,
        mesh,
        baseX: xWorld,
        baseY: yBase,
        zWorld,
        baseHeight,
        flipSign,
        parallaxWeight: parallaxFactor,
        swayFactor: Number(layer.sway_factor || 0),
        phase: idx * 1.37,
        opacity: layerOpacity,
        emissiveAttenuation: PLANE_EMISSIVE_ATTENUATION[planeKey] ?? 1.0,
        frameCount,
        animFps,
        animFrameAcc: (idx * 0.75) % frameCount,
        spriteTex: null,
        emissiveTex: null,
        spriteAspect: 1,
        ownedTextures,
        emissiveMesh: null,
        haloSprite: null,
        haloSprites: [],
        lightCones: [],
        lightPools: [],
        contactShadowMesh: null,
        contactShadowBaseOpacity: isNearBg ? 0.34 : 0.62,
        lightAnchor: { u: 0, v: 0.58, span: 0.4 },
        pointLight: null,
        baseLightIntensity: Math.max(0, Number(layer.light_intensity || 0)),
        reflectionMesh: null,
      };

      // Grounded Contact / Ambient-Occlusion Shadow under STAGE, STRUCTURES, and NEAR_BG bases
      if (isGrounded && (isFocalOrMid || isNearBg) && layerOpacity >= 0.35 && this._contactShadowGroup) {
        const csGeo = new THREE.PlaneGeometry(1, 1);
        csGeo.rotateX(-Math.PI / 2);
        const csMat = new THREE.MeshBasicMaterial({
          map: this._contactShadowTexture,
          color: new THREE.Color('#0e0f12'),
          transparent: true,
          opacity: node.contactShadowBaseOpacity * layerOpacity,
          depthWrite: false,
          fog: false,
        });
        const csMesh = new THREE.Mesh(csGeo, csMat);
        csMesh.position.set(xWorld, surfaceY + 0.006, zWorld + 0.05);
        csMesh.renderOrder = -2;
        this._contactShadowGroup.add(csMesh);
        node.contactShadowMesh = csMesh;
      }

      const applyGlowAnchors = (anchors) => {
        const list = Array.isArray(anchors) && anchors.length > 0
          ? anchors
          : [{ u: 0, v: 0.58, span: 0.4 }];
        node.lightAnchor = list[0];
        const spriteW = baseHeight * node.spriteAspect * flipSign;

        if (node.pointLight) {
          node.pointLight.position.set(
            xWorld + node.lightAnchor.u * spriteW,
            yBase + node.lightAnchor.v * baseHeight,
            zWorld + 0.42
          );
        }

        // Rebuild halo sprites, volumetric downward cones, and warm street light pools over glowing regions
        for (const oldHalo of node.haloSprites) {
          this._layerGroup.remove(oldHalo);
          oldHalo.material.dispose();
        }
        node.haloSprites = [];
        node.haloSprite = null;

        for (const oldCone of node.lightCones) {
          this._layerGroup.remove(oldCone);
          oldCone.geometry.dispose();
          oldCone.material.dispose();
        }
        node.lightCones = [];

        if (this._lightPoolGroup) {
          for (const oldPool of node.lightPools) {
            this._lightPoolGroup.remove(oldPool);
            oldPool.geometry.dispose();
            oldPool.material.dispose();
          }
        }
        node.lightPools = [];

        const lightHex = layer.light_color || '#d99b43';
        const distHaloScale =
          planeKey === 'HORIZON'
            ? 0.28
            : planeKey === 'FAR_BG'
              ? 0.42
              : isNearBg
                ? 0.68
                : 1.05;
        const planeHaloOpacity =
          planeKey === 'HORIZON' ? 0.18 : planeKey === 'FAR_BG' ? 0.32 : isNearBg ? 0.65 : 1.0;

        for (let aIdx = 0; aIdx < list.length; aIdx++) {
          const anchor = list[aIdx];
          const anchorX = xWorld + anchor.u * spriteW;
          const anchorY = yBase + anchor.v * baseHeight;

          const haloMat = new THREE.SpriteMaterial({
            map: this._glowTexture,
            color: new THREE.Color(lightHex),
            transparent: true,
            opacity: 0.0,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            fog: false,
          });
          const halo = new THREE.Sprite(haloMat);
          const haloDiameter =
            Math.max(
              baseHeight * 0.36,
              baseHeight * Math.min(1.12, Math.max(0.28, anchor.span * 2.6))
            ) * distHaloScale;
          halo.userData.anchor = anchor;
          halo.userData.planeHaloOpacity = planeHaloOpacity;
          halo.position.set(anchorX, anchorY, zWorld - 0.02);
          halo.scale.set(haloDiameter, haloDiameter, 1);
          this._layerGroup.add(halo);
          node.haloSprites.push(halo);

          // Volumetric downward lantern/window light cone placed slightly behind the lamp/post
          // so coplanar or foreground stage actors silhouette cleanly in front without cone overlap artifacts
          if ((isFocalOrMid || isNearBg) && aIdx < 2 && this._volumetricConeTexture) {
            const heightAboveGround = Math.max(0.75, anchorY - surfaceY);
            const coneH = Math.min(3.4, heightAboveGround * 1.02);
            const coneW = Math.max(0.75, haloDiameter * 1.45);
            const coneGeo = new THREE.PlaneGeometry(1, 1);
            coneGeo.translate(0, -0.5, 0);
            const coneMat = new THREE.MeshBasicMaterial({
              map: this._volumetricConeTexture,
              color: new THREE.Color(lightHex),
              transparent: true,
              opacity: 0.0,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
              fog: false,
              side: THREE.DoubleSide,
            });
            const coneMesh = new THREE.Mesh(coneGeo, coneMat);
            coneMesh.position.set(anchorX, anchorY, zWorld - 0.045);
            coneMesh.scale.set(coneW, coneH, 1);
            coneMesh.userData.anchor = anchor;
            coneMesh.userData.coneScaleOpacity = isNearBg ? 0.45 : 1.0;
            this._layerGroup.add(coneMesh);
            node.lightCones.push(coneMesh);
          }

          // Warm specular ground light pool beneath STAGE & STRUCTURES practical lights
          if (isFocalOrMid && aIdx < 2 && anchorY - surfaceY <= 4.2 && this._lightPoolGroup) {
            const heightAboveGround = Math.max(0.4, anchorY - surfaceY);
            const poolRadius = Math.min(3.4, Math.max(1.15, heightAboveGround * 0.88 + 0.6));
            const poolGeo = new THREE.PlaneGeometry(1, 1);
            poolGeo.rotateX(-Math.PI / 2);
            const poolMat = new THREE.MeshBasicMaterial({
              map: this._glowTexture,
              color: new THREE.Color(lightHex),
              transparent: true,
              opacity: 0.0,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
              fog: false,
            });
            const poolMesh = new THREE.Mesh(poolGeo, poolMat);
            poolMesh.position.set(anchorX, surfaceY + 0.008, zWorld + 0.25);
            poolMesh.scale.set(poolRadius * 1.35, poolRadius * 0.92, 1);
            poolMesh.renderOrder = -1;
            poolMesh.userData.anchor = anchor;
            this._lightPoolGroup.add(poolMesh);
            node.lightPools.push(poolMesh);
          }
        }
        node.haloSprite = node.haloSprites[0] || null;
      };

      const applyAspect = (aspect) => {
        node.spriteAspect = aspect;
        const w = baseHeight * aspect * flipSign;
        const wAbs = Math.abs(w);
        mesh.scale.set(w, baseHeight, 1);
        if (node.emissiveMesh) {
          node.emissiveMesh.scale.set(w, baseHeight, 1);
        }
        if (node.contactShadowMesh) {
          node.contactShadowMesh.scale.set(
            Math.max(0.42, wAbs * 0.94),
            Math.min(1.55, Math.max(0.36, wAbs * 0.32)),
            1
          );
        }
        if (node.reflectionMesh) {
          node.reflectionMesh.scale.set(w, -baseHeight * 0.65, 1);
        }
        if (node.pointLight) {
          node.pointLight.position.x = xWorld + node.lightAnchor.u * w;
        }
        for (const halo of node.haloSprites) {
          const a = halo.userData.anchor;
          if (a) halo.position.x = xWorld + a.u * w;
        }
        for (const cone of node.lightCones) {
          const a = cone.userData.anchor;
          if (a) cone.position.x = xWorld + a.u * w;
        }
        for (const pool of node.lightPools) {
          const a = pool.userData.anchor;
          if (a) pool.position.x = xWorld + a.u * w;
        }
      };

      const castsShadow = SHADOW_CASTER_PLANES.has(planeKey);
      mesh.castShadow = castsShadow;
      mesh.receiveShadow = planeKey !== 'HORIZON';

      const spriteTex = this._loadSpriteOrSheetTexture(
        layer.sprite_path,
        frameCount,
        ownedTextures,
        applyAspect
      );
      mat.map = spriteTex;
      node.spriteTex = spriteTex;
      if (castsShadow) {
        mesh.customDepthMaterial = new THREE.MeshDepthMaterial({
          depthPacking: THREE.RGBADepthPacking,
          map: spriteTex,
          alphaTest: 0.3,
          side: THREE.DoubleSide,
        });
      }

      const glowEnabled = Number(layer.glow_enabled ?? 1) === 1;
      const resolvedEmissivePath = glowEnabled
        ? normalizeLegacyGlowPath(layer.emissive_path)
        : null;

      // Practical 3D Point Light + Soft Radial Bloom Halo + Emissive Mask
      // Strictly require resolvedEmissivePath so non-glow sprites (e.g. banners duplicated from a lamppost)
      // never spawn phantom mid-shaft {u:0, v:0.58} glow orbs.
      if (glowEnabled && resolvedEmissivePath) {
        const lightHex = layer.light_color || '#d99b43';
        const strength = node.baseLightIntensity > 0 ? node.baseLightIntensity : 1.1;
        node.baseLightIntensity = strength;

        if (isFocalOrMid || isNearBg) {
          const ptLight = new THREE.PointLight(lightHex, 0, 9.5, 1.55);
          ptLight.position.set(xWorld, yBase + 0.85 * baseHeight, zWorld + 0.42);
          if ((planeKey === 'STAGE' || planeKey === 'MIDGROUND') && stageShadowLightBudget > 0) {
            stageShadowLightBudget -= 1;
            ptLight.castShadow = true;
            ptLight.shadow.mapSize.set(512, 512);
            ptLight.shadow.bias = -0.002;
            ptLight.shadow.radius = 2.2;
          }
          this._layerGroup.add(ptLight);
          node.pointLight = ptLight;
        }

        const emGeo = new THREE.PlaneGeometry(1, 1);
        emGeo.translate(0, 0.5, 0);
        const emTex = this._loadSpriteOrSheetTexture(
          resolvedEmissivePath,
          frameCount,
          ownedTextures,
          () => { }
        );
        node.emissiveTex = emTex;
        const emMat = new THREE.MeshBasicMaterial({
          map: emTex,
          color: new THREE.Color(layer.light_color || '#f2c97d'),
          transparent: true,
          opacity: 0.0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
          side: THREE.DoubleSide,
        });
        const emMesh = new THREE.Mesh(emGeo, emMat);
        emMesh.position.set(xWorld, yBase, zWorld + 0.004);
        emMesh.scale.set(baseHeight * node.spriteAspect * flipSign, baseHeight, 1);
        this._layerGroup.add(emMesh);
        node.emissiveMesh = emMesh;

        this._loadPixelTexture(resolvedEmissivePath, (_aspect, loadedTex) => {
          if (loadedTex && loadedTex.image) {
            applyGlowAnchors(extractGlowAnchorsFromImage(loadedTex.image, frameCount));
          }
        });
      }

      // Optional Planar Wet Ground Reflection (aligned to surface elevation)
      if (Number(layer.casts_reflection ?? 1) === 1 && zNorm < 0.78) {
        const refGeo = new THREE.PlaneGeometry(1, 1);
        refGeo.translate(0, 0.5, 0);
        const refMat = new THREE.MeshBasicMaterial({
          map: mat.map,
          color: new THREE.Color('#9aa3ad').multiplyScalar(planeMult * 0.65),
          transparent: true,
          opacity: 0.0,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const refSurfaceY = surfaceY + 0.005;
        const refMesh = new THREE.Mesh(refGeo, refMat);
        refMesh.position.set(xWorld, refSurfaceY, zWorld);
        refMesh.scale.set(baseHeight * node.spriteAspect * flipSign, -baseHeight * 0.65, 1);
        this._reflectionGroup.add(refMesh);
        node.reflectionMesh = refMesh;
      }

      this._activeLayerNodes.push(node);
    });
  }

  // ---------------------------------------------------------------------------
  // 2.5D Shelter Canopy Debug Wireframes & Ambient Scene Actors
  // ---------------------------------------------------------------------------
  _clearShelterHelpers() {
    if (!this._shelterHelperGroup) return;
    for (const child of [...this._shelterHelperGroup.children]) {
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    }
    this._shelterHelperGroup.clear();
  }

  _rebuildShelterHelpers(zones = []) {
    this._clearShelterHelpers();
    if (!this._shelterHelperGroup || !this._showShelterZones || !Array.isArray(zones)) {
      return;
    }

    for (const z of zones) {
      const w = Math.max(0.05, Number(z.worldXMax) - Number(z.worldXMin));
      const yBottom = Math.max(0.0, Number(z.worldYBase ?? 0));
      const h = Math.max(0.1, Number(z.worldYCeiling) - yBottom);
      const zFront = mapZNormToWorldZ(z.zNormFront);
      const zBack = mapZNormToWorldZ(z.zNormBack);
      const d = Math.max(0.08, Math.abs(zFront - zBack));

      const boxGeo = new THREE.BoxGeometry(w, h, d);
      const edges = new THREE.EdgesGeometry(boxGeo);
      boxGeo.dispose();

      const lineMat = new THREE.LineBasicMaterial({
        color: new THREE.Color('#8ca8a6'),
        transparent: true,
        opacity: 0.72,
        depthTest: false,
      });
      const wire = new THREE.LineSegments(edges, lineMat);
      wire.position.set(
        (Number(z.worldXMin) + Number(z.worldXMax)) * 0.5,
        yBottom + h * 0.5,
        (zFront + zBack) * 0.5
      );
      wire.renderOrder = 25;
      this._shelterHelperGroup.add(wire);

      // Subtle translucent roof plane at worldYCeiling to visualize overhang headroom
      const roofGeo = new THREE.PlaneGeometry(w, d);
      roofGeo.rotateX(-Math.PI / 2);
      const roofMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color('#d99b43'),
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const roofMesh = new THREE.Mesh(roofGeo, roofMat);
      roofMesh.position.set(
        (Number(z.worldXMin) + Number(z.worldXMax)) * 0.5,
        Number(z.worldYCeiling),
        (zFront + zBack) * 0.5
      );
      roofMesh.renderOrder = 24;
      this._shelterHelperGroup.add(roofMesh);
    }
  }

  _clearActorNodes() {
    for (const node of this._activeActorNodes) {
      if (node.mesh) {
        node.mesh.geometry.dispose();
        node.mesh.material.dispose();
        if (node.mesh.customDepthMaterial) {
          node.mesh.customDepthMaterial.dispose();
        }
      }
      if (node.emissiveMesh) {
        node.emissiveMesh.geometry.dispose();
        node.emissiveMesh.material.dispose();
      }
      if (Array.isArray(node.haloSprites)) {
        for (const h of node.haloSprites) h.material.dispose();
      }
      if (node.contactShadowMesh) {
        node.contactShadowMesh.geometry.dispose();
        node.contactShadowMesh.material.dispose();
      }
      if (node.reflectionMesh) {
        node.reflectionMesh.geometry.dispose();
        node.reflectionMesh.material.dispose();
      }
      if (Array.isArray(node.ownedTextures)) {
        for (const t of node.ownedTextures) t.dispose();
      }
    }
    this._activeActorNodes = [];
    if (this._actorGroup) this._actorGroup.clear();
    if (this._actorReflectionGroup) this._actorReflectionGroup.clear();
    if (this._actorContactShadowGroup) this._actorContactShadowGroup.clear();
    this._notifyActorStatsIfChanged();
  }

  _computeOffscreenEdgeX(zWorld, spriteHalfWidth = 0.45) {
    const camZ = this._camera ? this._camera.position.z : 7.6;
    const camDist = Math.max(0.6, camZ - zWorld);
    const halfVRad = THREE.MathUtils.degToRad(CANONICAL_PLAYER_FOV * 0.5);
    const halfH = camDist * Math.tan(halfVRad);
    const aspect = this._overscanMode
      ? CANONICAL_PLAYER_ASPECT * DEVTOOLS_OVERSCAN_FACTOR
      : Math.max(MAX_PLAYER_ASPECT, this._camera ? this._camera.aspect : CANONICAL_PLAYER_ASPECT);
    return halfH * aspect + Math.max(0.2, spriteHalfWidth) + 0.38;
  }

  _getActorLaneBounds(node) {
    if (node.useCustomBounds) {
      return { leftBound: node.customMinX, rightBound: node.customMaxX };
    }
    const halfSpriteW = 0.5 * node.baseHeight * (node.spriteAspect || 0.6);
    const edge = this._computeOffscreenEdgeX(node.zWorld, halfSpriteW);
    return { leftBound: -edge, rightBound: edge };
  }

  _rebuildActorNodes(actors = [], actorSeed = 1) {
    this._clearActorNodes();
    if (!this._actorGroup || !Array.isArray(actors) || actors.length === 0) {
      return;
    }

    let seedState = (Number(actorSeed) >>> 0) || 1;
    const nextRand = () => {
      seedState |= 0;
      seedState = (seedState + 0x6d2b79f5) | 0;
      let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    let globalInstanceIdx = 0;

    for (const actor of actors) {
      if (!actor) continue;
      const category = actor.actor_category || 'STATIONARY_STAGE';
      const isMobile = category === 'MOBILE_STAGE' || category === 'MOBILE_BG';
      const isStage = category === 'STATIONARY_STAGE' || category === 'MOBILE_STAGE';
      const planeKey = actor.depth_plane || (isStage ? 'STAGE' : 'NEAR_BG');

      // Build candidate sprite variants (1 for SINGLE, 1..M for POOL)
      let variants = [];
      if (actor.spawner_mode === 'POOL' && actor.sprite_pool) {
        try {
          const parsed =
            typeof actor.sprite_pool === 'string'
              ? JSON.parse(actor.sprite_pool)
              : actor.sprite_pool;
          if (Array.isArray(parsed)) {
            variants = parsed
              .filter((v) => v && v.sprite_path && String(v.sprite_path).trim())
              .map((v) => ({
                spritePath: String(v.sprite_path).trim(),
                emissivePath: v.emissive_path || deriveGlowSpritePath(v.sprite_path),
                frameCount: Math.max(1, Math.floor(Number(v.frame_count ?? actor.frame_count ?? 1))),
                animFps: Math.max(0, Number(v.anim_fps ?? actor.anim_fps ?? 6.0)),
                scaleMult: Math.max(0.2, Number(v.scale_mult ?? 1.0)),
                weight: Math.max(0.05, Number(v.weight ?? 1.0)),
              }));
          }
        } catch {
          variants = [];
        }
      } else if (actor.sprite_path && String(actor.sprite_path).trim()) {
        variants = [
          {
            spritePath: String(actor.sprite_path).trim(),
            emissivePath: actor.emissive_path || null,
            frameCount: Math.max(1, Math.floor(Number(actor.frame_count ?? 1))),
            animFps: Math.max(0, Number(actor.anim_fps ?? 6.0)),
            scaleMult: 1.0,
            weight: 1.0,
          },
        ];
      }

      if (variants.length === 0) continue;

      const totalWeight = variants.reduce((s, v) => s + v.weight, 0);
      const pickVariant = () => {
        if (variants.length === 1) return variants[0];
        let roll = nextRand() * totalWeight;
        for (const v of variants) {
          roll -= v.weight;
          if (roll <= 0) return v;
        }
        return variants[variants.length - 1];
      };

      const count = Math.max(
        1,
        Math.min(32, Math.floor(Number(actor._effective_concurrent ?? actor.max_concurrent ?? 1)))
      );

      for (let subIdx = 0; subIdx < count; subIdx++) {
        const variant = pickVariant();
        const instanceIdx = globalInstanceIdx++;
        const zNorm = Math.max(0, Math.min(1, Number(actor.z_depth ?? (isStage ? 0.31 : 0.65))));
        const zWorld = mapZNormToWorldZ(zNorm) - instanceIdx * 0.0025;
        const surfaceY = this._resolveSurfaceElevation(zWorld);

        const assetDef = this._getAssetDefault(variant.spritePath);
        const assetBaseScale = Math.max(0.05, Number(assetDef?.baseScale ?? 0.35));
        const actorScale = Math.max(0.01, Number(actor.scale ?? 1.0)) * variant.scaleMult;
        const baseHeight = 4.2 * assetBaseScale * actorScale;

        const assetDefX = Number(assetDef?.defaultX ?? 0.0);
        const assetDefY = Number(assetDef?.defaultY ?? 0.0);
        const yBase = Number(actor.y_offset ?? 0.0) + assetDefY * actorScale;

        const planeMult = PLANE_TINT_MULTIPLIER[planeKey] ?? 1.0;
        const brightnessMult = Math.max(0, Math.min(100, Number(actor.brightness ?? 50))) / 50;
        const actorOpacity = Math.max(0, Math.min(1, Number(actor.opacity ?? 1.0)));

        const baseFaceSign = Number(actor.flip_x ?? 0) === 1 ? -1 : 1;
        const dirMode = actor.direction_mode || 'BOTH';
        let walkDir = 1;
        if (dirMode === 'LEFT') {
          walkDir = -1;
        } else if (dirMode === 'RIGHT') {
          walkDir = 1;
        } else {
          walkDir = nextRand() < 0.5 ? 1 : -1;
        }

        const flipSign = isMobile
          ? walkDir * baseFaceSign
          : count > 1 && dirMode === 'BOTH'
            ? (nextRand() < 0.5 ? 1 : -1) * baseFaceSign
            : baseFaceSign;

        const useCustomBounds = Number(actor.use_custom_bounds ?? 0) === 1;
        const customMinX = Number(actor.min_x ?? -6.0);
        const customMaxX = Math.max(customMinX + 0.1, Number(actor.max_x ?? 6.0));
        const respawnMult = Math.max(0.2, Number(this._crowdBudget?.respawnMult ?? 1.0));
        const speedMult = Math.max(0.5, Number(this._crowdBudget?.speedMult ?? 1.0));
        const speedVar = Math.max(0.02, Number(this._crowdBudget?.speedVariance ?? 0.12));
        const initRatio = Math.max(
          0.1,
          Math.min(0.95, Number(this._crowdBudget?.initialOnScreenRatio ?? 0.55))
        );

        const respawnMin = Math.max(0.15, Number(actor.respawn_min_sec ?? 1.5) * respawnMult);
        const respawnMax = Math.max(respawnMin, Number(actor.respawn_max_sec ?? 5.0) * respawnMult);
        const baseWalkSpeed = Math.max(0.05, Number(actor.walk_speed ?? 0.85) * speedMult);
        const walkSpeed = baseWalkSpeed * (1.0 - speedVar + nextRand() * (speedVar * 2.0));

        let initialX = Number(actor.x_offset ?? 0.0) + assetDefX * actorScale;
        let activeWalking = true;
        let respawnTimer = 0;

        if (!isMobile && count > 1) {
          const spread = Math.max(0, Number(actor.spread_x ?? 1.5));
          const slotT = count === 1 ? 0.5 : subIdx / (count - 1);
          const jitter = (nextRand() - 0.5) * (spread / Math.max(2, count));
          initialX += (slotT - 0.5) * spread + jitter;
        } else if (isMobile) {
          const estAspect = Math.max(0.25, Number(assetDef?.aspectRatio ?? 0.6) / variant.frameCount);
          const estBounds = useCustomBounds
            ? { leftBound: customMinX, rightBound: customMaxX }
            : {
              leftBound: -this._computeOffscreenEdgeX(zWorld, 0.5 * baseHeight * estAspect),
              rightBound: this._computeOffscreenEdgeX(zWorld, 0.5 * baseHeight * estAspect),
            };
          // Stratify initial walkers across the lane according to bustle ratio so walkers never clump
          const midCount =
            count === 1 ? (nextRand() <= Math.max(0.45, initRatio) ? 1 : 0) : Math.max(1, Math.round(count * initRatio));
          const startMidLane = subIdx < midCount;
          if (startMidLane) {
            const bandFrac = (subIdx + 0.14 + nextRand() * 0.72) / Math.max(1, midCount);
            initialX =
              estBounds.leftBound +
              (0.06 + bandFrac * 0.88) * (estBounds.rightBound - estBounds.leftBound);
            activeWalking = true;
          } else {
            initialX = walkDir > 0 ? estBounds.leftBound : estBounds.rightBound;
            activeWalking = false;
            const waitIdx = subIdx - midCount;
            const waitSlots = Math.max(1, count - midCount);
            respawnTimer =
              0.35 + ((waitIdx + nextRand() * 0.85) / waitSlots) * Math.max(0.8, respawnMax);
          }
        }

        const geo = new THREE.PlaneGeometry(1, 1);
        geo.translate(0, 0.5, 0);

        const mat = new THREE.MeshLambertMaterial({
          color: new THREE.Color('#f5f2eb').multiplyScalar(planeMult * brightnessMult),
          transparent: actorOpacity < 0.999,
          opacity: actorOpacity,
          alphaTest: 0.25,
          depthWrite: true,
          side: THREE.DoubleSide,
        });
        this._applyCutoutAtmosphereShader(mat, {
          planeAerialMin: PLANE_AERIAL_FLOOR[planeKey] ?? (isStage ? 0.0 : 0.25),
          elevatedFeather: 0.0,
          groundingShade: isStage ? 0.14 : 0.06,
          rimStrength: 0.0,
          allowMipMinify: variant.frameCount <= 1 ? 1.0 : 0.0,
        });

        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(initialX, yBase, zWorld);
        mesh.scale.set(baseHeight * flipSign, baseHeight, 1);
        mesh.visible = activeWalking;
        mesh.castShadow = isStage;
        mesh.receiveShadow = isStage;
        this._actorGroup.add(mesh);

        const ownedTextures = [];
        const parallaxWeight = PLANE_PARALLAX_WEIGHT[planeKey] ?? 0.0;

        const node = {
          actor,
          isMobile,
          isStage,
          dirMode,
          baseFaceSign,
          walkDir,
          flipSign,
          baseWalkSpeed,
          walkSpeed,
          useCustomBounds,
          customMinX,
          customMaxX,
          respawnMin,
          respawnMax,
          activeWalking,
          respawnTimer,
          mesh,
          baseX: initialX,
          baseY: yBase,
          zWorld,
          baseHeight,
          parallaxWeight,
          phase: instanceIdx * 1.91,
          opacity: actorOpacity,
          emissiveAttenuation: PLANE_EMISSIVE_ATTENUATION[planeKey] ?? 1.0,
          frameCount: variant.frameCount,
          animFps: variant.animFps,
          animFrameAcc: nextRand() * variant.frameCount,
          spriteTex: null,
          emissiveTex: null,
          spriteAspect: 0.55,
          ownedTextures,
          emissiveMesh: null,
          haloSprites: [],
          contactShadowMesh: null,
          lightAnchor: { u: 0, v: 0.58, span: 0.35 },
          pointLight: null,
          baseLightIntensity: Math.max(0, Number(actor.light_intensity || 0)),
          reflectionMesh: null,
        };

        // Grounded Foot Contact Shadow for Stage Actors
        if (isStage && Math.abs(yBase - surfaceY) <= 0.38 && this._actorContactShadowGroup) {
          const csGeo = new THREE.PlaneGeometry(1, 1);
          csGeo.rotateX(-Math.PI / 2);
          const csMat = new THREE.MeshBasicMaterial({
            map: this._contactShadowTexture,
            color: new THREE.Color('#0e0f12'),
            transparent: true,
            opacity: 0.58 * actorOpacity,
            depthWrite: false,
            fog: false,
          });
          const csMesh = new THREE.Mesh(csGeo, csMat);
          csMesh.position.set(initialX, surfaceY + 0.007, zWorld + 0.04);
          csMesh.visible = activeWalking;
          csMesh.renderOrder = -2;
          this._actorContactShadowGroup.add(csMesh);
          node.contactShadowMesh = csMesh;
        }

        const syncScales = () => {
          const wSigned = node.baseHeight * node.spriteAspect * node.flipSign;
          const wAbs = Math.abs(wSigned);
          node.mesh.scale.set(wSigned, node.baseHeight, 1);
          if (node.emissiveMesh) {
            node.emissiveMesh.scale.set(wSigned, node.baseHeight, 1);
          }
          if (node.contactShadowMesh) {
            node.contactShadowMesh.scale.set(
              Math.max(0.32, wAbs * 0.88),
              Math.max(0.24, Math.min(0.52, wAbs * 0.44)),
              1
            );
          }
          if (node.reflectionMesh) {
            node.reflectionMesh.scale.set(wSigned, -node.baseHeight * 0.65, 1);
          }
        };
        node.syncScales = syncScales;

        const spriteTex = this._loadSpriteOrSheetTexture(
          variant.spritePath,
          variant.frameCount,
          ownedTextures,
          (frameAspect) => {
            node.spriteAspect = frameAspect;
            syncScales();
          }
        );
        mat.map = spriteTex;
        node.spriteTex = spriteTex;

        if (isStage) {
          mesh.customDepthMaterial = new THREE.MeshDepthMaterial({
            depthPacking: THREE.RGBADepthPacking,
            map: spriteTex,
            alphaTest: 0.3,
            side: THREE.DoubleSide,
          });
        }

        // Optional Night Gasera / Talisman Glow Mask on Actors
        const glowEnabled = Number(actor.glow_enabled ?? 1) === 1;
        const resolvedEmissivePath = glowEnabled
          ? normalizeLegacyGlowPath(variant.emissivePath)
          : null;
        if (glowEnabled && resolvedEmissivePath && node.baseLightIntensity > 0) {
          const lightHex = actor.light_color || '#d99b43';
          const ptLight = new THREE.PointLight(lightHex, 0, 7.2, 1.6);
          ptLight.position.set(initialX, yBase + 0.58 * baseHeight, zWorld + 0.35);
          this._actorGroup.add(ptLight);
          node.pointLight = ptLight;

          const emGeo = new THREE.PlaneGeometry(1, 1);
          emGeo.translate(0, 0.5, 0);
          const emTex = this._loadSpriteOrSheetTexture(
            resolvedEmissivePath,
            variant.frameCount,
            ownedTextures,
            () => { }
          );
          node.emissiveTex = emTex;
          const emMat = new THREE.MeshBasicMaterial({
            map: emTex,
            color: new THREE.Color(actor.light_color || '#f2c97d'),
            transparent: true,
            opacity: 0.0,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            fog: false,
            side: THREE.DoubleSide,
          });
          const emMesh = new THREE.Mesh(emGeo, emMat);
          emMesh.position.set(initialX, yBase, zWorld + 0.004);
          emMesh.visible = activeWalking;
          this._actorGroup.add(emMesh);
          node.emissiveMesh = emMesh;
          syncScales();
        }

        // Stage Actors Cast Wet Cobblestone Reflections
        if (isStage && Number(actor.casts_reflection ?? 1) === 1) {
          const refGeo = new THREE.PlaneGeometry(1, 1);
          refGeo.translate(0, 0.5, 0);
          const refMat = new THREE.MeshBasicMaterial({
            map: spriteTex,
            color: new THREE.Color('#9aa3ad').multiplyScalar(planeMult * 0.65),
            transparent: true,
            opacity: 0.0,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
          const refMesh = new THREE.Mesh(refGeo, refMat);
          refMesh.position.set(initialX, surfaceY + 0.005, zWorld);
          refMesh.visible = activeWalking;
          this._actorReflectionGroup.add(refMesh);
          node.reflectionMesh = refMesh;
          syncScales();
        }

        this._activeActorNodes.push(node);
      }
    }
    this._notifyActorStatsIfChanged();
  }

  // ---------------------------------------------------------------------------
  // Time + Weather Preset Computation & Per-Frame Animation
  // ---------------------------------------------------------------------------
  _computeTargetVisuals(timeKey, weatherKey, overrides = null) {
    const out = resolveCombinedPreset(timeKey, weatherKey);

    if (overrides && typeof overrides === 'object') {
      const applyHex = (key) => {
        if (typeof overrides[key] === 'string' && /^#[0-9a-fA-F]{6}$/.test(overrides[key])) {
          out[key] = new THREE.Color(overrides[key]);
          return true;
        }
        return false;
      };
      const applyNum = (key, min, max) => {
        if (overrides[key] !== undefined && overrides[key] !== null && !Number.isNaN(Number(overrides[key]))) {
          out[key] = Math.max(min, Math.min(max, Number(overrides[key])));
        }
      };

      const zenithOverridden = applyHex('skyZenith');
      const midOverridden = applyHex('skyMid');
      const horizonOverridden = applyHex('skyHorizon');
      if (!midOverridden && (zenithOverridden || horizonOverridden)) {
        out.skyMid = out.skyHorizon.clone().lerp(out.skyZenith, 0.52);
      }
      applyHex('horizonGlow');
      applyHex('fogColor');
      applyHex('ambientColor');
      applyHex('dirColor');
      applyHex('groundColor');

      applyNum('fogDensity', 0, 0.25);
      applyNum('ambientIntensity', 0, 4.0);
      applyNum('dirIntensity', 0, 4.0);
      applyNum('wetness', 0, 1.0);
      applyNum('wind', 0, 2.0);
      applyNum('mistOpacity', 0, 1.0);
      applyNum('precipDensity', 0, 1.0);
      applyNum('lanternFactor', 0, 1.0);

      if (typeof overrides.precipType === 'string' && ['NONE', 'RAIN', 'SNOW'].includes(overrides.precipType)) {
        out.precipType = overrides.precipType;
      }
      if (typeof overrides.lightning === 'boolean') {
        out.lightning = overrides.lightning;
      }
    }

    return out;
  }

  _cloneVisualState(v) {
    return {
      skyZenith: v.skyZenith.clone(),
      skyMid: v.skyMid.clone(),
      skyHorizon: v.skyHorizon.clone(),
      horizonGlow: v.horizonGlow.clone(),
      fogColor: v.fogColor.clone(),
      fogDensity: v.fogDensity,
      ambientColor: v.ambientColor.clone(),
      ambientIntensity: v.ambientIntensity,
      dirColor: v.dirColor.clone(),
      dirIntensity: v.dirIntensity,
      dirPos: v.dirPos.clone(),
      groundColor: v.groundColor.clone(),
      wetness: v.wetness,
      wind: v.wind,
      mistOpacity: v.mistOpacity,
      precipType: v.precipType,
      precipDensity: v.precipDensity,
      lanternFactor: v.lanternFactor,
      lightning: v.lightning,
    };
  }

  _handlePointerMove(e) {
    if (this._overscanMode || !this._container) return;
    const w = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 0;
    const h = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 0;
    if (w > 0 && h > 0) {
      this._pointer.targetX = Math.max(-1, Math.min(1, (e.clientX / w - 0.5) * 2));
      this._pointer.targetY = Math.max(-1, Math.min(1, (e.clientY / h - 0.5) * 2));
      return;
    }
    const rect = this._container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this._pointer.targetX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    this._pointer.targetY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
  }

  _update(dt) {
    this._elapsed += dt;
    const alpha = Math.min(1, dt * 1.65);
    const cur = this._current;
    const tgt = this._target;

    // Smoothly interpolate all atmospheric parameters
    cur.skyZenith.lerp(tgt.skyZenith, alpha);
    cur.skyMid.lerp(tgt.skyMid, alpha);
    cur.skyHorizon.lerp(tgt.skyHorizon, alpha);
    cur.horizonGlow.lerp(tgt.horizonGlow, alpha);
    cur.fogColor.lerp(tgt.fogColor, alpha);
    cur.fogDensity += (tgt.fogDensity - cur.fogDensity) * alpha;
    cur.ambientColor.lerp(tgt.ambientColor, alpha);
    cur.ambientIntensity += (tgt.ambientIntensity - cur.ambientIntensity) * alpha;
    cur.dirColor.lerp(tgt.dirColor, alpha);
    cur.dirIntensity += (tgt.dirIntensity - cur.dirIntensity) * alpha;
    cur.dirPos.lerp(tgt.dirPos, alpha);
    cur.groundColor.lerp(tgt.groundColor, alpha);
    cur.wetness += (tgt.wetness - cur.wetness) * alpha;
    cur.wind += (tgt.wind - cur.wind) * alpha;
    cur.mistOpacity += (tgt.mistOpacity - cur.mistOpacity) * alpha;
    cur.precipDensity += (tgt.precipDensity - cur.precipDensity) * alpha;
    cur.lanternFactor += (tgt.lanternFactor - cur.lanternFactor) * alpha;
    cur.precipType = tgt.precipType;
    cur.lightning = tgt.lightning;

    // Thunderstorm lightning flashes (electric blue-violet storm flash)
    if (cur.lightning) {
      this._nextLightningTimer -= dt;
      if (this._nextLightningTimer <= 0) {
        this._lightningFlash = 0.92;
        this._nextLightningTimer = 3.5 + Math.random() * 6.5;
        this._onLightning?.(this._lightningFlash);
      }
    }
    if (this._lightningFlash > 0) {
      this._lightningFlash = Math.max(0, this._lightningFlash - dt * 3.8);
    }

    if (this._overscanMode) {
      // Dev Tools editor: keep camera locked dead-still so placement & safe-frame border never drift
      this._camera.position.set(0, 1.85, 7.6);
      this._camera.lookAt(0, 1.25, -4.0);
      if (this._renderer?.domElement && this._renderer.domElement.style.transform) {
        this._renderer.domElement.style.transform = '';
      }
    } else {
      // Player Title / Stage: render at exact 1:1 native pixel resolution (zero CSS scale(1.015) Moire beat grid)
      // while applying restrained breathing + subtle mouse drift directly inside the anti-aliased 3D camera
      this._pointer.x += (this._pointer.targetX - this._pointer.x) * Math.min(1, dt * 4.0);
      this._pointer.y += (this._pointer.targetY - this._pointer.y) * Math.min(1, dt * 4.0);
      const breathX = Math.sin(this._elapsed * 0.32) * 0.015;
      const breathY = Math.cos(this._elapsed * 0.24) * 0.008;
      const microPanX = this._pointer.x * 0.048 + breathX;
      const microPanY = -this._pointer.y * 0.022 + breathY;
      this._camera.position.set(microPanX, 1.85 + microPanY, 7.6);
      this._camera.lookAt(microPanX * 0.85, 1.25 + microPanY * 0.85, -4.0);

      if (this._renderer?.domElement && this._renderer.domElement.style.transform) {
        this._renderer.domElement.style.transform = '';
      }
    }

    // Update Sky, Shared Aerial Shader Uniforms, Fog, Lights, and Damp Ground
    const skyUniforms = this._skyMesh.material.uniforms;
    skyUniforms.uZenith.value.copy(cur.skyZenith);
    skyUniforms.uMidSky.value.copy(cur.skyMid);
    skyUniforms.uHorizon.value.copy(cur.skyHorizon);
    skyUniforms.uFogColor.value.copy(cur.fogColor);
    skyUniforms.uGlow.value.copy(cur.horizonGlow);
    skyUniforms.uFlash.value = this._lightningFlash;

    const gs = this._graphicsSettings;
    const cal = this._graphicsCalibration;
    const shadowTierMult = SHADOW_TIER_MULTIPLIER[gs.shadowQuality] ?? 1.0;
    const lightingTierMult = LIGHTING_TIER_MULTIPLIER[gs.lightingEffects] ?? 1.0;
    const fogTierMult = FOG_TIER_MULTIPLIER[gs.atmosphericFog] ?? 1.0;
    const effFogScale = fogTierMult * cal.fogIntensity * FOG_BASELINE_ATTENUATION;
    const effVolumetric = lightingTierMult * cal.volumetricLightIntensity;
    const effBloomMult = lightingTierMult * cal.bloomIntensity;
    const effDofMult = (gs.depthOfField ? 1.0 : 0.0) * cal.dofIntensity;
    const effShadowStrength = shadowTierMult * cal.shadowStrength;

    const au = this._aerialUniforms;
    au.uAerialSkyZenith.value.copy(cur.skyZenith);
    au.uAerialSkyMid.value.copy(cur.skyMid);
    au.uAerialSkyHorizon.value.copy(cur.skyHorizon);
    au.uAerialHorizonGlow.value.copy(cur.horizonGlow);
    au.uAerialFogColor.value.copy(cur.fogColor);
    au.uAerialFogDensity.value = cur.fogDensity;
    au.uAerialMistOpacity.value = cur.mistOpacity;
    au.uAerialFogScale.value = effFogScale;
    au.uAerialSubpixelAA.value = gs.antiAliasing ? 1.0 : 0.0;
    au.uAerialRimScale.value = effVolumetric;
    au.uAerialDirColor.value.copy(cur.dirColor);
    au.uAerialFlash.value = this._lightningFlash;

    this._scene.fog.color.copy(cur.fogColor);
    this._scene.fog.density = cur.fogDensity * effFogScale;

    this._ambientLight.color.copy(cur.ambientColor);
    this._ambientLight.intensity =
      (cur.ambientIntensity + this._lightningFlash * 0.65) * LIGHT_IRRADIANCE_SCALE;

    this._dirLight.color.copy(cur.dirColor);
    this._dirLight.intensity =
      (cur.dirIntensity + this._lightningFlash * 0.95) * LIGHT_IRRADIANCE_SCALE;
    this._dirLight.position.copy(cur.dirPos);

    const clarityRatio = cur.dirIntensity / Math.max(0.18, cur.dirIntensity + cur.ambientIntensity * 0.85);
    const weatherClarity = Math.max(
      0,
      Math.min(1, 1.0 - cur.mistOpacity * 1.35 - cur.precipDensity * 0.45)
    );
    const illumination = Math.max(
      0,
      Math.min(1, (cur.dirIntensity + cur.ambientIntensity * 0.55) / 2.15)
    );

    if (this._dirLight.shadow) {
      const shadowQualityRadiusBoost =
        gs.shadowQuality === 'LOW' ? 0.5 : gs.shadowQuality === 'MEDIUM' ? 0.2 : 0.0;
      this._dirLight.shadow.radius = 2.45 - weatherClarity * 1.4 + shadowQualityRadiusBoost;
      const baseShadowPresence = 0.42 + 0.44 * weatherClarity;
      const contrastStrength =
        baseShadowPresence * (0.58 + 0.62 * clarityRatio) * (0.72 + 0.28 * illumination);
      const rawShadowIntensity = Math.max(
        0.26,
        Math.min(0.84, contrastStrength + this._lightningFlash * 0.28)
      );
      this._dirLight.shadow.intensity = Math.max(
        0,
        Math.min(1, rawShadowIntensity * effShadowStrength)
      );
    }

    // Update Atmospheric Crepuscular Sun / Moon Light Shafts (restrained, scaled by Lighting Effects)
    if (this._lightShaftMeshes.length > 0) {
      const shaftTilt = Math.atan2(cur.dirPos.x, Math.max(2.4, cur.dirPos.y)) * 0.52;
      const shaftStrength =
        weatherClarity *
        clarityRatio *
        (0.022 + cur.mistOpacity * 0.065) *
        Math.max(0.15, 1.0 - cur.precipDensity * 0.65) *
        effVolumetric;
      for (let i = 0; i < this._lightShaftMeshes.length; i++) {
        const s = this._lightShaftMeshes[i];
        s.mesh.rotation.z = -shaftTilt;
        s.mesh.position.x = s.baseX + cur.dirPos.x * 0.14;
        s.mat.color.copy(cur.dirColor).lerp(cur.horizonGlow, 0.35);
        s.mat.opacity = Math.min(0.08, shaftStrength * s.weight);
      }
    }

    // Sync Depth-of-Field Gaussian Blur & Soft Warm Bloom post-processing parameters
    const fogBlurBoost = Math.min(1.0, cur.mistOpacity * 0.9 + cur.precipDensity * 0.35);
    const baseBlurRadius = 1.15 + Math.min(0.4, cur.mistOpacity * 0.45);
    const effDofRadius = baseBlurRadius * effDofMult;
    const baseBloomStrength = 0.11 + cur.lanternFactor * 0.09 + cur.wetness * 0.03;
    const effBloom = baseBloomStrength * effBloomMult;
    this._activeEffBloom = effBloom;
    this._activeEffDofRadius = effDofRadius;

    if (this._postEnabled && this._dofBlurHMat && this._finalCompositeMat) {
      this._dofBlurHMat.uniforms.uNear.value = this._camera.near;
      this._dofBlurHMat.uniforms.uFar.value = this._camera.far;
      this._dofBlurHMat.uniforms.uFogBoost.value = fogBlurBoost;
      this._dofBlurHMat.uniforms.uBlurRadius.value = effDofRadius;

      this._finalCompositeMat.uniforms.uNear.value = this._camera.near;
      this._finalCompositeMat.uniforms.uFar.value = this._camera.far;
      this._finalCompositeMat.uniforms.uFogBoost.value = fogBlurBoost;
      this._finalCompositeMat.uniforms.uBlurRadius.value = effDofRadius;
      this._finalCompositeMat.uniforms.uBloomStrength.value = effBloom;
    }

    this._groundMesh.material.color.copy(cur.groundColor);
    this._groundMesh.material.roughness = 0.92 - cur.wetness * 0.24;
    this._groundMesh.material.metalness = 0.02 + cur.wetness * 0.04;

    const hasActiveStreet =
      (this._streetGroup && this._streetGroup.visible) ||
      (this._bridgeGroup && this._bridgeGroup.visible) ||
      (this._grassyGroup && this._grassyGroup.visible) ||
      (this._rainforestGroup && this._rainforestGroup.visible) ||
      (this._mountainGroup && this._mountainGroup.visible);
    if (hasActiveStreet) {
      const wetDarken = 1.0 - cur.wetness * 0.26;
      for (const sm of this._streetMaterials) {
        if (sm.isMeshStandardMaterial) {
          const mult = (sm.userData.tintMult || 1.0) * wetDarken;
          sm.color.setRGB(0.9 * mult, 0.87 * mult, 0.83 * mult);
          sm.roughness = 0.90 - cur.wetness * 0.22;
          sm.metalness = 0.02 + cur.wetness * 0.04;
        }
      }
    }

    if (this._bridgeGroup && this._bridgeGroup.visible && this._waterMaterial) {
      const wu = this._waterMaterial.uniforms;
      wu.uTime.value = this._elapsed;
      wu.uWind.value = cur.wind;
      wu.uSkyHorizon.value.copy(cur.skyHorizon);
      wu.uSkyMid.value.copy(cur.skyMid);
      wu.uHorizonGlow.value.copy(cur.horizonGlow);
      wu.uFogColor.value.copy(cur.fogColor);
      wu.uFogDensity.value = cur.fogDensity * effFogScale;
    }

    // Drift subtle ground-hugging mist ribbons across Z-planes
    const windBoost = 0.4 + cur.wind * 2.2;
    for (const m of this._mistPlanes) {
      m.tex.offset.x = (m.tex.offset.x + m.speed * windBoost * dt) % 1;
      m.mat.color.copy(cur.fogColor).lerp(cur.skyHorizon, 0.28);
      m.mat.opacity = cur.mistOpacity * m.factor * 0.28 * effFogScale;
    }

    const lowShadowContactMult = gs.shadowQuality === 'LOW' ? 0.75 : 1.0;
    const contactShadowEnvFactor =
      (0.72 + 0.28 * Math.max(weatherClarity, cur.lanternFactor * 0.75)) *
      effShadowStrength *
      lowShadowContactMult;

    // Update 2.5D Sprite Cutouts (parallax, spritesheet frames, wind sway, practical lights, cones, pools, contact shadows, reflections)
    for (const node of this._activeLayerNodes) {
      const px =
        !this._overscanMode && node.parallaxWeight !== 0
          ? -this._pointer.x * 0.22 * node.parallaxWeight
          : 0;
      const py =
        !this._overscanMode && node.parallaxWeight !== 0
          ? this._pointer.y * 0.065 * node.parallaxWeight
          : 0;
      const curX = node.baseX + px;
      const curY = node.baseY + py;

      node.mesh.position.x = curX;
      node.mesh.position.y = curY;
      if (node.emissiveMesh) {
        node.emissiveMesh.position.x = curX;
        node.emissiveMesh.position.y = curY;
      }
      if (node.contactShadowMesh) {
        node.contactShadowMesh.position.x = curX;
      }
      const spriteW = node.baseHeight * node.spriteAspect * (node.flipSign || 1);
      if (node.pointLight) {
        node.pointLight.position.x = curX + node.lightAnchor.u * spriteW;
        node.pointLight.position.y = curY + node.lightAnchor.v * node.baseHeight;
      }
      for (const halo of node.haloSprites) {
        const a = halo.userData.anchor || node.lightAnchor;
        halo.position.x = curX + a.u * spriteW;
        halo.position.y = curY + a.v * node.baseHeight;
      }
      for (const cone of node.lightCones) {
        const a = cone.userData.anchor || node.lightAnchor;
        cone.position.x = curX + a.u * spriteW;
        cone.position.y = curY + a.v * node.baseHeight;
      }
      for (const pool of node.lightPools) {
        const a = pool.userData.anchor || node.lightAnchor;
        pool.position.x = curX + a.u * spriteW;
      }
      if (node.reflectionMesh) {
        node.reflectionMesh.position.x = curX;
      }

      if (node.frameCount > 1 && node.animFps > 0 && node.spriteTex) {
        const windSpeedMult = 0.72 + cur.wind * 1.35;
        node.animFrameAcc = (node.animFrameAcc + dt * node.animFps * windSpeedMult) % node.frameCount;
        const frameIdx = Math.floor(node.animFrameAcc);
        const uOffset = frameIdx / node.frameCount;
        node.spriteTex.offset.x = uOffset;
        if (node.emissiveTex) {
          node.emissiveTex.offset.x = uOffset;
        }
      }

      const swayAngle =
        node.swayFactor > 0
          ? Math.sin(this._elapsed * (1.2 + cur.wind * 2.1) + node.phase) *
          0.035 *
          node.swayFactor *
          (0.25 + cur.wind)
          : 0;

      node.mesh.rotation.z = swayAngle;
      if (node.emissiveMesh) {
        node.emissiveMesh.rotation.z = swayAngle;
      }

      // Subtle gasera / oil-lamp flicker
      const flicker =
        0.92 +
        Math.sin(this._elapsed * 6.7 + node.phase) * 0.05 +
        Math.cos(this._elapsed * 13.3 + node.phase * 1.7) * 0.03;

      const nodeOpacity = node.opacity ?? 1.0;
      const glowStrength = cur.lanternFactor * flicker * nodeOpacity;
      if (node.emissiveMesh) {
        node.emissiveMesh.material.opacity = Math.min(
          1,
          glowStrength * 0.95 * (node.emissiveAttenuation ?? 1.0)
        );
      }
      if (node.pointLight) {
        node.pointLight.intensity =
          node.baseLightIntensity * glowStrength * 4.2 * Math.max(0.35, lightingTierMult);
      }
      for (const halo of node.haloSprites) {
        const planeMultHalo = halo.userData.planeHaloOpacity ?? 1.0;
        halo.material.opacity = Math.min(
          0.62,
          glowStrength * 0.36 * planeMultHalo * Math.max(0.25, effVolumetric)
        );
      }
      const coneHazeBoost =
        (0.045 + cur.mistOpacity * 0.11 + cur.precipDensity * 0.06) * effVolumetric;
      for (const cone of node.lightCones) {
        const scaleOp = cone.userData.coneScaleOpacity ?? 1.0;
        cone.material.opacity = Math.min(0.22, glowStrength * coneHazeBoost * scaleOp);
      }
      const poolWetBoost =
        (0.075 + (gs.surfaceReflections ? cur.wetness * 0.12 : 0.0)) * effVolumetric;
      for (const pool of node.lightPools) {
        pool.material.opacity = Math.min(0.26, glowStrength * poolWetBoost);
      }
      if (node.contactShadowMesh) {
        node.contactShadowMesh.material.opacity = Math.min(
          0.95,
          node.contactShadowBaseOpacity * nodeOpacity * contactShadowEnvFactor
        );
      }
      if (node.reflectionMesh) {
        node.reflectionMesh.rotation.z = -swayAngle;
        node.reflectionMesh.material.opacity = gs.surfaceReflections
          ? cur.wetness * 0.28 * nodeOpacity
          : 0.0;
      }
    }

    // Update Ambient Scene Actors (mobile lane walk & off-screen border despawn/respawn + wind-independent FPS)
    for (const node of this._activeActorNodes) {
      if (node.isMobile) {
        const { leftBound, rightBound } = this._getActorLaneBounds(node);
        if (node.activeWalking) {
          node.baseX += node.walkDir * node.walkSpeed * dt;
          const exitedRight = node.walkDir > 0 && node.baseX > rightBound;
          const exitedLeft = node.walkDir < 0 && node.baseX < leftBound;
          if (exitedRight || exitedLeft) {
            node.activeWalking = false;
            node.respawnTimer =
              node.respawnMin + Math.random() * Math.max(0, node.respawnMax - node.respawnMin);
            node.mesh.visible = false;
            if (node.emissiveMesh) node.emissiveMesh.visible = false;
            if (node.contactShadowMesh) node.contactShadowMesh.visible = false;
            if (node.reflectionMesh) node.reflectionMesh.visible = false;
            if (node.pointLight) node.pointLight.intensity = 0;
            continue;
          }
        } else {
          node.respawnTimer -= dt;
          if (node.respawnTimer > 0) {
            continue;
          }
          if (node.dirMode === 'LEFT') {
            node.walkDir = -1;
          } else if (node.dirMode === 'RIGHT') {
            node.walkDir = 1;
          } else {
            node.walkDir = Math.random() < 0.5 ? 1 : -1;
          }
          node.flipSign = node.walkDir * node.baseFaceSign;
          const speedVar = Math.max(0.02, Number(this._crowdBudget?.speedVariance ?? 0.12));
          node.walkSpeed =
            node.baseWalkSpeed * (1.0 - speedVar + Math.random() * (speedVar * 2.0));
          node.baseX = node.walkDir > 0 ? leftBound : rightBound;
          node.activeWalking = true;
          node.mesh.visible = true;
          if (node.emissiveMesh) node.emissiveMesh.visible = true;
          if (node.contactShadowMesh) node.contactShadowMesh.visible = true;
          if (node.reflectionMesh) node.reflectionMesh.visible = true;
          node.syncScales?.();
        }
      }

      const px =
        !this._overscanMode && node.parallaxWeight !== 0
          ? -this._pointer.x * 0.22 * node.parallaxWeight
          : 0;
      const py =
        !this._overscanMode && node.parallaxWeight !== 0
          ? this._pointer.y * 0.065 * node.parallaxWeight
          : 0;
      const curX = node.baseX + px;
      const curY = node.baseY + py;

      node.mesh.position.x = curX;
      node.mesh.position.y = curY;
      if (node.emissiveMesh) {
        node.emissiveMesh.position.x = curX;
        node.emissiveMesh.position.y = curY;
      }
      if (node.contactShadowMesh) {
        node.contactShadowMesh.position.x = curX;
      }
      if (node.pointLight) {
        const spriteW = node.baseHeight * node.spriteAspect * node.flipSign;
        node.pointLight.position.x = curX + node.lightAnchor.u * spriteW;
        node.pointLight.position.y = curY + node.lightAnchor.v * node.baseHeight;
      }
      if (node.reflectionMesh) {
        node.reflectionMesh.position.x = curX;
      }

      // Wind-independent Actor animation playback (locked proportionally to stride speed on mobile walkers)
      if (node.frameCount > 1 && node.animFps > 0 && node.spriteTex) {
        const strideRateMult =
          node.isMobile && node.baseWalkSpeed > 0.05
            ? Math.max(0.65, Math.min(1.45, node.walkSpeed / node.baseWalkSpeed))
            : 1.0;
        node.animFrameAcc =
          (node.animFrameAcc + dt * node.animFps * strideRateMult) % node.frameCount;
        const frameIdx = Math.floor(node.animFrameAcc);
        const uOffset = frameIdx / node.frameCount;
        node.spriteTex.offset.x = uOffset;
        if (node.emissiveTex) {
          node.emissiveTex.offset.x = uOffset;
        }
      }

      const flicker =
        0.92 +
        Math.sin(this._elapsed * 6.7 + node.phase) * 0.05 +
        Math.cos(this._elapsed * 13.3 + node.phase * 1.7) * 0.03;

      const nodeOpacity = node.opacity ?? 1.0;
      const glowStrength = cur.lanternFactor * flicker * nodeOpacity;
      if (node.emissiveMesh) {
        node.emissiveMesh.material.opacity = Math.min(
          1,
          glowStrength * 0.95 * (node.emissiveAttenuation ?? 1.0)
        );
      }
      if (node.pointLight) {
        node.pointLight.intensity =
          node.baseLightIntensity * glowStrength * 4.0 * Math.max(0.35, lightingTierMult);
      }
      if (node.contactShadowMesh) {
        node.contactShadowMesh.material.opacity = Math.min(
          0.95,
          0.58 * nodeOpacity * contactShadowEnvFactor
        );
      }
      if (node.reflectionMesh) {
        node.reflectionMesh.material.opacity = gs.surfaceReflections
          ? cur.wetness * 0.28 * nodeOpacity
          : 0.0;
      }
    }
    this._notifyActorStatsIfChanged();

    // Update 3D Depth-Distributed Precipitation
    if (this._precipPoints) {
      const pMat = this._precipPoints.material;
      if (cur.precipDensity <= 0.01 || cur.precipType === 'NONE') {
        pMat.opacity = 0.0;
      } else {
        const isSnow = cur.precipType === 'SNOW';
        pMat.size = isSnow ? 0.09 : 0.06;
        pMat.color.set(isSnow ? '#e9e4d9' : '#9aa3ad');
        pMat.opacity = Math.min(0.62, cur.precipDensity * (isSnow ? 0.55 : 0.45));

        const posAttr = this._precipPoints.geometry.getAttribute('position');
        const arr = posAttr.array;
        const fallBase = isSnow ? 1.4 : 11.5 + cur.precipDensity * 5.0;
        const windDrift = (isSnow ? 0.9 : 3.2) * cur.wind;

        for (let i = 0; i < this._precipVelocities.length; i++) {
          const v = this._precipVelocities[i];
          const ix = i * 3;
          arr[ix] += (windDrift + (isSnow ? Math.sin(this._elapsed * 1.8 + i) * 0.35 : 0)) * dt;
          arr[ix + 1] -= fallBase * v * dt;

          if (arr[ix + 1] < 0.0) {
            arr[ix + 1] = 8.5 + Math.random() * 1.5;
            arr[ix] = (Math.random() - 0.5) * 24 - windDrift * 0.5;
          }
          if (arr[ix] > 12) arr[ix] = -12;
          if (arr[ix] < -12) arr[ix] = 12;
        }
        posAttr.needsUpdate = true;
      }
    }
  }
}

export default AtmosphereRenderer;
