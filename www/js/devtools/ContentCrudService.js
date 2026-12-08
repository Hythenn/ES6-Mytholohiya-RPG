/**
 * Content CRUD Service
 * Layer: devtools/ (depends on core/ and data/; zero DOM calls)
 *
 * Provides Create, Read, Update, Delete, Clear Table, and Sample/Seed helpers
 * for all 17 static catalog/lookup tables and inspect/clear/CRUD support for
 * all 9 runtime tables in SQLite (PRAGMA foreign_keys = ON).
 * Delegates column/type/invariant schema rules to core/SchemaValidator.js.
 */

import {
  ALL_DB_TABLES,
  EXCLUDED_DB_TABLES,
  STATIC_CATALOG_TABLES,
  RUNTIME_TABLES,
} from '../core/Constants.js';
import { IdValidator } from '../core/IdValidator.js';
import { TABLE_SCHEMAS, SchemaValidator } from '../core/SchemaValidator.js';

export { TABLE_SCHEMAS };

/**
 * Sample static seed dataset in strict parent-to-child order.
 */
export const SAMPLE_SEED_DATA = Object.freeze({
  world_time_cycles: [
    { time_of_day_key: 'DAWN', display_name: 'Dawn', sort_order: 1, next_time_of_day_key: 'NIGHT', time_tags: '["LIGHT"]' },
    { time_of_day_key: 'NIGHT', display_name: 'Night', sort_order: 6, next_time_of_day_key: 'DAWN', time_tags: '["DARK"]' },
  ],
  world_weathers: [
    { weather_key: 'CLEAR_SKY', display_name: 'Clear Sky', base_weight: 10, sanity_modifier: 0, weather_tags: '["CALM"]' },
    { weather_key: 'FOG_MIST', display_name: 'Fog Mist', base_weight: 6, sanity_modifier: -1, weather_tags: '["OBSCURED"]' },
  ],
  world_environments: [
    { environment_key: 'ENV_01', display_name: 'Bamboo Grove', description_text_group_id: 'TXT_ENV_01', ambient_tags: '["FOREST"]', weather_key: 'CLEAR_SKY' },
  ],
  factions: [
    { faction_id: 'FACTION_01', display_name: 'Barangay Watch', group_category: 'VILLAGE', region_origin: 'Luzon', default_standing: 10, schema_status: 'PUBLISHED' },
    { faction_id: 'FACTION_02', display_name: 'Mountain Babaylan', group_category: 'SPIRITUAL', region_origin: 'Visayas', default_standing: 0, schema_status: 'PUBLISHED' },
  ],
  faction_rivalry_stance_types: [
    { stance_code: 'SIDE_A', display_name: 'Side with Faction A', description: 'Align with the first faction.' },
    { stance_code: 'NEITHER', display_name: 'Remain Neutral', description: 'Refuse to choose a side.' },
  ],
  story_arcs: [
    { arc_id: 'ARC_01', main_loop_id: 'LOOP_01', internal_name: 'Mists of the Balete', description_text_group_id: 'TXT_ARC_01', environment_key: 'ENV_01', is_enabled: 1, schema_status: 'PUBLISHED' },
  ],
  creatures: [
    {
      creature_id: 'CRT_001',
      name: 'Tikbalang',
      region_origin: 'Luzon',
      creature_archetype: 'TRICKSTER',
      elemental_domicile: 'FOREST',
      attitude: 'MISCHIEVOUS',
      base_threat_rating: 3,
      primary_checks: '["WIS"]',
      wards_and_counters: '["ITM_001"]',
      attributes_traits: '["ILLUSION"]',
      director_tags: '["NIGHT"]',
      lore_text_group_id: 'TXT_CRT_001',
      faction_id: 'FACTION_02',
      schema_status: 'PUBLISHED',
    },
  ],
  items: [
    { item_id: 'ITM_001', name: 'Buntot Pagi', description_text_group_id: 'TXT_ITM_001', item_category: 'WARD', base_value: 25, max_stack: 1, default_flags: 0, schema_status: 'PUBLISHED' },
  ],
  character_backgrounds: [
    {
      background_id: 'BG_01',
      name: 'Albularyo Apprentice',
      description_text_group_id: 'TXT_BG_01',
      base_hp: 20,
      base_coins: 15,
      base_stats: '{"str":10,"dex":10,"con":11,"int":12,"wis":14,"cha":11}',
      starting_items: '["ITM_001"]',
      starting_tags: '["TAG_HERBALIST"]',
      passive_trait_name: 'Herbal Lore',
      passive_trait_effect: '{"wis_bonus":1}',
    },
  ],
  talents: [
    {
      talent_id: 'TLT_001',
      name: 'Quiet Footsteps',
      description_text_group_id: 'TXT_TLT_001',
      category: 'SURVIVAL',
      stat_bonuses: '{"dex":1}',
      passive_effects: '[]',
      granted_tags: '["TAG_STEALTH"]',
      schema_status: 'PUBLISHED',
    },
  ],
  shrine_boons: [
    { boon_id: 'BOON_01', name: 'Diwata Ward', description_text_group_id: 'TXT_BOON_01', coin_cost: 10, sanity_cost: 0, granted_tag: 'TAG_WARDED', schema_status: 'PUBLISHED' },
  ],
  survival_conditions: [
    { condition_id: 'COND_01', name: 'Chilled', description_text_group_id: 'TXT_COND_01', severity_cap: 3, tick_timing: 'ON_TRAVEL' },
  ],
  encounters: [
    {
      encounter_id: 'ENC_001',
      arc_id: 'ARC_01',
      creature_id: 'CRT_001',
      state_id: 'ENC_001_S01_ENTRY',
      hook_text_group_id: 'TXT_ENC_001_HOOK',
      is_global_random: 1,
      location_label: 'Old Balete Trail',
      environment: 'FOREST',
      allowed_weathers: '["CLEAR_SKY","FOG_MIST"]',
      allowed_times_of_day: '["DAWN","NIGHT"]',
      strict_atmosphere: 0,
      allowed_prior_statuses: '[]',
      required_world_tags: '[]',
      forbidden_world_tags: '[]',
      tag_weight_multipliers: '{}',
      sanity_weight_curve: '{}',
      initial_local_vars: '{}',
      environment_key: 'ENV_01',
      faction_id: 'FACTION_02',
      schema_status: 'PUBLISHED',
    },
  ],
  encounter_states: [
    {
      state_id: 'ENC_001_S01_ENTRY',
      encounter_id: 'ENC_001',
      state_type: 'NARRATIVE',
      narrative_text_group_id: 'TXT_ENC_001_S01',
    },
    {
      state_id: 'ENC_001_S99_EXIT',
      encounter_id: 'ENC_001',
      state_type: 'EXIT',
      exit_resolution_status: 'RESOLVED',
      narrative_text_group_id: 'TXT_ENC_001_S99',
    },
  ],
  encounter_transitions: [
    {
      transition_id: 'ENC_001_S01_ENTRY_T01',
      source_state_id: 'ENC_001_S01_ENTRY',
      trigger_mode: 'PLAYER_CHOICE',
      sort_order: 1,
      choice_text: 'Invert your shirt and walk calmly.',
      complexity: 'SIMPLE',
      allowed_consumables: '[]',
      consumable_effects: '{}',
      on_success_target_state_id: 'ENC_001_S99_EXIT',
    },
  ],
  faction_rivalries: [
    { rivalry_id: 'RIV_01', side_a_faction_id: 'FACTION_01', side_b_faction_id: 'FACTION_02', proximity_gap_pct: 15.0, encounter_id: 'ENC_001', is_active: 1 },
  ],
  faction_rivalry_stances: [
    { rivalry_id: 'RIV_01', stance_code: 'SIDE_A' },
  ],
});

