/**
 * Compiled Tunable Attributes Registry
 * Layer: data/ (depends only on core/; zero DOM calls)
 *
 * Single authoritative catalog of all balance-editable attributes across
 * static SQLite tables for fast nerf/buff tuning and portable JSON patches.
 */

export const TUNABLE_ATTRIBUTES_REGISTRY = Object.freeze({
  creatures: {
    label: 'Creatures',
    category: 'Combat & Bestiary',
    primaryKeys: ['creature_id'],
    nameColumn: 'name',
    attributes: [
      { column: 'base_threat_rating', label: 'Threat Rating', type: 'INTEGER', min: 0, max: 100, step: 1, description: 'Base danger/damage scaling for this creature.' },
      { column: 'attitude', label: 'Attitude', type: 'TEXT', description: 'Behavioral stance (e.g. HOSTILE, MISCHIEVOUS, PASSIVE).' },
      { column: 'primary_checks', label: 'Primary Checks', type: 'JSON', description: 'JSON array of primary stat checks.' },
      { column: 'wards_and_counters', label: 'Wards & Counters', type: 'JSON', description: 'JSON array of counter item/tag IDs.' },
    ],
  },
  items: {
    label: 'Items',
    category: 'Economy & Gear',
    primaryKeys: ['item_id'],
    nameColumn: 'name',
    attributes: [
      { column: 'base_value', label: 'Base Value', type: 'INTEGER', min: 0, max: 99999, step: 1, description: 'Buy/sell coin value.' },
      { column: 'max_stack', label: 'Max Stack', type: 'INTEGER', min: 1, max: 999, step: 1, description: 'Maximum stack size per inventory slot.' },
      { column: 'stat_modifiers', label: 'Stat Modifiers', type: 'JSON', description: 'JSON object of stat bonuses/penalties when equipped.' },
      { column: 'use_effect', label: 'Use Effect', type: 'JSON', description: 'JSON payload executed when consumed/used.' },
    ],
  },
  character_backgrounds: {
    label: 'Character Backgrounds',
    category: 'Player Starting Balance',
    primaryKeys: ['background_id'],
    nameColumn: 'name',
    attributes: [
      { column: 'base_hp', label: 'Base HP', type: 'INTEGER', min: 1, max: 999, step: 1, description: 'Starting and maximum HP.' },
      { column: 'base_coins', label: 'Starting Coins', type: 'INTEGER', min: 0, max: 9999, step: 1, description: 'Starting currency/remnants.' },
      { column: 'base_stats', label: 'Base Stats', type: 'JSON', description: 'JSON object of starting STR/DEX/CON/INT/WIS/CHA.' },
      { column: 'passive_trait_effect', label: 'Passive Trait Effect', type: 'JSON', description: 'JSON effect payload for starting passive trait.' },
    ],
  },
  talents: {
    label: 'Talents',
    category: 'Player Progression',
    primaryKeys: ['talent_id'],
    nameColumn: 'name',
    attributes: [
      { column: 'stat_bonuses', label: 'Stat Bonuses', type: 'JSON', description: 'JSON object of passive stat bonuses.' },
      { column: 'passive_effects', label: 'Passive Effects', type: 'JSON', description: 'JSON array of triggered/passive talent effects.' },
    ],
  },
  shrine_boons: {
    label: 'Shrine Boons',
    category: 'Shrines & Economy',
    primaryKeys: ['boon_id'],
    nameColumn: 'name',
    attributes: [
      { column: 'coin_cost', label: 'Coin Cost', type: 'INTEGER', min: 0, max: 9999, step: 1, description: 'Currency cost to receive boon.' },
      { column: 'sanity_cost', label: 'Sanity Cost', type: 'INTEGER', min: 0, max: 100, step: 1, description: 'Sanity/spirit threat cost to receive boon.' },
      { column: 'boon_effect', label: 'Boon Effect', type: 'JSON', description: 'JSON payload applied when boon is granted.' },
    ],
  },
  survival_conditions: {
    label: 'Survival Conditions',
    category: 'Survival & Afflictions',
    primaryKeys: ['condition_id'],
    nameColumn: 'name',
    attributes: [
      { column: 'severity_cap', label: 'Severity Cap', type: 'INTEGER', min: 1, max: 10, step: 1, description: 'Maximum stackable severity level.' },
      { column: 'tick_effect', label: 'Tick Effect', type: 'JSON', description: 'JSON effect applied each condition tick.' },
      { column: 'stat_penalties', label: 'Stat Penalties', type: 'JSON', description: 'JSON object of active stat penalties.' },
    ],
  },
  encounters: {
    label: 'Encounters',
    category: 'Pacing & Director Weights',
    primaryKeys: ['encounter_id'],
    nameColumn: 'location_label',
    attributes: [
      { column: 'base_weight', label: 'Base Weight', type: 'REAL', min: 0, max: 100, step: 0.1, description: 'Base selection weight in the Encounter Director.' },
      { column: 'default_cooldown', label: 'Cooldown', type: 'INTEGER', min: 0, max: 100, step: 1, description: 'Encounters before this event can recur.' },
      { column: 'min_encounter_count', label: 'Min Turn', type: 'INTEGER', min: 0, max: 999, step: 1, description: 'Earliest turn/encounter count eligible.' },
      { column: 'max_encounter_count', label: 'Max Turn', type: 'INTEGER', min: 0, max: 999, step: 1, description: 'Latest turn/encounter count eligible.' },
      { column: 'tag_weight_multipliers', label: 'Tag Multipliers', type: 'JSON', description: 'JSON map of tag_key -> weight multiplier.' },
      { column: 'sanity_weight_curve', label: 'Sanity Curve', type: 'JSON', description: 'JSON curve adjusting weight by sanity/spirit threat.' },
    ],
  },
  encounter_states: {
    label: 'Encounter States',
    category: 'Encounter Combat & Pacing',
    primaryKeys: ['state_id'],
    nameColumn: 'state_type',
    attributes: [
      { column: 'time_cost', label: 'Time Cost', type: 'INTEGER', min: 0, max: 50, step: 1, description: 'Clock points consumed entering this state.' },
      { column: 'weather_cost', label: 'Weather Cost', type: 'INTEGER', min: 0, max: 50, step: 1, description: 'Weather accumulator points added.' },
      { column: 'pressure_seconds', label: 'Pressure (s)', type: 'REAL', min: 0, max: 300, step: 0.5, description: 'Countdown timer seconds for timed reflex states.' },
      { column: 'exit_cooldown_override', label: 'Exit Cooldown', type: 'INTEGER', min: 0, max: 100, step: 1, description: 'Optional cooldown override on exit.' },
      { column: 'exit_weight_override', label: 'Exit Weight', type: 'REAL', min: 0, max: 100, step: 0.1, description: 'Optional weight override on exit.' },
      { column: 'combat_config', label: 'Combat Config', type: 'JSON', description: 'JSON combat tuning (enemy HP, damage, modifiers).' },
    ],
  },
  world_weathers: {
    label: 'World Weathers',
    category: 'Atmosphere & World',
    primaryKeys: ['weather_key'],
    nameColumn: 'display_name',
    attributes: [
      { column: 'base_weight', label: 'Base Weight', type: 'INTEGER', min: 0, max: 100, step: 1, description: 'Relative frequency of this weather.' },
      { column: 'sanity_modifier', label: 'Sanity Mod', type: 'INTEGER', min: -20, max: 20, step: 1, description: 'Sanity/spirit modifier while active.' },
    ],
  },
  factions: {
    label: 'Factions',
    category: 'Factions & Rivalries',
    primaryKeys: ['group_id'],
    nameColumn: 'display_name',
    attributes: [
      { column: 'default_standing', label: 'Default Standing', type: 'INTEGER', min: -100, max: 100, step: 1, description: 'Starting standing at run start.' },
      { column: 'rival_threshold_gap_pct', label: 'Rival Gap %', type: 'REAL', min: 0, max: 100, step: 0.5, description: 'Standing gap percentage triggering rivalry.' },
      { column: 'standing_thresholds', label: 'Thresholds', type: 'JSON', description: 'JSON tier threshold boundaries.' },
    ],
  },
  faction_rivalries: {
    label: 'Faction Rivalries',
    category: 'Factions & Rivalries',
    primaryKeys: ['rivalry_id'],
    nameColumn: 'rivalry_id',
    attributes: [
      { column: 'proximity_gap_pct', label: 'Proximity Gap %', type: 'REAL', min: 0, max: 100, step: 0.5, description: 'Gap percentage required to trigger rivalry event.' },
      { column: 'is_active', label: 'Active (0/1)', type: 'INTEGER', min: 0, max: 1, step: 1, description: '1 = active rivalry, 0 = disabled.' },
    ],
  },
  story_arcs: {
    label: 'Story Arcs',
    category: 'Pacing & Director Weights',
    primaryKeys: ['arc_id'],
    nameColumn: 'internal_name',
    attributes: [
      { column: 'min_encounter_count', label: 'Min Turn', type: 'INTEGER', min: 0, max: 999, step: 1, description: 'Earliest turn this arc can begin.' },
      { column: 'max_encounter_count', label: 'Max Turn', type: 'INTEGER', min: 0, max: 999, step: 1, description: 'Latest turn this arc remains active.' },
      { column: 'arc_weight_multiplier', label: 'Weight Mult', type: 'REAL', min: 0, max: 20, step: 0.1, description: 'Multiplier applied to encounters in this arc.' },
      { column: 'is_enabled', label: 'Enabled (0/1)', type: 'INTEGER', min: 0, max: 1, step: 1, description: '1 = enabled, 0 = disabled.' },
    ],
  },
});

export const TUNABLE_TABLES = Object.freeze(Object.keys(TUNABLE_ATTRIBUTES_REGISTRY));

/**
 * Return a flat list of all compiled tunable attribute descriptors across the entire game.
 */
export function listAllTunableAttributes() {
  const flat = [];
  for (const [table, cfg] of Object.entries(TUNABLE_ATTRIBUTES_REGISTRY)) {
    for (const attr of cfg.attributes) {
      flat.push({
        table,
        tableLabel: cfg.label,
        category: cfg.category,
        ...attr,
      });
    }
  }
  return flat;
}

export default TUNABLE_ATTRIBUTES_REGISTRY;
