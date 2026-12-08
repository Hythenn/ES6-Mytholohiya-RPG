/**
 * Static Catalog Repository
 * Layer: data/ (depends only on core/ and DatabaseConnection; zero DOM access)
 *
 * Provides validated in-place upsert (INSERT ... ON CONFLICT DO UPDATE) and read access
 * for all 17 static catalog/lookup tables. Using ON CONFLICT DO UPDATE instead of
 * INSERT OR REPLACE preserves parent row identity and never triggers ON DELETE CASCADE
 * or ON DELETE RESTRICT side effects on referencing child tables.
 */

import { STATIC_CATALOG_TABLES } from '../core/Constants.js';
import { IdValidator } from '../core/IdValidator.js';
import { TABLE_SCHEMAS, SchemaValidator } from '../core/SchemaValidator.js';

export class CatalogRepository {
  /**
   * @param {import('./DatabaseConnection.js').DatabaseConnection} db
   */
  constructor(db) {
    if (!db) {
      throw new Error('CatalogRepository requires an initialized DatabaseConnection.');
    }
    this._db = db;
  }

  /**
   * Normalize, validate, and execute an in-place SQLite ON CONFLICT DO UPDATE upsert.
   * @param {string} tableName
   * @param {Record<string, any>} rawEntry
   * @returns {Record<string, any>}
   */
  _upsertRecord(tableName, rawEntry) {
    const schema = TABLE_SCHEMAS[tableName];
    const { normalized, errors } = SchemaValidator.normalizeRecord(tableName, rawEntry);
    if (errors.length > 0) {
      throw new Error(`Invalid ${tableName} record: ${errors.join(' | ')}`);
    }

    const colNames = schema.columns.map((c) => c.name);
    const placeholders = colNames.map(() => '?').join(', ');
    const pkCols = schema.primaryKeys;
    const nonPkCols = colNames.filter((c) => !pkCols.includes(c));
    const params = colNames.map((c) => normalized[c]);

    const conflictAction = nonPkCols.length > 0
      ? `DO UPDATE SET ${nonPkCols.map((c) => `${c} = excluded.${c}`).join(', ')}`
      : 'DO NOTHING';

    this._db.run(
      `INSERT INTO ${tableName} (${colNames.join(', ')})
       VALUES (${placeholders})
       ON CONFLICT (${pkCols.join(', ')}) ${conflictAction};`,
      params
    );

    return normalized;
  }

  // ---------------------------------------------------------------------------
  // World Time Cycles, Weathers & Environments
  // ---------------------------------------------------------------------------
  upsertWorldTimeCycle(entry) {
    return this._upsertRecord('world_time_cycles', entry).time_of_day_key;
  }

  getWorldTimeCycles() {
    return this._db.query(`SELECT * FROM world_time_cycles ORDER BY sort_order ASC;`);
  }

  upsertWorldWeather(entry) {
    return this._upsertRecord('world_weathers', entry).weather_key;
  }

  getWorldWeathers() {
    return this._db.query(`SELECT * FROM world_weathers ORDER BY weather_key ASC;`);
  }

  upsertWorldEnvironment(entry) {
    return this._upsertRecord('world_environments', entry).environment_key;
  }

  getWorldEnvironments() {
    return this._db.query(`SELECT * FROM world_environments ORDER BY environment_key ASC;`);
  }

  upsertWorldEnvironmentLayer(entry) {
    return this._upsertRecord('world_environment_layers', entry).layer_id;
  }

  getWorldEnvironmentLayers(environmentKey = null) {
    if (environmentKey) {
      const envId = IdValidator.normalize(environmentKey, { domain: 'WORLD_ENVIRONMENT' });
      return this._db.query(
        `SELECT * FROM world_environment_layers
         WHERE environment_key = ?
         ORDER BY z_depth DESC, sort_order ASC, layer_id ASC;`,
        [envId]
      );
    }
    return this._db.query(
      `SELECT * FROM world_environment_layers
       ORDER BY environment_key ASC, z_depth DESC, sort_order ASC, layer_id ASC;`
    );
  }

  upsertWorldEnvironmentActor(entry) {
    return this._upsertRecord('world_environment_actors', entry).actor_id;
  }

