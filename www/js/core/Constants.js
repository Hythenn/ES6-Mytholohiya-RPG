/**
 * Core Constants and ID Normalization Utilities
 * Layer: core/ (no upward dependencies, no DOM access)
 */

export const NUMERIC_ID_LENGTH = 8;
export const NUMERIC_ID_MIN = 1;
export const NUMERIC_ID_MAX = 99999999;
export const CODE_ID_REGEX = /^[A-Z0-9_]+$/;

/**
 * Tables explicitly excluded from the SQLite database layer.
 * Telemetry logs and narrative texts are managed via .txt files/streams.
 */
export const EXCLUDED_DB_TABLES = Object.freeze([
  'dev_telemetry_logs',
  'narrative_texts',
]);

/**
 * Legacy table name aliases accepted during external spreadsheet/database imports.
 */
export const LEGACY_TABLE_ALIASES = Object.freeze({
  session_runs: 'character_runs',
});

/**
 * Static catalog and lookup tables in strict parent-to-child creation order.
 * Note: encounters precedes faction_rivalries because faction_rivalries.rivalry_event_encounter_id
 * references encounters(encounter_id).
 */
export const STATIC_CATALOG_TABLES = Object.freeze([
  'world_time_cycles',
  'world_weathers',
  'world_environments',
  'world_environment_layers',
  'factions',
  'faction_rivalry_stance_types',
  'world_environment_actors',
  'story_arcs',
  'creatures',
  'items',
  'character_backgrounds',
  'talents',
  'shrine_boons',
  'survival_conditions',
  'encounters',
  'encounter_states',
  'encounter_transitions',
  'faction_rivalries',
  'faction_rivalry_stances',
]);

/**
 * Runtime and cross-session persistence tables in parent-to-child creation order.
 */
export const RUNTIME_TABLES = Object.freeze([
  'player_profiles',
  'character_runs',
  'codex_creatures',
  'run_faction_reputations',
  'run_talents',
  'run_inventory',
  'run_conditions',
  'run_world_tags',
  'run_encounter_history',
]);

export const ALL_DB_TABLES = Object.freeze([
  ...STATIC_CATALOG_TABLES,
  ...RUNTIME_TABLES,
]);

/**
 * Format any pure-numeric or AutoNumber ID to 8 characters (00000001..99999999).
 * @param {number|string} value
 * @returns {string}
 */
export function formatNumericId(value) {
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(num) || num < NUMERIC_ID_MIN || num > NUMERIC_ID_MAX) {
    throw new RangeError(
      `Numeric ID "${value}" must be an integer between ${NUMERIC_ID_MIN} and ${NUMERIC_ID_MAX}.`
    );
  }
  return String(num).padStart(NUMERIC_ID_LENGTH, '0');
}

/**
 * Normalize an alphanumeric/code ID to UPPER_SNAKE_CASE, or 8-char zero-padded if purely numeric.
 * @param {string|number|null|undefined} value
 * @returns {string|null}
 */
export function normalizeCodeId(value) {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = String(value).trim();
  if (!trimmed) {
    return null;
  }
  if (/^\d+$/.test(trimmed)) {
    return formatNumericId(trimmed);
  }
  const normalized = trimmed.replace(/[\s-]+/g, '_').toUpperCase();
  if (!CODE_ID_REGEX.test(normalized)) {
    throw new Error(`Invalid code ID "${value}": must match ${CODE_ID_REGEX}.`);
  }
  return normalized;
}
