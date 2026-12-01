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
export const ALLOWED_GROUND_MODELS = Object.freeze([
  'FLAT_GROUND',
  'COBBLESTONE_STREET',
]);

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
        `SELECT run_id, time_of_day_key, weather_key, environment_key, encounter_id, state_id, spirit_threat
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
        : ambientTags.includes(GROUND_COBBLESTONE_TAG)
          ? 'COBBLESTONE_STREET'
          : 'FLAT_GROUND';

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

    return {
      runId: runRow ? runRow.run_id : null,
      encounterId: runRow ? runRow.encounter_id : null,
      stateId: runRow ? runRow.state_id : null,
      spiritThreat: runRow ? Number(runRow.spirit_threat || 0) : 0,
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
}

export default ClockAndWeatherSys;