  getWorldEnvironmentActors(environmentKey = null) {
    if (environmentKey) {
      const envId = IdValidator.normalize(environmentKey, { domain: 'WORLD_ENVIRONMENT' });
      return this._db.query(
        `SELECT * FROM world_environment_actors
         WHERE environment_key = ?
         ORDER BY z_depth DESC, sort_order ASC, actor_id ASC;`,
        [envId]
      );
    }
    return this._db.query(
      `SELECT * FROM world_environment_actors
       ORDER BY environment_key ASC, z_depth DESC, sort_order ASC, actor_id ASC;`
    );
  }

  // ---------------------------------------------------------------------------
  // Factions & Rivalries
  // ---------------------------------------------------------------------------
  upsertFaction(entry) {
    return this._upsertRecord('factions', entry).faction_id;
  }

  getFaction(factionId) {
    const id = IdValidator.normalize(factionId, { domain: 'FACTION' });
    return this._db.queryOne(`SELECT * FROM factions WHERE faction_id = ?;`, [id]);
  }

  getFactions() {
    return this._db.query(`SELECT * FROM factions ORDER BY faction_id ASC;`);
  }

  upsertRivalryStanceType(entry) {
    return this._upsertRecord('faction_rivalry_stance_types', entry).stance_code;
  }

  getRivalryStanceTypes() {
    return this._db.query(`SELECT * FROM faction_rivalry_stance_types ORDER BY stance_code ASC;`);
  }

  upsertFactionRivalry(entry) {
    return this._upsertRecord('faction_rivalries', entry).rivalry_id;
  }

  getFactionRivalries() {
    return this._db.query(`SELECT * FROM faction_rivalries ORDER BY rivalry_id ASC;`);
  }

  upsertFactionRivalryStance(entry) {
    const res = this._upsertRecord('faction_rivalry_stances', entry);
    return { rivalry_id: res.rivalry_id, stance_code: res.stance_code };
  }

  getFactionRivalryStances(rivalryId = null) {
    if (rivalryId) {
      const id = IdValidator.normalize(rivalryId, { domain: 'RIVALRY' });
      return this._db.query(`SELECT * FROM faction_rivalry_stances WHERE rivalry_id = ?;`, [id]);
    }
    return this._db.query(`SELECT * FROM faction_rivalry_stances ORDER BY rivalry_id, stance_code ASC;`);
  }

  // ---------------------------------------------------------------------------
  // Story Arcs, Creatures, Items, Backgrounds, Talents, Boons & Conditions
  // ---------------------------------------------------------------------------
  upsertStoryArc(entry) {
    return this._upsertRecord('story_arcs', entry).arc_id;
  }

  getStoryArcs() {
    return this._db.query(`SELECT * FROM story_arcs ORDER BY arc_id ASC;`);
  }

  upsertCreature(entry) {
    return this._upsertRecord('creatures', entry).creature_id;
  }

  getCreature(creatureId) {
    const id = IdValidator.normalize(creatureId, { domain: 'CREATURE' });
    return this._db.queryOne(`SELECT * FROM creatures WHERE creature_id = ?;`, [id]);
  }

  getCreatures() {
    return this._db.query(`SELECT * FROM creatures ORDER BY creature_id ASC;`);
  }

  upsertItem(entry) {
    return this._upsertRecord('items', entry).item_id;
  }

  getItem(itemId) {
    const id = IdValidator.normalize(itemId, { domain: 'ITEM' });
    return this._db.queryOne(`SELECT * FROM items WHERE item_id = ?;`, [id]);
  }

  getItems() {
    return this._db.query(`SELECT * FROM items ORDER BY item_id ASC;`);
  }

  upsertBackground(entry) {
    return this._upsertRecord('character_backgrounds', entry).background_id;
  }

  getBackgrounds() {
    return this._db.query(`SELECT * FROM character_backgrounds ORDER BY background_id ASC;`);
  }

  upsertTalent(entry) {
    return this._upsertRecord('talents', entry).talent_id;
  }

  getTalents() {
    return this._db.query(`SELECT * FROM talents ORDER BY talent_id ASC;`);
  }

  upsertShrineBoon(entry) {
    return this._upsertRecord('shrine_boons', entry).boon_id;
  }

  getShrineBoons() {
    return this._db.query(`SELECT * FROM shrine_boons ORDER BY boon_id ASC;`);
  }

