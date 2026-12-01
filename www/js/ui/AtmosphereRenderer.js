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

function boostColorVibrance(color, satDelta = 0, lumScale = 1.0) {
  const hsl = { h: 0, s: 0, l: 0 };
  color.getHSL(hsl, THREE.SRGBColorSpace);
  const nextS =
    satDelta >= 0
      ? Math.min(0.9, hsl.s + satDelta * (1.0 - hsl.s * 0.35))
      : Math.max(0.0, hsl.s + satDelta);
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
    ambientMult: 0.86,
    dirMult: 0.66,
    skyLumScale: 0.86,
    satBoost: -0.04,
    wetness: 0.1,
    wind: 0.24,
    mistOpacity: 0.15,
    precipType: 'NONE',
    precipDensity: 0.0,
    lanternBoost: 0.14,
    lightning: false,
    tintColor: '#697f99',
    tintWeight: 0.34,
  },
  OVERCAST: {
    fogMult: 1.24,
    ambientMult: 0.7,
    dirMult: 0.36,
    skyLumScale: 0.68,
    satBoost: -0.1,
    wetness: 0.24,
    wind: 0.26,
    mistOpacity: 0.24,
    precipType: 'NONE',
    precipDensity: 0.0,
    lanternBoost: 0.34,
    lightning: false,
    tintColor: '#465a73',
    tintWeight: 0.62,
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
    lanternBoost: 0.05,
    lightning: false,
    tintColor: '#4f7c9c',
    tintWeight: 0.18,
  },
  HUMID_HAZE: {
    fogMult: 1.28,
    ambientMult: 1.04,
    dirMult: 0.92,
    skyLumScale: 0.96,
    satBoost: 0.14,
    wetness: 0.28,
    wind: 0.1,
    mistOpacity: 0.32,
    precipType: 'NONE',
    precipDensity: 0.0,
    lanternBoost: 0.2,
    lightning: false,
    tintColor: '#d48c46',
    tintWeight: 0.34,
  },
  DRIZZLE: {
    fogMult: 1.22,
    ambientMult: 0.76,
    dirMult: 0.46,
    skyLumScale: 0.74,
    satBoost: 0.05,
    wetness: 0.62,
    wind: 0.28,
    mistOpacity: 0.25,
    precipType: 'RAIN',
    precipDensity: 0.38,
    lanternBoost: 0.35,
    lightning: false,
    tintColor: '#4a6685',
    tintWeight: 0.52,
  },
  RAINING: {
    fogMult: 1.38,
    ambientMult: 0.62,
    dirMult: 0.32,
    skyLumScale: 0.6,
    satBoost: 0.1,
    wetness: 0.86,
    wind: 0.45,
    mistOpacity: 0.32,
    precipType: 'RAIN',
    precipDensity: 0.72,
    lanternBoost: 0.5,
    lightning: false,
    tintColor: '#315175',
    tintWeight: 0.68,
  },
  HEAVY_DOWNPOUR: {
    fogMult: 1.68,
    ambientMult: 0.46,
    dirMult: 0.2,
    skyLumScale: 0.46,
    satBoost: 0.12,
    wetness: 0.98,
    wind: 0.68,
    mistOpacity: 0.44,
    precipType: 'RAIN',
    precipDensity: 1.0,
    lanternBoost: 0.65,
    lightning: false,
    tintColor: '#223857',
    tintWeight: 0.78,
  },
  FOGGY: {
    fogMult: 1.95,
    ambientMult: 0.68,
    dirMult: 0.3,
    skyLumScale: 0.72,
    satBoost: -0.08,
    wetness: 0.38,
    wind: 0.12,
    mistOpacity: 0.62,
    precipType: 'NONE',
    precipDensity: 0.0,
    lanternBoost: 0.52,
    lightning: false,
    tintColor: '#6e8296',
    tintWeight: 0.72,
  },
  MISTY: {
    fogMult: 1.48,
    ambientMult: 0.82,
    dirMult: 0.54,
    skyLumScale: 0.84,
    satBoost: 0.08,
    wetness: 0.34,
    wind: 0.16,
    mistOpacity: 0.44,
    precipType: 'NONE',
    precipDensity: 0.0,
    lanternBoost: 0.36,
    lightning: false,
    tintColor: '#6da3a1',
    tintWeight: 0.5,
  },
  THUNDERSTORM: {
    fogMult: 1.72,
    ambientMult: 0.38,
    dirMult: 0.16,
    skyLumScale: 0.4,
    satBoost: 0.14,
    wetness: 1.0,
    wind: 0.88,
    mistOpacity: 0.46,
    precipType: 'RAIN',
    precipDensity: 0.96,
    lanternBoost: 0.72,
    lightning: true,
    tintColor: '#252645',
    tintWeight: 0.84,
  },
  SQUALL: {
    fogMult: 1.54,
    ambientMult: 0.52,
    dirMult: 0.26,
    skyLumScale: 0.5,
    satBoost: 0.12,
    wetness: 0.92,
    wind: 1.0,
    mistOpacity: 0.4,
    precipType: 'RAIN',
    precipDensity: 0.86,
    lanternBoost: 0.56,
    lightning: false,
    tintColor: '#26495c',
    tintWeight: 0.74,
  },
  SNOWY: {
    fogMult: 1.36,
    ambientMult: 1.02,
    dirMult: 0.66,
    skyLumScale: 0.92,
    satBoost: 0.08,
    wetness: 0.26,
    wind: 0.32,
    mistOpacity: 0.36,
    precipType: 'SNOW',
    precipDensity: 0.68,
    lanternBoost: 0.4,
    lightning: false,
    tintColor: '#9eb8d6',
    tintWeight: 0.64,
  },
});