export class ContentCrudService {
  /**
   * @param {import('../data/DatabaseConnection.js').DatabaseConnection} db
   * @param {import('../core/EventBus.js').EventBus} [eventBus]
   */
  constructor(db, eventBus = null) {
    if (!db) {
      throw new Error('ContentCrudService requires an initialized DatabaseConnection.');
    }
    this._db = db;
    this._eventBus = eventBus;
  }

  /**
   * Return schema metadata for a table.
   * @param {string} tableName
   */
  getTableSchema(tableName) {
    if (EXCLUDED_DB_TABLES.includes(tableName)) {
      throw new Error(`Table "${tableName}" is excluded from SQLite (managed via .txt files).`);
    }
    return SchemaValidator.getTableSchema(tableName);
  }

  /**
   * List all managed tables grouped by category.
   */
  listManagedTables() {
    return {
      static: [...STATIC_CATALOG_TABLES],
      runtime: [...RUNTIME_TABLES],
      all: [...ALL_DB_TABLES],
    };
  }

  /**
   * Normalize and validate a record against table schema (IDs, required fields, JSON, invariants, FKs).
   * @param {string} tableName
   * @param {Record<string, any>} rawRecord
   * @param {{ deferForeignKeys?: boolean }} [options]
   * @returns {Record<string, any>}
   */
  validateAndNormalize(tableName, rawRecord, options = {}) {
    const { deferForeignKeys = false } = options;
    const schema = this.getTableSchema(tableName);
    const { normalized, errors } = SchemaValidator.normalizeRecord(tableName, rawRecord);

    // Foreign key pre-check against SQLite parent tables
    for (const fk of schema.foreignKeys) {
      if (deferForeignKeys && fk.deferrable) {
        continue;
      }
      const fkCols = fk.columns || [fk.column];
      const refCols = fk.refColumns || [fk.refColumn];
      const fkVals = fkCols.map((c) => normalized[c]);

      // In SQLite, if any column of a composite foreign key is NULL, no parent lookup is required.
      if (fkVals.some((v) => v === null || v === undefined)) {
        continue;
      }

      // Allow self-referencing single-row insert (e.g. DAWN -> DAWN)
      if (fk.refTable === tableName) {
        const selfMatch = fkCols.every((c, idx) => normalized[c] === normalized[refCols[idx]]);
        if (selfMatch) {
          continue;
        }
      }

      const whereSql = refCols.map((rc) => `${rc} = ?`).join(' AND ');
      const parentRow = this._db.queryOne(
        `SELECT 1 AS ok FROM ${fk.refTable} WHERE ${whereSql} LIMIT 1;`,
        fkVals
      );
      if (!parentRow) {
        errors.push(
          `Foreign key violation: (${fkCols.join(', ')})=(${fkVals.map((v) => `"${v}"`).join(', ')}) does not exist in ${fk.refTable}(${refCols.join(', ')}).`
        );
      }
    }

    // Same-encounter transition pre-check for clear error reporting
    if (tableName === 'encounter_transitions' && !deferForeignKeys && normalized.source_state_id) {
      const srcRow = this._db.queryOne(
        `SELECT encounter_id FROM encounter_states WHERE state_id = ?;`,
        [normalized.source_state_id]
      );
      if (srcRow) {
        for (const targetField of ['on_success_target_state_id', 'on_fail_target_state_id']) {
          const targetId = normalized[targetField];
          if (!targetId) continue;
          const targetRow = this._db.queryOne(
            `SELECT encounter_id FROM encounter_states WHERE state_id = ?;`,
            [targetId]
          );
          if (targetRow && targetRow.encounter_id !== srcRow.encounter_id) {
            errors.push(
              `${targetField} "${targetId}" belongs to "${targetRow.encounter_id}", expected "${srcRow.encounter_id}".`
            );
          }
        }
      }
    }

    if (errors.length > 0) {
      const message = `Validation failed for "${tableName}": ${errors.join(' | ')}`;
      this._emit('crud:validation_error', { table: tableName, errors, rawRecord });
      throw new Error(message);
    }

    return normalized;
  }

