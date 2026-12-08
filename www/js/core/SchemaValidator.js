/**
 * Canonical Schema Contract, DDL, Indexes, Triggers & Record Validator
 * Layer: core/ (depends only on core/Constants.js and core/IdValidator.js; zero DOM access)
 *
 * Single authoritative source of truth for all 26 SQLite tables (17 static + 9 runtime):
 * - Paired PK/FK field naming (<parent_pk> by default; <role>_<parent_pk> only on multi-FK/self-FK collisions)
 * - Enforced Foreign Keys (with ON DELETE / ON UPDATE actions & DEFERRABLE INITIALLY DEFERRED)
 * - SQLite STRICT tables, CHECK constraints, json_valid() checks, and UNIQUE constraints
 * - Secondary indexes and cross-row integrity triggers
 */

import {
  ALL_DB_TABLES,
  EXCLUDED_DB_TABLES,
} from './Constants.js';
import { IdValidator } from './IdValidator.js';

export const ALLOWED_SCHEMA_STATUSES = Object.freeze(['DRAFT', 'PUBLISHED', 'DEPRECATED']);
export const DEPTH_PLANE_BANDS = Object.freeze({
  FG_NEAR: { label: 'Foreground 1 (Nearest)', minZ: 0.0, maxZ: 0.07, defaultZ: 0.03 },
  FG_MID: { label: 'Foreground 2 (Mid)', minZ: 0.08, maxZ: 0.14, defaultZ: 0.11 },
  FG_FAR: { label: 'Foreground 3 (Far)', minZ: 0.15, maxZ: 0.22, defaultZ: 0.18 },
  STAGE: { label: 'Stage', minZ: 0.25, maxZ: 0.38, defaultZ: 0.31 },
  STRUCTURES: { label: 'Structures', minZ: 0.4, maxZ: 0.54, defaultZ: 0.47 },
  NEAR_BG: { label: 'Near Background', minZ: 0.58, maxZ: 0.72, defaultZ: 0.65 },
  FAR_BG: { label: 'Far Background', minZ: 0.75, maxZ: 0.88, defaultZ: 0.81 },
  HORIZON: { label: 'Distant Horizon', minZ: 0.9, maxZ: 1.0, defaultZ: 0.95 },
});
export const ALLOWED_DEPTH_PLANES = Object.freeze(Object.keys(DEPTH_PLANE_BANDS));
export const ALLOWED_ACTOR_CATEGORIES = Object.freeze([
  'STATIONARY_STAGE',
  'MOBILE_STAGE',
  'STATIONARY_BG',
  'MOBILE_BG',
]);
export const ALLOWED_ACTOR_DEPTH_PLANES = Object.freeze(['STAGE', 'NEAR_BG', 'FAR_BG']);
export const ALLOWED_SPAWNER_MODES = Object.freeze(['SINGLE', 'POOL']);
export const ALLOWED_RAIN_BEHAVIORS = Object.freeze([
  'HIDE_IN_RAIN',
  'REQUIRE_SHELTER',
  'ALL_WEATHER',
  'RAIN_ONLY',
]);
export const ALLOWED_CROWD_TIERS = Object.freeze(['EMPTY', 'SPARSE', 'NORMAL', 'BUSTLING']);
export const ALLOWED_WALK_DIRECTIONS = Object.freeze(['LEFT', 'RIGHT', 'BOTH']);
export const ALLOWED_STATE_TYPES = Object.freeze([
  'NARRATIVE',
  'TIMED_REFLEX',
  'INVESTIGATION',
  'RITUAL_SEQUENCE',
  'COMBAT_TRIGGER',
  'EXIT',
]);
export const ALLOWED_TRIGGER_MODES = Object.freeze([
  'AUTO_CONDITION',
  'PLAYER_CHOICE',
  'TIMEOUT',
  'COMBAT_RESULT',
]);
export const ALLOWED_EXIT_RESOLUTION_STATUSES = Object.freeze([
  'RESOLVED',
  'UNRESOLVED',
  'FLED',
  'LOCKED',
  'ABANDONED',
  'DEFEATED',
  'DORMANT',
  'ESCALATED',
]);

/**
 * Canonical metadata map for all 26 SQLite tables.
 */