const PLANE_TINT_MULTIPLIER = Object.freeze({
  FG_NEAR: 0.44,    // Closest dark framing silhouette
  FG_MID: 0.5,      // Mid foreground framing
  FG_FAR: 0.58,     // Inner foreground transition
  STAGE: 1.0,       // Walkway / characters: crisp focal detail
  STRUCTURES: 1.0,  // Buildings & stalls: crisp focal detail
  NEAR_BG: 0.82,    // Structures behind buildings
  FAR_BG: 0.68,     // Distant structures & terrain
  HORIZON: 0.54,    // Farthest vista silhouettes
  // Legacy aliases
  FOREGROUND: 0.5,
  MIDGROUND: 1.0,
  MID_BACKGROUND: 0.82,
});

const PLANE_PARALLAX_WEIGHT = Object.freeze({
  FG_NEAR: 0.48,     // Closest to lens: foreground 3D parallax
  FG_MID: 0.28,      // Mid foreground 3D parallax
  FG_FAR: 0.14,      // Inner foreground 3D parallax
  STAGE: 0.0,        // Grounded on 3D street: zero gliding
  STRUCTURES: 0.055, // Incredibly subtle differential parallax
  NEAR_BG: 0.032,    // Whisper-subtle parallax behind structures
  FAR_BG: 0.014,     // Barely perceptible distant parallax
  HORIZON: 0.0,      // Anchored horizon
  // Legacy aliases
  FOREGROUND: 0.32,
  MIDGROUND: 0.0,
  MID_BACKGROUND: 0.032,
});

/**
 * Map normalized z_depth (0.0 .. 1.0) to 3D world Z coordinates so
 * foreground sub-layers sit right near the lens (+5.2..+2.2), STAGE sits on the
 * road/curb (+2.2..-1.6), and STRUCTURES sit right behind the curb (-1.6..-3.4).
 */
