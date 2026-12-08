/**
 * Dynamic Clock, Weather & Environment Scene Resolver
 * Layer: engine/ (depends only on core/ and data/; zero DOM or WebGL calls)
 *
 * Resolves the active atmospheric state (time_of_day_key, weather_key, environment_key,
 * ambient/time/weather/world tags) and evaluates visibility conditions for 2.5D cutouts
 * stored in world_environment_layers.
 */

import {
  WORLD_TIME_CYCLES_DATA,
  WORLD_WEATHERS_DATA,
} from '../data/world_configs.js';

export const TITLE_DEFAULT_TIME_KEY = 'SUNSET';
export const TITLE_DEFAULT_WEATHER_KEY = 'PARTLY_CLOUDY';
export const TITLE_ENV_STORAGE_KEY = 'mytholohiya_v2_title_env';
export const GROUND_COBBLESTONE_TAG = 'GROUND_COBBLESTONE_STREET';
export const GROUND_WATERFRONT_BRIDGE_TAG = 'GROUND_WATERFRONT_BRIDGE';
export const GROUND_GRASSY_TRAIL_TAG = 'GROUND_GRASSY_TRAIL';
export const GROUND_RAINFOREST_FLOOR_TAG = 'GROUND_RAINFOREST_FLOOR';
export const GROUND_MOUNTAIN_RIDGE_TAG = 'GROUND_MOUNTAIN_RIDGE';
export const GROUND_MODEL_TAG_MAP = Object.freeze({
  COBBLESTONE_STREET: GROUND_COBBLESTONE_TAG,
  WATERFRONT_BRIDGE: GROUND_WATERFRONT_BRIDGE_TAG,
  GRASSY_TRAIL: GROUND_GRASSY_TRAIL_TAG,
  RAINFOREST_FLOOR: GROUND_RAINFOREST_FLOOR_TAG,
  MOUNTAIN_RIDGE: GROUND_MOUNTAIN_RIDGE_TAG,
});
export const ALLOWED_GROUND_MODELS = Object.freeze([
  'FLAT_GROUND',
  'COBBLESTONE_STREET',
  'WATERFRONT_BRIDGE',
  'GRASSY_TRAIL',
  'RAINFOREST_FLOOR',
  'MOUNTAIN_RIDGE',
]);

export const CROWD_TIER_RANK = Object.freeze({
  EMPTY: 0,
  SPARSE: 1,
  NORMAL: 2,
  BUSTLING: 3,
});

export const CROWD_TIER_SCALE = Object.freeze({
  EMPTY: 0.0,
  SPARSE: 0.5,
  NORMAL: 1.0,
  BUSTLING: 1.65,
});

/**
 * Per-tier scene actor caps, pool multipliers, and mobile walker cadence rules.
 */
export const CROWD_TIER_BUDGETS = Object.freeze({
  EMPTY: Object.freeze({
    tier: 'EMPTY',
    stageCap: 2,
    bgCap: 0,
    poolScale: 0.0,
    respawnMult: 2.25,
    speedMult: 0.92,
    speedVariance: 0.05,
    initialOnScreenRatio: 0.25,
  }),
  SPARSE: Object.freeze({
    tier: 'SPARSE',
    stageCap: 4,
    bgCap: 3,
    poolScale: 0.5,
    respawnMult: 1.75,
    speedMult: 0.95,
    speedVariance: 0.08,
    initialOnScreenRatio: 0.35,
  }),
  NORMAL: Object.freeze({
    tier: 'NORMAL',
    stageCap: 8,
    bgCap: 7,
    poolScale: 1.0,
    respawnMult: 1.0,
    speedMult: 1.0,
    speedVariance: 0.12,
    initialOnScreenRatio: 0.55,
  }),
  BUSTLING: Object.freeze({
    tier: 'BUSTLING',
    stageCap: 14,
    bgCap: 12,
    poolScale: 1.65,
    respawnMult: 0.52,
    speedMult: 1.08,
    speedVariance: 0.16,
    initialOnScreenRatio: 0.76,
  }),
});

const CROWD_RANK_TO_TIER = Object.freeze(['EMPTY', 'SPARSE', 'NORMAL', 'BUSTLING']);

export const WET_WEATHER_KEYS = new Set([
  'DRIZZLE',
  'RAINING',
  'HEAVY_DOWNPOUR',
  'THUNDERSTORM',
  'SQUALL',
]);

export const BUILTIN_SPRITE_SHELTER_DEFAULTS = Object.freeze({
  './assets/sprites/bahay_na_bato_001.png': {
    baseScale: 1.1,
    defaultX: 0,
    defaultY: 0,
    aspectRatio: 1.0599,
    shelterZones: [{ uMin: -0.41, uMax: 0.36, vCeiling: 0.36, zReach: 0.17 }],
  },
  './assets/sprites/market_stall_001.png': {
    baseScale: 0.4,
    defaultX: 0,
    defaultY: 0.2,
    aspectRatio: 1.3681,
    shelterZones: [{ uMin: -0.44, uMax: 0.44, vCeiling: 0.66, zReach: 0.17 }],
  },
  './assets/sprites/church_001.png': {
    baseScale: 1.95,
    defaultX: 0,
    defaultY: 0.2,
    aspectRatio: 1.2759,
    shelterZones: [{ uMin: -0.18, uMax: 0.18, vCeiling: 0.32, zReach: 0.15 }],
  },
});

/**
 * Canonical built-in Atmosphere & Crowd world tags evaluated by ClockAndWeatherSys.
 */
export const BUILTIN_WORLD_TAGS = Object.freeze([
  'TAG_CURFEW',
  'TAG_FESTIVAL',
  'TAG_CROWD_EMPTY',
  'TAG_CROWD_SPARSE',
  'TAG_CROWD_NORMAL',
  'TAG_CROWD_BUSTLING',
]);

const DAY_AND_TWILIGHT_TIMES = Object.freeze([
  'DAWN',
  'SUNRISE',
  'EARLY_MORNING',
  'LATE_MORNING',
  'NOON',
  'EARLY_AFTERNOON',
  'LATE_AFTERNOON',
  'SUNSET',
  'DUSK',
]);

const DAYLIGHT_TO_DUSK_TIMES = Object.freeze([
  'SUNRISE',
  'EARLY_MORNING',
  'LATE_MORNING',
  'NOON',
  'EARLY_AFTERNOON',
  'LATE_AFTERNOON',
  'SUNSET',
  'DUSK',
]);

const PROMENADE_TIMES = Object.freeze([
  'DAWN',
  'SUNRISE',
  'EARLY_MORNING',
  'LATE_MORNING',
  'NOON',
  'EARLY_AFTERNOON',
  'LATE_AFTERNOON',
  'SUNSET',
  'DUSK',
  'EVENING',
]);

const NIGHT_WATCH_TIMES = Object.freeze([
  'DUSK',
  'NIGHT',
  'MIDNIGHT',
  'WITCHING_HOUR',
  'DAWN',
]);

/**
 * Reusable behavior and Shelter & Spawn presets for scene actors.
 */