export const TABLE_SCHEMAS = Object.freeze({
  world_time_cycles: {
    category: 'static',
    primaryKeys: ['time_of_day_key'],
    displayNameColumn: 'display_name',
    columns: [
      { name: 'time_of_day_key', type: 'TEXT', maxLength: 16, required: true, idDomain: 'WORLD_TIME_CYCLE' },
      { name: 'display_name', type: 'TEXT', maxLength: 64, required: true },
      { name: 'sort_order', type: 'INTEGER', required: true },
      { name: 'next_time_of_day_key', type: 'TEXT', maxLength: 16, required: false, idDomain: 'WORLD_TIME_CYCLE' },
      { name: 'time_tags', type: 'JSON', required: false },
    ],
    foreignKeys: [
      {
        columns: ['next_time_of_day_key'],
        refTable: 'world_time_cycles',
        refColumns: ['time_of_day_key'],
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
        deferrable: true,
      },
    ],
  },

  world_weathers: {
    category: 'static',
    primaryKeys: ['weather_key'],
    displayNameColumn: 'display_name',
    columns: [
      { name: 'weather_key', type: 'TEXT', maxLength: 24, required: true, idDomain: 'WORLD_WEATHER' },
      { name: 'display_name', type: 'TEXT', maxLength: 80, required: true },
      { name: 'description_text_group_id', type: 'TEXT', maxLength: 64, required: false, isId: true },
      { name: 'base_weight', type: 'INTEGER', required: true, defaultValue: 1, min: 0 },
      { name: 'sanity_modifier', type: 'INTEGER', required: true, defaultValue: 0 },
      { name: 'weather_tags', type: 'JSON', required: false },
    ],
    foreignKeys: [],
  },

  world_environments: {
    category: 'static',
    primaryKeys: ['environment_key'],
    displayNameColumn: 'display_name',
    columns: [
      { name: 'environment_key', type: 'TEXT', maxLength: 32, required: true, idDomain: 'WORLD_ENVIRONMENT' },
      { name: 'display_name', type: 'TEXT', maxLength: 80, required: true },
      { name: 'description_text_group_id', type: 'TEXT', maxLength: 64, required: false, isId: true },
      { name: 'ambient_tags', type: 'JSON', required: false },
      { name: 'weather_key', type: 'TEXT', maxLength: 24, required: false, idDomain: 'WORLD_WEATHER' },
    ],
    foreignKeys: [
      {
        columns: ['weather_key'],
        refTable: 'world_weathers',
        refColumns: ['weather_key'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
    ],
  },

  world_environment_layers: {
    category: 'static',
    primaryKeys: ['layer_id'],
    displayNameColumn: 'display_name',
    columns: [
      { name: 'layer_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'WORLD_ENVIRONMENT_LAYER' },
      { name: 'environment_key', type: 'TEXT', maxLength: 32, required: true, idDomain: 'WORLD_ENVIRONMENT' },
      { name: 'parent_layer_id', type: 'TEXT', maxLength: 64, required: false, idDomain: 'WORLD_ENVIRONMENT_LAYER' },
      { name: 'display_name', type: 'TEXT', maxLength: 80, required: true },
      { name: 'depth_plane', type: 'TEXT', maxLength: 24, required: true, defaultValue: 'STRUCTURES', enumValues: ALLOWED_DEPTH_PLANES },
      { name: 'z_depth', type: 'REAL', required: true, defaultValue: 0.47, min: -1, max: 1 },
      { name: 'x_offset', type: 'REAL', required: true, defaultValue: 0.0 },
      { name: 'y_offset', type: 'REAL', required: true, defaultValue: 0.0 },
      { name: 'scale', type: 'REAL', required: true, defaultValue: 1.0, minExclusive: 0 },
      { name: 'sort_order', type: 'INTEGER', required: true, defaultValue: 0 },
      { name: 'sprite_path', type: 'TEXT', maxLength: 255, required: true },
      { name: 'emissive_path', type: 'TEXT', maxLength: 255, required: false },
      { name: 'glow_enabled', type: 'BOOLEAN', required: true, defaultValue: 1 },
      { name: 'frame_count', type: 'INTEGER', required: true, defaultValue: 1, min: 1, max: 64 },
      { name: 'anim_fps', type: 'REAL', required: true, defaultValue: 6.0, min: 0, max: 60 },
      { name: 'light_color', type: 'TEXT', maxLength: 16, required: false },
      { name: 'light_intensity', type: 'REAL', required: true, defaultValue: 0.0, min: 0 },
      { name: 'sway_factor', type: 'REAL', required: true, defaultValue: 0.0, min: 0, max: 2 },
      { name: 'casts_reflection', type: 'BOOLEAN', required: true, defaultValue: 1 },
      { name: 'flip_x', type: 'BOOLEAN', required: true, defaultValue: 0 },
      { name: 'brightness', type: 'REAL', required: true, defaultValue: 50, min: 0, max: 100 },
      { name: 'opacity', type: 'REAL', required: true, defaultValue: 1.0, min: 0, max: 1 },
      { name: 'allowed_times_of_day', type: 'JSON', required: false },
      { name: 'allowed_weathers', type: 'JSON', required: false },
      { name: 'required_world_tags', type: 'JSON', required: false },
      { name: 'forbidden_world_tags', type: 'JSON', required: false },
      { name: 'is_enabled', type: 'BOOLEAN', required: true, defaultValue: 1 },
      { name: 'schema_status', type: 'TEXT', maxLength: 16, required: true, defaultValue: 'DRAFT', enumValues: ALLOWED_SCHEMA_STATUSES },
      { name: 'dev_notes', type: 'TEXT', required: false },
    ],
    foreignKeys: [
      {
        columns: ['environment_key'],
        refTable: 'world_environments',
        refColumns: ['environment_key'],
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['parent_layer_id'],
        refTable: 'world_environment_layers',
        refColumns: ['layer_id'],
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
        deferrable: true,
      },
    ],
  },

  factions: {
    category: 'static',
    primaryKeys: ['faction_id'],
    displayNameColumn: 'display_name',
    columns: [
      { name: 'faction_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'FACTION' },
      { name: 'display_name', type: 'TEXT', maxLength: 80, required: true },
      { name: 'group_category', type: 'TEXT', maxLength: 32, required: true },
      { name: 'region_origin', type: 'TEXT', maxLength: 48, required: false },
      { name: 'default_standing', type: 'INTEGER', required: true, defaultValue: 0 },
      { name: 'description_text_group_id', type: 'TEXT', maxLength: 64, required: false, isId: true },
      { name: 'standing_thresholds', type: 'JSON', required: false },
      { name: 'schema_status', type: 'TEXT', maxLength: 16, required: true, defaultValue: 'DRAFT', enumValues: ALLOWED_SCHEMA_STATUSES },
      { name: 'dev_notes', type: 'TEXT', required: false },
      { name: 'rival_threshold_gap_pct', type: 'REAL', required: false, min: 0, max: 100 },
      { name: 'rivalry_path_flags', type: 'JSON', required: false },
    ],
    foreignKeys: [],
  },

  faction_rivalry_stance_types: {
    category: 'static',
    primaryKeys: ['stance_code'],
    displayNameColumn: 'display_name',
    columns: [
      { name: 'stance_code', type: 'TEXT', maxLength: 32, required: true, idDomain: 'RIVALRY_STANCE' },
      { name: 'display_name', type: 'TEXT', maxLength: 64, required: true },
      { name: 'description', type: 'TEXT', required: false },
    ],
    foreignKeys: [],
  },

  world_environment_actors: {
    category: 'static',
    primaryKeys: ['actor_id'],
    displayNameColumn: 'display_name',
    columns: [
      { name: 'actor_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'WORLD_ENVIRONMENT_ACTOR' },
      { name: 'environment_key', type: 'TEXT', maxLength: 32, required: true, idDomain: 'WORLD_ENVIRONMENT' },
      { name: 'display_name', type: 'TEXT', maxLength: 80, required: true },
      { name: 'actor_category', type: 'TEXT', maxLength: 24, required: true, defaultValue: 'STATIONARY_STAGE', enumValues: ALLOWED_ACTOR_CATEGORIES },
      { name: 'spawner_mode', type: 'TEXT', maxLength: 16, required: true, defaultValue: 'SINGLE', enumValues: ALLOWED_SPAWNER_MODES },
      { name: 'depth_plane', type: 'TEXT', maxLength: 24, required: true, defaultValue: 'STAGE', enumValues: ALLOWED_ACTOR_DEPTH_PLANES },
      { name: 'z_depth', type: 'REAL', required: true, defaultValue: 0.31, min: 0, max: 1 },
      { name: 'x_offset', type: 'REAL', required: true, defaultValue: 0.0 },
      { name: 'y_offset', type: 'REAL', required: true, defaultValue: 0.0 },
      { name: 'scale', type: 'REAL', required: true, defaultValue: 1.0, minExclusive: 0 },
      { name: 'sort_order', type: 'INTEGER', required: true, defaultValue: 0 },
      { name: 'sprite_path', type: 'TEXT', maxLength: 255, required: false },
      { name: 'emissive_path', type: 'TEXT', maxLength: 255, required: false },
      { name: 'glow_enabled', type: 'BOOLEAN', required: true, defaultValue: 1 },
      { name: 'light_color', type: 'TEXT', maxLength: 16, required: false },
      { name: 'light_intensity', type: 'REAL', required: true, defaultValue: 0.0, min: 0 },
      { name: 'frame_count', type: 'INTEGER', required: true, defaultValue: 1, min: 1, max: 64 },
      { name: 'anim_fps', type: 'REAL', required: true, defaultValue: 6.0, min: 0, max: 60 },
      { name: 'sprite_pool', type: 'JSON', required: false },
      { name: 'max_concurrent', type: 'INTEGER', required: true, defaultValue: 1, min: 1, max: 32 },
      { name: 'spread_x', type: 'REAL', required: true, defaultValue: 0.0, min: 0, max: 20 },
      { name: 'direction_mode', type: 'TEXT', maxLength: 16, required: true, defaultValue: 'BOTH', enumValues: ALLOWED_WALK_DIRECTIONS },
      { name: 'walk_speed', type: 'REAL', required: true, defaultValue: 0.85, min: 0.05, max: 8.0 },
      { name: 'respawn_min_sec', type: 'REAL', required: true, defaultValue: 1.5, min: 0, max: 120 },
      { name: 'respawn_max_sec', type: 'REAL', required: true, defaultValue: 5.0, min: 0, max: 180 },
      { name: 'use_custom_bounds', type: 'BOOLEAN', required: true, defaultValue: 0 },
      { name: 'min_x', type: 'REAL', required: true, defaultValue: -6.0 },
      { name: 'max_x', type: 'REAL', required: true, defaultValue: 6.0 },
      { name: 'flip_x', type: 'BOOLEAN', required: true, defaultValue: 0 },
      { name: 'casts_reflection', type: 'BOOLEAN', required: true, defaultValue: 1 },
      { name: 'brightness', type: 'REAL', required: true, defaultValue: 50, min: 0, max: 100 },
      { name: 'opacity', type: 'REAL', required: true, defaultValue: 1.0, min: 0, max: 1 },
      { name: 'slot_key', type: 'TEXT', maxLength: 48, required: false, isId: true },
      { name: 'spawn_chance', type: 'REAL', required: true, defaultValue: 1.0, min: 0, max: 1 },
      { name: 'rain_behavior', type: 'TEXT', maxLength: 24, required: true, defaultValue: 'HIDE_IN_RAIN', enumValues: ALLOWED_RAIN_BEHAVIORS },
      { name: 'min_crowd_tier', type: 'TEXT', maxLength: 16, required: true, defaultValue: 'SPARSE', enumValues: ALLOWED_CROWD_TIERS },
      { name: 'allowed_times_of_day', type: 'JSON', required: false },
      { name: 'allowed_weathers', type: 'JSON', required: false },
      { name: 'required_world_tags', type: 'JSON', required: false },
      { name: 'forbidden_world_tags', type: 'JSON', required: false },
      { name: 'min_spirit_threat', type: 'INTEGER', required: false, min: 0 },
      { name: 'max_spirit_threat', type: 'INTEGER', required: false, min: 0 },
      { name: 'faction_id', type: 'TEXT', maxLength: 64, required: false, idDomain: 'FACTION' },
      { name: 'stance_code', type: 'TEXT', maxLength: 32, required: false, idDomain: 'RIVALRY_STANCE' },
      { name: 'is_enabled', type: 'BOOLEAN', required: true, defaultValue: 1 },
      { name: 'schema_status', type: 'TEXT', maxLength: 16, required: true, defaultValue: 'DRAFT', enumValues: ALLOWED_SCHEMA_STATUSES },
      { name: 'dev_notes', type: 'TEXT', required: false },
    ],
    foreignKeys: [
      {
        columns: ['environment_key'],
        refTable: 'world_environments',
        refColumns: ['environment_key'],
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['faction_id'],
        refTable: 'factions',
        refColumns: ['faction_id'],
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['stance_code'],
        refTable: 'faction_rivalry_stance_types',
        refColumns: ['stance_code'],
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
    ],
  },

  story_arcs: {
    category: 'static',
    primaryKeys: ['arc_id'],
    displayNameColumn: 'internal_name',
    columns: [
      { name: 'arc_id', type: 'TEXT', maxLength: 48, required: true, idDomain: 'STORY_ARC' },
      { name: 'main_loop_id', type: 'TEXT', maxLength: 48, required: true, isId: true },
      { name: 'internal_name', type: 'TEXT', maxLength: 64, required: true },
      { name: 'description_text_group_id', type: 'TEXT', maxLength: 64, required: true, isId: true },
      { name: 'min_encounter_count', type: 'INTEGER', required: false, min: 0 },
      { name: 'max_encounter_count', type: 'INTEGER', required: false, min: 0 },
      { name: 'environment_key', type: 'TEXT', maxLength: 32, required: true, idDomain: 'WORLD_ENVIRONMENT' },
      { name: 'arc_weight_multiplier', type: 'REAL', required: false, defaultValue: 1.0, min: 0 },
      { name: 'is_enabled', type: 'BOOLEAN', required: true, defaultValue: 1 },
      { name: 'schema_status', type: 'TEXT', maxLength: 16, required: true, defaultValue: 'DRAFT', enumValues: ALLOWED_SCHEMA_STATUSES },
      { name: 'dev_notes', type: 'TEXT', required: false },
    ],
    foreignKeys: [
      {
        columns: ['environment_key'],
        refTable: 'world_environments',
        refColumns: ['environment_key'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
    ],
  },

  creatures: {
    category: 'static',
    primaryKeys: ['creature_id'],
    displayNameColumn: 'name',
    columns: [
      { name: 'creature_id', type: 'TEXT', maxLength: 48, required: true, idDomain: 'CREATURE' },
      { name: 'name', type: 'TEXT', maxLength: 64, required: true },
      { name: 'subtitle_aliases', type: 'TEXT', maxLength: 128, required: false },
      { name: 'region_origin', type: 'TEXT', maxLength: 64, required: true },
      { name: 'creature_archetype', type: 'TEXT', maxLength: 32, required: true },
      { name: 'elemental_domicile', type: 'TEXT', maxLength: 16, required: true },
      { name: 'attitude', type: 'TEXT', maxLength: 16, required: true },
      { name: 'base_threat_rating', type: 'INTEGER', required: true, min: 0 },
      { name: 'primary_checks', type: 'JSON', required: true, defaultValue: '[]' },
      { name: 'wards_and_counters', type: 'JSON', required: true, defaultValue: '[]' },
      { name: 'attributes_traits', type: 'JSON', required: true, defaultValue: '[]' },
      { name: 'director_tags', type: 'JSON', required: true, defaultValue: '[]' },
      { name: 'combat_profile_id', type: 'TEXT', maxLength: 48, required: false, isId: true },
      { name: 'lore_text_group_id', type: 'TEXT', maxLength: 64, required: true, isId: true },
      { name: 'faction_id', type: 'TEXT', maxLength: 64, required: false, idDomain: 'FACTION' },
      { name: 'schema_status', type: 'TEXT', maxLength: 16, required: true, defaultValue: 'DRAFT', enumValues: ALLOWED_SCHEMA_STATUSES },
      { name: 'dev_notes', type: 'TEXT', required: false },
    ],
    foreignKeys: [
      {
        columns: ['faction_id'],
        refTable: 'factions',
        refColumns: ['faction_id'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
    ],
  },

  items: {
    category: 'static',
    primaryKeys: ['item_id'],
    displayNameColumn: 'name',
    columns: [
      { name: 'item_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'ITEM' },
      { name: 'name', type: 'TEXT', maxLength: 80, required: true },
      { name: 'description_text_group_id', type: 'TEXT', maxLength: 64, required: false, isId: true },
      { name: 'item_category', type: 'TEXT', maxLength: 32, required: true },
      { name: 'equip_slot', type: 'TEXT', maxLength: 24, required: false },
      { name: 'base_value', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'max_stack', type: 'INTEGER', required: true, defaultValue: 1, min: 1 },
      { name: 'default_flags', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'stat_modifiers', type: 'JSON', required: false },
      { name: 'use_effect', type: 'JSON', required: false },
      { name: 'schema_status', type: 'TEXT', maxLength: 16, required: true, defaultValue: 'DRAFT', enumValues: ALLOWED_SCHEMA_STATUSES },
      { name: 'dev_notes', type: 'TEXT', required: false },
    ],
    foreignKeys: [],
  },

  character_backgrounds: {
    category: 'static',
    primaryKeys: ['background_id'],
    displayNameColumn: 'name',
    columns: [
      { name: 'background_id', type: 'TEXT', maxLength: 48, required: true, idDomain: 'BACKGROUND' },
      { name: 'name', type: 'TEXT', maxLength: 64, required: true },
      { name: 'description_text_group_id', type: 'TEXT', maxLength: 64, required: false, isId: true },
      { name: 'base_hp', type: 'INTEGER', required: true, min: 1 },
      { name: 'base_coins', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'base_stats', type: 'JSON', required: true, defaultValue: '{}' },
      { name: 'starting_items', type: 'JSON', required: true, defaultValue: '[]' },
      { name: 'starting_tags', type: 'JSON', required: true, defaultValue: '[]' },
      { name: 'passive_trait_name', type: 'TEXT', maxLength: 64, required: true },
      { name: 'passive_trait_effect', type: 'JSON', required: true, defaultValue: '{}' },
    ],
    foreignKeys: [],
  },

  talents: {
    category: 'static',
    primaryKeys: ['talent_id'],
    displayNameColumn: 'name',
    columns: [
      { name: 'talent_id', type: 'TEXT', maxLength: 48, required: true, idDomain: 'TALENT' },
      { name: 'name', type: 'TEXT', maxLength: 64, required: true },
      { name: 'description_text_group_id', type: 'TEXT', maxLength: 64, required: true, isId: true },
      { name: 'category', type: 'TEXT', maxLength: 24, required: true },
      { name: 'stat_bonuses', type: 'JSON', required: true, defaultValue: '{}' },
      { name: 'passive_effects', type: 'JSON', required: true, defaultValue: '[]' },
      { name: 'granted_tags', type: 'JSON', required: true, defaultValue: '[]' },
      { name: 'schema_status', type: 'TEXT', maxLength: 16, required: true, defaultValue: 'DRAFT', enumValues: ALLOWED_SCHEMA_STATUSES },
      { name: 'dev_notes', type: 'TEXT', required: false },
    ],
    foreignKeys: [],
  },

  shrine_boons: {
    category: 'static',
    primaryKeys: ['boon_id'],
    displayNameColumn: 'name',
    columns: [
      { name: 'boon_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'SHRINE_BOON' },
      { name: 'name', type: 'TEXT', maxLength: 80, required: true },
      { name: 'description_text_group_id', type: 'TEXT', maxLength: 64, required: false, isId: true },
      { name: 'coin_cost', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'sanity_cost', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'granted_tag', type: 'TEXT', maxLength: 64, required: false, isId: true },
      { name: 'boon_effect', type: 'JSON', required: false },
      { name: 'schema_status', type: 'TEXT', maxLength: 16, required: true, defaultValue: 'DRAFT', enumValues: ALLOWED_SCHEMA_STATUSES },
      { name: 'dev_notes', type: 'TEXT', required: false },
    ],
    foreignKeys: [],
  },

  survival_conditions: {
    category: 'static',
    primaryKeys: ['condition_id'],
    displayNameColumn: 'name',
    columns: [
      { name: 'condition_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'SURVIVAL_CONDITION' },
      { name: 'name', type: 'TEXT', maxLength: 80, required: true },
      { name: 'description_text_group_id', type: 'TEXT', maxLength: 64, required: false, isId: true },
      { name: 'severity_cap', type: 'INTEGER', required: true, defaultValue: 3, min: 1 },
      { name: 'tick_timing', type: 'TEXT', maxLength: 24, required: true },
      { name: 'tick_effect', type: 'JSON', required: false },
      { name: 'stat_penalties', type: 'JSON', required: false },
      { name: 'cure_tags', type: 'JSON', required: false },
    ],
    foreignKeys: [],
  },

  encounters: {
    category: 'static',
    primaryKeys: ['encounter_id'],
    columns: [
      { name: 'encounter_id', type: 'TEXT', maxLength: 48, required: true, idDomain: 'ENCOUNTER' },
      { name: 'arc_id', type: 'TEXT', maxLength: 48, required: false, idDomain: 'STORY_ARC' },
      { name: 'creature_id', type: 'TEXT', maxLength: 48, required: false, idDomain: 'CREATURE' },
      { name: 'state_id', type: 'TEXT', maxLength: 64, required: false, idDomain: 'ENCOUNTER_STATE' },
      { name: 'hook_text_group_id', type: 'TEXT', maxLength: 64, required: true, isId: true },
      { name: 'is_global_random', type: 'BOOLEAN', required: true, defaultValue: 0 },
      { name: 'default_cooldown', type: 'INTEGER', required: false, defaultValue: 0, min: 0 },
      { name: 'min_encounter_count', type: 'INTEGER', required: false, min: 0 },
      { name: 'max_encounter_count', type: 'INTEGER', required: false, min: 0 },
      { name: 'location_label', type: 'TEXT', maxLength: 64, required: true },
      { name: 'environment', type: 'TEXT', maxLength: 32, required: true },
      { name: 'allowed_weathers', type: 'JSON', required: true, defaultValue: '[]' },
      { name: 'allowed_times_of_day', type: 'JSON', required: true, defaultValue: '[]' },
      { name: 'strict_atmosphere', type: 'BOOLEAN', required: true, defaultValue: 0 },
      { name: 'base_weight', type: 'REAL', required: false, defaultValue: 1.0, min: 0 },
      { name: 'allowed_prior_statuses', type: 'JSON', required: true, defaultValue: '[]' },
      { name: 'required_world_tags', type: 'JSON', required: true, defaultValue: '[]' },
      { name: 'forbidden_world_tags', type: 'JSON', required: true, defaultValue: '[]' },
      { name: 'tag_weight_multipliers', type: 'JSON', required: true, defaultValue: '{}' },
      { name: 'sanity_weight_curve', type: 'JSON', required: true, defaultValue: '{}' },
      { name: 'initial_local_vars', type: 'JSON', required: true, defaultValue: '{}' },
      { name: 'environment_key', type: 'TEXT', maxLength: 32, required: false, idDomain: 'WORLD_ENVIRONMENT' },
      { name: 'faction_id', type: 'TEXT', maxLength: 64, required: false, idDomain: 'FACTION' },
      { name: 'schema_status', type: 'TEXT', maxLength: 16, required: true, defaultValue: 'DRAFT', enumValues: ALLOWED_SCHEMA_STATUSES },
      { name: 'dev_notes', type: 'TEXT', required: false },
    ],
    foreignKeys: [
      {
        columns: ['arc_id'],
        refTable: 'story_arcs',
        refColumns: ['arc_id'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['creature_id'],
        refTable: 'creatures',
        refColumns: ['creature_id'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['environment_key'],
        refTable: 'world_environments',
        refColumns: ['environment_key'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['faction_id'],
        refTable: 'factions',
        refColumns: ['faction_id'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['encounter_id', 'state_id'],
        refTable: 'encounter_states',
        refColumns: ['encounter_id', 'state_id'],
        deferrable: true,
      },
    ],
  },

  encounter_states: {
    category: 'static',
    primaryKeys: ['state_id'],
    columns: [
      { name: 'state_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'ENCOUNTER_STATE' },
      { name: 'encounter_id', type: 'TEXT', maxLength: 48, required: true, idDomain: 'ENCOUNTER' },
      { name: 'state_type', type: 'TEXT', maxLength: 24, required: true, enumValues: ALLOWED_STATE_TYPES },
      { name: 'time_cost', type: 'INTEGER', required: false, defaultValue: 0, min: 0 },
      { name: 'weather_cost', type: 'INTEGER', required: false, defaultValue: 0, min: 0 },
      { name: 'exit_resolution_status', type: 'TEXT', maxLength: 24, required: false, enumValues: ALLOWED_EXIT_RESOLUTION_STATUSES },
      { name: 'exit_cooldown_override', type: 'INTEGER', required: false, min: 0 },
      { name: 'exit_weight_override', type: 'REAL', required: false, min: 0 },
      { name: 'combat_config', type: 'JSON', required: false },
      { name: 'pressure_seconds', type: 'REAL', required: false, minExclusive: 0 },
      { name: 'on_timeout_state_id', type: 'TEXT', maxLength: 64, required: false, idDomain: 'ENCOUNTER_STATE' },
      { name: 'environment_key', type: 'TEXT', maxLength: 32, required: false, idDomain: 'WORLD_ENVIRONMENT' },
      { name: 'weather_key', type: 'TEXT', maxLength: 24, required: false, idDomain: 'WORLD_WEATHER' },
      { name: 'narrative_text_group_id', type: 'TEXT', maxLength: 64, required: true, isId: true },
      { name: 'passive_text_group_id', type: 'TEXT', maxLength: 64, required: false, isId: true },
      { name: 'on_enter_passive_check', type: 'JSON', required: false },
      { name: 'on_enter_local_mutations', type: 'JSON', required: false },
      { name: 'on_enter_payload', type: 'JSON', required: false },
    ],
    foreignKeys: [
      {
        columns: ['encounter_id'],
        refTable: 'encounters',
        refColumns: ['encounter_id'],
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['encounter_id', 'on_timeout_state_id'],
        refTable: 'encounter_states',
        refColumns: ['encounter_id', 'state_id'],
        deferrable: true,
      },
      {
        columns: ['environment_key'],
        refTable: 'world_environments',
        refColumns: ['environment_key'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['weather_key'],
        refTable: 'world_weathers',
        refColumns: ['weather_key'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
    ],
  },

  encounter_transitions: {
    category: 'static',
    primaryKeys: ['transition_id'],
    columns: [
      { name: 'transition_id', type: 'TEXT', maxLength: 80, required: true, idDomain: 'ENCOUNTER_TRANSITION' },
      { name: 'source_state_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'ENCOUNTER_STATE' },
      { name: 'trigger_mode', type: 'TEXT', maxLength: 24, required: true, enumValues: ALLOWED_TRIGGER_MODES },
      { name: 'sort_order', type: 'INTEGER', required: false, defaultValue: 0 },
      { name: 'choice_text', type: 'TEXT', required: false },
      { name: 'complexity', type: 'TEXT', maxLength: 16, required: true },
      { name: 'local_var_conditions', type: 'JSON', required: false },
      { name: 'world_tag_conditions', type: 'JSON', required: false },
      { name: 'item_conditions', type: 'JSON', required: false },
      { name: 'skill_check', type: 'JSON', required: false },
      { name: 'allowed_consumables', type: 'JSON', required: true, defaultValue: '[]' },
      { name: 'consumable_effects', type: 'JSON', required: true, defaultValue: '{}' },
      { name: 'outcome_text_group_id', type: 'TEXT', maxLength: 64, required: false, isId: true },
      { name: 'on_success_target_state_id', type: 'TEXT', maxLength: 64, required: false, idDomain: 'ENCOUNTER_STATE' },
      { name: 'on_fail_target_state_id', type: 'TEXT', maxLength: 64, required: false, idDomain: 'ENCOUNTER_STATE' },
      { name: 'on_success_local_mutations', type: 'JSON', required: false },
      { name: 'on_fail_local_mutations', type: 'JSON', required: false },
      { name: 'on_success_payload', type: 'JSON', required: false },
      { name: 'on_fail_payload', type: 'JSON', required: false },
    ],
    foreignKeys: [
      {
        columns: ['source_state_id'],
        refTable: 'encounter_states',
        refColumns: ['state_id'],
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['on_success_target_state_id'],
        refTable: 'encounter_states',
        refColumns: ['state_id'],
        deferrable: true,
      },
      {
        columns: ['on_fail_target_state_id'],
        refTable: 'encounter_states',
        refColumns: ['state_id'],
        deferrable: true,
      },
    ],
  },

  faction_rivalries: {
    category: 'static',
    primaryKeys: ['rivalry_id'],
    columns: [
      { name: 'rivalry_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'RIVALRY' },
      { name: 'side_a_faction_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'FACTION' },
      { name: 'side_b_faction_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'FACTION' },
      { name: 'proximity_gap_pct', type: 'REAL', required: true, min: 0, max: 100 },
      { name: 'encounter_id', type: 'TEXT', maxLength: 64, required: false, idDomain: 'ENCOUNTER' },
      { name: 'is_active', type: 'BOOLEAN', required: true, defaultValue: 1 },
    ],
    foreignKeys: [
      {
        columns: ['side_a_faction_id'],
        refTable: 'factions',
        refColumns: ['faction_id'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['side_b_faction_id'],
        refTable: 'factions',
        refColumns: ['faction_id'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['encounter_id'],
        refTable: 'encounters',
        refColumns: ['encounter_id'],
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
    ],
  },

  faction_rivalry_stances: {
    category: 'static',
    primaryKeys: ['rivalry_id', 'stance_code'],
    columns: [
      { name: 'rivalry_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'RIVALRY' },
      { name: 'stance_code', type: 'TEXT', maxLength: 32, required: true, idDomain: 'RIVALRY_STANCE' },
    ],
    foreignKeys: [
      {
        columns: ['rivalry_id'],
        refTable: 'faction_rivalries',
        refColumns: ['rivalry_id'],
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['stance_code'],
        refTable: 'faction_rivalry_stance_types',
        refColumns: ['stance_code'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
    ],
  },

  // ---------------------------------------------------------------------------
  // Runtime Tables
  // ---------------------------------------------------------------------------
  player_profiles: {
    category: 'runtime',
    primaryKeys: ['profile_id'],
    displayNameColumn: 'profile_name',
    columns: [
      { name: 'profile_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'PROFILE' },
      { name: 'profile_name', type: 'TEXT', maxLength: 80, required: true },
      { name: 'total_runs_played', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'created_at', type: 'TEXT', required: false },
      { name: 'last_played_at', type: 'TEXT', required: false },
    ],
    foreignKeys: [],
  },

  character_runs: {
    category: 'runtime',
    primaryKeys: ['run_id'],
    displayNameColumn: 'character_name',
    columns: [
      { name: 'run_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'RUN' },
      { name: 'character_name', type: 'TEXT', maxLength: 32, required: true },
      { name: 'background_id', type: 'TEXT', maxLength: 48, required: true, idDomain: 'BACKGROUND' },
      { name: 'difficulty', type: 'TEXT', maxLength: 16, required: true, defaultValue: 'NORMAL' },
      { name: 'roll_penalty', type: 'INTEGER', required: true, defaultValue: 0 },
      { name: 'encounter_count', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'time_of_day_key', type: 'TEXT', maxLength: 16, required: true, idDomain: 'WORLD_TIME_CYCLE' },
      { name: 'time_accumulator', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'weather_key', type: 'TEXT', maxLength: 24, required: true, idDomain: 'WORLD_WEATHER' },
      { name: 'weather_accumulator', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'weather_threshold', type: 'INTEGER', required: true, defaultValue: 40, min: 1 },
      { name: 'encounter_id', type: 'TEXT', maxLength: 48, required: false, idDomain: 'ENCOUNTER' },
      { name: 'state_id', type: 'TEXT', maxLength: 64, required: false, idDomain: 'ENCOUNTER_STATE' },
      { name: 'active_local_vars', type: 'JSON', required: true, defaultValue: '{}' },
      { name: 'hp_current', type: 'INTEGER', required: true, min: 0 },
      { name: 'hp_max', type: 'INTEGER', required: true, min: 1 },
      { name: 'remnants', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'spirit_threat', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'stat_str', type: 'INTEGER', required: true },
      { name: 'stat_dex', type: 'INTEGER', required: true },
      { name: 'stat_con', type: 'INTEGER', required: true },
      { name: 'stat_int', type: 'INTEGER', required: true },
      { name: 'stat_wis', type: 'INTEGER', required: true },
      { name: 'stat_cha', type: 'INTEGER', required: true },
      { name: 'environment_key', type: 'TEXT', maxLength: 32, required: false, idDomain: 'WORLD_ENVIRONMENT' },
      { name: 'profile_id', type: 'TEXT', maxLength: 64, required: false, idDomain: 'PROFILE' },
    ],
    foreignKeys: [
      {
        columns: ['profile_id'],
        refTable: 'player_profiles',
        refColumns: ['profile_id'],
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['background_id'],
        refTable: 'character_backgrounds',
        refColumns: ['background_id'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['time_of_day_key'],
        refTable: 'world_time_cycles',
        refColumns: ['time_of_day_key'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['weather_key'],
        refTable: 'world_weathers',
        refColumns: ['weather_key'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['environment_key'],
        refTable: 'world_environments',
        refColumns: ['environment_key'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['encounter_id'],
        refTable: 'encounters',
        refColumns: ['encounter_id'],
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['encounter_id', 'state_id'],
        refTable: 'encounter_states',
        refColumns: ['encounter_id', 'state_id'],
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
    ],
  },

  codex_creatures: {
    category: 'runtime',
    primaryKeys: ['profile_id', 'creature_id'],
    columns: [
      { name: 'profile_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'PROFILE' },
      { name: 'creature_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'CREATURE' },
      { name: 'discovery_state', type: 'TEXT', maxLength: 24, required: true },
      { name: 'times_encountered', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'times_resolved', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'unlocked_lore_flags', type: 'JSON', required: false },
      { name: 'run_id', type: 'TEXT', maxLength: 64, required: false, idDomain: 'RUN' },
      { name: 'last_updated_at', type: 'TEXT', required: false },
    ],
    foreignKeys: [
      {
        columns: ['profile_id'],
        refTable: 'player_profiles',
        refColumns: ['profile_id'],
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['creature_id'],
        refTable: 'creatures',
        refColumns: ['creature_id'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['run_id'],
        refTable: 'character_runs',
        refColumns: ['run_id'],
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
    ],
  },

  run_faction_reputations: {
    category: 'runtime',
    primaryKeys: ['run_id', 'faction_id'],
    columns: [
      { name: 'run_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'RUN' },
      { name: 'faction_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'FACTION' },
      { name: 'current_standing', type: 'INTEGER', required: true, defaultValue: 0 },
      { name: 'reputation_tier', type: 'TEXT', maxLength: 24, required: true },
      { name: 'encounter_id', type: 'TEXT', maxLength: 64, required: false, idDomain: 'ENCOUNTER' },
      { name: 'updated_at', type: 'TEXT', required: false },
      { name: 'stance_code', type: 'TEXT', maxLength: 32, required: false, idDomain: 'RIVALRY_STANCE' },
      { name: 'marked_enemy_by_rivalry', type: 'BOOLEAN', required: true, defaultValue: 0 },
    ],
    foreignKeys: [
      {
        columns: ['run_id'],
        refTable: 'character_runs',
        refColumns: ['run_id'],
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['faction_id'],
        refTable: 'factions',
        refColumns: ['faction_id'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['encounter_id'],
        refTable: 'encounters',
        refColumns: ['encounter_id'],
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['stance_code'],
        refTable: 'faction_rivalry_stance_types',
        refColumns: ['stance_code'],
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
    ],
  },

  run_talents: {
    category: 'runtime',
    primaryKeys: ['run_id', 'talent_id'],
    columns: [
      { name: 'run_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'RUN' },
      { name: 'talent_id', type: 'TEXT', maxLength: 48, required: true, idDomain: 'TALENT' },
      { name: 'source_type', type: 'TEXT', maxLength: 24, required: true },
      { name: 'acquired_at_encounter', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
    ],
    foreignKeys: [
      {
        columns: ['run_id'],
        refTable: 'character_runs',
        refColumns: ['run_id'],
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['talent_id'],
        refTable: 'talents',
        refColumns: ['talent_id'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
    ],
  },

  run_inventory: {
    category: 'runtime',
    primaryKeys: ['instance_id'],
    columns: [
      { name: 'instance_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'INVENTORY_INSTANCE' },
      { name: 'run_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'RUN' },
      { name: 'item_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'ITEM' },
      { name: 'quantity', type: 'INTEGER', required: true, defaultValue: 1, min: 1 },
      { name: 'is_equipped', type: 'BOOLEAN', required: true, defaultValue: 0 },
      { name: 'equipped_slot', type: 'TEXT', maxLength: 24, required: false },
      { name: 'item_flags', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'custom_state', type: 'JSON', required: false },
    ],
    foreignKeys: [
      {
        columns: ['run_id'],
        refTable: 'character_runs',
        refColumns: ['run_id'],
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['item_id'],
        refTable: 'items',
        refColumns: ['item_id'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
    ],
  },

  run_conditions: {
    category: 'runtime',
    primaryKeys: ['run_id', 'condition_id', 'body_part'],
    columns: [
      { name: 'run_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'RUN' },
      { name: 'condition_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'SURVIVAL_CONDITION' },
      { name: 'body_part', type: 'TEXT', maxLength: 32, required: true },
      { name: 'severity', type: 'INTEGER', required: true, defaultValue: 1, min: 1 },
      { name: 'applied_at_encounter', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'remaining_ttl', type: 'INTEGER', required: false, min: 0 },
    ],
    foreignKeys: [
      {
        columns: ['run_id'],
        refTable: 'character_runs',
        refColumns: ['run_id'],
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['condition_id'],
        refTable: 'survival_conditions',
        refColumns: ['condition_id'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
    ],
  },

  run_world_tags: {
    category: 'runtime',
    primaryKeys: ['run_id', 'tag_key'],
    columns: [
      { name: 'run_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'RUN' },
      { name: 'tag_key', type: 'TEXT', maxLength: 48, required: true, idDomain: 'WORLD_TAG' },
      { name: 'is_permanent', type: 'BOOLEAN', required: true, defaultValue: 0 },
      { name: 'remaining_encounters', type: 'INTEGER', required: false, min: 0 },
      { name: 'max_ttl', type: 'INTEGER', required: false, min: 1 },
      { name: 'refresh_policy', type: 'TEXT', maxLength: 24, required: true },
      { name: 'encounter_id', type: 'TEXT', maxLength: 48, required: false, idDomain: 'ENCOUNTER' },
    ],
    foreignKeys: [
      {
        columns: ['run_id'],
        refTable: 'character_runs',
        refColumns: ['run_id'],
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['encounter_id'],
        refTable: 'encounters',
        refColumns: ['encounter_id'],
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
    ],
  },

  run_encounter_history: {
    category: 'runtime',
    primaryKeys: ['run_id', 'encounter_id'],
    columns: [
      { name: 'run_id', type: 'TEXT', maxLength: 64, required: true, idDomain: 'RUN' },
      { name: 'encounter_id', type: 'TEXT', maxLength: 48, required: true, idDomain: 'ENCOUNTER' },
      { name: 'resolution_status', type: 'TEXT', maxLength: 24, required: true },
      { name: 'times_entered', type: 'INTEGER', required: true, defaultValue: 1, min: 1 },
      { name: 'last_encounter_count', type: 'INTEGER', required: true, defaultValue: 0, min: 0 },
      { name: 'custom_cooldown', type: 'INTEGER', required: false, min: 0 },
      { name: 'weight_multiplier_override', type: 'REAL', required: true, defaultValue: 1.0, min: 0 },
    ],
    foreignKeys: [
      {
        columns: ['run_id'],
        refTable: 'character_runs',
        refColumns: ['run_id'],
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      {
        columns: ['encounter_id'],
        refTable: 'encounters',
        refColumns: ['encounter_id'],
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      },
    ],
  },
});

/**
 * Authoritative SQLite STRICT table DDL in parent-to-child order.
 */
export const SCHEMA_TABLE_DDL = Object.freeze([
  `CREATE TABLE IF NOT EXISTS world_time_cycles (
    time_of_day_key TEXT NOT NULL PRIMARY KEY,
    display_name TEXT NOT NULL,
    sort_order INTEGER NOT NULL UNIQUE,
    next_time_of_day_key TEXT,
    time_tags TEXT CHECK (time_tags IS NULL OR json_valid(time_tags)),
    FOREIGN KEY (next_time_of_day_key) REFERENCES world_time_cycles (time_of_day_key)
      ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS world_weathers (
    weather_key TEXT NOT NULL PRIMARY KEY,
    display_name TEXT NOT NULL,
    description_text_group_id TEXT,
    base_weight INTEGER NOT NULL DEFAULT 1 CHECK (base_weight >= 0),
    sanity_modifier INTEGER NOT NULL DEFAULT 0,
    weather_tags TEXT CHECK (weather_tags IS NULL OR json_valid(weather_tags))
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS world_environments (
    environment_key TEXT NOT NULL PRIMARY KEY,
    display_name TEXT NOT NULL,
    description_text_group_id TEXT,
    ambient_tags TEXT CHECK (ambient_tags IS NULL OR json_valid(ambient_tags)),
    weather_key TEXT,
    FOREIGN KEY (weather_key) REFERENCES world_weathers (weather_key)
      ON DELETE RESTRICT ON UPDATE CASCADE
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS world_environment_layers (
    layer_id TEXT NOT NULL PRIMARY KEY,
    environment_key TEXT NOT NULL,
    parent_layer_id TEXT,
    display_name TEXT NOT NULL,
    depth_plane TEXT NOT NULL DEFAULT 'STRUCTURES' CHECK (depth_plane IN ('FG_NEAR', 'FG_MID', 'FG_FAR', 'STAGE', 'STRUCTURES', 'NEAR_BG', 'FAR_BG', 'HORIZON')),
    z_depth REAL NOT NULL DEFAULT 0.47 CHECK (z_depth >= -1 AND z_depth <= 1),
    x_offset REAL NOT NULL DEFAULT 0.0,
    y_offset REAL NOT NULL DEFAULT 0.0,
    scale REAL NOT NULL DEFAULT 1.0 CHECK (scale > 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    sprite_path TEXT NOT NULL,
    emissive_path TEXT,
    glow_enabled INTEGER NOT NULL DEFAULT 1 CHECK (glow_enabled IN (0, 1)),
    frame_count INTEGER NOT NULL DEFAULT 1 CHECK (frame_count >= 1 AND frame_count <= 64),
    anim_fps REAL NOT NULL DEFAULT 6.0 CHECK (anim_fps >= 0 AND anim_fps <= 60),
    light_color TEXT,
    light_intensity REAL NOT NULL DEFAULT 0.0 CHECK (light_intensity >= 0),
    sway_factor REAL NOT NULL DEFAULT 0.0 CHECK (sway_factor >= 0 AND sway_factor <= 2),
    casts_reflection INTEGER NOT NULL DEFAULT 1 CHECK (casts_reflection IN (0, 1)),
    flip_x INTEGER NOT NULL DEFAULT 0 CHECK (flip_x IN (0, 1)),
    brightness REAL NOT NULL DEFAULT 50 CHECK (brightness >= 0 AND brightness <= 100),
    opacity REAL NOT NULL DEFAULT 1.0 CHECK (opacity >= 0 AND opacity <= 1),
    allowed_times_of_day TEXT CHECK (allowed_times_of_day IS NULL OR json_valid(allowed_times_of_day)),
    allowed_weathers TEXT CHECK (allowed_weathers IS NULL OR json_valid(allowed_weathers)),
    required_world_tags TEXT CHECK (required_world_tags IS NULL OR json_valid(required_world_tags)),
    forbidden_world_tags TEXT CHECK (forbidden_world_tags IS NULL OR json_valid(forbidden_world_tags)),
    is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
    schema_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (schema_status IN ('DRAFT', 'PUBLISHED', 'DEPRECATED')),
    dev_notes TEXT,
    CHECK (parent_layer_id IS NULL OR parent_layer_id <> layer_id),
    CHECK (
      (parent_layer_id IS NOT NULL AND z_depth >= -1 AND z_depth <= 1) OR
      (parent_layer_id IS NULL AND (
        (depth_plane = 'FG_NEAR' AND z_depth >= 0.0 AND z_depth <= 0.07) OR
        (depth_plane = 'FG_MID' AND z_depth >= 0.08 AND z_depth <= 0.14) OR
        (depth_plane = 'FG_FAR' AND z_depth >= 0.15 AND z_depth <= 0.22) OR
        (depth_plane = 'STAGE' AND z_depth >= 0.25 AND z_depth <= 0.38) OR
        (depth_plane = 'STRUCTURES' AND z_depth >= 0.4 AND z_depth <= 0.54) OR
        (depth_plane = 'NEAR_BG' AND z_depth >= 0.58 AND z_depth <= 0.72) OR
        (depth_plane = 'FAR_BG' AND z_depth >= 0.75 AND z_depth <= 0.88) OR
        (depth_plane = 'HORIZON' AND z_depth >= 0.9 AND z_depth <= 1.0)
      ))
    ),
    CHECK (layer_id GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]' OR layer_id LIKE (environment_key || '_L%')),
    FOREIGN KEY (environment_key) REFERENCES world_environments (environment_key)
      ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (parent_layer_id) REFERENCES world_environment_layers (layer_id)
      ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS factions (
    faction_id TEXT NOT NULL PRIMARY KEY,
    display_name TEXT NOT NULL,
    group_category TEXT NOT NULL,
    region_origin TEXT,
    default_standing INTEGER NOT NULL DEFAULT 0,
    description_text_group_id TEXT,
    standing_thresholds TEXT CHECK (standing_thresholds IS NULL OR json_valid(standing_thresholds)),
    schema_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (schema_status IN ('DRAFT', 'PUBLISHED', 'DEPRECATED')),
    dev_notes TEXT,
    rival_threshold_gap_pct REAL CHECK (rival_threshold_gap_pct IS NULL OR (rival_threshold_gap_pct >= 0 AND rival_threshold_gap_pct <= 100)),
    rivalry_path_flags TEXT CHECK (rivalry_path_flags IS NULL OR json_valid(rivalry_path_flags))
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS faction_rivalry_stance_types (
    stance_code TEXT NOT NULL PRIMARY KEY,
    display_name TEXT NOT NULL,
    description TEXT
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS world_environment_actors (
    actor_id TEXT NOT NULL PRIMARY KEY,
    environment_key TEXT NOT NULL,
    display_name TEXT NOT NULL,
    actor_category TEXT NOT NULL DEFAULT 'STATIONARY_STAGE' CHECK (actor_category IN ('STATIONARY_STAGE', 'MOBILE_STAGE', 'STATIONARY_BG', 'MOBILE_BG')),
    spawner_mode TEXT NOT NULL DEFAULT 'SINGLE' CHECK (spawner_mode IN ('SINGLE', 'POOL')),
    depth_plane TEXT NOT NULL DEFAULT 'STAGE' CHECK (depth_plane IN ('STAGE', 'NEAR_BG', 'FAR_BG')),
    z_depth REAL NOT NULL DEFAULT 0.31 CHECK (z_depth >= 0 AND z_depth <= 1),
    x_offset REAL NOT NULL DEFAULT 0.0,
    y_offset REAL NOT NULL DEFAULT 0.0,
    scale REAL NOT NULL DEFAULT 1.0 CHECK (scale > 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    sprite_path TEXT,
    emissive_path TEXT,
    glow_enabled INTEGER NOT NULL DEFAULT 1 CHECK (glow_enabled IN (0, 1)),
    light_color TEXT,
    light_intensity REAL NOT NULL DEFAULT 0.0 CHECK (light_intensity >= 0),
    frame_count INTEGER NOT NULL DEFAULT 1 CHECK (frame_count >= 1 AND frame_count <= 64),
    anim_fps REAL NOT NULL DEFAULT 6.0 CHECK (anim_fps >= 0 AND anim_fps <= 60),
    sprite_pool TEXT CHECK (sprite_pool IS NULL OR json_valid(sprite_pool)),
    max_concurrent INTEGER NOT NULL DEFAULT 1 CHECK (max_concurrent >= 1 AND max_concurrent <= 32),
    spread_x REAL NOT NULL DEFAULT 0.0 CHECK (spread_x >= 0 AND spread_x <= 20),
    direction_mode TEXT NOT NULL DEFAULT 'BOTH' CHECK (direction_mode IN ('LEFT', 'RIGHT', 'BOTH')),
    walk_speed REAL NOT NULL DEFAULT 0.85 CHECK (walk_speed >= 0.05 AND walk_speed <= 8.0),
    respawn_min_sec REAL NOT NULL DEFAULT 1.5 CHECK (respawn_min_sec >= 0 AND respawn_min_sec <= 120),
    respawn_max_sec REAL NOT NULL DEFAULT 5.0 CHECK (respawn_max_sec >= 0 AND respawn_max_sec <= 180),
    use_custom_bounds INTEGER NOT NULL DEFAULT 0 CHECK (use_custom_bounds IN (0, 1)),
    min_x REAL NOT NULL DEFAULT -6.0,
    max_x REAL NOT NULL DEFAULT 6.0,
    flip_x INTEGER NOT NULL DEFAULT 0 CHECK (flip_x IN (0, 1)),
    casts_reflection INTEGER NOT NULL DEFAULT 1 CHECK (casts_reflection IN (0, 1)),
    brightness REAL NOT NULL DEFAULT 50 CHECK (brightness >= 0 AND brightness <= 100),
    opacity REAL NOT NULL DEFAULT 1.0 CHECK (opacity >= 0 AND opacity <= 1),
    slot_key TEXT,
    spawn_chance REAL NOT NULL DEFAULT 1.0 CHECK (spawn_chance >= 0 AND spawn_chance <= 1),
    rain_behavior TEXT NOT NULL DEFAULT 'HIDE_IN_RAIN' CHECK (rain_behavior IN ('HIDE_IN_RAIN', 'REQUIRE_SHELTER', 'ALL_WEATHER', 'RAIN_ONLY')),
    min_crowd_tier TEXT NOT NULL DEFAULT 'SPARSE' CHECK (min_crowd_tier IN ('EMPTY', 'SPARSE', 'NORMAL', 'BUSTLING')),
    allowed_times_of_day TEXT CHECK (allowed_times_of_day IS NULL OR json_valid(allowed_times_of_day)),
    allowed_weathers TEXT CHECK (allowed_weathers IS NULL OR json_valid(allowed_weathers)),
    required_world_tags TEXT CHECK (required_world_tags IS NULL OR json_valid(required_world_tags)),
    forbidden_world_tags TEXT CHECK (forbidden_world_tags IS NULL OR json_valid(forbidden_world_tags)),
    min_spirit_threat INTEGER CHECK (min_spirit_threat IS NULL OR min_spirit_threat >= 0),
    max_spirit_threat INTEGER CHECK (max_spirit_threat IS NULL OR max_spirit_threat >= 0),
    faction_id TEXT,
    stance_code TEXT,
    is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
    schema_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (schema_status IN ('DRAFT', 'PUBLISHED', 'DEPRECATED')),
    dev_notes TEXT,
    CHECK (respawn_max_sec >= respawn_min_sec),
    CHECK (max_x >= min_x),
    CHECK (min_spirit_threat IS NULL OR max_spirit_threat IS NULL OR max_spirit_threat >= min_spirit_threat),
    CHECK (
      (spawner_mode = 'SINGLE' AND sprite_path IS NOT NULL AND length(trim(sprite_path)) > 0) OR
      (spawner_mode = 'POOL' AND sprite_pool IS NOT NULL AND json_type(sprite_pool) = 'array')
    ),
    CHECK (
      (actor_category IN ('STATIONARY_STAGE', 'MOBILE_STAGE') AND depth_plane = 'STAGE' AND z_depth >= 0.25 AND z_depth <= 0.38) OR
      (actor_category IN ('STATIONARY_BG', 'MOBILE_BG') AND (
        (depth_plane = 'NEAR_BG' AND z_depth >= 0.58 AND z_depth <= 0.72) OR
        (depth_plane = 'FAR_BG' AND z_depth >= 0.75 AND z_depth <= 0.88)
      ))
    ),
    CHECK (actor_id GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]' OR actor_id LIKE (environment_key || '_A%')),
    FOREIGN KEY (environment_key) REFERENCES world_environments (environment_key)
      ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (faction_id) REFERENCES factions (faction_id)
      ON DELETE SET NULL ON UPDATE CASCADE,
    FOREIGN KEY (stance_code) REFERENCES faction_rivalry_stance_types (stance_code)
      ON DELETE SET NULL ON UPDATE CASCADE
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS story_arcs (
    arc_id TEXT NOT NULL PRIMARY KEY,
    main_loop_id TEXT NOT NULL,
    internal_name TEXT NOT NULL,
    description_text_group_id TEXT NOT NULL,
    min_encounter_count INTEGER CHECK (min_encounter_count IS NULL OR min_encounter_count >= 0),
    max_encounter_count INTEGER CHECK (max_encounter_count IS NULL OR max_encounter_count >= 0),
    environment_key TEXT NOT NULL,
    arc_weight_multiplier REAL DEFAULT 1.0 CHECK (arc_weight_multiplier IS NULL OR arc_weight_multiplier >= 0),
    is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
    schema_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (schema_status IN ('DRAFT', 'PUBLISHED', 'DEPRECATED')),
    dev_notes TEXT,
    CHECK (min_encounter_count IS NULL OR max_encounter_count IS NULL OR min_encounter_count <= max_encounter_count),
    FOREIGN KEY (environment_key) REFERENCES world_environments (environment_key)
      ON DELETE RESTRICT ON UPDATE CASCADE
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS creatures (
    creature_id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL,
    subtitle_aliases TEXT,
    region_origin TEXT NOT NULL,
    creature_archetype TEXT NOT NULL,
    elemental_domicile TEXT NOT NULL,
    attitude TEXT NOT NULL,
    base_threat_rating INTEGER NOT NULL CHECK (base_threat_rating >= 0),
    primary_checks TEXT NOT NULL CHECK (json_valid(primary_checks)),
    wards_and_counters TEXT NOT NULL CHECK (json_valid(wards_and_counters)),
    attributes_traits TEXT NOT NULL CHECK (json_valid(attributes_traits)),
    director_tags TEXT NOT NULL CHECK (json_valid(director_tags)),
    combat_profile_id TEXT,
    lore_text_group_id TEXT NOT NULL,
    faction_id TEXT,
    schema_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (schema_status IN ('DRAFT', 'PUBLISHED', 'DEPRECATED')),
    dev_notes TEXT,
    FOREIGN KEY (faction_id) REFERENCES factions (faction_id)
      ON DELETE RESTRICT ON UPDATE CASCADE
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS items (
    item_id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL,
    description_text_group_id TEXT,
    item_category TEXT NOT NULL,
    equip_slot TEXT,
    base_value INTEGER NOT NULL DEFAULT 0 CHECK (base_value >= 0),
    max_stack INTEGER NOT NULL DEFAULT 1 CHECK (max_stack >= 1),
    default_flags INTEGER NOT NULL DEFAULT 0 CHECK (default_flags >= 0),
    stat_modifiers TEXT CHECK (stat_modifiers IS NULL OR json_valid(stat_modifiers)),
    use_effect TEXT CHECK (use_effect IS NULL OR json_valid(use_effect)),
    schema_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (schema_status IN ('DRAFT', 'PUBLISHED', 'DEPRECATED')),
    dev_notes TEXT
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS character_backgrounds (
    background_id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL,
    description_text_group_id TEXT,
    base_hp INTEGER NOT NULL CHECK (base_hp > 0),
    base_coins INTEGER NOT NULL DEFAULT 0 CHECK (base_coins >= 0),
    base_stats TEXT NOT NULL CHECK (json_valid(base_stats)),
    starting_items TEXT NOT NULL CHECK (json_valid(starting_items)),
    starting_tags TEXT NOT NULL CHECK (json_valid(starting_tags)),
    passive_trait_name TEXT NOT NULL,
    passive_trait_effect TEXT NOT NULL CHECK (json_valid(passive_trait_effect))
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS talents (
    talent_id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL,
    description_text_group_id TEXT NOT NULL,
    category TEXT NOT NULL,
    stat_bonuses TEXT NOT NULL CHECK (json_valid(stat_bonuses)),
    passive_effects TEXT NOT NULL CHECK (json_valid(passive_effects)),
    granted_tags TEXT NOT NULL CHECK (json_valid(granted_tags)),
    schema_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (schema_status IN ('DRAFT', 'PUBLISHED', 'DEPRECATED')),
    dev_notes TEXT
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS shrine_boons (
    boon_id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL,
    description_text_group_id TEXT,
    coin_cost INTEGER NOT NULL DEFAULT 0 CHECK (coin_cost >= 0),
    sanity_cost INTEGER NOT NULL DEFAULT 0 CHECK (sanity_cost >= 0),
    granted_tag TEXT,
    boon_effect TEXT CHECK (boon_effect IS NULL OR json_valid(boon_effect)),
    schema_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (schema_status IN ('DRAFT', 'PUBLISHED', 'DEPRECATED')),
    dev_notes TEXT
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS survival_conditions (
    condition_id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL,
    description_text_group_id TEXT,
    severity_cap INTEGER NOT NULL DEFAULT 3 CHECK (severity_cap >= 1),
    tick_timing TEXT NOT NULL,
    tick_effect TEXT CHECK (tick_effect IS NULL OR json_valid(tick_effect)),
    stat_penalties TEXT CHECK (stat_penalties IS NULL OR json_valid(stat_penalties)),
    cure_tags TEXT CHECK (cure_tags IS NULL OR json_valid(cure_tags))
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS encounters (
    encounter_id TEXT NOT NULL PRIMARY KEY,
    arc_id TEXT,
    creature_id TEXT,
    state_id TEXT,
    hook_text_group_id TEXT NOT NULL,
    is_global_random INTEGER NOT NULL DEFAULT 0 CHECK (is_global_random IN (0, 1)),
    default_cooldown INTEGER DEFAULT 0 CHECK (default_cooldown IS NULL OR default_cooldown >= 0),
    min_encounter_count INTEGER CHECK (min_encounter_count IS NULL OR min_encounter_count >= 0),
    max_encounter_count INTEGER CHECK (max_encounter_count IS NULL OR max_encounter_count >= 0),
    location_label TEXT NOT NULL,
    environment TEXT NOT NULL,
    allowed_weathers TEXT NOT NULL CHECK (json_valid(allowed_weathers)),
    allowed_times_of_day TEXT NOT NULL CHECK (json_valid(allowed_times_of_day)),
    strict_atmosphere INTEGER NOT NULL DEFAULT 0 CHECK (strict_atmosphere IN (0, 1)),
    base_weight REAL DEFAULT 1.0 CHECK (base_weight IS NULL OR base_weight >= 0),
    allowed_prior_statuses TEXT NOT NULL CHECK (json_valid(allowed_prior_statuses)),
    required_world_tags TEXT NOT NULL CHECK (json_valid(required_world_tags)),
    forbidden_world_tags TEXT NOT NULL CHECK (json_valid(forbidden_world_tags)),
    tag_weight_multipliers TEXT NOT NULL CHECK (json_valid(tag_weight_multipliers)),
    sanity_weight_curve TEXT NOT NULL CHECK (json_valid(sanity_weight_curve)),
    initial_local_vars TEXT NOT NULL CHECK (json_valid(initial_local_vars)),
    environment_key TEXT,
    faction_id TEXT,
    schema_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (schema_status IN ('DRAFT', 'PUBLISHED', 'DEPRECATED')),
    dev_notes TEXT,
    CHECK (schema_status <> 'PUBLISHED' OR state_id IS NOT NULL),
    CHECK (min_encounter_count IS NULL OR max_encounter_count IS NULL OR min_encounter_count <= max_encounter_count),
    FOREIGN KEY (arc_id) REFERENCES story_arcs (arc_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (creature_id) REFERENCES creatures (creature_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (environment_key) REFERENCES world_environments (environment_key)
      ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (faction_id) REFERENCES factions (faction_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (encounter_id, state_id) REFERENCES encounter_states (encounter_id, state_id)
      DEFERRABLE INITIALLY DEFERRED
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS encounter_states (
    state_id TEXT NOT NULL PRIMARY KEY,
    encounter_id TEXT NOT NULL,
    state_type TEXT NOT NULL CHECK (state_type IN ('NARRATIVE', 'TIMED_REFLEX', 'INVESTIGATION', 'RITUAL_SEQUENCE', 'COMBAT_TRIGGER', 'EXIT')),
    time_cost INTEGER DEFAULT 0 CHECK (time_cost IS NULL OR time_cost >= 0),
    weather_cost INTEGER DEFAULT 0 CHECK (weather_cost IS NULL OR weather_cost >= 0),
    exit_resolution_status TEXT CHECK (exit_resolution_status IS NULL OR exit_resolution_status IN ('RESOLVED', 'UNRESOLVED', 'FLED', 'LOCKED', 'ABANDONED', 'DEFEATED', 'DORMANT', 'ESCALATED')),
    exit_cooldown_override INTEGER CHECK (exit_cooldown_override IS NULL OR exit_cooldown_override >= 0),
    exit_weight_override REAL CHECK (exit_weight_override IS NULL OR exit_weight_override >= 0),
    combat_config TEXT CHECK (combat_config IS NULL OR json_valid(combat_config)),
    pressure_seconds REAL CHECK (pressure_seconds IS NULL OR pressure_seconds > 0),
    on_timeout_state_id TEXT,
    environment_key TEXT,
    weather_key TEXT,
    narrative_text_group_id TEXT NOT NULL,
    passive_text_group_id TEXT,
    on_enter_passive_check TEXT CHECK (on_enter_passive_check IS NULL OR json_valid(on_enter_passive_check)),
    on_enter_local_mutations TEXT CHECK (on_enter_local_mutations IS NULL OR json_valid(on_enter_local_mutations)),
    on_enter_payload TEXT CHECK (on_enter_payload IS NULL OR json_valid(on_enter_payload)),
    UNIQUE (encounter_id, state_id),
    CHECK (state_type <> 'EXIT' OR exit_resolution_status IS NOT NULL),
    CHECK (pressure_seconds IS NULL OR on_timeout_state_id IS NOT NULL),
    CHECK (state_id GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]' OR state_id LIKE (encounter_id || '_S%')),
    FOREIGN KEY (encounter_id) REFERENCES encounters (encounter_id)
      ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (encounter_id, on_timeout_state_id) REFERENCES encounter_states (encounter_id, state_id)
      DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY (environment_key) REFERENCES world_environments (environment_key)
      ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (weather_key) REFERENCES world_weathers (weather_key)
      ON DELETE RESTRICT ON UPDATE CASCADE
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS encounter_transitions (
    transition_id TEXT NOT NULL PRIMARY KEY,
    source_state_id TEXT NOT NULL,
    trigger_mode TEXT NOT NULL CHECK (trigger_mode IN ('AUTO_CONDITION', 'PLAYER_CHOICE', 'TIMEOUT', 'COMBAT_RESULT')),
    sort_order INTEGER DEFAULT 0,
    choice_text TEXT,
    complexity TEXT NOT NULL,
    local_var_conditions TEXT CHECK (local_var_conditions IS NULL OR json_valid(local_var_conditions)),
    world_tag_conditions TEXT CHECK (world_tag_conditions IS NULL OR json_valid(world_tag_conditions)),
    item_conditions TEXT CHECK (item_conditions IS NULL OR json_valid(item_conditions)),
    skill_check TEXT CHECK (skill_check IS NULL OR json_valid(skill_check)),
    allowed_consumables TEXT NOT NULL CHECK (json_valid(allowed_consumables)),
    consumable_effects TEXT NOT NULL CHECK (json_valid(consumable_effects)),
    outcome_text_group_id TEXT,
    on_success_target_state_id TEXT,
    on_fail_target_state_id TEXT,
    on_success_local_mutations TEXT CHECK (on_success_local_mutations IS NULL OR json_valid(on_success_local_mutations)),
    on_fail_local_mutations TEXT CHECK (on_fail_local_mutations IS NULL OR json_valid(on_fail_local_mutations)),
    on_success_payload TEXT CHECK (on_success_payload IS NULL OR json_valid(on_success_payload)),
    on_fail_payload TEXT CHECK (on_fail_payload IS NULL OR json_valid(on_fail_payload)),
    CHECK (transition_id GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]' OR transition_id LIKE (source_state_id || '_T%')),
    FOREIGN KEY (source_state_id) REFERENCES encounter_states (state_id)
      ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (on_success_target_state_id) REFERENCES encounter_states (state_id)
      DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY (on_fail_target_state_id) REFERENCES encounter_states (state_id)
      DEFERRABLE INITIALLY DEFERRED
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS faction_rivalries (
    rivalry_id TEXT NOT NULL PRIMARY KEY,
    side_a_faction_id TEXT NOT NULL,
    side_b_faction_id TEXT NOT NULL,
    proximity_gap_pct REAL NOT NULL CHECK (proximity_gap_pct >= 0 AND proximity_gap_pct <= 100),
    encounter_id TEXT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    CHECK (side_a_faction_id <> side_b_faction_id),
    UNIQUE (side_a_faction_id, side_b_faction_id),
    FOREIGN KEY (side_a_faction_id) REFERENCES factions (faction_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (side_b_faction_id) REFERENCES factions (faction_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (encounter_id) REFERENCES encounters (encounter_id)
      ON DELETE SET NULL ON UPDATE CASCADE
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS faction_rivalry_stances (
    rivalry_id TEXT NOT NULL,
    stance_code TEXT NOT NULL,
    PRIMARY KEY (rivalry_id, stance_code),
    FOREIGN KEY (rivalry_id) REFERENCES faction_rivalries (rivalry_id)
      ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (stance_code) REFERENCES faction_rivalry_stance_types (stance_code)
      ON DELETE RESTRICT ON UPDATE CASCADE
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS player_profiles (
    profile_id TEXT NOT NULL PRIMARY KEY,
    profile_name TEXT NOT NULL,
    total_runs_played INTEGER NOT NULL DEFAULT 0 CHECK (total_runs_played >= 0),
    created_at TEXT,
    last_played_at TEXT
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS character_runs (
    run_id TEXT NOT NULL PRIMARY KEY,
    character_name TEXT NOT NULL,
    background_id TEXT NOT NULL,
    difficulty TEXT NOT NULL DEFAULT 'NORMAL',
    roll_penalty INTEGER NOT NULL DEFAULT 0,
    encounter_count INTEGER NOT NULL DEFAULT 0 CHECK (encounter_count >= 0),
    time_of_day_key TEXT NOT NULL,
    time_accumulator INTEGER NOT NULL DEFAULT 0 CHECK (time_accumulator >= 0),
    weather_key TEXT NOT NULL,
    weather_accumulator INTEGER NOT NULL DEFAULT 0 CHECK (weather_accumulator >= 0),
    weather_threshold INTEGER NOT NULL DEFAULT 40 CHECK (weather_threshold > 0),
    encounter_id TEXT,
    state_id TEXT,
    active_local_vars TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(active_local_vars)),
    hp_current INTEGER NOT NULL,
    hp_max INTEGER NOT NULL CHECK (hp_max > 0),
    remnants INTEGER NOT NULL DEFAULT 0 CHECK (remnants >= 0),
    spirit_threat INTEGER NOT NULL DEFAULT 0 CHECK (spirit_threat >= 0),
    stat_str INTEGER NOT NULL,
    stat_dex INTEGER NOT NULL,
    stat_con INTEGER NOT NULL,
    stat_int INTEGER NOT NULL,
    stat_wis INTEGER NOT NULL,
    stat_cha INTEGER NOT NULL,
    environment_key TEXT,
    profile_id TEXT,
    CHECK (hp_current >= 0 AND hp_current <= hp_max),
    CHECK ((encounter_id IS NULL) = (state_id IS NULL)),
    FOREIGN KEY (profile_id) REFERENCES player_profiles (profile_id)
      ON DELETE SET NULL ON UPDATE CASCADE,
    FOREIGN KEY (background_id) REFERENCES character_backgrounds (background_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (time_of_day_key) REFERENCES world_time_cycles (time_of_day_key)
      ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (weather_key) REFERENCES world_weathers (weather_key)
      ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (environment_key) REFERENCES world_environments (environment_key)
      ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (encounter_id) REFERENCES encounters (encounter_id)
      ON DELETE SET NULL ON UPDATE CASCADE,
    FOREIGN KEY (encounter_id, state_id) REFERENCES encounter_states (encounter_id, state_id)
      ON DELETE SET NULL ON UPDATE CASCADE
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS codex_creatures (
    profile_id TEXT NOT NULL,
    creature_id TEXT NOT NULL,
    discovery_state TEXT NOT NULL,
    times_encountered INTEGER NOT NULL DEFAULT 0 CHECK (times_encountered >= 0),
    times_resolved INTEGER NOT NULL DEFAULT 0 CHECK (times_resolved >= 0),
    unlocked_lore_flags TEXT CHECK (unlocked_lore_flags IS NULL OR json_valid(unlocked_lore_flags)),
    run_id TEXT,
    last_updated_at TEXT,
    PRIMARY KEY (profile_id, creature_id),
    CHECK (times_resolved <= times_encountered),
    FOREIGN KEY (profile_id) REFERENCES player_profiles (profile_id)
      ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (creature_id) REFERENCES creatures (creature_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (run_id) REFERENCES character_runs (run_id)
      ON DELETE SET NULL ON UPDATE CASCADE
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS run_faction_reputations (
    run_id TEXT NOT NULL,
    faction_id TEXT NOT NULL,
    current_standing INTEGER NOT NULL DEFAULT 0,
    reputation_tier TEXT NOT NULL,
    encounter_id TEXT,
    updated_at TEXT,
    stance_code TEXT,
    marked_enemy_by_rivalry INTEGER NOT NULL DEFAULT 0 CHECK (marked_enemy_by_rivalry IN (0, 1)),
    PRIMARY KEY (run_id, faction_id),
    FOREIGN KEY (run_id) REFERENCES character_runs (run_id)
      ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (faction_id) REFERENCES factions (faction_id)
      ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (encounter_id) REFERENCES encounters (encounter_id)
      ON DELETE SET NULL ON UPDATE CASCADE,
    FOREIGN KEY (stance_code) REFERENCES faction_rivalry_stance_types (stance_code)
      ON DELETE SET NULL ON UPDATE CASCADE
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS run_talents (
    run_id TEXT NOT NULL,
    talent_id TEXT NOT NULL,
    source_type TEXT NOT NULL,
    acquired_at_encounter INTEGER NOT NULL DEFAULT 0 CHECK (acquired_at_encounter >= 0),
    PRIMARY KEY (run_id, talent_id),
    FOREIGN KEY (run_id) REFERENCES character_runs (run_id)
      ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (talent_id) REFERENCES talents (talent_id)
      ON DELETE RESTRICT ON UPDATE CASCADE
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS run_inventory (
    instance_id TEXT NOT NULL PRIMARY KEY,
    run_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
    is_equipped INTEGER NOT NULL DEFAULT 0 CHECK (is_equipped IN (0, 1)),
    equipped_slot TEXT,
    item_flags INTEGER NOT NULL DEFAULT 0 CHECK (item_flags >= 0),
    custom_state TEXT CHECK (custom_state IS NULL OR json_valid(custom_state)),
    CHECK ((is_equipped = 1 AND equipped_slot IS NOT NULL) OR (is_equipped = 0 AND equipped_slot IS NULL)),
    FOREIGN KEY (run_id) REFERENCES character_runs (run_id)
      ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (item_id) REFERENCES items (item_id)
      ON DELETE RESTRICT ON UPDATE CASCADE
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS run_conditions (
    run_id TEXT NOT NULL,
    condition_id TEXT NOT NULL,
    body_part TEXT NOT NULL,
    severity INTEGER NOT NULL DEFAULT 1 CHECK (severity >= 1),
    applied_at_encounter INTEGER NOT NULL DEFAULT 0 CHECK (applied_at_encounter >= 0),
    remaining_ttl INTEGER CHECK (remaining_ttl IS NULL OR remaining_ttl >= 0),
    PRIMARY KEY (run_id, condition_id, body_part),
    FOREIGN KEY (run_id) REFERENCES character_runs (run_id)
      ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (condition_id) REFERENCES survival_conditions (condition_id)
      ON DELETE RESTRICT ON UPDATE CASCADE
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS run_world_tags (
    run_id TEXT NOT NULL,
    tag_key TEXT NOT NULL,
    is_permanent INTEGER NOT NULL DEFAULT 0 CHECK (is_permanent IN (0, 1)),
    remaining_encounters INTEGER CHECK (remaining_encounters IS NULL OR remaining_encounters >= 0),
    max_ttl INTEGER CHECK (max_ttl IS NULL OR max_ttl >= 1),
    refresh_policy TEXT NOT NULL,
    encounter_id TEXT,
    PRIMARY KEY (run_id, tag_key),
    CHECK ((is_permanent = 1 AND remaining_encounters IS NULL) OR (is_permanent = 0)),
    CHECK (remaining_encounters IS NULL OR max_ttl IS NULL OR remaining_encounters <= max_ttl),
    FOREIGN KEY (run_id) REFERENCES character_runs (run_id)
      ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (encounter_id) REFERENCES encounters (encounter_id)
      ON DELETE SET NULL ON UPDATE CASCADE
  ) STRICT;`,

  `CREATE TABLE IF NOT EXISTS run_encounter_history (
    run_id TEXT NOT NULL,
    encounter_id TEXT NOT NULL,
    resolution_status TEXT NOT NULL,
    times_entered INTEGER NOT NULL DEFAULT 1 CHECK (times_entered >= 1),
    last_encounter_count INTEGER NOT NULL DEFAULT 0 CHECK (last_encounter_count >= 0),
    custom_cooldown INTEGER CHECK (custom_cooldown IS NULL OR custom_cooldown >= 0),
    weight_multiplier_override REAL NOT NULL DEFAULT 1.0 CHECK (weight_multiplier_override >= 0),
    PRIMARY KEY (run_id, encounter_id),
    FOREIGN KEY (run_id) REFERENCES character_runs (run_id)
      ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (encounter_id) REFERENCES encounters (encounter_id)
      ON DELETE RESTRICT ON UPDATE CASCADE
  ) STRICT;`,
]);

/**
 * Secondary indexes and partial unique indexes for FK lookups and hot queries.
 */
export const SCHEMA_INDEX_DDL = Object.freeze([
  `CREATE INDEX IF NOT EXISTS idx_world_environments_weather ON world_environments (weather_key);`,
  `CREATE INDEX IF NOT EXISTS idx_world_env_layers_env_sort ON world_environment_layers (environment_key, z_depth, sort_order);`,
  `CREATE INDEX IF NOT EXISTS idx_world_env_actors_env_sort ON world_environment_actors (environment_key, z_depth, sort_order);`,
  `CREATE INDEX IF NOT EXISTS idx_world_env_actors_faction ON world_environment_actors (faction_id);`,
  `CREATE INDEX IF NOT EXISTS idx_world_env_actors_stance ON world_environment_actors (stance_code);`,
  `CREATE INDEX IF NOT EXISTS idx_story_arcs_env ON story_arcs (environment_key);`,
  `CREATE INDEX IF NOT EXISTS idx_creatures_faction ON creatures (faction_id);`,
  `CREATE INDEX IF NOT EXISTS idx_encounters_director ON encounters (schema_status, is_global_random, arc_id, environment_key);`,
  `CREATE INDEX IF NOT EXISTS idx_encounters_creature ON encounters (creature_id);`,
  `CREATE INDEX IF NOT EXISTS idx_encounters_faction ON encounters (faction_id);`,
  `CREATE INDEX IF NOT EXISTS idx_encounter_states_encounter_id ON encounter_states (encounter_id);`,
  `CREATE INDEX IF NOT EXISTS idx_encounter_transitions_source_sort ON encounter_transitions (source_state_id, sort_order, transition_id);`,
  `CREATE INDEX IF NOT EXISTS idx_encounter_transitions_success_target ON encounter_transitions (on_success_target_state_id);`,
  `CREATE INDEX IF NOT EXISTS idx_encounter_transitions_fail_target ON encounter_transitions (on_fail_target_state_id);`,
  `CREATE INDEX IF NOT EXISTS idx_faction_rivalries_side_b ON faction_rivalries (side_b_faction_id);`,
  `CREATE INDEX IF NOT EXISTS idx_faction_rivalries_encounter ON faction_rivalries (encounter_id);`,
  `CREATE INDEX IF NOT EXISTS idx_character_runs_profile_id ON character_runs (profile_id);`,
  `CREATE INDEX IF NOT EXISTS idx_character_runs_active_enc ON character_runs (encounter_id, state_id);`,
  `CREATE INDEX IF NOT EXISTS idx_codex_creatures_creature ON codex_creatures (creature_id);`,
  `CREATE INDEX IF NOT EXISTS idx_codex_creatures_run ON codex_creatures (run_id);`,
  `CREATE INDEX IF NOT EXISTS idx_run_reputations_faction ON run_faction_reputations (faction_id);`,
  `CREATE INDEX IF NOT EXISTS idx_run_reputations_encounter ON run_faction_reputations (encounter_id);`,
  `CREATE INDEX IF NOT EXISTS idx_run_world_tags_encounter ON run_world_tags (encounter_id);`,
  `CREATE INDEX IF NOT EXISTS idx_run_inventory_run_id ON run_inventory (run_id);`,
  `CREATE INDEX IF NOT EXISTS idx_run_inventory_item_id ON run_inventory (item_id);`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_run_inventory_equipped_slot
    ON run_inventory (run_id, equipped_slot)
    WHERE is_equipped = 1 AND equipped_slot IS NOT NULL;`,
]);

/**
 * Integrity triggers enforcing cross-row invariants that SQLite CHECK constraints cannot express:
 * 1. Prevent mirrored duplicate faction rivalry pairs (B, A) when (A, B) exists.
 * 2. Enforce that encounter_transitions target states belong to the same encounter_id as source_state_id.
 */
export const SCHEMA_TRIGGER_DDL = Object.freeze([
  `CREATE TRIGGER IF NOT EXISTS trg_faction_rivalries_no_mirror_ins
   BEFORE INSERT ON faction_rivalries
   WHEN EXISTS (
     SELECT 1 FROM faction_rivalries
     WHERE side_a_faction_id = NEW.side_b_faction_id
       AND side_b_faction_id = NEW.side_a_faction_id
       AND rivalry_id <> NEW.rivalry_id
   )
   BEGIN
     SELECT RAISE(ABORT, 'Mirrored faction rivalry pair already exists.');
   END;`,

  `CREATE TRIGGER IF NOT EXISTS trg_faction_rivalries_no_mirror_upd
   BEFORE UPDATE OF side_a_faction_id, side_b_faction_id ON faction_rivalries
   WHEN EXISTS (
     SELECT 1 FROM faction_rivalries
     WHERE side_a_faction_id = NEW.side_b_faction_id
       AND side_b_faction_id = NEW.side_a_faction_id
       AND rivalry_id <> NEW.rivalry_id
   )
   BEGIN
     SELECT RAISE(ABORT, 'Mirrored faction rivalry pair already exists.');
   END;`,

  `CREATE TRIGGER IF NOT EXISTS trg_transitions_same_encounter_ins
   BEFORE INSERT ON encounter_transitions
   BEGIN
     SELECT CASE
       WHEN NEW.on_success_target_state_id IS NOT NULL
         AND (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.source_state_id) IS NOT NULL
         AND (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.on_success_target_state_id) IS NOT NULL
         AND (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.source_state_id)
          <> (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.on_success_target_state_id)
       THEN RAISE(ABORT, 'Transition on_success_target_state_id must belong to the same encounter as source_state_id.')
       WHEN NEW.on_fail_target_state_id IS NOT NULL
         AND (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.source_state_id) IS NOT NULL
         AND (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.on_fail_target_state_id) IS NOT NULL
         AND (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.source_state_id)
          <> (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.on_fail_target_state_id)
       THEN RAISE(ABORT, 'Transition on_fail_target_state_id must belong to the same encounter as source_state_id.')
     END;
   END;`,

  `CREATE TRIGGER IF NOT EXISTS trg_transitions_same_encounter_upd
   BEFORE UPDATE OF source_state_id, on_success_target_state_id, on_fail_target_state_id ON encounter_transitions
   BEGIN
     SELECT CASE
       WHEN NEW.on_success_target_state_id IS NOT NULL
         AND (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.source_state_id) IS NOT NULL
         AND (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.on_success_target_state_id) IS NOT NULL
         AND (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.source_state_id)
          <> (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.on_success_target_state_id)
       THEN RAISE(ABORT, 'Transition on_success_target_state_id must belong to the same encounter as source_state_id.')
       WHEN NEW.on_fail_target_state_id IS NOT NULL
         AND (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.source_state_id) IS NOT NULL
         AND (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.on_fail_target_state_id) IS NOT NULL
         AND (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.source_state_id)
          <> (SELECT encounter_id FROM encounter_states WHERE state_id = NEW.on_fail_target_state_id)
       THEN RAISE(ABORT, 'Transition on_fail_target_state_id must belong to the same encounter as source_state_id.')
     END;
   END;`,
]);

export const SCHEMA_DDL = Object.freeze([
  ...SCHEMA_TABLE_DDL,
  ...SCHEMA_INDEX_DDL,
  ...SCHEMA_TRIGGER_DDL,
]);

export class SchemaValidator {
  /**
   * Retrieve the canonical schema definition for a managed table.
   * @param {string} tableName
   */
  static getTableSchema(tableName) {
    if (EXCLUDED_DB_TABLES.includes(tableName)) {
      throw new Error(`Table "${tableName}" is excluded from SQLite (managed via .txt files).`);
    }
    const schema = TABLE_SCHEMAS[tableName];
    if (!schema) {
      throw new Error(`Unknown table "${tableName}".`);
    }
    return schema;
  }

  /**
   * Normalize and validate a record's columns and cross-column invariants (without DB access).
   * @param {string} tableName
   * @param {Record<string, any>} rawRecord
   * @returns {{ normalized: Record<string, any>, errors: string[] }}
   */
  static normalizeRecord(tableName, rawRecord) {
    const schema = SchemaValidator.getTableSchema(tableName);
    const errors = [];
    const normalized = {};

    const displayCol = schema.displayNameColumn;
    const displayNameVal = displayCol ? rawRecord[displayCol] : null;

    for (const col of schema.columns) {
      let val = rawRecord[col.name];

      if ((val === undefined || val === null || val === '') && col.defaultValue !== undefined) {
        val = col.defaultValue;
      }

      if (val === undefined || val === null || (typeof val === 'string' && val.trim() === '')) {
        if (col.required) {
          errors.push(`Required field "${col.name}" cannot be empty.`);
        } else {
          normalized[col.name] = null;
        }
        continue;
      }

      if (col.idDomain || col.isId) {
        try {
          const normId = IdValidator.normalize(val, {
            allowNull: !col.required,
            domain: col.idDomain || null,
          });
          if (schema.primaryKeys.includes(col.name) && displayNameVal) {
            IdValidator.validate(normId, {
              domain: col.idDomain || null,
              displayName: String(displayNameVal),
            });
          }
          if (col.maxLength && normId && normId.length > col.maxLength) {
            errors.push(`Field "${col.name}" length (${normId.length}) exceeds max (${col.maxLength}).`);
          } else {
            normalized[col.name] = normId;
          }
        } catch (err) {
          errors.push(`Field "${col.name}": ${err.message}`);
        }
        continue;
      }

      if (col.type === 'BOOLEAN') {
        if (typeof val === 'boolean') {
          normalized[col.name] = val ? 1 : 0;
        } else {
          const s = String(val).trim().toLowerCase();
          if (['1', 'true', 'yes', 'y', 't'].includes(s)) normalized[col.name] = 1;
          else if (['0', 'false', 'no', 'n', 'f'].includes(s)) normalized[col.name] = 0;
          else errors.push(`Field "${col.name}" must be a boolean (got "${val}").`);
        }
      } else if (col.type === 'INTEGER') {
        const num = Number(val);
        if (!Number.isInteger(num)) {
          errors.push(`Field "${col.name}" must be an integer (got "${val}").`);
        } else if (col.min !== undefined && num < col.min) {
          errors.push(`Field "${col.name}" must be >= ${col.min} (got ${num}).`);
        } else if (col.max !== undefined && num > col.max) {
          errors.push(`Field "${col.name}" must be <= ${col.max} (got ${num}).`);
        } else {
          normalized[col.name] = num;
        }
      } else if (col.type === 'REAL') {
        const num = Number(val);
        if (Number.isNaN(num)) {
          errors.push(`Field "${col.name}" must be a number (got "${val}").`);
        } else if (col.minExclusive !== undefined && num <= col.minExclusive) {
          errors.push(`Field "${col.name}" must be > ${col.minExclusive} (got ${num}).`);
        } else if (col.min !== undefined && num < col.min) {
          errors.push(`Field "${col.name}" must be >= ${col.min} (got ${num}).`);
        } else if (col.max !== undefined && num > col.max) {
          errors.push(`Field "${col.name}" must be <= ${col.max} (got ${num}).`);
        } else {
          normalized[col.name] = num;
        }
      } else if (col.type === 'JSON') {
        if (typeof val === 'string') {
          const trimmed = val.trim();
          try {
            JSON.parse(trimmed);
            normalized[col.name] = trimmed;
          } catch (err) {
            errors.push(`Field "${col.name}" contains invalid JSON: ${err.message}`);
          }
        } else {
          normalized[col.name] = JSON.stringify(val);
        }
      } else {
        const strVal = String(val).trim();
        if (col.enumValues && !col.enumValues.includes(strVal)) {
          errors.push(`Field "${col.name}" must be one of [${col.enumValues.join(', ')}] (got "${strVal}").`);
        } else if (col.maxLength && strVal.length > col.maxLength) {
          errors.push(`Field "${col.name}" length (${strVal.length}) exceeds max (${col.maxLength}).`);
        } else {
          normalized[col.name] = strVal;
        }
      }
    }

    SchemaValidator._validateCrossColumnInvariants(tableName, normalized, errors);

    return { normalized, errors };
  }

  static _validateCrossColumnInvariants(tableName, row, errors) {
    if (tableName === 'story_arcs' || tableName === 'encounters') {
      if (
        row.min_encounter_count != null &&
        row.max_encounter_count != null &&
        row.min_encounter_count > row.max_encounter_count
      ) {
        errors.push('min_encounter_count cannot exceed max_encounter_count.');
      }
    }

    if (tableName === 'encounters') {
      if (row.schema_status === 'PUBLISHED' && !row.state_id) {
        errors.push('Published encounters require a non-null state_id.');
      }
    }

    if (tableName === 'world_environment_layers') {
      if (
        row.layer_id &&
        row.environment_key &&
        !IdValidator.isNumeric8(row.layer_id) &&
        !row.layer_id.startsWith(`${row.environment_key}_L`)
      ) {
        errors.push(`Scoped layer_id "${row.layer_id}" must start with "${row.environment_key}_L".`);
      }
      if (row.parent_layer_id && row.layer_id && row.parent_layer_id === row.layer_id) {
        errors.push('parent_layer_id cannot reference the same layer_id.');
      }
      if (!row.parent_layer_id && row.z_depth != null) {
        const band = DEPTH_PLANE_BANDS[row.depth_plane];
        if (band && (row.z_depth < band.minZ || row.z_depth > band.maxZ)) {
          errors.push(
            `Root layer z_depth for ${row.depth_plane} must be between ${band.minZ} and ${band.maxZ} (got ${row.z_depth}).`
          );
        } else if (row.z_depth < 0 || row.z_depth > 1) {
          errors.push(`Unattached root layer z_depth must be between 0 and 1 (got ${row.z_depth}).`);
        }
      }
    }

    if (tableName === 'world_environment_actors') {
      if (
        row.actor_id &&
        row.environment_key &&
        !IdValidator.isNumeric8(row.actor_id) &&
        !row.actor_id.startsWith(`${row.environment_key}_A`)
      ) {
        errors.push(`Scoped actor_id "${row.actor_id}" must start with "${row.environment_key}_A".`);
      }
      const isStage =
        row.actor_category === 'STATIONARY_STAGE' || row.actor_category === 'MOBILE_STAGE';
      if (isStage && row.depth_plane !== 'STAGE') {
        errors.push(`${row.actor_category} actors must use depth_plane "STAGE".`);
      }
      if (!isStage && row.depth_plane !== 'NEAR_BG' && row.depth_plane !== 'FAR_BG') {
        errors.push(`${row.actor_category} actors must use depth_plane "NEAR_BG" or "FAR_BG".`);
      }
      if (row.z_depth != null) {
        const band = DEPTH_PLANE_BANDS[row.depth_plane];
        if (band && (row.z_depth < band.minZ || row.z_depth > band.maxZ)) {
          errors.push(
            `Actor z_depth for ${row.depth_plane} must be between ${band.minZ} and ${band.maxZ} (got ${row.z_depth}).`
          );
        }
      }
      if (row.spawner_mode === 'SINGLE' && (!row.sprite_path || !String(row.sprite_path).trim())) {
        errors.push('SINGLE spawner_mode requires a non-empty sprite_path.');
      }
      if (row.spawner_mode === 'POOL') {
        try {
          const parsed = typeof row.sprite_pool === 'string' ? JSON.parse(row.sprite_pool) : row.sprite_pool;
          if (!Array.isArray(parsed) || parsed.length === 0) {
            errors.push('POOL spawner_mode requires a non-empty sprite_pool JSON array.');
          }
        } catch {
          errors.push('POOL spawner_mode requires valid sprite_pool JSON.');
        }
      }
      if (
        row.respawn_min_sec != null &&
        row.respawn_max_sec != null &&
        Number(row.respawn_max_sec) < Number(row.respawn_min_sec)
      ) {
        errors.push('respawn_max_sec must be >= respawn_min_sec.');
      }
      if (row.min_x != null && row.max_x != null && Number(row.max_x) < Number(row.min_x)) {
        errors.push('max_x must be >= min_x.');
      }
      if (
        row.min_spirit_threat != null &&
        row.max_spirit_threat != null &&
        Number(row.max_spirit_threat) < Number(row.min_spirit_threat)
      ) {
        errors.push('max_spirit_threat must be >= min_spirit_threat.');
      }
    }

    if (tableName === 'encounter_states') {
      if (row.state_type === 'EXIT' && !row.exit_resolution_status) {
        errors.push('EXIT states require a non-null exit_resolution_status.');
      }
      if (row.pressure_seconds != null && !row.on_timeout_state_id) {
        errors.push('on_timeout_state_id is required when pressure_seconds is set.');
      }
      if (
        row.state_id &&
        row.encounter_id &&
        !IdValidator.isNumeric8(row.state_id) &&
        !row.state_id.startsWith(`${row.encounter_id}_S`)
      ) {
        errors.push(`Scoped state_id "${row.state_id}" must start with "${row.encounter_id}_S".`);
      }
    }

    if (tableName === 'encounter_transitions') {
      if (
        row.transition_id &&
        row.source_state_id &&
        !IdValidator.isNumeric8(row.transition_id) &&
        !row.transition_id.startsWith(`${row.source_state_id}_T`)
      ) {
        errors.push(`Scoped transition_id "${row.transition_id}" must start with "${row.source_state_id}_T".`);
      }
    }

    if (tableName === 'faction_rivalries') {
      if (
        row.side_a_faction_id &&
        row.side_b_faction_id &&
        row.side_a_faction_id === row.side_b_faction_id
      ) {
        errors.push('side_a_faction_id and side_b_faction_id cannot reference the same faction.');
      }
    }

    if (tableName === 'character_runs') {
      if (row.hp_current != null && row.hp_max != null && row.hp_current > row.hp_max) {
        errors.push(`hp_current (${row.hp_current}) cannot exceed hp_max (${row.hp_max}).`);
      }
      const hasEnc = row.encounter_id != null;
      const hasState = row.state_id != null;
      if (hasEnc !== hasState) {
        errors.push('encounter_id and state_id must either both be set or both be null.');
      }
    }

    if (tableName === 'codex_creatures') {
      if (
        row.times_encountered != null &&
        row.times_resolved != null &&
        row.times_resolved > row.times_encountered
      ) {
        errors.push('times_resolved cannot exceed times_encountered.');
      }
    }

    if (tableName === 'run_inventory') {
      if (row.is_equipped === 1 && !row.equipped_slot) {
        errors.push('equipped_slot is required when is_equipped is 1.');
      } else if (row.is_equipped === 0 && row.equipped_slot != null) {
        errors.push('equipped_slot must be null when is_equipped is 0.');
      }
    }

    if (tableName === 'run_world_tags') {
      if (row.is_permanent === 1 && row.remaining_encounters != null) {
        errors.push('remaining_encounters must be null when is_permanent is 1.');
      }
      if (
        row.remaining_encounters != null &&
        row.max_ttl != null &&
        row.remaining_encounters > row.max_ttl
      ) {
        errors.push('remaining_encounters cannot exceed max_ttl.');
      }
    }
  }

  /**
   * Verify that expected table names match TABLE_SCHEMAS 1:1.
   */
  static assertCompleteContract() {
    for (const table of ALL_DB_TABLES) {
      if (!TABLE_SCHEMAS[table]) {
        throw new Error(`Missing TABLE_SCHEMAS entry for "${table}".`);
      }
    }
    return true;
  }
}

export default SchemaValidator;