function mapZNormToWorldZ(zNorm) {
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
  // Prevent bright daytime weather tints from artificially brightening dark nocturnal skies
  const nightEnvelope = Math.max(0.14, Math.min(1.0, baseHorizonHsl.l / 0.36));

  const tint = new THREE.Color(w.tintColor);
  const tintHsl = { h: 0, s: 0, l: 0 };
  tint.getHSL(tintHsl, THREE.SRGBColorSpace);
  tint.setHSL(tintHsl.h, tintHsl.s, Math.min(tintHsl.l, tintHsl.l * nightEnvelope + 0.02), THREE.SRGBColorSpace);

  const satBoost = Number(w.satBoost || 0);
  const skyLumScale = Number(w.skyLumScale ?? 1.0);
  const ambMult = Number(w.ambientMult ?? w.lightMult ?? 1.0);
  const dirMult = Number(w.dirMult ?? w.lightMult ?? 1.0);

  const skyZenith = lerpColorSRGB(t.skyZenith, tint, w.tintWeight * 0.78);
  const skyMid = lerpColorSRGB(t.skyMid || t.skyHorizon, tint, w.tintWeight * 0.85);
  const skyHorizon = lerpColorSRGB(t.skyHorizon, tint, w.tintWeight * 0.9);
  const horizonGlow = lerpColorSRGB(t.horizonGlow, tint, w.tintWeight * 0.82);
  const fogColor = lerpColorSRGB(t.fogColor, tint, w.tintWeight * 0.76);
  const ambientColor = lerpColorSRGB(t.ambientColor, tint, w.tintWeight * 0.55);
  const dirColor = lerpColorSRGB(t.dirColor, tint, w.tintWeight * 0.42);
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

  boostColorVibrance(skyZenith, satBoost * 0.85, skyLumScale);
  boostColorVibrance(skyMid, satBoost * 0.95, skyLumScale);
  boostColorVibrance(skyHorizon, satBoost, skyLumScale);
  boostColorVibrance(horizonGlow, satBoost * 0.85, skyLumScale);
  boostColorVibrance(fogColor, satBoost * 0.7, Math.min(1.02, skyLumScale * 1.04));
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
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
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
    this._mistTexture = null;
    this._groundTexture = null;

    // Scene graph groups
    this._skyMesh = null;
    this._groundMesh = null;
    this._streetGroup = null;
    this._streetMaterials = [];
    this._streetTextures = [];
    this._groundModel = 'FLAT_GROUND';
    this._ambientLight = null;
    this._dirLight = null;
    this._mistPlanes = [];
    this._precipPoints = null;
    this._precipVelocities = null;
    this._layerGroup = null;
    this._reflectionGroup = null;
    this._activeLayerNodes = [];
    this._layerSignature = '';
    this._lastLayers = [];
    this._spriteDefaults = {};
    this._loadSpriteDefaults();

    // Smoothly interpolated atmospheric state
    this._current = this._computeTargetVisuals('SUNSET', 'PARTLY_CLOUDY', null);
    this._target = this._computeTargetVisuals('SUNSET', 'PARTLY_CLOUDY', null);
    this._lightningFlash = 0;
    this._nextLightningTimer = 4.5;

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
   * Trigger an immediate atmospheric lightning flash for testing or scripted moments.
   * @param {number} [strength=0.92]
   */
  triggerLightningFlash(strength = 0.92) {
    this._lightningFlash = Math.max(0, Math.min(1.25, Number(strength) || 0.92));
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
            this._spriteDefaults = { ...diskDefaults, ...this._spriteDefaults };
            if (this._scene && this._lastLayers.length > 0) {
              this._layerSignature = '';
              this._rebuildSpriteLayers(this._lastLayers);
            }
          }
        })
        .catch(() => {});
    }
  }

  setSpriteDefaults(defaultsMap) {
    if (!defaultsMap || typeof defaultsMap !== 'object') return;
    this._spriteDefaults = { ...defaultsMap };
    if (this._scene && this._lastLayers.length > 0) {
      this._layerSignature = '';
      this._rebuildSpriteLayers(this._lastLayers);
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

    const nextGroundModel =
      snapshot.groundModel === 'COBBLESTONE_STREET' ? 'COBBLESTONE_STREET' : 'FLAT_GROUND';
    const groundModelChanged = nextGroundModel !== this._groundModel;
    this._groundModel = nextGroundModel;
    if (this._groundMesh && this._streetGroup) {
      const useStreet = this._groundModel === 'COBBLESTONE_STREET';
      this._groundMesh.visible = !useStreet;
      this._streetGroup.visible = useStreet;
    }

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
      ]),
    ]);

    if ((sig !== this._layerSignature || groundModelChanged) && this._scene) {
      this._layerSignature = sig;
      this._rebuildSpriteLayers(layers);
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
      this._renderer.render(this._scene, this._camera);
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
    for (const tex of this._textureCache.values()) {
      tex.dispose();
    }
    this._textureCache.clear();
    if (this._glowTexture) this._glowTexture.dispose();
    if (this._mistTexture) this._mistTexture.dispose();
    if (this._groundTexture) this._groundTexture.dispose();
    for (const st of this._streetTextures) {
      st.dispose();
    }
    this._streetTextures = [];
    for (const sm of this._streetMaterials) {
      sm.dispose();
    }
    this._streetMaterials = [];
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

    this._scene = new THREE.Scene();
    this._scene.fog = new THREE.FogExp2('#1e2128', 0.05);

    // Widescreen diorama camera locked to canonical 16:9 framing
    const initialFov = this._overscanMode ? DEVTOOLS_OVERSCAN_FOV : CANONICAL_PLAYER_FOV;
    this._camera = new THREE.PerspectiveCamera(initialFov, CANONICAL_PLAYER_ASPECT, 0.2, 60);
    this._camera.position.set(0, 1.85, 7.6);
    this._camera.lookAt(0, 1.25, -4.0);

    this._glowTexture = createRadialGlowTexture();
    this._mistTexture = createMistSheetTexture();
    this._groundTexture = createWeatheredGroundTexture();

    // 1. Atmospheric Sky Backdrop (3-band horizon -> mid-sky -> zenith gradient + sun/moon glow)
    const skyGeo = new THREE.PlaneGeometry(76, 34);
    const skyMat = new THREE.ShaderMaterial({
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenith: { value: new THREE.Color('#233457') },
        uMidSky: { value: new THREE.Color('#563e66') },
        uHorizon: { value: new THREE.Color('#bf5334') },
        uGlow: { value: new THREE.Color('#f5aa42') },
        uFlash: { value: 0.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uZenith;
        uniform vec3 uMidSky;
        uniform vec3 uHorizon;
        uniform vec3 uGlow;
        uniform float uFlash;
        varying vec2 vUv;
        void main() {
          float h = clamp(vUv.y, 0.0, 1.0);
          vec3 lower = mix(uHorizon, uMidSky, smoothstep(0.14, 0.54, h));
          vec3 col = mix(lower, uZenith, smoothstep(0.46, 0.94, h));
          float band = exp(-pow((h - 0.22) * 4.6, 2.0));
          float radial = exp(-pow((vUv.x - 0.5) * 1.85, 2.0));
          float horizonRibbon = exp(-pow((h - 0.19) * 7.5, 2.0)) * 0.22;
          col = mix(col, uGlow, clamp(band * radial * 0.66 + horizonRibbon, 0.0, 0.78));
          col = mix(col, vec3(0.58, 0.68, 0.78), uFlash * 0.52);
          gl_FragColor = vec4(col, 1.0);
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
    this._groundMesh = new THREE.Mesh(groundGeo, groundMat);
    this._groundMesh.rotation.x = -Math.PI / 2;
    this._groundMesh.position.set(0, 0, -5.5);
    this._groundMesh.renderOrder = -5;
    this._groundMesh.visible = this._groundModel !== 'COBBLESTONE_STREET';
    this._scene.add(this._groundMesh);

    // 2B. 3D Colonial Cobblestone Road + Raised Stone Sidewalk Curb Model
    this._initCobblestoneStreetModel();

    // 3. Planar Reflection Group (rendered right on top of wet ground plane)
    this._reflectionGroup = new THREE.Group();
    this._reflectionGroup.position.set(0, 0.01, 0);
    this._scene.add(this._reflectionGroup);

    // 4. Cutout Sprite Group (4 depth planes sorted by real Z coordinates)
    this._layerGroup = new THREE.Group();
    this._scene.add(this._layerGroup);

    // 5. Lights (front-elevated directional target so both +Z sprites and ground planes receive key sunlight)
    this._ambientLight = new THREE.AmbientLight('#4a5564', 1.0);
    this._scene.add(this._ambientLight);

    this._dirLight = new THREE.DirectionalLight('#f5a447', 1.2);
    this._dirLight.position.set(7.6, 4.6, 7.2);
    this._dirLight.target.position.set(0, 1.0, -3.5);
    this._scene.add(this._dirLight);
    this._scene.add(this._dirLight.target);

    // 6. Interleaved 3D Mist Bands between Z-depth planes
    const mistDepths = [
      { z: -13.5, y: 1.9, w: 42, h: 5.5, speed: 0.008, factor: 0.9 },
      { z: -6.8, y: 1.4, w: 30, h: 4.0, speed: -0.013, factor: 0.75 },
      { z: -1.8, y: 1.0, w: 22, h: 3.1, speed: 0.019, factor: 0.55 },
      { z: 2.1, y: 0.75, w: 16, h: 2.4, speed: -0.025, factor: 0.38 },
    ];
    for (const cfg of mistDepths) {
      const tex = this._mistTexture.clone();
      tex.needsUpdate = true;
      tex.repeat.set(2.5, 1);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        color: new THREE.Color('#737f8e'),
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(cfg.w, cfg.h), mat);
      mesh.position.set(0, cfg.y, cfg.z);
      mesh.renderOrder = 8;
      this._scene.add(mesh);
      this._mistPlanes.push({ mesh, mat, tex, speed: cfg.speed, factor: cfg.factor });
    }

    // 7. 3D Depth-Distributed Precipitation (Rain streaks / Snow particles)
    this._initPrecipitation();
  }

  _loadTiledSurfaceTexture(url, repeatX, repeatY) {
    const tex = this._textureLoader.load(
      url,
      (loaded) => {
        loaded.wrapS = THREE.RepeatWrapping;
        loaded.wrapT = THREE.RepeatWrapping;
        loaded.repeat.set(repeatX, repeatY);
        loaded.magFilter = THREE.NearestFilter;
        loaded.minFilter = THREE.NearestFilter;
        loaded.generateMipmaps = false;
        loaded.colorSpace = THREE.SRGBColorSpace;
        loaded.needsUpdate = true;
      },
      undefined,
      () => {}
    );
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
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
    this._streetGroup.add(curbMesh);

    // Elevated Colonial Flagstone Sidewalk Terrace (y = 0.20, z = -1.72 to -9.52)
    const sidewalkMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(68, 7.8),
      makeStreetMat(sidewalkSlabTex, 1.0)
    );
    sidewalkMesh.rotation.x = -Math.PI / 2;
    sidewalkMesh.position.set(0, 0.2, -5.62);
    sidewalkMesh.renderOrder = -5;
    this._streetGroup.add(sidewalkMesh);

    // Distant Plaza Ground Apron fading into horizon fog (y = 0.0, z = -9.5 to -24.0)
    const farRoadMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(74, 14.5),
      makeStreetMat(cobbleFarTex, 0.86)
    );
    farRoadMesh.rotation.x = -Math.PI / 2;
    farRoadMesh.position.set(0, 0.0, -16.75);
    farRoadMesh.renderOrder = -6;
    this._streetGroup.add(farRoadMesh);

    this._scene.add(this._streetGroup);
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
  }

  _loadPixelTexture(url, onReady) {
    let entry = this._textureCache.get(url);
    if (!entry) {
      const tex = this._textureLoader.load(
        url,
        (loaded) => {
          loaded.magFilter = THREE.NearestFilter;
          loaded.minFilter = THREE.NearestFilter;
          loaded.generateMipmaps = false;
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
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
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

    // Multi-frame horizontal spritesheet: clone lightweight Texture wrapper so each node steps UVs independently
    const sheetTex = new THREE.Texture();
    sheetTex.wrapS = THREE.RepeatWrapping;
    sheetTex.wrapT = THREE.ClampToEdgeWrapping;
    sheetTex.repeat.set(1 / frames, 1);
    sheetTex.offset.set(0, 0);
    sheetTex.magFilter = THREE.NearestFilter;
    sheetTex.minFilter = THREE.NearestFilter;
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
      const planeMult = PLANE_TINT_MULTIPLIER[layer.depth_plane] ?? 1.0;

      // Anchor geometry at bottom-center (y = 0..1) so sprites sit cleanly on the 3D ground plane
      const geo = new THREE.PlaneGeometry(1, 1);
      geo.translate(0, 0.5, 0);

      const mat = new THREE.MeshLambertMaterial({
        color: new THREE.Color('#f5f2eb').multiplyScalar(planeMult),
        transparent: true,
        alphaTest: 0.08,
        side: THREE.DoubleSide,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(xWorld, yBase, zWorld);
      mesh.scale.set(baseHeight, baseHeight, 1);
      this._layerGroup.add(mesh);

      const frameCount = Math.max(1, Math.floor(Number(layer.frame_count ?? 1)));
      const animFps = Math.max(0, Number(layer.anim_fps ?? 6.0));
      const flipSign = Number(layer.flip_x ?? 0) === 1 ? -1 : 1;
      const ownedTextures = [];

      const planeKey = layer.depth_plane || 'STRUCTURES';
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
        mesh,
        baseX: xWorld,
        baseY: yBase,
        zWorld,
        baseHeight,
        flipSign,
        parallaxWeight: parallaxFactor,
        swayFactor: Number(layer.sway_factor || 0),
        phase: idx * 1.37,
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
        lightAnchor: { u: 0, v: 0.58, span: 0.4 },
        pointLight: null,
        baseLightIntensity: Math.max(0, Number(layer.light_intensity || 0)),
        reflectionMesh: null,
      };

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
            zWorld + 0.35
          );
        }

        // Rebuild halo sprites so bloom appears directly over actual glowing regions
        for (const oldHalo of node.haloSprites) {
          this._layerGroup.remove(oldHalo);
          oldHalo.material.dispose();
        }
        node.haloSprites = [];
        node.haloSprite = null;

        const lightHex = layer.light_color || '#d99b43';
        for (const anchor of list) {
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
          const haloDiameter = Math.max(
            baseHeight * 0.35,
            baseHeight * Math.min(1.05, Math.max(0.28, anchor.span * 2.5))
          );
          halo.userData.anchor = anchor;
          halo.position.set(
            xWorld + anchor.u * spriteW,
            yBase + anchor.v * baseHeight,
            zWorld + 0.04
          );
          halo.scale.set(haloDiameter, haloDiameter, 1);
          this._layerGroup.add(halo);
          node.haloSprites.push(halo);
        }
        node.haloSprite = node.haloSprites[0] || null;
      };

      const applyAspect = (aspect) => {
        node.spriteAspect = aspect;
        const w = baseHeight * aspect * flipSign;
        mesh.scale.set(w, baseHeight, 1);
        if (node.emissiveMesh) {
          node.emissiveMesh.scale.set(w, baseHeight, 1);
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
      };

      const spriteTex = this._loadSpriteOrSheetTexture(
        layer.sprite_path,
        frameCount,
        ownedTextures,
        applyAspect
      );
      mat.map = spriteTex;
      node.spriteTex = spriteTex;

      const glowEnabled = Number(layer.glow_enabled ?? 1) === 1;
      const resolvedEmissivePath = glowEnabled
        ? normalizeLegacyGlowPath(layer.emissive_path)
        : null;

      // Optional Practical 3D Point Light + Soft Radial Bloom Halo (suppressed if glow_enabled is off)
      if (glowEnabled && (node.baseLightIntensity > 0 || resolvedEmissivePath)) {
        const lightHex = layer.light_color || '#d99b43';
        const strength = node.baseLightIntensity > 0 ? node.baseLightIntensity : 1.1;
        node.baseLightIntensity = strength;

        const ptLight = new THREE.PointLight(lightHex, 0, 7.5, 1.8);
        this._layerGroup.add(ptLight);
        node.pointLight = ptLight;
        if (!resolvedEmissivePath) {
          applyGlowAnchors([{ u: 0, v: 0.58, span: 0.4 }]);
        }
      }

      // Optional Emissive Mask (*capiz* windows, *gasera* lamps, embers) when Night Glow is enabled
      if (resolvedEmissivePath) {
        const emGeo = new THREE.PlaneGeometry(1, 1);
        emGeo.translate(0, 0.5, 0);
        const emTex = this._loadSpriteOrSheetTexture(
          resolvedEmissivePath,
          frameCount,
          ownedTextures,
          () => {}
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
        emMesh.position.set(xWorld, yBase, zWorld + 0.015);
        emMesh.scale.set(baseHeight * node.spriteAspect * flipSign, baseHeight, 1);
        this._layerGroup.add(emMesh);
        node.emissiveMesh = emMesh;

        this._loadPixelTexture(resolvedEmissivePath, (_aspect, loadedTex) => {
          if (loadedTex && loadedTex.image) {
            applyGlowAnchors(extractGlowAnchorsFromImage(loadedTex.image, frameCount));
          }
        });
      }

      // Optional Planar Wet Ground Reflection (aligned to sidewalk y=0.20 or roadbed y=0.0)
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
        const onRaisedSidewalk =
          this._groundModel === 'COBBLESTONE_STREET' && zWorld <= -1.55 && zWorld >= -9.52;
        const refSurfaceY = onRaisedSidewalk ? 0.205 : 0.01;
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
      // Player Title / Stage: zero 3D parallax; restrained gentle breathing + subtle mouse crop-shake
      this._pointer.x += (this._pointer.targetX - this._pointer.x) * Math.min(1, dt * 4.0);
      this._pointer.y += (this._pointer.targetY - this._pointer.y) * Math.min(1, dt * 4.0);
      const breathX = Math.sin(this._elapsed * 0.32) * 0.015;
      const breathY = Math.cos(this._elapsed * 0.24) * 0.008;
      this._camera.position.set(breathX, 1.85 + breathY, 7.6);
      this._camera.lookAt(0, 1.25, -4.0);

      if (this._renderer?.domElement) {
        const cropShiftX = (-this._pointer.x * 0.42 + Math.sin(this._elapsed * 0.75) * 0.04).toFixed(3);
        const cropShiftY = (-this._pointer.y * 0.3 + Math.cos(this._elapsed * 0.6) * 0.03).toFixed(3);
        this._renderer.domElement.style.transform = `scale(1.015) translate3d(${cropShiftX}%, ${cropShiftY}%, 0)`;
      }
    }

    // Update Sky, Fog, Lights (calibrated for Three.js r187 physical 1/PI BRDF), and Damp Ground
    const skyUniforms = this._skyMesh.material.uniforms;
    skyUniforms.uZenith.value.copy(cur.skyZenith);
    skyUniforms.uMidSky.value.copy(cur.skyMid);
    skyUniforms.uHorizon.value.copy(cur.skyHorizon);
    skyUniforms.uGlow.value.copy(cur.horizonGlow);
    skyUniforms.uFlash.value = this._lightningFlash;

    this._scene.fog.color.copy(cur.fogColor);
    this._scene.fog.density = cur.fogDensity;

    this._ambientLight.color.copy(cur.ambientColor);
    this._ambientLight.intensity =
      (cur.ambientIntensity + this._lightningFlash * 0.65) * LIGHT_IRRADIANCE_SCALE;

    this._dirLight.color.copy(cur.dirColor);
    this._dirLight.intensity =
      (cur.dirIntensity + this._lightningFlash * 0.95) * LIGHT_IRRADIANCE_SCALE;
    this._dirLight.position.copy(cur.dirPos);

    this._groundMesh.material.color.copy(cur.groundColor);
    this._groundMesh.material.roughness = 0.88 - cur.wetness * 0.68;
    this._groundMesh.material.metalness = 0.06 + cur.wetness * 0.34;

    if (this._streetGroup && this._streetGroup.visible) {
      const wetDarken = 1.0 - cur.wetness * 0.26;
      for (const sm of this._streetMaterials) {
        if (sm.isMeshStandardMaterial) {
          const mult = (sm.userData.tintMult || 1.0) * wetDarken;
          sm.color.setRGB(0.9 * mult, 0.87 * mult, 0.83 * mult);
          sm.roughness = 0.82 - cur.wetness * 0.64;
          sm.metalness = 0.08 + cur.wetness * 0.36;
        }
      }
    }

    // Drift interleaved mist ribbons across Z-planes
    const windBoost = 0.4 + cur.wind * 2.2;
    for (const m of this._mistPlanes) {
      m.tex.offset.x = (m.tex.offset.x + m.speed * windBoost * dt) % 1;
      m.mat.color.copy(cur.fogColor).lerp(cur.skyHorizon, 0.35);
      m.mat.opacity = cur.mistOpacity * m.factor;
    }

    // Update 2.5D Sprite Cutouts (3-front-plane 3D parallax, spritesheet frames, wind sway, lantern flicker, reflections)
    for (const node of this._activeLayerNodes) {
      const px =
        !this._overscanMode && node.parallaxWeight > 0
          ? -this._pointer.x * 0.16 * node.parallaxWeight
          : 0;
      const py =
        !this._overscanMode && node.parallaxWeight > 0
          ? this._pointer.y * 0.05 * node.parallaxWeight
          : 0;
      const curX = node.baseX + px;
      const curY = node.baseY + py;

      node.mesh.position.x = curX;
      node.mesh.position.y = curY;
      if (node.emissiveMesh) {
        node.emissiveMesh.position.x = curX;
        node.emissiveMesh.position.y = curY;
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

      const glowStrength = cur.lanternFactor * flicker;
      if (node.emissiveMesh) {
        node.emissiveMesh.material.opacity = Math.min(1, glowStrength * 0.95);
      }
      if (node.pointLight) {
        node.pointLight.intensity = node.baseLightIntensity * glowStrength;
      }
      for (const halo of node.haloSprites) {
        halo.material.opacity = Math.min(0.75, glowStrength * 0.52);
      }
      if (node.reflectionMesh) {
        node.reflectionMesh.rotation.z = -swayAngle;
        node.reflectionMesh.material.opacity = cur.wetness * 0.28;
      }
    }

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