export const ACTOR_ROLE_PRESETS = Object.freeze({
  MARKET_VENDOR: Object.freeze({
    presetKey: 'MARKET_VENDOR',
    label: 'Market Vendor (Sheltered Stall)',
    defaultName: 'Market Vendor',
    actor_category: 'STATIONARY_STAGE',
    spawner_mode: 'SINGLE',
    depth_plane: 'STAGE',
    defaultZ: 0.36,
    frame_count: 4,
    anim_fps: 5.0,
    glow_enabled: 0,
    light_color: '#d99b43',
    light_intensity: 0.0,
    max_concurrent: 1,
    spread_x: 0.0,
    direction_mode: 'BOTH',
    walk_speed: 0.85,
    respawn_min_sec: 1.5,
    respawn_max_sec: 5.0,
    casts_reflection: 1,
    spawn_chance: 1.0,
    rain_behavior: 'REQUIRE_SHELTER',
    min_crowd_tier: 'SPARSE',
    allowed_times_of_day: DAY_AND_TWILIGHT_TIMES,
    allowed_weathers: null,
    required_world_tags: null,
    forbidden_world_tags: ['TAG_CURFEW'],
    min_spirit_threat: null,
    max_spirit_threat: 65,
  }),
  IDLE_TOWNSFOLK: Object.freeze({
    presetKey: 'IDLE_TOWNSFOLK',
    label: 'Idle Townsfolk (Daytime Loiterer)',
    defaultName: 'Idle Townsfolk',
    actor_category: 'STATIONARY_STAGE',
    spawner_mode: 'SINGLE',
    depth_plane: 'STAGE',
    defaultZ: 0.31,
    frame_count: 4,
    anim_fps: 5.5,
    glow_enabled: 0,
    light_color: '#d99b43',
    light_intensity: 0.0,
    max_concurrent: 1,
    spread_x: 0.0,
    direction_mode: 'BOTH',
    walk_speed: 0.85,
    respawn_min_sec: 1.5,
    respawn_max_sec: 5.0,
    casts_reflection: 1,
    spawn_chance: 0.9,
    rain_behavior: 'HIDE_IN_RAIN',
    min_crowd_tier: 'SPARSE',
    allowed_times_of_day: DAYLIGHT_TO_DUSK_TIMES,
    allowed_weathers: null,
    required_world_tags: null,
    forbidden_world_tags: ['TAG_CURFEW'],
    min_spirit_threat: null,
    max_spirit_threat: 55,
  }),
  SHELTERED_TOWNSFOLK: Object.freeze({
    presetKey: 'SHELTERED_TOWNSFOLK',
    label: 'Sheltered Townsfolk (Under Canopy / Arcade)',
    defaultName: 'Sheltered Townsfolk',
    actor_category: 'STATIONARY_STAGE',
    spawner_mode: 'SINGLE',
    depth_plane: 'STAGE',
    defaultZ: 0.35,
    frame_count: 4,
    anim_fps: 5.5,
    glow_enabled: 0,
    light_color: '#d99b43',
    light_intensity: 0.0,
    max_concurrent: 1,
    spread_x: 0.0,
    direction_mode: 'BOTH',
    walk_speed: 0.85,
    respawn_min_sec: 1.5,
    respawn_max_sec: 5.0,
    casts_reflection: 1,
    spawn_chance: 0.95,
    rain_behavior: 'REQUIRE_SHELTER',
    min_crowd_tier: 'SPARSE',
    allowed_times_of_day: PROMENADE_TIMES,
    allowed_weathers: null,
    required_world_tags: null,
    forbidden_world_tags: ['TAG_CURFEW'],
    min_spirit_threat: null,
    max_spirit_threat: 60,
  }),
  NIGHT_WATCHMAN: Object.freeze({
    presetKey: 'NIGHT_WATCHMAN',
    label: 'Night Watchman (Lantern Patrol)',
    defaultName: 'Night Watchman',
    actor_category: 'STATIONARY_STAGE',
    spawner_mode: 'SINGLE',
    depth_plane: 'STAGE',
    defaultZ: 0.33,
    frame_count: 4,
    anim_fps: 5.0,
    glow_enabled: 1,
    light_color: '#d99b43',
    light_intensity: 0.75,
    max_concurrent: 1,
    spread_x: 0.0,
    direction_mode: 'BOTH',
    walk_speed: 0.75,
    respawn_min_sec: 2.0,
    respawn_max_sec: 6.0,
    casts_reflection: 1,
    spawn_chance: 1.0,
    rain_behavior: 'ALL_WEATHER',
    min_crowd_tier: 'EMPTY',
    allowed_times_of_day: NIGHT_WATCH_TIMES,
    allowed_weathers: null,
    required_world_tags: null,
    forbidden_world_tags: null,
    min_spirit_threat: null,
    max_spirit_threat: null,
  }),
  STREET_PEDESTRIAN: Object.freeze({
    presetKey: 'STREET_PEDESTRIAN',
    label: 'Street Pedestrian (Single Walker)',
    defaultName: 'Street Pedestrian',
    actor_category: 'MOBILE_STAGE',
    spawner_mode: 'SINGLE',
    depth_plane: 'STAGE',
    defaultZ: 0.29,
    frame_count: 6,
    anim_fps: 7.5,
    glow_enabled: 0,
    light_color: '#d99b43',
    light_intensity: 0.0,
    max_concurrent: 1,
    spread_x: 0.0,
    direction_mode: 'BOTH',
    walk_speed: 0.85,
    respawn_min_sec: 2.0,
    respawn_max_sec: 6.5,
    casts_reflection: 1,
    spawn_chance: 1.0,
    rain_behavior: 'HIDE_IN_RAIN',
    min_crowd_tier: 'SPARSE',
    allowed_times_of_day: PROMENADE_TIMES,
    allowed_weathers: null,
    required_world_tags: null,
    forbidden_world_tags: ['TAG_CURFEW'],
    min_spirit_threat: null,
    max_spirit_threat: 60,
  }),
  STREET_PEDESTRIAN_POOL: Object.freeze({
    presetKey: 'STREET_PEDESTRIAN_POOL',
    label: 'Street Pedestrian Pool (Crowd Promenade)',
    defaultName: 'Street Pedestrians',
    actor_category: 'MOBILE_STAGE',
    spawner_mode: 'POOL',
    depth_plane: 'STAGE',
    defaultZ: 0.29,
    frame_count: 6,
    anim_fps: 7.5,
    defaultPool: [
      { sprite_path: './assets/sprites/pedestrian_walk_001.png', frame_count: 6, anim_fps: 7.5, weight: 1.0 },
      { sprite_path: './assets/sprites/pedestrian_walk_002.png', frame_count: 6, anim_fps: 7.5, weight: 1.0 },
    ],
    glow_enabled: 0,
    light_color: '#d99b43',
    light_intensity: 0.0,
    max_concurrent: 2,
    spread_x: 0.0,
    direction_mode: 'BOTH',
    walk_speed: 0.85,
    respawn_min_sec: 2.0,
    respawn_max_sec: 6.5,
    casts_reflection: 1,
    spawn_chance: 1.0,
    rain_behavior: 'HIDE_IN_RAIN',
    min_crowd_tier: 'NORMAL',
    allowed_times_of_day: PROMENADE_TIMES,
    allowed_weathers: null,
    required_world_tags: null,
    forbidden_world_tags: ['TAG_CURFEW'],
    min_spirit_threat: null,
    max_spirit_threat: 60,
  }),
  RAIN_WALKER: Object.freeze({
    presetKey: 'RAIN_WALKER',
    label: 'Rain Walker (Vakol Storm Pedestrian)',
    defaultName: 'Vakol Rain Walker',
    actor_category: 'MOBILE_STAGE',
    spawner_mode: 'SINGLE',
    depth_plane: 'STAGE',
    defaultZ: 0.30,
    frame_count: 6,
    anim_fps: 8.0,
    glow_enabled: 0,
    light_color: '#d99b43',
    light_intensity: 0.0,
    max_concurrent: 1,
    spread_x: 0.0,
    direction_mode: 'BOTH',
    walk_speed: 1.05,
    respawn_min_sec: 2.5,
    respawn_max_sec: 7.0,
    casts_reflection: 1,
    spawn_chance: 1.0,
    rain_behavior: 'RAIN_ONLY',
    min_crowd_tier: 'SPARSE',
    allowed_times_of_day: PROMENADE_TIMES,
    allowed_weathers: null,
    required_world_tags: null,
    forbidden_world_tags: ['TAG_CURFEW'],
    min_spirit_threat: null,
    max_spirit_threat: 75,
  }),
  BG_CROWD_IDLE: Object.freeze({
    presetKey: 'BG_CROWD_IDLE',
    label: 'Background Crowd (Single Distant Figure)',
    defaultName: 'Background Townsfolk',
    actor_category: 'STATIONARY_BG',
    spawner_mode: 'SINGLE',
    depth_plane: 'NEAR_BG',
    defaultZ: 0.63,
    frame_count: 3,
    anim_fps: 4.0,
    glow_enabled: 0,
    light_color: '#d99b43',
    light_intensity: 0.0,
    max_concurrent: 1,
    spread_x: 0.0,
    direction_mode: 'BOTH',
    walk_speed: 0.55,
    respawn_min_sec: 1.5,
    respawn_max_sec: 5.0,
    casts_reflection: 0,
    spawn_chance: 1.0,
    rain_behavior: 'HIDE_IN_RAIN',
    min_crowd_tier: 'NORMAL',
    allowed_times_of_day: DAYLIGHT_TO_DUSK_TIMES,
    allowed_weathers: null,
    required_world_tags: null,
    forbidden_world_tags: ['TAG_CURFEW'],
    min_spirit_threat: null,
    max_spirit_threat: 55,
  }),
  BG_CROWD_CLUSTER: Object.freeze({
    presetKey: 'BG_CROWD_CLUSTER',
    label: 'Background Crowd Pool (Distant Cluster)',
    defaultName: 'Plaza Background Crowd',
    actor_category: 'STATIONARY_BG',
    spawner_mode: 'POOL',
    depth_plane: 'NEAR_BG',
    defaultZ: 0.63,
    frame_count: 3,
    anim_fps: 4.0,
    defaultPool: [
      { sprite_path: './assets/sprites/bg_crowd_idle_001.png', frame_count: 3, anim_fps: 4.0, weight: 1.0 },
      { sprite_path: './assets/sprites/bg_crowd_idle_002.png', frame_count: 3, anim_fps: 4.0, weight: 1.0 },
    ],
    glow_enabled: 0,
    light_color: '#d99b43',
    light_intensity: 0.0,
    max_concurrent: 3,
    spread_x: 2.5,
    direction_mode: 'BOTH',
    walk_speed: 0.55,
    respawn_min_sec: 1.5,
    respawn_max_sec: 5.0,
    casts_reflection: 0,
    spawn_chance: 1.0,
    rain_behavior: 'HIDE_IN_RAIN',
    min_crowd_tier: 'NORMAL',
    allowed_times_of_day: DAYLIGHT_TO_DUSK_TIMES,
    allowed_weathers: null,
    required_world_tags: null,
    forbidden_world_tags: ['TAG_CURFEW'],
    min_spirit_threat: null,
    max_spirit_threat: 55,
  }),
  BG_CROWD_WALKER: Object.freeze({
    presetKey: 'BG_CROWD_WALKER',
    label: 'Background Walker (Single Distant Walker)',
    defaultName: 'Background Walker',
    actor_category: 'MOBILE_BG',
    spawner_mode: 'SINGLE',
    depth_plane: 'NEAR_BG',
    defaultZ: 0.64,
    frame_count: 4,
    anim_fps: 5.5,
    glow_enabled: 0,
    light_color: '#d99b43',
    light_intensity: 0.0,
    max_concurrent: 1,
    spread_x: 0.0,
    direction_mode: 'BOTH',
    walk_speed: 0.55,
    respawn_min_sec: 1.5,
    respawn_max_sec: 5.0,
    casts_reflection: 0,
    spawn_chance: 1.0,
    rain_behavior: 'HIDE_IN_RAIN',
    min_crowd_tier: 'SPARSE',
    allowed_times_of_day: PROMENADE_TIMES,
    allowed_weathers: null,
    required_world_tags: null,
    forbidden_world_tags: ['TAG_CURFEW'],
    min_spirit_threat: null,
    max_spirit_threat: 60,
  }),
  BG_CROWD_WALKER_POOL: Object.freeze({
    presetKey: 'BG_CROWD_WALKER_POOL',
    label: 'Background Walker Pool (Distant Crowd Lane)',
    defaultName: 'Distant Plaza Walkers',
    actor_category: 'MOBILE_BG',
    spawner_mode: 'POOL',
    depth_plane: 'NEAR_BG',
    defaultZ: 0.64,
    frame_count: 4,
    anim_fps: 5.5,
    defaultPool: [
      { sprite_path: './assets/sprites/bg_walker_001.png', frame_count: 4, anim_fps: 5.5, weight: 1.0 },
      { sprite_path: './assets/sprites/bg_walker_002.png', frame_count: 4, anim_fps: 5.5, weight: 1.0 },
      { sprite_path: './assets/sprites/bg_walker_003.png', frame_count: 4, anim_fps: 5.5, weight: 1.0 },
    ],
    glow_enabled: 0,
    light_color: '#d99b43',
    light_intensity: 0.0,
    max_concurrent: 3,
    spread_x: 0.0,
    direction_mode: 'BOTH',
    walk_speed: 0.55,
    respawn_min_sec: 1.5,
    respawn_max_sec: 5.0,
    casts_reflection: 0,
    spawn_chance: 1.0,
    rain_behavior: 'HIDE_IN_RAIN',
    min_crowd_tier: 'SPARSE',
    allowed_times_of_day: PROMENADE_TIMES,
    allowed_weathers: null,
    required_world_tags: null,
    forbidden_world_tags: ['TAG_CURFEW'],
    min_spirit_threat: null,
    max_spirit_threat: 60,
  }),
});