  /**
   * Read all records from a table.
   * @param {string} tableName
   * @returns {Array<Record<string, any>>}
   */
  readAll(tableName) {
    const schema = this.getTableSchema(tableName);
    const orderClause = schema.primaryKeys.map((pk) => `${pk} ASC`).join(', ');
    return this._db.query(`SELECT * FROM ${tableName} ORDER BY ${orderClause};`);
  }

  /**
   * Read a single record by primary key object (or single PK value).
   * @param {string} tableName
   * @param {string|number|Record<string, any>} pkInput
   */
  readOne(tableName, pkInput) {
    const { whereClause, params } = this._buildPkWhere(tableName, pkInput);
    return this._db.queryOne(`SELECT * FROM ${tableName} WHERE ${whereClause};`, params);
  }

  /**
   * Automatically generate the next opaque primary key for single-PK tables when omitted by UI forms.
   * @param {string} tableName
   * @param {Record<string, any>} [draftRecord={}]
   * @returns {string|null}
   */
  generateNextPrimaryKey(tableName, draftRecord = {}) {
    const prefixSpec = {
      world_environments: { col: 'environment_key', prefix: 'ENV_', pad: 2 },
      factions: { col: 'faction_id', prefix: 'FACTION_', pad: 2 },
      story_arcs: { col: 'arc_id', prefix: 'ARC_', pad: 2 },
      creatures: { col: 'creature_id', prefix: 'CRT_', pad: 3 },
      items: { col: 'item_id', prefix: 'ITM_', pad: 3 },
      character_backgrounds: { col: 'background_id', prefix: 'BG_', pad: 2 },
      talents: { col: 'talent_id', prefix: 'TLT_', pad: 3 },
      shrine_boons: { col: 'boon_id', prefix: 'BOON_', pad: 2 },
      survival_conditions: { col: 'condition_id', prefix: 'COND_', pad: 2 },
      encounters: { col: 'encounter_id', prefix: 'ENC_', pad: 3 },
      faction_rivalries: { col: 'rivalry_id', prefix: 'RIV_', pad: 2 },
      player_profiles: { col: 'profile_id', prefix: 'PROF_', pad: 2 },
      character_runs: { col: 'run_id', prefix: 'RUN_', pad: 2 },
    };

    if (tableName === 'world_environment_layers') {
      const envKey = String(draftRecord.environment_key || 'ENV_01').trim().toUpperCase();
      const existing = new Set(
        this._db
          .query(`SELECT layer_id FROM world_environment_layers WHERE environment_key = ?;`, [envKey])
          .map((r) => r.layer_id)
      );
      for (let i = 1; i < 9999; i++) {
        const cand = `${envKey}_L${String(i).padStart(2, '0')}`;
        if (!existing.has(cand)) return cand;
      }
      return `${envKey}_L99`;
    }

    if (tableName === 'world_environment_actors') {
      const envKey = String(draftRecord.environment_key || 'ENV_01').trim().toUpperCase();
      const existing = new Set(
        this._db
          .query(`SELECT actor_id FROM world_environment_actors WHERE environment_key = ?;`, [envKey])
          .map((r) => r.actor_id)
      );
      for (let i = 1; i < 9999; i++) {
        const cand = `${envKey}_A${String(i).padStart(2, '0')}`;
        if (!existing.has(cand)) return cand;
      }
      return `${envKey}_A99`;
    }

    if (tableName === 'encounter_states') {
      const encId = String(draftRecord.encounter_id || 'ENC_001').trim().toUpperCase();
      const existing = new Set(
        this._db
          .query(`SELECT state_id FROM encounter_states WHERE encounter_id = ?;`, [encId])
          .map((r) => r.state_id)
      );
      for (let i = 1; i < 999; i++) {
        const cand = `${encId}_S${String(i).padStart(2, '0')}_NODE`;
        if (!existing.has(cand)) return cand;
      }
      return `${encId}_S99_NODE`;
    }

    if (tableName === 'encounter_transitions') {
      const srcId = String(draftRecord.source_state_id || 'ENC_001_S01_ENTRY').trim().toUpperCase();
      const existing = new Set(
        this._db
          .query(`SELECT transition_id FROM encounter_transitions WHERE source_state_id = ?;`, [srcId])
          .map((r) => r.transition_id)
      );
      for (let i = 1; i < 999; i++) {
        const cand = `${srcId}_T${String(i).padStart(2, '0')}`;
        if (!existing.has(cand)) return cand;
      }
      return `${srcId}_T99`;
    }

    if (tableName === 'run_inventory') {
      const existing = new Set(
        this._db.query(`SELECT instance_id FROM run_inventory;`).map((r) => r.instance_id)
      );
      for (let i = 1; i < 99999999; i++) {
        const cand = String(i).padStart(8, '0');
        if (!existing.has(cand)) return cand;
      }
      return '00000001';
    }

    const spec = prefixSpec[tableName];
    if (!spec) return null;

    const existingRows = this._db.query(`SELECT ${spec.col} FROM ${tableName};`).map((r) => String(r[spec.col] || ''));
    const existing = new Set(existingRows);
    const usedNums = new Set();
    for (const id of existingRows) {
      if (id.startsWith(spec.prefix)) {
        const num = Number(id.slice(spec.prefix.length));
        if (Number.isInteger(num) && num > 0) usedNums.add(num);
      }
    }
    for (let i = 1; i < 99999; i++) {
      const cand = `${spec.prefix}${String(i).padStart(spec.pad, '0')}`;
      if (!existing.has(cand) && !usedNums.has(i)) return cand;
    }
    return `${spec.prefix}${String(99).padStart(spec.pad, '0')}`;
  }