  upsertSurvivalCondition(entry) {
    return this._upsertRecord('survival_conditions', entry).condition_id;
  }

  getSurvivalConditions() {
    return this._db.query(`SELECT * FROM survival_conditions ORDER BY condition_id ASC;`);
  }

  // ---------------------------------------------------------------------------
  // Encounters, Encounter States & Encounter Transitions
  // ---------------------------------------------------------------------------
  upsertEncounter(entry) {
    return this._upsertRecord('encounters', entry).encounter_id;
  }

  getEncounter(encounterId) {
    const id = IdValidator.normalize(encounterId, { domain: 'ENCOUNTER' });
    return this._db.queryOne(`SELECT * FROM encounters WHERE encounter_id = ?;`, [id]);
  }

  getEncounters() {
    return this._db.query(`SELECT * FROM encounters ORDER BY encounter_id ASC;`);
  }

  upsertEncounterState(entry) {
    return this._upsertRecord('encounter_states', entry).state_id;
  }

  getEncounterStates(encounterId) {
    const id = IdValidator.normalize(encounterId, { domain: 'ENCOUNTER' });
    return this._db.query(`SELECT * FROM encounter_states WHERE encounter_id = ? ORDER BY state_id ASC;`, [id]);
  }

  upsertEncounterTransition(entry) {
    return this._upsertRecord('encounter_transitions', entry).transition_id;
  }

  getEncounterTransitions(sourceStateId) {
    const id = IdValidator.normalize(sourceStateId, { domain: 'ENCOUNTER_STATE' });
    return this._db.query(
      `SELECT * FROM encounter_transitions WHERE source_state_id = ? ORDER BY sort_order ASC, transition_id ASC;`,
      [id]
    );
  }

  // ---------------------------------------------------------------------------
  // Bulk Loader & Summary
  // ---------------------------------------------------------------------------
  /**
   * Load a bundle of static catalog arrays in strict parent-to-child order inside a transaction.
   * Deferred self/compound FKs (next_time_key, root_state_id, on_timeout_state_id, transition targets)
   * are verified atomically on COMMIT.
   * @param {Record<string, Array<Object>>} bundle
   * @returns {Record<string, number>}
   */
  loadCatalogBundle(bundle = {}) {
    const loaders = {
      world_time_cycles: (r) => this.upsertWorldTimeCycle(r),
      world_weathers: (r) => this.upsertWorldWeather(r),
      world_environments: (r) => this.upsertWorldEnvironment(r),
      world_environment_layers: (r) => this.upsertWorldEnvironmentLayer(r),
      factions: (r) => this.upsertFaction(r),
      faction_rivalry_stance_types: (r) => this.upsertRivalryStanceType(r),
      world_environment_actors: (r) => this.upsertWorldEnvironmentActor(r),
      story_arcs: (r) => this.upsertStoryArc(r),
      creatures: (r) => this.upsertCreature(r),
      items: (r) => this.upsertItem(r),
      character_backgrounds: (r) => this.upsertBackground(r),
      talents: (r) => this.upsertTalent(r),
      shrine_boons: (r) => this.upsertShrineBoon(r),
      survival_conditions: (r) => this.upsertSurvivalCondition(r),
      encounters: (r) => this.upsertEncounter(r),
      encounter_states: (r) => this.upsertEncounterState(r),
      encounter_transitions: (r) => this.upsertEncounterTransition(r),
      faction_rivalries: (r) => this.upsertFactionRivalry(r),
      faction_rivalry_stances: (r) => this.upsertFactionRivalryStance(r),
    };

    const counts = {};
    this._db.transaction(() => {
      for (const table of STATIC_CATALOG_TABLES) {
        const rows = Array.isArray(bundle[table]) ? bundle[table] : [];
        const fn = loaders[table];
        for (const row of rows) {
          fn(row);
        }
        counts[table] = rows.length;
      }
    });
    return counts;
  }

  /**
   * Return row counts across all 17 static catalog tables.
   * @returns {Record<string, number>}
   */
  getTableCounts() {
    const counts = {};
    for (const table of STATIC_CATALOG_TABLES) {
      const row = this._db.queryOne(`SELECT COUNT(*) AS count FROM ${table};`);
      counts[table] = row ? Number(row.count) : 0;
    }
    return counts;
  }
}

export default CatalogRepository;