/**
 * Built-in per-asset behavior and Shelter & Spawn presets for all actor sprites.
 */
export const BUILTIN_ACTOR_ASSET_PRESETS = Object.freeze({
  './assets/sprites/vendor_001.png': Object.freeze({
    ...ACTOR_ROLE_PRESETS.MARKET_VENDOR,
    defaultName: 'Market Vendor',
  }),
  './assets/sprites/townsfolk_idle_001.png': Object.freeze({
    ...ACTOR_ROLE_PRESETS.IDLE_TOWNSFOLK,
    defaultName: 'Idle Townsfolk',
  }),
  './assets/sprites/guardia_watch_001.png': Object.freeze({
    ...ACTOR_ROLE_PRESETS.NIGHT_WATCHMAN,
    defaultName: 'Night Watchman',
    emissive_path: './assets/sprites/glow_guardia_watch_001.png',
  }),
  './assets/sprites/pedestrian_walk_001.png': Object.freeze({
    ...ACTOR_ROLE_PRESETS.STREET_PEDESTRIAN,
    defaultName: 'Townsman Walker',
  }),
  './assets/sprites/pedestrian_walk_002.png': Object.freeze({
    ...ACTOR_ROLE_PRESETS.STREET_PEDESTRIAN,
    defaultName: 'Townswoman Walker',
  }),
  './assets/sprites/pedestrian_rain_001.png': Object.freeze({
    ...ACTOR_ROLE_PRESETS.RAIN_WALKER,
    defaultName: 'Vakol Rain Walker',
  }),
  './assets/sprites/bg_crowd_idle_001.png': Object.freeze({
    ...ACTOR_ROLE_PRESETS.BG_CROWD_IDLE,
    defaultName: 'Background Crowd',
  }),
  './assets/sprites/bg_crowd_idle_002.png': Object.freeze({
    ...ACTOR_ROLE_PRESETS.BG_CROWD_IDLE,
    defaultName: 'Background Crowd',
  }),
  './assets/sprites/bg_walker_001.png': Object.freeze({
    ...ACTOR_ROLE_PRESETS.BG_CROWD_WALKER,
    defaultName: 'Background Walker',
  }),
  './assets/sprites/bg_walker_002.png': Object.freeze({
    ...ACTOR_ROLE_PRESETS.BG_CROWD_WALKER,
    defaultName: 'Background Walker',
  }),
  './assets/sprites/bg_walker_003.png': Object.freeze({
    ...ACTOR_ROLE_PRESETS.BG_CROWD_WALKER,
    defaultName: 'Background Walker',
  }),
});

/**
 * Resolve the effective actor preset for a sprite asset:
 * 1) Custom saved `spriteDefaults[spritePath].actorPreset`
 * 2) Exact built-in `BUILTIN_ACTOR_ASSET_PRESETS[spritePath]`
 * 3) Automatic filename-prefix matching for future actor assets (e.g. vendor_002.png)
 */
export function resolveActorAssetPreset(spritePath, spriteDefaults = {}) {
  const sp = String(spritePath || '').trim();
  if (!sp) return null;

  const customDef =
    spriteDefaults && typeof spriteDefaults === 'object' ? spriteDefaults[sp] : null;
  const customPreset =
    customDef && customDef.actorPreset && typeof customDef.actorPreset === 'object'
      ? customDef.actorPreset
      : null;

  let base = BUILTIN_ACTOR_ASSET_PRESETS[sp] || null;
  if (!base) {
    const fname = sp.split('/').pop().toLowerCase();
    if (/^vendor_/.test(fname)) {
      base = ACTOR_ROLE_PRESETS.MARKET_VENDOR;
    } else if (/^(guardia|watch|cuadrillero)_/.test(fname)) {
      base = ACTOR_ROLE_PRESETS.NIGHT_WATCHMAN;
    } else if (/rain/.test(fname) && /^(pedestrian|walker|actor)_/.test(fname)) {
      base = ACTOR_ROLE_PRESETS.RAIN_WALKER;
    } else if (/^pedestrian_/.test(fname)) {
      base = ACTOR_ROLE_PRESETS.STREET_PEDESTRIAN;
    } else if (/^townsfolk_/.test(fname)) {
      base = ACTOR_ROLE_PRESETS.IDLE_TOWNSFOLK;
    } else if (/^bg_crowd_/.test(fname)) {
      base = ACTOR_ROLE_PRESETS.BG_CROWD_IDLE;
    } else if (/^bg_walker_/.test(fname)) {
      base = ACTOR_ROLE_PRESETS.BG_CROWD_WALKER;
    } else if (/^actor_/.test(fname)) {
      base = ACTOR_ROLE_PRESETS.IDLE_TOWNSFOLK;
    }
  }

  if (customPreset) {
    const roleBase =
      customPreset.presetKey && ACTOR_ROLE_PRESETS[customPreset.presetKey]
        ? ACTOR_ROLE_PRESETS[customPreset.presetKey]
        : base || ACTOR_ROLE_PRESETS.IDLE_TOWNSFOLK;
    return { ...roleBase, ...customPreset };
  }

  return base ? { ...base } : null;
}

function serializePresetJsonArray(val) {
  if (!val) return null;
  if (typeof val === 'string') {
    const t = val.trim();
    return t ? t : null;
  }
  if (Array.isArray(val)) {
    const cleaned = val.map((x) => String(x || '').trim()).filter(Boolean);
    return cleaned.length > 0 ? JSON.stringify(cleaned) : null;
  }
  return null;
}

/**
 * Apply an actor role/asset preset onto an actor draft or DB row.
 * Preserves existing X/Y/Scale placement when preservePlacement=true.
 */
export function applyActorPresetToRow(
  row,
  presetInput,
  {
    preservePlacement = true,
    preserveSpawnerMode = false,
    hasGlow = false,
    glowPath = null,
  } = {}
) {
  if (!row || !presetInput) return row;
  const preset =
    typeof presetInput === 'string' ? ACTOR_ROLE_PRESETS[presetInput] : presetInput;
  if (!preset) return row;

  const prevPlane = row.depth_plane;
  const nextPlane = preset.depth_plane || 'STAGE';

  row.actor_category = preset.actor_category || 'STATIONARY_STAGE';
  if (!preserveSpawnerMode && preset.spawner_mode) {
    row.spawner_mode = preset.spawner_mode;
  }
  row.depth_plane = nextPlane;

  if (!preservePlacement || prevPlane !== nextPlane || row.z_depth === undefined || row.z_depth === null) {
    row.z_depth = Number(preset.defaultZ ?? (nextPlane === 'STAGE' ? 0.31 : 0.63));
  }

  if (preset.frame_count !== undefined) {
    row.frame_count = Math.max(1, Math.floor(Number(preset.frame_count) || 1));
  }
  if (preset.anim_fps !== undefined) {
    row.anim_fps = Math.max(0, Number(preset.anim_fps ?? 6.0));
  }

  if (row.spawner_mode === 'POOL') {
    if (Array.isArray(preset.defaultPool) && preset.defaultPool.length > 0) {
      row.sprite_pool = JSON.stringify(preset.defaultPool);
      row.sprite_path = preset.defaultPool[0].sprite_path;
    } else if (row.sprite_path) {
      row.sprite_pool = JSON.stringify([
        {
          sprite_path: row.sprite_path,
          frame_count: Number(row.frame_count ?? 1),
          anim_fps: Number(row.anim_fps ?? 6.0),
          weight: 1.0,
        },
      ]);
    }
    row.max_concurrent = Math.max(2, Math.floor(Number(preset.max_concurrent ?? 3)));
    if (preset.spread_x !== undefined) {
      row.spread_x = Number(preset.spread_x ?? 0.0);
    }
  } else {
    row.sprite_pool = null;
    row.max_concurrent = 1;
    row.spread_x = 0.0;
  }

  const effectiveGlowPath = preset.emissive_path || (hasGlow ? glowPath : null) || null;
  if (effectiveGlowPath) {
    row.emissive_path = effectiveGlowPath;
    row.glow_enabled = Number(preset.glow_enabled ?? 1) === 1 ? 1 : 0;
    row.light_color = preset.light_color || '#d99b43';
    row.light_intensity =
      row.glow_enabled === 1 ? Number(preset.light_intensity ?? 0.75) : 0.0;
  } else {
    row.emissive_path = null;
    row.glow_enabled = 0;
    row.light_color = preset.light_color || '#d99b43';
    row.light_intensity = 0.0;
  }

  row.direction_mode = preset.direction_mode || 'BOTH';
  row.walk_speed = Number(preset.walk_speed ?? 0.85);
  row.respawn_min_sec = Number(preset.respawn_min_sec ?? 1.5);
  row.respawn_max_sec = Math.max(row.respawn_min_sec, Number(preset.respawn_max_sec ?? 5.0));
  row.casts_reflection = Number(preset.casts_reflection ?? (nextPlane === 'STAGE' ? 1 : 0));

  row.spawn_chance = Math.max(0, Math.min(1, Number(preset.spawn_chance ?? 1.0)));
  row.rain_behavior = preset.rain_behavior || 'HIDE_IN_RAIN';
  row.min_crowd_tier = preset.min_crowd_tier || 'SPARSE';
  row.allowed_times_of_day = serializePresetJsonArray(preset.allowed_times_of_day);
  row.allowed_weathers = serializePresetJsonArray(preset.allowed_weathers);
  row.required_world_tags = serializePresetJsonArray(preset.required_world_tags);
  row.forbidden_world_tags = serializePresetJsonArray(preset.forbidden_world_tags);
  row.min_spirit_threat =
    preset.min_spirit_threat !== null && preset.min_spirit_threat !== undefined && preset.min_spirit_threat !== ''
      ? Number(preset.min_spirit_threat)
      : null;
  row.max_spirit_threat =
    preset.max_spirit_threat !== null && preset.max_spirit_threat !== undefined && preset.max_spirit_threat !== ''
      ? Number(preset.max_spirit_threat)
      : null;

  return row;
}