  /**
   * Create a new record in a table. Automatically assigns opaque PK if omitted.
   * @param {string} tableName
   * @param {Record<string, any>} record
   */
  create(tableName, record) {
    const schema = this.getTableSchema(tableName);
    const prepared = { ...(record || {}) };
    if (schema.primaryKeys.length === 1) {
      const pkCol = schema.primaryKeys[0];
      const rawPk = prepared[pkCol];
      if (rawPk === null || rawPk === undefined || String(rawPk).trim() === '') {
        const autoId = this.generateNextPrimaryKey(tableName, prepared);
        if (autoId) {
          prepared[pkCol] = autoId;
        }
      }
    }
    const normalized = this.validateAndNormalize(tableName, prepared);

    const colNames = schema.columns.map((c) => c.name);
    const placeholders = colNames.map(() => '?').join(', ');
    const values = colNames.map((c) => normalized[c]);

    this._db.run(
      `INSERT INTO ${tableName} (${colNames.join(', ')}) VALUES (${placeholders});`,
      values
    );

    const pk = this._extractPk(schema, normalized);
    this._emit('crud:created', { table: tableName, pk, record: normalized });
    return normalized;
  }

  /**
   * Update an existing record in a table by primary key.
   * @param {string} tableName
   * @param {string|number|Record<string, any>} pkInput
   * @param {Record<string, any>} patch
   */
  update(tableName, pkInput, patch) {
    const schema = this.getTableSchema(tableName);
    const existing = this.readOne(tableName, pkInput);
    if (!existing) {
      throw new Error(`Record not found in "${tableName}" for key ${JSON.stringify(pkInput)}.`);
    }

    const merged = { ...existing, ...patch };
    const normalized = this.validateAndNormalize(tableName, merged);

    const nonPkCols = schema.columns
      .map((c) => c.name)
      .filter((name) => !schema.primaryKeys.includes(name));

    if (nonPkCols.length === 0) {
      return normalized;
    }

    const setClause = nonPkCols.map((c) => `${c} = ?`).join(', ');
    const setParams = nonPkCols.map((c) => normalized[c]);
    const { whereClause, params: pkParams } = this._buildPkWhere(tableName, pkInput);

    this._db.run(
      `UPDATE ${tableName} SET ${setClause} WHERE ${whereClause};`,
      [...setParams, ...pkParams]
    );

    const pk = this._extractPk(schema, normalized);
    this._emit('crud:updated', { table: tableName, pk, record: normalized });
    return normalized;
  }