function hashSeedString(str) {
  let h = 2166136261 >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function createSeededRng(seedInt) {
  let a = (Number(seedInt) >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Resolve active Crowd Bustle tier, source, reason, and per-tier budget from:
 * 1) Explicit manual override (EMPTY / SPARSE / NORMAL / BUSTLING)
 * 2) World / ambient tags (TAG_CURFEW, TAG_FESTIVAL, TAG_CROWD_*)
 * 3) Automatic Time-of-Day + Weather + Spirit Threat schedule (AUTO)
 */
export function resolveCrowdState({
  worldTags = [],
  ambientTags = [],
  explicitOverride = null,
  timeOfDayKey = TITLE_DEFAULT_TIME_KEY,
  weatherKey = TITLE_DEFAULT_WEATHER_KEY,
  spiritThreat = 0,
} = {}) {
  const normOverride = explicitOverride ? String(explicitOverride).trim().toUpperCase() : null;
  if (normOverride && normOverride !== 'AUTO' && CROWD_TIER_RANK[normOverride] !== undefined) {
    return {
      crowdTier: normOverride,
      crowdMode: normOverride,
      crowdSource: 'MANUAL',
      crowdReason: `Manual (${normOverride})`,
      budget: CROWD_TIER_BUDGETS[normOverride],
    };
  }

  const tagSet = new Set([
    ...(Array.isArray(worldTags) ? worldTags : Array.from(worldTags || [])),
    ...(Array.isArray(ambientTags) ? ambientTags : []),
  ]);
  if (tagSet.has('TAG_CURFEW')) {
    return {
      crowdTier: 'EMPTY',
      crowdMode: 'AUTO',
      crowdSource: 'TAG',
      crowdReason: 'Tag (TAG_CURFEW)',
      budget: CROWD_TIER_BUDGETS.EMPTY,
    };
  }
  if (tagSet.has('TAG_CROWD_EMPTY') || tagSet.has('CROWD_EMPTY')) {
    return {
      crowdTier: 'EMPTY',
      crowdMode: 'AUTO',
      crowdSource: 'TAG',
      crowdReason: 'Tag (TAG_CROWD_EMPTY)',
      budget: CROWD_TIER_BUDGETS.EMPTY,
    };
  }
  if (tagSet.has('TAG_FESTIVAL')) {
    return {
      crowdTier: 'BUSTLING',
      crowdMode: 'AUTO',
      crowdSource: 'TAG',
      crowdReason: 'Tag (TAG_FESTIVAL)',
      budget: CROWD_TIER_BUDGETS.BUSTLING,
    };
  }
  if (tagSet.has('TAG_CROWD_BUSTLING') || tagSet.has('CROWD_BUSTLING')) {
    return {
      crowdTier: 'BUSTLING',
      crowdMode: 'AUTO',
      crowdSource: 'TAG',
      crowdReason: 'Tag (TAG_CROWD_BUSTLING)',
      budget: CROWD_TIER_BUDGETS.BUSTLING,
    };
  }
  if (tagSet.has('TAG_CROWD_SPARSE') || tagSet.has('CROWD_SPARSE')) {
    return {
      crowdTier: 'SPARSE',
      crowdMode: 'AUTO',
      crowdSource: 'TAG',
      crowdReason: 'Tag (TAG_CROWD_SPARSE)',
      budget: CROWD_TIER_BUDGETS.SPARSE,
    };
  }
  if (tagSet.has('TAG_CROWD_NORMAL') || tagSet.has('CROWD_NORMAL')) {
    return {
      crowdTier: 'NORMAL',
      crowdMode: 'AUTO',
      crowdSource: 'TAG',
      crowdReason: 'Tag (TAG_CROWD_NORMAL)',
      budget: CROWD_TIER_BUDGETS.NORMAL,
    };
  }

  // Automatic Time-of-Day + Weather + Spirit Threat bustle calculation
  const tKey = String(timeOfDayKey || TITLE_DEFAULT_TIME_KEY).toUpperCase();
  const wKey = String(weatherKey || TITLE_DEFAULT_WEATHER_KEY).toUpperCase();
  const isDeepNight = tKey === 'MIDNIGHT' || tKey === 'WITCHING_HOUR';
  const isQuietEdge = tKey === 'DAWN' || tKey === 'SUNRISE' || tKey === 'EVENING';
  const isPeakMarket = tKey === 'LATE_MORNING' || tKey === 'LATE_AFTERNOON';
  const isGoldenSunset = tKey === 'SUNSET';

  let rank = 2; // Default daytime NORMAL
  if (isDeepNight) {
    rank = 0;
  } else if (isQuietEdge) {
    rank = 1;
  } else if (isPeakMarket) {
    rank = 3;
  } else if (isGoldenSunset) {
    rank = wKey === 'SUNSHINE' ? 3 : 2;
  }

  const isSevereStorm =
    wKey === 'HEAVY_DOWNPOUR' ||
    wKey === 'THUNDERSTORM' ||
    wKey === 'SQUALL' ||
    wKey === 'SNOWY';
  const isLightOrModWet =
    wKey === 'DRIZZLE' || wKey === 'RAINING' || wKey === 'FOGGY';
  const isGloomyDry =
    wKey === 'CLOUDY' ||
    wKey === 'OVERCAST' ||
    wKey === 'WINDY' ||
    wKey === 'HUMID_HAZE' ||
    wKey === 'MISTY';

  const minFloor = isDeepNight || isQuietEdge ? 0 : 1; // Keep SPARSE floor in daytime so sheltered vendors & rain walkers can appear
  if (isSevereStorm) {
    rank = Math.max(minFloor, rank - 2);
  } else if (isLightOrModWet) {
    rank = Math.max(minFloor, rank - 1);
  } else if (isGloomyDry && rank === 3) {
    rank = 2;
  }

  const threat = Math.max(0, Number(spiritThreat) || 0);
  if (threat >= 80) {
    rank = Math.max(0, rank - 2);
  } else if (threat >= 55) {
    rank = Math.max(minFloor, rank - 1);
  }

  const clampedRank = Math.max(0, Math.min(3, rank));
  const resolvedTier = CROWD_RANK_TO_TIER[clampedRank] || 'NORMAL';
  return {
    crowdTier: resolvedTier,
    crowdMode: 'AUTO',
    crowdSource: 'AUTO',
    crowdReason: `Auto (${tKey} + ${wKey})`,
    budget: CROWD_TIER_BUDGETS[resolvedTier],
  };
}

export function resolveCrowdTierFromTags(
  worldTags = [],
  ambientTags = [],
  explicitOverride = null,
  timeOfDayKey = TITLE_DEFAULT_TIME_KEY,
  weatherKey = TITLE_DEFAULT_WEATHER_KEY,
  spiritThreat = 0
) {
  return resolveCrowdState({
    worldTags,
    ambientTags,
    explicitOverride,
    timeOfDayKey,
    weatherKey,
    spiritThreat,
  }).crowdTier;
}

export function isWetWeather(weatherKey, weatherTags = []) {
  if (WET_WEATHER_KEYS.has(String(weatherKey || '').toUpperCase())) {
    return true;
  }
  if (Array.isArray(weatherTags)) {
    return weatherTags.some((t) => {
      const u = String(t || '').toUpperCase();
      return u === 'WET' || u === 'RAIN' || u === 'STORM';
    });
  }
  return false;
}

export function resolveGroundModelFromTags(tags = []) {
  if (!Array.isArray(tags)) return 'FLAT_GROUND';
  for (const [modelKey, tagKey] of Object.entries(GROUND_MODEL_TAG_MAP)) {
    if (tags.includes(tagKey)) return modelKey;
  }
  return 'FLAT_GROUND';
}

function parseJsonArray(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

const FALLBACK_TIME_MAP = new Map(
  WORLD_TIME_CYCLES_DATA.map((row) => [row.time_of_day_key, row])
);

const FALLBACK_WEATHER_MAP = new Map(
  WORLD_WEATHERS_DATA.map((row) => [row.weather_key, row])
);

export class ClockAndWeatherSys {
  /**
   * @param {Object} deps
   * @param {import('../data/DatabaseConnection.js').DatabaseConnection} deps.db
   * @param {import('../core/EventBus.js').EventBus} [deps.eventBus]
   */
  constructor({ db, eventBus = null }) {
    if (!db) {
      throw new Error('ClockAndWeatherSys requires DatabaseConnection.');
    }
    this._db = db;
    this._eventBus = eventBus;
    this._unsubscribers = [];
    this._lastSnapshot = null;
  }

  /**
   * Subscribe to run, clock/weather, tag, and CRUD events to emit live 'atmosphere:updated' payloads.
   * @param {() => string|null} getActiveRunId - Callback returning the currently active run_id
   */
  bindToRuntime(getActiveRunId) {
    this.unbind();
    if (!this._eventBus || typeof getActiveRunId !== 'function') {
      return;
    }

    const refresh = () => {
      const runId = getActiveRunId();
      const snapshot = this.resolveAtmosphere(runId);
      this._lastSnapshot = snapshot;
      this._eventBus.emit('atmosphere:updated', snapshot);
    };

    const events = [
      'run:started',
      'run:clock_weather',
      'run:tag_change',
      'gameloop:tick',
      'run:ended',
      'run:reset',
      'state:changed',
      'crud:created',
      'crud:updated',
      'crud:deleted',
      'crud:cleared',
      'crud:seeded',
    ];

    for (const evt of events) {
      this._unsubscribers.push(this._eventBus.on(evt, refresh));
    }
  }

  /**
   * Detach EventBus listeners.
   */
  unbind() {
    while (this._unsubscribers.length > 0) {
      const off = this._unsubscribers.pop();
      if (typeof off === 'function') off();
    }
  }

  /**
   * Return the most recently resolved atmosphere snapshot, or compute a default one.
   * @param {string|null} [runId=null]
   */
  getSnapshot(runId = null) {
    if (runId || !this._lastSnapshot) {
      this._lastSnapshot = this.resolveAtmosphere(runId);
    }
    return this._lastSnapshot;
  }

  /**
   * Resolve complete atmospheric state and visible 2.5D scene layers for a run (or idle fallback).
   * @param {string|null} [runId=null]
   * @param {{ environmentKey?: string|null, timeOfDayKey?: string|null, weatherKey?: string|null }} [overrides={}]
   */
  resolveAtmosphere(runId = null, overrides = {}) {
    let runRow = null;
    if (runId) {
      runRow = this._db.queryOne(
        `SELECT run_id, encounter_count, time_of_day_key, weather_key, environment_key, encounter_id, state_id, spirit_threat
         FROM character_runs
         WHERE run_id = ?;`,
        [runId]
      );
    }

    // Check if the active encounter_state overrides environment_key or weather_key
    let stateEnvOverride = null;
    let stateWeatherOverride = null;
    if (runRow && runRow.encounter_id && runRow.state_id) {
      const stateRow = this._db.queryOne(
        `SELECT environment_key, weather_key
         FROM encounter_states
         WHERE encounter_id = ? AND state_id = ?;`,
        [runRow.encounter_id, runRow.state_id]
      );
      if (stateRow) {
        stateEnvOverride = stateRow.environment_key || null;
        stateWeatherOverride = stateRow.weather_key || null;
      }
    }

    const environmentKey =
      overrides.environmentKey ||
      stateEnvOverride ||
      (runRow ? runRow.environment_key : null) ||
      null;
    let envRow = null;
    if (environmentKey) {
      envRow = this._db.queryOne(
        `SELECT environment_key, display_name, ambient_tags, weather_key
         FROM world_environments
         WHERE environment_key = ?;`,
        [environmentKey]
      );
    }

    const timeOfDayKey =
      overrides.timeOfDayKey ||
      (runRow && runRow.time_of_day_key) ||
      TITLE_DEFAULT_TIME_KEY;
    const weatherKey =
      overrides.weatherKey ||
      stateWeatherOverride ||
      (runRow && runRow.weather_key) ||
      TITLE_DEFAULT_WEATHER_KEY;

    const dbTimeRow = this._db.queryOne(
      `SELECT time_of_day_key, display_name, sort_order, time_tags
       FROM world_time_cycles
       WHERE time_of_day_key = ?;`,
      [timeOfDayKey]
    );
    const timeMeta = dbTimeRow || FALLBACK_TIME_MAP.get(timeOfDayKey) || {
      time_of_day_key: timeOfDayKey,
      display_name: timeOfDayKey,
      sort_order: 9,
      time_tags: '[]',
    };

    const dbWeatherRow = this._db.queryOne(
      `SELECT weather_key, display_name, sanity_modifier, weather_tags
       FROM world_weathers
       WHERE weather_key = ?;`,
      [weatherKey]
    );
    const weatherMeta = dbWeatherRow || FALLBACK_WEATHER_MAP.get(weatherKey) || {
      weather_key: weatherKey,
      display_name: weatherKey,
      sanity_modifier: 0,
      weather_tags: '[]',
    };

    const timeTags = parseJsonArray(timeMeta.time_tags);
    const weatherTags = parseJsonArray(weatherMeta.weather_tags);
    const ambientTags = envRow ? parseJsonArray(envRow.ambient_tags) : [];
    const groundModel =
      overrides.groundModel && ALLOWED_GROUND_MODELS.includes(overrides.groundModel)
        ? overrides.groundModel
        : resolveGroundModelFromTags(ambientTags);

    const activeWorldTagSet = new Set();
    if (runRow) {
      const tagRows = this._db.query(
        `SELECT tag_key FROM run_world_tags WHERE run_id = ?;`,
        [runRow.run_id]
      );
      for (const r of tagRows) {
        if (r.tag_key) activeWorldTagSet.add(r.tag_key);
      }
    }
    if (Array.isArray(overrides.worldTags)) {
      for (const t of overrides.worldTags) {
        if (t) activeWorldTagSet.add(String(t).trim());
      }
    }

    let visibleLayers = [];
    if (Array.isArray(overrides.layersOverride)) {
      visibleLayers = ClockAndWeatherSys.filterLayers(overrides.layersOverride, {
        timeOfDayKey,
        timeTags,
        weatherKey,
        weatherTags,
        activeWorldTagSet,
      });
    } else if (environmentKey) {
      visibleLayers = this._resolveVisibleLayers({
        environmentKey,
        timeOfDayKey,
        timeTags,
        weatherKey,
        weatherTags,
        activeWorldTagSet,
      });
    }

    const spiritThreat =
      overrides.spiritThreat !== undefined && overrides.spiritThreat !== null
        ? Math.max(0, Number(overrides.spiritThreat) || 0)
        : runRow
          ? Number(runRow.spirit_threat || 0)
          : 0;

    const crowdState = resolveCrowdState({
      worldTags: activeWorldTagSet,
      ambientTags,
      explicitOverride: overrides.crowdTier || null,
      timeOfDayKey,
      weatherKey,
      spiritThreat,
    });
    const crowdTier = crowdState.crowdTier;
    const crowdBudget = {
      ...crowdState.budget,
      ...(overrides.stageActorCap !== undefined && overrides.stageActorCap !== null
        ? { stageCap: Math.max(0, Math.floor(Number(overrides.stageActorCap) || 0)) }
        : {}),
      ...(overrides.bgActorCap !== undefined && overrides.bgActorCap !== null
        ? { bgCap: Math.max(0, Math.floor(Number(overrides.bgActorCap) || 0)) }
        : {}),
    };

    const activeFactionSet = new Set();
    const activeStanceSet = new Set();
    if (runRow) {
      const repRows = this._db.query(
        `SELECT faction_id, current_standing, stance_code
         FROM run_faction_reputations
         WHERE run_id = ?;`,
        [runRow.run_id]
      );
      for (const rep of repRows) {
        if (rep.faction_id && Number(rep.current_standing ?? 0) >= 0) {
          activeFactionSet.add(rep.faction_id);
        }
        if (rep.stance_code) {
          activeStanceSet.add(rep.stance_code);
        }
      }
    }
    if (overrides.factionId) {
      activeFactionSet.add(String(overrides.factionId).trim());
    }
    if (Array.isArray(overrides.factionIds)) {
      for (const f of overrides.factionIds) {
        if (f) activeFactionSet.add(String(f).trim());
      }
    }
    if (overrides.stanceCode) {
      activeStanceSet.add(String(overrides.stanceCode).trim());
    }
    if (Array.isArray(overrides.stanceCodes)) {
      for (const s of overrides.stanceCodes) {
        if (s) activeStanceSet.add(String(s).trim());
      }
    }

    const spriteDefaults = {
      ...BUILTIN_SPRITE_SHELTER_DEFAULTS,
      ...(overrides.spriteDefaults && typeof overrides.spriteDefaults === 'object'
        ? overrides.spriteDefaults
        : {}),
    };
    const shelterZones = ClockAndWeatherSys.computeShelterZones(visibleLayers, spriteDefaults);

    const encounterStep = runRow ? Number(runRow.encounter_count || 0) : 0;
    const actorSeed =
      overrides.actorSeed !== undefined && overrides.actorSeed !== null
        ? Number(overrides.actorSeed) || 0
        : hashSeedString(
            `${runRow ? runRow.run_id : 'TITLE'}|${environmentKey || 'NONE'}|${timeOfDayKey}|${weatherKey}|${encounterStep}`
          );

    const actorContext = {
      timeOfDayKey,
      timeTags,
      weatherKey,
      weatherTags,
      activeWorldTagSet,
      spiritThreat,
      crowdTier,
      crowdBudget,
      activeFactionSet,
      activeStanceSet,
      shelterZones,
      spriteDefaults,
      actorSeed,
    };

    let actorEval = {
      actors: [],
      diagnostics: {},
      summary: {
        crowdTier,
        stageSpawned: 0,
        stageCap: crowdBudget.stageCap,
        bgSpawned: 0,
        bgCap: crowdBudget.bgCap,
        totalSpawned: 0,
        totalCap: crowdBudget.stageCap + crowdBudget.bgCap,
        activeActorRows: 0,
        totalActorRows: 0,
      },
    };
    if (Array.isArray(overrides.actorsOverride)) {
      actorEval = ClockAndWeatherSys.evaluateActors(overrides.actorsOverride, actorContext);
    } else if (environmentKey) {
      const rawActors = this._db.query(
        `SELECT *
         FROM world_environment_actors
         WHERE environment_key = ?
         ORDER BY z_depth DESC, sort_order ASC, actor_id ASC;`,
        [environmentKey]
      );
      actorEval = ClockAndWeatherSys.evaluateActors(rawActors, actorContext);
    }
    const visibleActors = actorEval.actors;

    const totalSpawnedInstances = actorEval.summary.totalSpawned;
    const crowdChatterMultiplier =
      crowdTier === 'EMPTY'
        ? 0.0
        : visibleActors.length > 0
          ? Math.min(2.0, 0.25 + totalSpawnedInstances * 0.14)
          : CROWD_TIER_SCALE[crowdTier] ?? 1.0;

    return {
      runId: runRow ? runRow.run_id : null,
      encounterId: runRow ? runRow.encounter_id : null,
      stateId: runRow ? runRow.state_id : null,
      spiritThreat,
      crowdTier,
      crowdMode: crowdState.crowdMode,
      crowdSource: crowdState.crowdSource,
      crowdReason: crowdState.crowdReason,
      crowdBudget,
      crowdChatterMultiplier,
      actorSeed,
      activeFactionIds: Array.from(activeFactionSet),
      activeStanceCodes: Array.from(activeStanceSet),
      environmentKey,
      environmentName: envRow ? envRow.display_name : null,
      groundModel,
      ambientTags,
      timeOfDayKey,
      timeDisplayName: timeMeta.display_name || timeOfDayKey,
      timeTags,
      weatherKey,
      weatherDisplayName: weatherMeta.display_name || weatherKey,
      weatherTags,
      worldTags: Array.from(activeWorldTagSet),
      layers: visibleLayers,
      shelterZones,
      actors: visibleActors,
      actorDiagnostics: actorEval.diagnostics,
      actorSummary: actorEval.summary,
      visualOverrides: overrides.visualOverrides || null,
    };
  }

  /**
   * Filter an array of layer rows against active time, weather, and world-tag sets,
   * propagate parent visibility, and resolve parent-child relative transforms (_world_*).
   */
  static filterLayers(
    rawLayers,
    { timeOfDayKey, timeTags = [], weatherKey, weatherTags = [], activeWorldTagSet = new Set() }
  ) {
    if (!Array.isArray(rawLayers) || rawLayers.length === 0) {
      return [];
    }

    const timeTokens = new Set([timeOfDayKey, ...timeTags]);
    const weatherTokens = new Set([weatherKey, ...weatherTags]);

    const activeById = new Map();
    for (const layer of rawLayers) {
      if (!layer || !layer.layer_id) continue;
      if (Number(layer.is_enabled ?? 1) !== 1 || layer.schema_status === 'DEPRECATED') {
        continue;
      }

      const allowedTimes = parseJsonArray(layer.allowed_times_of_day);
      if (allowedTimes.length > 0 && !allowedTimes.some((tok) => timeTokens.has(tok))) {
        continue;
      }

      const allowedWeathers = parseJsonArray(layer.allowed_weathers);
      if (allowedWeathers.length > 0 && !allowedWeathers.some((tok) => weatherTokens.has(tok))) {
        continue;
      }

      const requiredTags = parseJsonArray(layer.required_world_tags);
      if (requiredTags.length > 0 && !requiredTags.every((tag) => activeWorldTagSet.has(tag))) {
        continue;
      }

      const forbiddenTags = parseJsonArray(layer.forbidden_world_tags);
      if (forbiddenTags.length > 0 && forbiddenTags.some((tag) => activeWorldTagSet.has(tag))) {
        continue;
      }

      activeById.set(layer.layer_id, layer);
    }

    // Propagate parent visibility & resolve hierarchical world transforms
    const allDefinedIds = new Set(rawLayers.map((l) => l && l.layer_id).filter(Boolean));
    const resolvedCache = new Map();

    const resolveNode = (layerId, visiting = new Set()) => {
      if (resolvedCache.has(layerId)) return resolvedCache.get(layerId);
      const layer = activeById.get(layerId);
      if (!layer) return null;

      const parentId = layer.parent_layer_id || null;
      if (!parentId || parentId === layerId || visiting.has(parentId)) {
        const rootOut = {
          ...layer,
          _world_x: Number(layer.x_offset ?? 0),
          _world_y: Number(layer.y_offset ?? 0),
          _world_z_depth: Math.max(0, Math.min(1, Number(layer.z_depth ?? 0.4))),
          _world_scale: Math.max(0.01, Number(layer.scale ?? 1.0)),
        };
        resolvedCache.set(layerId, rootOut);
        return rootOut;
      }

      // If parent exists in rawLayers but was filtered out/disabled, hide attached child too
      if (allDefinedIds.has(parentId) && !activeById.has(parentId)) {
        resolvedCache.set(layerId, null);
        return null;
      }

      const nextVisit = new Set(visiting);
      nextVisit.add(layerId);
      const parentResolved = resolveNode(parentId, nextVisit);
      if (!parentResolved) {
        resolvedCache.set(layerId, null);
        return null;
      }

      const pScale = parentResolved._world_scale;
      const childOut = {
        ...layer,
        _world_scale: Math.max(0.01, pScale * Number(layer.scale ?? 1.0)),
        _world_x: parentResolved._world_x + Number(layer.x_offset ?? 0) * pScale,
        _world_y: parentResolved._world_y + Number(layer.y_offset ?? 0) * pScale,
        _world_z_depth: Math.max(
          0,
          Math.min(1, parentResolved._world_z_depth + Number(layer.z_depth ?? -0.01))
        ),
      };
      resolvedCache.set(layerId, childOut);
      return childOut;
    };

    const resolvedList = [];
    for (const id of activeById.keys()) {
      const res = resolveNode(id);
      if (res) resolvedList.push(res);
    }

    return resolvedList.sort((a, b) => {
      const dz = Number(b._world_z_depth) - Number(a._world_z_depth);
      if (Math.abs(dz) > 1e-6) return dz;
      const ds = Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0);
      if (ds !== 0) return ds;
      return String(a.layer_id || '').localeCompare(String(b.layer_id || ''));
    });
  }

  /**
   * Query world_environment_layers for environmentKey and filter by active time, weather, and world tags.
   * @private
   */
  _resolveVisibleLayers({
    environmentKey,
    timeOfDayKey,
    timeTags,
    weatherKey,
    weatherTags,
    activeWorldTagSet,
  }) {
    const rawLayers = this._db.query(
      `SELECT *
       FROM world_environment_layers
       WHERE environment_key = ?
         AND is_enabled = 1
         AND schema_status <> 'DEPRECATED'
       ORDER BY z_depth DESC, sort_order ASC, layer_id ASC;`,
      [environmentKey]
    );

    return ClockAndWeatherSys.filterLayers(rawLayers, {
      timeOfDayKey,
      timeTags,
      weatherKey,
      weatherTags,
      activeWorldTagSet,
    });
  }

  /**
   * Transform per-sprite canopy overhang metadata (`shelterZones`) on visible 2D structure layers
   * into world-space 3D canopy boxes so characters can be checked physically for rain shelter.
   */
  static computeShelterZones(visibleLayers = [], spriteDefaults = {}) {
    if (!Array.isArray(visibleLayers) || visibleLayers.length === 0) {
      return [];
    }
    const mergedDefaults = {
      ...BUILTIN_SPRITE_SHELTER_DEFAULTS,
      ...(spriteDefaults && typeof spriteDefaults === 'object' ? spriteDefaults : {}),
    };

    const zones = [];
    for (const layer of visibleLayers) {
      if (!layer || !layer.sprite_path) continue;
      const def = mergedDefaults[layer.sprite_path];
      if (!def || !Array.isArray(def.shelterZones) || def.shelterZones.length === 0) {
        continue;
      }

      const worldScale = Math.max(0.01, Number(layer._world_scale ?? layer.scale ?? 1.0));
      const baseScale = Math.max(0.05, Number(def.baseScale ?? 1.0));
      const frames = Math.max(1, Math.floor(Number(layer.frame_count ?? 1)));
      const rawAspect = Math.max(0.1, Number(def.aspectRatio ?? 1.0));
      const frameAspect = rawAspect / frames;

      const baseHeight = 4.2 * baseScale * worldScale;
      const baseWidth = baseHeight * frameAspect;
      const xCenter =
        Number(layer._world_x ?? layer.x_offset ?? 0.0) + Number(def.defaultX ?? 0.0) * worldScale;
      const yBase =
        Number(layer._world_y ?? layer.y_offset ?? 0.0) + Number(def.defaultY ?? 0.0) * worldScale;
      const zNorm = Math.max(0, Math.min(1, Number(layer._world_z_depth ?? layer.z_depth ?? 0.47)));
      const flipped = Number(layer.flip_x ?? 0) === 1;

      for (const sz of def.shelterZones) {
        if (!sz || typeof sz !== 'object') continue;
        const u0 = Number(sz.uMin ?? -0.4);
        const u1 = Number(sz.uMax ?? 0.4);
        const rawMinU = Math.min(u0, u1);
        const rawMaxU = Math.max(u0, u1);
        const effUMin = flipped ? -rawMaxU : rawMinU;
        const effUMax = flipped ? -rawMinU : rawMaxU;

        const vCeiling = Math.max(0.05, Math.min(1.0, Number(sz.vCeiling ?? 0.5)));
        const zReach = Math.max(0.02, Math.min(0.4, Number(sz.zReach ?? 0.16)));

        zones.push({
          layerId: layer.layer_id,
          layerName: layer.display_name || layer.layer_id,
          spritePath: layer.sprite_path,
          worldXMin: xCenter + effUMin * baseWidth,
          worldXMax: xCenter + effUMax * baseWidth,
          worldYFloor: yBase - 0.45,
          worldYBase: yBase,
          worldYCeiling: yBase + vCeiling * baseHeight,
          zNormFront: Math.max(0, zNorm - zReach),
          zNormBack: Math.min(1, zNorm + 0.03),
          zNormLayer: zNorm,
        });
      }
    }
    return zones;
  }

  /**
   * Check whether an actor's 2.5D position (or custom walk span) sits physically beneath
   * at least one active 2D structure's shelter canopy zone.
   */
  static checkActorShelter(actor, shelterZones = [], spriteDefaults = {}) {
    if (!actor || !Array.isArray(shelterZones) || shelterZones.length === 0) {
      return { isSheltered: false, shelteredByLayerId: null, shelteredByName: null, zone: null };
    }

    const mergedDefaults = {
      ...BUILTIN_SPRITE_SHELTER_DEFAULTS,
      ...(spriteDefaults && typeof spriteDefaults === 'object' ? spriteDefaults : {}),
    };

    let primarySprite = actor.sprite_path || null;
    if (actor.spawner_mode === 'POOL' && actor.sprite_pool) {
      try {
        const pool =
          typeof actor.sprite_pool === 'string' ? JSON.parse(actor.sprite_pool) : actor.sprite_pool;
        if (Array.isArray(pool) && pool.length > 0 && pool[0]?.sprite_path) {
          primarySprite = pool[0].sprite_path;
        }
      } catch {
        // Ignore malformed pool JSON during draft editing
      }
    }

    const def = primarySprite ? mergedDefaults[primarySprite] : null;
    const actorBaseScale = Math.max(0.05, Number(def?.baseScale ?? 0.35));
    const actorScale = Math.max(0.01, Number(actor.scale ?? 1.0));
    const actorHeight = 4.2 * actorBaseScale * actorScale;
    const actorY = Number(actor.y_offset ?? 0.0) + Number(def?.defaultY ?? 0.0) * actorScale;
    const actorZ = Math.max(0, Math.min(1, Number(actor.z_depth ?? 0.31)));

    const isMobile =
      actor.actor_category === 'MOBILE_STAGE' || actor.actor_category === 'MOBILE_BG';
    if (isMobile && Number(actor.use_custom_bounds ?? 0) !== 1) {
      // Full off-screen street walkers cross exposed open space and are not roof-sheltered
      return { isSheltered: false, shelteredByLayerId: null, shelteredByName: null, zone: null };
    }

    const halfSpread = Math.max(0, Number(actor.spread_x ?? 0.0)) * 0.5;
    const actorX = Number(actor.x_offset ?? 0.0) + Number(def?.defaultX ?? 0.0) * actorScale;
    const spanXMin = isMobile ? Number(actor.min_x ?? -6.0) : actorX - halfSpread;
    const spanXMax = isMobile ? Number(actor.max_x ?? 6.0) : actorX + halfSpread;

    for (const z of shelterZones) {
      if (actorZ < z.zNormFront || actorZ > z.zNormBack) continue;
      if (actorY < z.worldYFloor || actorY + actorHeight * 0.92 > z.worldYCeiling) continue;
      if (spanXMin < z.worldXMin || spanXMax > z.worldXMax) continue;
      return {
        isSheltered: true,
        shelteredByLayerId: z.layerId,
        shelteredByName: z.layerName,
        zone: z,
      };
    }

    return { isSheltered: false, shelteredByLayerId: null, shelteredByName: null, zone: null };
  }

  /**
   * Evaluate world_environment_actors against time, weather, 2D shelter canopy zones,
   * crowd bustle tier, spirit_threat, faction/stance, world tags, slot_key mutual exclusion,
   * deterministic spawn_chance, and per-tier Stage/Background actor caps.
   * Returns { actors, diagnostics, summary }.
   */
  static evaluateActors(
    rawActors,
    {
      timeOfDayKey,
      timeTags = [],
      weatherKey,
      weatherTags = [],
      activeWorldTagSet = new Set(),
      spiritThreat = 0,
      crowdTier = 'NORMAL',
      crowdBudget = null,
      activeFactionSet = new Set(),
      activeStanceSet = new Set(),
      shelterZones = [],
      spriteDefaults = {},
      actorSeed = 1,
    } = {}
  ) {
    const budget = crowdBudget || CROWD_TIER_BUDGETS[crowdTier] || CROWD_TIER_BUDGETS.NORMAL;
    const stageCap = Math.max(0, Math.floor(Number(budget.stageCap ?? 8)));
    const bgCap = Math.max(0, Math.floor(Number(budget.bgCap ?? 7)));

    if (!Array.isArray(rawActors) || rawActors.length === 0) {
      return {
        actors: [],
        diagnostics: {},
        summary: {
          crowdTier,
          stageSpawned: 0,
          stageCap,
          bgSpawned: 0,
          bgCap,
          totalSpawned: 0,
          totalCap: stageCap + bgCap,
          activeActorRows: 0,
          totalActorRows: 0,
        },
      };
    }

    const timeTokens = new Set([timeOfDayKey, ...timeTags]);
    const weatherTokens = new Set([weatherKey, ...weatherTags]);
    const wetNow = isWetWeather(weatherKey, weatherTags);
    const activeTierRank = CROWD_TIER_RANK[crowdTier] ?? CROWD_TIER_RANK.NORMAL;
    const rng = createSeededRng(actorSeed);
    const diagnostics = {};

    const eligible = [];
    for (const actor of rawActors) {
      if (!actor || !actor.actor_id) continue;
      const shelterStatus = ClockAndWeatherSys.checkActorShelter(actor, shelterZones, spriteDefaults);
      const baseDiag = {
        isSheltered: shelterStatus.isSheltered,
        shelteredByName: shelterStatus.shelteredByName,
        spawnedCount: 0,
        requestedCount: 0,
      };

      if (Number(actor.is_enabled ?? 1) !== 1 || actor.schema_status === 'DEPRECATED') {
        diagnostics[actor.actor_id] = {
          ...baseDiag,
          status: 'DISABLED',
          code: 'DISABLED',
          badge: 'DISABLED',
          detail: 'Actor visibility toggle is OFF or status is DEPRECATED.',
        };
        continue;
      }

      // 1. Crowd bustle tier check
      const minTier = actor.min_crowd_tier || 'SPARSE';
      const reqRank = CROWD_TIER_RANK[minTier] ?? CROWD_TIER_RANK.SPARSE;
      if (activeTierRank < reqRank) {
        diagnostics[actor.actor_id] = {
          ...baseDiag,
          status: 'FILTERED',
          code: 'BUSTLE',
          badge: `BUSTLE < ${minTier}`,
          detail: `Requires Crowd Bustle ${minTier} or higher (current: ${crowdTier}).`,
        };
        continue;
      }

      // 2. Time of day check
      const allowedTimes = parseJsonArray(actor.allowed_times_of_day);
      if (allowedTimes.length > 0 && !allowedTimes.some((tok) => timeTokens.has(tok))) {
        diagnostics[actor.actor_id] = {
          ...baseDiag,
          status: 'FILTERED',
          code: 'TIME',
          badge: 'HIDDEN: TIME',
          detail: `Inactive during ${timeOfDayKey}.`,
        };
        continue;
      }

      // 3. Explicit allowed weathers check
      const allowedWeathers = parseJsonArray(actor.allowed_weathers);
      if (allowedWeathers.length > 0 && !allowedWeathers.some((tok) => weatherTokens.has(tok))) {
        diagnostics[actor.actor_id] = {
          ...baseDiag,
          status: 'FILTERED',
          code: 'WEATHER',
          badge: 'HIDDEN: WEATHER',
          detail: `Inactive during ${weatherKey}.`,
        };
        continue;
      }

      // 4. Rain & 2D Shelter Canopy check
      const rainBehavior = actor.rain_behavior || 'HIDE_IN_RAIN';
      if (rainBehavior === 'HIDE_IN_RAIN' && wetNow) {
        diagnostics[actor.actor_id] = {
          ...baseDiag,
          status: 'FILTERED',
          code: 'RAIN_HIDE',
          badge: 'HIDDEN: RAIN',
          detail: 'Hides indoors during wet weather.',
        };
        continue;
      }
      if (rainBehavior === 'RAIN_ONLY' && !wetNow) {
        diagnostics[actor.actor_id] = {
          ...baseDiag,
          status: 'FILTERED',
          code: 'RAIN_DRY',
          badge: 'RAIN ONLY',
          detail: 'Only spawns during wet/rainy weather.',
        };
        continue;
      }
      if (rainBehavior === 'REQUIRE_SHELTER' && wetNow && !shelterStatus.isSheltered) {
        diagnostics[actor.actor_id] = {
          ...baseDiag,
          status: 'FILTERED',
          code: 'NO_SHELTER',
          badge: 'NO SHELTER',
          detail: 'Requires a 2D canopy overhang during rain, but is currently exposed.',
        };
        continue;
      }

      // 5. Required & forbidden world tags
      const requiredTags = parseJsonArray(actor.required_world_tags);
      const missingTag = requiredTags.find((tag) => !activeWorldTagSet.has(tag));
      if (missingTag) {
        diagnostics[actor.actor_id] = {
          ...baseDiag,
          status: 'FILTERED',
          code: 'REQ_TAG',
          badge: 'MISSING TAG',
          detail: `Requires world tag ${missingTag}.`,
        };
        continue;
      }
      const forbiddenTags = parseJsonArray(actor.forbidden_world_tags);
      const blockingTag = forbiddenTags.find((tag) => activeWorldTagSet.has(tag));
      if (blockingTag) {
        diagnostics[actor.actor_id] = {
          ...baseDiag,
          status: 'FILTERED',
          code: 'FORB_TAG',
          badge: `TAG: ${blockingTag}`,
          detail: `Blocked by active world tag ${blockingTag}.`,
        };
        continue;
      }

      // 6. Supernatural spirit_threat bounds
      if (
        actor.min_spirit_threat !== null &&
        actor.min_spirit_threat !== undefined &&
        actor.min_spirit_threat !== '' &&
        spiritThreat < Number(actor.min_spirit_threat)
      ) {
        diagnostics[actor.actor_id] = {
          ...baseDiag,
          status: 'FILTERED',
          code: 'THREAT_LOW',
          badge: `THREAT < ${actor.min_spirit_threat}`,
          detail: `Requires Spirit Threat >= ${actor.min_spirit_threat} (current: ${spiritThreat}).`,
        };
        continue;
      }
      if (
        actor.max_spirit_threat !== null &&
        actor.max_spirit_threat !== undefined &&
        actor.max_spirit_threat !== '' &&
        spiritThreat > Number(actor.max_spirit_threat)
      ) {
        diagnostics[actor.actor_id] = {
          ...baseDiag,
          status: 'FILTERED',
          code: 'THREAT_HIGH',
          badge: `THREAT > ${actor.max_spirit_threat}`,
          detail: `Flees when Spirit Threat > ${actor.max_spirit_threat} (current: ${spiritThreat}).`,
        };
        continue;
      }

      // 7. Faction & Rivalry Stance filters
      if (actor.faction_id && !activeFactionSet.has(actor.faction_id)) {
        diagnostics[actor.actor_id] = {
          ...baseDiag,
          status: 'FILTERED',
          code: 'FACTION',
          badge: 'FACTION OFF',
          detail: `Requires active faction ${actor.faction_id}.`,
        };
        continue;
      }
      if (actor.stance_code && !activeStanceSet.has(actor.stance_code)) {
        diagnostics[actor.actor_id] = {
          ...baseDiag,
          status: 'FILTERED',
          code: 'STANCE',
          badge: 'STANCE OFF',
          detail: `Requires active rivalry stance ${actor.stance_code}.`,
        };
        continue;
      }

      const maxConc = Math.max(1, Math.min(32, Math.floor(Number(actor.max_concurrent ?? 1))));
      let effectiveConcurrent = 1;
      if (actor.spawner_mode === 'POOL' || maxConc > 1) {
        const scaleMult =
          crowdTier === 'EMPTY' ? 1.0 : CROWD_TIER_SCALE[crowdTier] ?? 1.0;
        effectiveConcurrent = Math.max(1, Math.min(32, Math.round(maxConc * scaleMult)));
      }

      eligible.push({
        ...actor,
        _is_sheltered: shelterStatus.isSheltered,
        _sheltered_by_layer_id: shelterStatus.shelteredByLayerId,
        _sheltered_by_name: shelterStatus.shelteredByName,
        _requested_concurrent: effectiveConcurrent,
        _effective_concurrent: effectiveConcurrent,
      });
    }

    // 8. Mutual-exclusion slot_key competition + spawn_chance roll
    const bySlot = new Map();
    const unslotted = [];
    for (const candidate of eligible) {
      const slot = candidate.slot_key ? String(candidate.slot_key).trim() : '';
      if (slot) {
        if (!bySlot.has(slot)) bySlot.set(slot, []);
        bySlot.get(slot).push(candidate);
      } else {
        unslotted.push(candidate);
      }
    }

    const rolled = [];
    for (const candidate of unslotted) {
      const chance = Math.max(0, Math.min(1, Number(candidate.spawn_chance ?? 1.0)));
      if (chance >= 1.0 || rng() <= chance) {
        rolled.push(candidate);
      } else {
        diagnostics[candidate.actor_id] = {
          isSheltered: candidate._is_sheltered,
          shelteredByName: candidate._sheltered_by_name,
          spawnedCount: 0,
          requestedCount: candidate._requested_concurrent,
          status: 'FILTERED',
          code: 'CHANCE_ROLL',
          badge: 'MISSED ROLL',
          detail: `Did not pass ${Math.round(chance * 100)}% spawn probability roll on current seed.`,
        };
      }
    }

    for (const [slotName, group] of bySlot.entries()) {
      const shuffled = [...group];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = shuffled[i];
        shuffled[i] = shuffled[j];
        shuffled[j] = tmp;
      }
      let winnerId = null;
      for (const candidate of shuffled) {
        if (winnerId) {
          diagnostics[candidate.actor_id] = {
            isSheltered: candidate._is_sheltered,
            shelteredByName: candidate._sheltered_by_name,
            spawnedCount: 0,
            requestedCount: candidate._requested_concurrent,
            status: 'FILTERED',
            code: 'SLOT_LOST',
            badge: 'LOST SLOT',
            detail: `Slot "${slotName}" was claimed by ${winnerId}.`,
          };
          continue;
        }
        const chance = Math.max(0, Math.min(1, Number(candidate.spawn_chance ?? 1.0)));
        if (chance >= 1.0 || rng() <= chance) {
          winnerId = candidate.actor_id;
          rolled.push(candidate);
        } else {
          diagnostics[candidate.actor_id] = {
            isSheltered: candidate._is_sheltered,
            shelteredByName: candidate._sheltered_by_name,
            spawnedCount: 0,
            requestedCount: candidate._requested_concurrent,
            status: 'FILTERED',
            code: 'CHANCE_ROLL',
            badge: 'MISSED ROLL',
            detail: `Did not pass ${Math.round(chance * 100)}% spawn probability roll for slot "${slotName}".`,
          };
        }
      }
    }

    // 9. Per-tier Stage & Background Actor Budget Allocation
    // Prioritize distinct stationary/story-anchored SINGLE actors before elastic crowd POOLs
    const priorityRank = (a) => {
      const isPool = a.spawner_mode === 'POOL' || Number(a._requested_concurrent || 1) > 1;
      const isStationary =
        a.actor_category === 'STATIONARY_STAGE' || a.actor_category === 'STATIONARY_BG';
      if (!isPool && (a.slot_key || a.faction_id || isStationary)) return 0;
      if (!isPool) return 1;
      return 2;
    };

    const prioritized = [...rolled].sort((a, b) => {
      const dp = priorityRank(a) - priorityRank(b);
      if (dp !== 0) return dp;
      const ds = Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0);
      if (ds !== 0) return ds;
      return String(a.actor_id || '').localeCompare(String(b.actor_id || ''));
    });

    let stageRemaining = stageCap;
    let bgRemaining = bgCap;
    const selected = [];

    for (const candidate of prioritized) {
      const isStagePlane =
        candidate.depth_plane === 'STAGE' ||
        candidate.actor_category === 'STATIONARY_STAGE' ||
        candidate.actor_category === 'MOBILE_STAGE';
      const avail = isStagePlane ? stageRemaining : bgRemaining;
      const req = Math.max(1, Number(candidate._requested_concurrent || 1));

      if (avail <= 0) {
        diagnostics[candidate.actor_id] = {
          isSheltered: candidate._is_sheltered,
          shelteredByName: candidate._sheltered_by_name,
          spawnedCount: 0,
          requestedCount: req,
          status: 'FILTERED',
          code: 'BUDGET_CAP',
          badge: 'BUSTLE CAP',
          detail: `${isStagePlane ? 'Stage' : 'Background'} actor cap (${isStagePlane ? stageCap : bgCap}) reached for ${crowdTier}.`,
        };
        continue;
      }

      const granted = Math.min(req, avail);
      if (isStagePlane) stageRemaining -= granted;
      else bgRemaining -= granted;

      const finalActor = {
        ...candidate,
        _effective_concurrent: granted,
        _was_budget_trimmed: granted < req,
      };
      selected.push(finalActor);

      const wasTrimmed = granted < req;
      diagnostics[candidate.actor_id] = {
        isSheltered: candidate._is_sheltered,
        shelteredByName: candidate._sheltered_by_name,
        spawnedCount: granted,
        requestedCount: req,
        status: 'ACTIVE',
        code: wasTrimmed ? 'ACTIVE_CAPPED' : 'ACTIVE',
        badge: wasTrimmed
          ? `ACTIVE x${granted}/${req}`
          : granted > 1
            ? `ACTIVE x${granted}`
            : 'ACTIVE',
        detail: wasTrimmed
          ? `Spawned ${granted} of ${req} (trimmed to fit ${crowdTier} cap).`
          : `Active (${granted} instance${granted > 1 ? 's' : ''}).`,
      };
    }

    selected.sort((a, b) => {
      const dz = Number(b.z_depth ?? 0.31) - Number(a.z_depth ?? 0.31);
      if (Math.abs(dz) > 1e-6) return dz;
      const ds = Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0);
      if (ds !== 0) return ds;
      return String(a.actor_id || '').localeCompare(String(b.actor_id || ''));
    });

    const stageSpawned = stageCap - stageRemaining;
    const bgSpawned = bgCap - bgRemaining;
    return {
      actors: selected,
      diagnostics,
      summary: {
        crowdTier,
        stageSpawned,
        stageCap,
        bgSpawned,
        bgCap,
        totalSpawned: stageSpawned + bgSpawned,
        totalCap: stageCap + bgCap,
        activeActorRows: selected.length,
        totalActorRows: rawActors.length,
      },
    };
  }

  /**
   * Filter world_environment_actors and return the active actor array.
   */
  static filterActors(rawActors, context = {}) {
    return ClockAndWeatherSys.evaluateActors(rawActors, context).actors;
  }

  /**
   * Query world_environment_actors for environmentKey and evaluate all spawn conditions.
   * @private
   */
  _resolveVisibleActors(environmentKey, actorContext) {
    const rawActors = this._db.query(
      `SELECT *
       FROM world_environment_actors
       WHERE environment_key = ?
         AND is_enabled = 1
         AND schema_status <> 'DEPRECATED'
       ORDER BY z_depth DESC, sort_order ASC, actor_id ASC;`,
      [environmentKey]
    );
    return ClockAndWeatherSys.filterActors(rawActors, actorContext);
  }
}

export default ClockAndWeatherSys;