  /**
   * Delete a single record by primary key.
   * @param {string} tableName
   * @param {string|number|Record<string, any>} pkInput
   */
  delete(tableName, pkInput) {
    const existing = this.readOne(tableName, pkInput);
    if (!existing) {
      return false;
    }
    const { whereClause, params } = this._buildPkWhere(tableName, pkInput);
    this._db.run(`DELETE FROM ${tableName} WHERE ${whereClause};`, params);
    this._emit('crud:deleted', { table: tableName, pk: pkInput });
    return true;
  }

  /**
   * Clear all rows from a single table (respecting SQLite FK constraints).
   * @param {string} tableName
   */
  clearTable(tableName) {
    this.getTableSchema(tableName);
    const before = this._db.queryOne(`SELECT COUNT(*) AS cnt FROM ${tableName};`);
    this._db.run(`DELETE FROM ${tableName};`);
    const deletedCount = before ? Number(before.cnt) : 0;
    this._emit('crud:cleared', { table: tableName, deletedCount });
    return deletedCount;
  }

  /**
   * Clear all runtime tables in strict child-to-parent order.
   */
  clearAllRuntimeTables() {
    const deleted = {};
    this._db.transaction(() => {
      for (const table of [...RUNTIME_TABLES].reverse()) {
        const before = this._db.queryOne(`SELECT COUNT(*) AS cnt FROM ${table};`);
        this._db.run(`DELETE FROM ${table};`);
        deleted[table] = before ? Number(before.cnt) : 0;
      }
    });
    this._emit('crud:cleared', { scope: 'runtime', deleted });
    return deleted;
  }

  /**
   * Clear all tables (runtime + static) in strict child-to-parent order.
   */
  clearAllTables() {
    const deleted = {};
    this._db.transaction(() => {
      for (const table of [...ALL_DB_TABLES].reverse()) {
        const before = this._db.queryOne(`SELECT COUNT(*) AS cnt FROM ${table};`);
        this._db.run(`DELETE FROM ${table};`);
        deleted[table] = before ? Number(before.cnt) : 0;
      }
    });
    this._emit('crud:cleared', { scope: 'all', deleted });
    return deleted;
  }

  /**
   * Seed sample static catalog records in parent-to-child order inside a single transaction.
   * Deferred FKs (next_time_key, root_state_id, on_timeout_state_id, transition targets)
   * are verified atomically by SQLite on COMMIT.
   * Skips rows whose primary key already exists.
   * @param {Record<string, Array<Object>>} [seedData=SAMPLE_SEED_DATA]
   */
  seedSampleCatalog(seedData = SAMPLE_SEED_DATA) {
    const inserted = {};
    this._db.transaction(() => {
      for (const table of STATIC_CATALOG_TABLES) {
        const rows = Array.isArray(seedData[table]) ? seedData[table] : [];
        let count = 0;

        // Preserve existing world_time_cycles (e.g. 12-segment cycle) to avoid sort_order collisions
        if (table === 'world_time_cycles' && this._db.queryOne('SELECT 1 AS ok FROM world_time_cycles LIMIT 1;')) {
          inserted[table] = 0;
          continue;
        }

        const schema = this.getTableSchema(table);
        for (const rawRow of rows) {
          let rowToSeed = rawRow;
          if (table === 'world_environments' && rawRow.weather_key) {
            const weatherExists = this._db.queryOne(
              'SELECT 1 AS ok FROM world_weathers WHERE weather_key = ? LIMIT 1;',
              [rawRow.weather_key]
            );
            if (!weatherExists) {
              const firstWeather = this._db.queryOne('SELECT weather_key FROM world_weathers ORDER BY base_weight DESC LIMIT 1;');
              rowToSeed = { ...rawRow, weather_key: firstWeather ? firstWeather.weather_key : null };
            }
          }

          const normalized = this.validateAndNormalize(table, rowToSeed, { deferForeignKeys: true });
          const pkObj = this._extractPk(schema, normalized);
          if (this.readOne(table, pkObj)) {
            continue;
          }
          const colNames = schema.columns.map((c) => c.name);
          const placeholders = colNames.map(() => '?').join(', ');
          const values = colNames.map((c) => normalized[c]);
          this._db.run(
            `INSERT INTO ${table} (${colNames.join(', ')}) VALUES (${placeholders});`,
            values
          );
          count += 1;
        }
        inserted[table] = count;
      }
    });

    this._emit('crud:seeded', { inserted });
    return inserted;
  }

  /**
   * Return row counts across all 26 tables.
   */
  getAllTableCounts() {
    const counts = {};
    for (const table of ALL_DB_TABLES) {
      const row = this._db.queryOne(`SELECT COUNT(*) AS cnt FROM ${table};`);
      counts[table] = row ? Number(row.cnt) : 0;
    }
    return counts;
  }

  _buildPkWhere(tableName, pkInput) {
    const schema = this.getTableSchema(tableName);
    const pks = schema.primaryKeys;
    const params = [];

    if (pks.length === 1 && (typeof pkInput !== 'object' || pkInput === null)) {
      const col = schema.columns.find((c) => c.name === pks[0]);
      const val = col && (col.idDomain || col.isId)
        ? IdValidator.normalize(pkInput, { domain: col.idDomain || null })
        : pkInput;
      params.push(val);
      return { whereClause: `${pks[0]} = ?`, params };
    }

    if (typeof pkInput !== 'object' || pkInput === null) {
      throw new Error(`Composite primary key for "${tableName}" requires an object with keys: ${pks.join(', ')}.`);
    }

    const clauses = [];
    for (const pkName of pks) {
      if (pkInput[pkName] === undefined || pkInput[pkName] === null) {
        throw new Error(`Missing primary key field "${pkName}" for "${tableName}".`);
      }
      const col = schema.columns.find((c) => c.name === pkName);
      const val = col && (col.idDomain || col.isId)
        ? IdValidator.normalize(pkInput[pkName], { domain: col.idDomain || null })
        : pkInput[pkName];
      clauses.push(`${pkName} = ?`);
      params.push(val);
    }

    return { whereClause: clauses.join(' AND '), params };
  }

  _extractPk(schema, normalizedRow) {
    const pk = {};
    for (const key of schema.primaryKeys) {
      pk[key] = normalizedRow[key];
    }
    return pk;
  }

  _emit(eventName, payload) {
    if (this._eventBus) {
      this._eventBus.emit(eventName, payload);
    }
  }
}

export default ContentCrudService;
