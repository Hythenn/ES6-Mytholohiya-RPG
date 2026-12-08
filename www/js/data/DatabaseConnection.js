/**
 * SQLite Database Connection & Storage Adapter Layer (sql.js)
 * Layer: data/ (depends only on core/; zero DOM references)
 *
 * Initializes an in-memory or persisted sql.js SQLite instance,
 * enables PRAGMA foreign_keys = ON, and builds all 17 static catalog
 * and 9 runtime STRICT tables, secondary indexes, and integrity triggers
 * from core/SchemaValidator.js.
 */

import { ALL_DB_TABLES, EXCLUDED_DB_TABLES, STATIC_CATALOG_TABLES } from '../core/Constants.js';
import {
  SCHEMA_DDL,
  SCHEMA_TABLE_DDL,
  SCHEMA_INDEX_DDL,
  SCHEMA_TRIGGER_DDL,
  TABLE_SCHEMAS,
} from '../core/SchemaValidator.js';

export {
  SCHEMA_DDL,
  SCHEMA_TABLE_DDL,
  SCHEMA_INDEX_DDL,
  SCHEMA_TRIGGER_DDL,
};

export const DEFAULT_WASM_DIR = './vendor/sql.js/';
export const DEFAULT_SEED_DB_URL = './db/mytholohiya.sqlite';
export const DEFAULT_STORAGE_KEY = 'mytholohiya_sqlite_db';

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Pure ES6 Uint8Array -> Base64 encoder (no DOM window.btoa required).
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function uint8ArrayToBase64(bytes) {
  let output = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;

    output += BASE64_CHARS[(triplet >> 18) & 63];
    output += BASE64_CHARS[(triplet >> 12) & 63];
    output += i + 1 < len ? BASE64_CHARS[(triplet >> 6) & 63] : '=';
    output += i + 2 < len ? BASE64_CHARS[triplet & 63] : '=';
  }
  return output;
}

/**
 * Pure ES6 Base64 -> Uint8Array decoder (no DOM window.atob required).
 * @param {string} base64
 * @returns {Uint8Array}
 */
export function base64ToUint8Array(base64) {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const byteLen = (clean.length * 3) / 4 - padding;
  const bytes = new Uint8Array(byteLen);

  let byteIdx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_CHARS.indexOf(clean[i]);
    const c1 = BASE64_CHARS.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? 0 : BASE64_CHARS.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? 0 : BASE64_CHARS.indexOf(clean[i + 3]);
    const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;

    if (byteIdx < byteLen) bytes[byteIdx++] = (triplet >> 16) & 255;
    if (byteIdx < byteLen) bytes[byteIdx++] = (triplet >> 8) & 255;
    if (byteIdx < byteLen) bytes[byteIdx++] = triplet & 255;
  }
  return bytes;
}

/**
 * In-memory StorageAdapter fallback (works in Node, browser, worker, and Capacitor).
 */
export class MemoryStorageAdapter {
  constructor() {
    this._store = new Map();
  }

  async load(key) {
    const data = this._store.get(key);
    return data ? new Uint8Array(data) : null;
  }

  async save(key, bytes) {
    this._store.set(key, new Uint8Array(bytes));
  }

  async clear(key) {
    this._store.delete(key);
  }
}

/**
 * Key-value StorageAdapter compatible with injected browser localStorage or
 * Capacitor Preferences/Filesystem wrappers without touching DOM globals here.
 */
export class KeyValueStorageAdapter {
  /**
   * @param {Object} provider - Object implementing getItem/setItem/removeItem or Capacitor get/set/remove
   */
  constructor(provider) {
    if (!provider) {
      throw new Error('KeyValueStorageAdapter requires a storage provider.');
    }
    this._provider = provider;
  }

  async load(key) {
    let encoded = null;
    if (typeof this._provider.getItem === 'function') {
      encoded = await this._provider.getItem(key);
    } else if (typeof this._provider.get === 'function') {
      const res = await this._provider.get({ key });
      encoded = res ? res.value : null;
    }
    return encoded ? base64ToUint8Array(encoded) : null;
  }

  async save(key, bytes) {
    const encoded = uint8ArrayToBase64(bytes);
    if (typeof this._provider.setItem === 'function') {
      await this._provider.setItem(key, encoded);
    } else if (typeof this._provider.set === 'function') {
      await this._provider.set({ key, value: encoded });
    }
  }

  async clear(key) {
    if (typeof this._provider.removeItem === 'function') {
      await this._provider.removeItem(key);
    } else if (typeof this._provider.remove === 'function') {
      await this._provider.remove({ key });
    }
  }
}

/**
 * Resolve the sql.js initializer across Node.js, bundlers, and browser/worker globalThis.
 * Never touches DOM globals (window or document).
 * @param {Function|undefined} injectedInit
 * @returns {Promise<Function>}
 */
async function resolveInitSqlJs(injectedInit) {
  if (typeof injectedInit === 'function') {
    return injectedInit;
  }
  if (typeof globalThis.initSqlJs === 'function') {
    return globalThis.initSqlJs;
  }
  const mod = await import('sql.js');
  const initializer = mod.default || mod;
  if (typeof initializer !== 'function') {
    throw new Error('Unable to resolve sql.js initSqlJs function.');
  }
  return initializer;
}

export class DatabaseConnection {
  /**
   * @param {Object} [options]
   * @param {Function} [options.initSqlJs] - Optional injected sql.js loader
   * @param {Function} [options.locateFile] - Optional custom locateFile callback for sql-wasm.wasm
   * @param {string} [options.wasmDir] - Directory URL for sql-wasm.wasm in browser/Capacitor environments
   * @param {Object} [options.storageAdapter] - Storage adapter implementing async load/save/clear
   * @param {string} [options.storageKey] - Key used when persisting via storageAdapter
   */
  constructor(options = {}) {
    this._options = options;
    this._storageAdapter = options.storageAdapter || new MemoryStorageAdapter();
    this._storageKey = options.storageKey || DEFAULT_STORAGE_KEY;
    this._seedDbUrl = options.seedDbUrl !== undefined ? options.seedDbUrl : DEFAULT_SEED_DB_URL;
    this._SQL = null;
    this._db = null;
    this._initialized = false;
  }

  /**
   * Initialize sql.js, hydrate from existingData or storageAdapter if available,
   * enforce PRAGMA foreign_keys = ON, and create all required static and runtime tables,
   * secondary indexes, and integrity triggers.
   * @param {Uint8Array|null} [existingData=null]
   * @returns {Promise<DatabaseConnection>}
   */
  async init(existingData = null) {
    if (this._initialized && this._db) {
      return this;
    }

    const initSqlJs = await resolveInitSqlJs(this._options.initSqlJs);
    const sqlConfig = {};

    if (typeof this._options.locateFile === 'function') {
      sqlConfig.locateFile = this._options.locateFile;
    } else if (typeof this._options.wasmDir === 'string') {
      const base = this._options.wasmDir.endsWith('/')
        ? this._options.wasmDir
        : `${this._options.wasmDir}/`;
      sqlConfig.locateFile = (file) => `${base}${file}`;
    } else if (typeof process === 'undefined') {
      sqlConfig.locateFile = (file) => `${DEFAULT_WASM_DIR}${file}`;
    }

    this._SQL = await initSqlJs(sqlConfig);

    const openFresh = () => {
      if (this._db) {
        this._db.close();
      }
      this._db = new this._SQL.Database();
      this._db.run('PRAGMA foreign_keys = ON;');
      if (this.getForeignKeysPragma() !== 1) {
        throw new Error('Failed to enable SQLite foreign key enforcement (PRAGMA foreign_keys != 1).');
      }
      this.createSchema();
    };

    let initialBytes = existingData;
    if (!initialBytes) {
      try {
        initialBytes = await this._storageAdapter.load(this._storageKey);
      } catch {
        initialBytes = null;
      }
    }
    if (!initialBytes) {
      initialBytes = await this._fetchSeedDbBytes();
    }

    if (initialBytes) {
      try {
        this._db = new this._SQL.Database(initialBytes);
        this._db.run('PRAGMA foreign_keys = ON;');
        if (this.getForeignKeysPragma() !== 1) {
          throw new Error('Failed to enable SQLite foreign key enforcement (PRAGMA foreign_keys != 1).');
        }
        this.createSchema();
      } catch (err) {
        // Preserve a backup of the persisted snapshot before falling back so user work is never silently lost
        console.error('[DatabaseConnection] Failed to hydrate or migrate persisted DB snapshot:', err);
        if (!existingData && initialBytes) {
          try {
            await this._storageAdapter.save(`${this._storageKey}_backup`, initialBytes);
          } catch {
            // Ignore backup write errors (e.g. quota)
          }
          await this._storageAdapter.clear(this._storageKey);
        }
        const seedBytes = await this._fetchSeedDbBytes();
        if (seedBytes) {
          try {
            this._db = new this._SQL.Database(seedBytes);
            this._db.run('PRAGMA foreign_keys = ON;');
            this.createSchema();
          } catch {
            openFresh();
          }
        } else {
          openFresh();
        }
      }
    } else {
      openFresh();
    }

    this._initialized = true;
    return this;
  }

  /**
   * Fetch the authoritative SQLite binary from disk when running in a browser/fetch context.
   * @returns {Promise<Uint8Array|null>}
   */
  async _fetchSeedDbBytes() {
    if (!this._seedDbUrl || typeof fetch !== 'function' || typeof process !== 'undefined') {
      return null;
    }
    try {
      const res = await fetch(this._seedDbUrl, { cache: 'no-cache' });
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      return buf.byteLength > 0 ? new Uint8Array(buf) : null;
    } catch {
      return null;
    }
  }

  /**
   * Merge newly seeded static world_environment_actors rows from the disk seed DB
   * into an already-persisted browser DB snapshot without overwriting other tables.
   * @param {{ replaceEnvKeys?: string[] }} [opts]
   * @returns {Promise<number>} Number of actor rows synced
   */
  async syncActorsFromSeedDb(opts = {}) {
    this._assertReady();
    const seedBytes = await this._fetchSeedDbBytes();
    if (!seedBytes || !this._SQL) return 0;

    let seedDb = null;
    let synced = 0;
    try {
      seedDb = new this._SQL.Database(seedBytes);
      const res = seedDb.exec('SELECT * FROM world_environment_actors;');
      if (!res || res.length === 0) return 0;

      const cols = res[0].columns;
      const placeholders = cols.map(() => '?').join(', ');
      const updateAssignments = cols
        .filter((c) => c !== 'actor_id')
        .map((c) => `${c} = excluded.${c}`)
        .join(', ');
      const upsertSql = `INSERT INTO world_environment_actors (${cols.join(', ')}) VALUES (${placeholders}) ON CONFLICT(actor_id) DO UPDATE SET ${updateAssignments};`;

      const existingEnvs = new Set(
        this.query('SELECT environment_key FROM world_environments;').map((r) => r.environment_key)
      );
      const replaceKeys = Array.isArray(opts.replaceEnvKeys) ? opts.replaceEnvKeys : [];

      this.transaction(() => {
        for (const ek of replaceKeys) {
          if (existingEnvs.has(ek)) {
            this.run('DELETE FROM world_environment_actors WHERE environment_key = ?;', [ek]);
          }
        }
        for (const rowVals of res[0].values) {
          const envIdx = cols.indexOf('environment_key');
          const envKey = envIdx >= 0 ? rowVals[envIdx] : null;
          if (envKey && !existingEnvs.has(envKey)) continue;
          this.run(upsertSql, rowVals);
          synced += 1;
        }
      });

      if (synced > 0) {
        await this.save();
      }
      return synced;
    } catch {
      return 0;
    } finally {
      if (seedDb) {
        seedDb.close();
      }
    }
  }

  /**
   * Merge all static catalog tables from the authoritative seed SQLite binary
   * into the active database in place (using ON CONFLICT DO UPDATE with deferred FKs),
   * keeping all runtime player save tables (player_profiles, character_runs,
   * codex_creatures, run_*) untouched.
   * @param {Uint8Array|null} [seedBytesOverride=null]
   * @returns {Promise<{ syncedTables: number, syncedRows: number }>}
   */
  async syncStaticCatalogFromSeedDb(seedBytesOverride = null) {
    this._assertReady();
    const seedBytes = seedBytesOverride || (await this._fetchSeedDbBytes());
    if (!seedBytes || !this._SQL) {
      return { syncedTables: 0, syncedRows: 0 };
    }

    let seedDb = null;
    let syncedTables = 0;
    let syncedRows = 0;
    try {
      seedDb = new this._SQL.Database(seedBytes);
      const leafChildTables = new Set([
        'world_environment_layers',
        'world_environment_actors',
        'encounter_transitions',
        'faction_rivalry_stances',
      ]);

      this._db.run('BEGIN TRANSACTION;');
      this._db.run('PRAGMA defer_foreign_keys = ON;');
      try {
        for (const tableName of STATIC_CATALOG_TABLES) {
          const schema = TABLE_SCHEMAS[tableName];
          if (!schema || schema.category !== 'static') continue;

          let res;
          try {
            res = seedDb.exec(`SELECT * FROM ${tableName};`);
          } catch {
            continue;
          }

          const pkCols = schema.primaryKeys;
          const validSchemaCols = new Set(schema.columns.map((c) => c.name));

          if (!res || res.length === 0) {
            if (leafChildTables.has(tableName)) {
              this._db.run(`DELETE FROM ${tableName};`);
            }
            continue;
          }

          const seedCols = res[0].columns;
          const colIndices = [];
          const activeCols = [];
          for (let i = 0; i < seedCols.length; i++) {
            if (validSchemaCols.has(seedCols[i])) {
              activeCols.push(seedCols[i]);
              colIndices.push(i);
            }
          }
          if (activeCols.length === 0) continue;

          const placeholders = activeCols.map(() => '?').join(', ');
          const nonPkCols = activeCols.filter((c) => !pkCols.includes(c));
          const conflictClause =
            nonPkCols.length > 0
              ? `DO UPDATE SET ${nonPkCols.map((c) => `${c} = excluded.${c}`).join(', ')}`
              : 'DO NOTHING';
          const upsertSql = `INSERT INTO ${tableName} (${activeCols.join(', ')}) VALUES (${placeholders}) ON CONFLICT (${pkCols.join(', ')}) ${conflictClause};`;

          const seedPkKeys = new Set();
          const pkIndices = pkCols.map((pk) => seedCols.indexOf(pk));

          for (const rowVals of res[0].values) {
            const params = colIndices.map((idx) => rowVals[idx]);
            this._db.run(upsertSql, params);
            syncedRows += 1;
            if (leafChildTables.has(tableName) && pkIndices.every((idx) => idx >= 0)) {
              seedPkKeys.add(JSON.stringify(pkIndices.map((idx) => rowVals[idx])));
            }
          }

          if (leafChildTables.has(tableName)) {
            const localRows = this.query(`SELECT ${pkCols.join(', ')} FROM ${tableName};`);
            const whereClause = pkCols.map((pk) => `${pk} = ?`).join(' AND ');
            for (const localRow of localRows) {
              const keyArr = pkCols.map((pk) => localRow[pk]);
              if (!seedPkKeys.has(JSON.stringify(keyArr))) {
                this._db.run(`DELETE FROM ${tableName} WHERE ${whereClause};`, keyArr);
              }
            }
          }

          syncedTables += 1;
        }
        this._db.run('COMMIT;');
      } catch (innerErr) {
        this._db.run('ROLLBACK;');
        throw innerErr;
      }

      if (syncedTables > 0) {
        await this.save();
      }
      return { syncedTables, syncedRows };
    } catch (err) {
      console.warn('[DatabaseConnection] syncStaticCatalogFromSeedDb skipped:', err);
      return { syncedTables: 0, syncedRows: 0 };
    } finally {
      if (seedDb) {
        seedDb.close();
      }
    }
  }

  /**
   * Clear any browser-persisted snapshot and reload directly from the disk .sqlite file.
   * @returns {Promise<boolean>} True if loaded from disk .sqlite file, false if opened fresh empty
   */
  async resetToSeedDb() {
    await this._storageAdapter.clear(this._storageKey);
    const seedBytes = await this._fetchSeedDbBytes();
    if (this._db) {
      this._db.close();
    }
    if (seedBytes) {
      this._db = new this._SQL.Database(seedBytes);
    } else {
      this._db = new this._SQL.Database();
    }
    this._db.run('PRAGMA foreign_keys = ON;');
    if (this.getForeignKeysPragma() !== 1) {
      throw new Error('Failed to enable SQLite foreign key enforcement after reset.');
    }
    this.createSchema();
    this._initialized = true;
    return Boolean(seedBytes);
  }

  /**
   * Create all 26 required STRICT tables, indexes, and triggers.
   */
  createSchema() {
    this._assertReady(false);
    this._db.run('BEGIN TRANSACTION;');
    try {
      for (const ddl of SCHEMA_DDL) {
        this._db.run(ddl);
      }
      // Seamless forward-compatible table upgrade for earlier browser snapshots of world_environment_layers
      const masterRow = this.queryOne(
        `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'world_environment_layers';`
      );
      if (
        masterRow &&
        masterRow.sql &&
        (!masterRow.sql.includes('parent_layer_id') ||
          !masterRow.sql.includes('FG_NEAR') ||
          !masterRow.sql.includes('flip_x') ||
          !masterRow.sql.includes('brightness') ||
          !masterRow.sql.includes('opacity'))
      ) {
        const oldCols = new Set(
          this.query(`PRAGMA table_info(world_environment_layers);`).map((c) => c.name)
        );
        const selParent = oldCols.has('parent_layer_id') ? 'parent_layer_id' : 'NULL';
        const selFrame = oldCols.has('frame_count') ? 'frame_count' : '1';
        const selFps = oldCols.has('anim_fps') ? 'anim_fps' : '6.0';
        const selGlow = oldCols.has('glow_enabled') ? 'glow_enabled' : '1';
        const selFlipX = oldCols.has('flip_x') ? 'flip_x' : '0';
        const selBrightness = oldCols.has('brightness') ? 'brightness' : '50';
        const selOpacity = oldCols.has('opacity') ? 'opacity' : '1.0';
        this._db.run(`DROP INDEX IF EXISTS idx_world_env_layers_env_sort;`);
        this._db.run(`ALTER TABLE world_environment_layers RENAME TO _old_world_env_layers;`);
        const createLayerDdl = SCHEMA_DDL.find((d) =>
          d.includes('CREATE TABLE IF NOT EXISTS world_environment_layers')
        );
        const createLayerIdx = SCHEMA_DDL.find((d) =>
          d.includes('idx_world_env_layers_env_sort')
        );
        if (createLayerDdl) this._db.run(createLayerDdl);
        this._db.run(`
          INSERT INTO world_environment_layers (
            layer_id, environment_key, parent_layer_id, display_name, depth_plane,
            z_depth, x_offset, y_offset, scale, sort_order, sprite_path,
            emissive_path, glow_enabled, frame_count, anim_fps, light_color,
            light_intensity, sway_factor, casts_reflection, flip_x, brightness, opacity, allowed_times_of_day,
            allowed_weathers, required_world_tags, forbidden_world_tags, is_enabled,
            schema_status, dev_notes
          )
          SELECT
            layer_id, environment_key, ${selParent}, display_name,
            CASE depth_plane
              WHEN 'FOREGROUND' THEN CASE
                WHEN z_depth <= 0.07 THEN 'FG_NEAR'
                WHEN z_depth <= 0.14 THEN 'FG_MID'
                ELSE 'FG_FAR'
              END
              WHEN 'MIDGROUND' THEN CASE
                WHEN z_depth <= 0.38 THEN 'STAGE'
                ELSE 'STRUCTURES'
              END
              WHEN 'MID_BACKGROUND' THEN 'NEAR_BG'
              ELSE depth_plane
            END,
            CASE
              WHEN ${selParent} IS NOT NULL THEN MAX(-1.0, MIN(1.0, z_depth))
              WHEN depth_plane = 'FOREGROUND' AND z_depth <= 0.07 THEN MAX(0.0, MIN(0.07, z_depth))
              WHEN depth_plane = 'FOREGROUND' AND z_depth <= 0.14 THEN MAX(0.08, MIN(0.14, z_depth))
              WHEN depth_plane = 'FOREGROUND' THEN MAX(0.15, MIN(0.22, z_depth))
              WHEN depth_plane = 'MIDGROUND' AND z_depth <= 0.38 THEN MAX(0.25, MIN(0.38, z_depth))
              WHEN depth_plane = 'MIDGROUND' THEN MAX(0.4, MIN(0.54, z_depth))
              WHEN depth_plane = 'MID_BACKGROUND' THEN MAX(0.58, MIN(0.72, z_depth))
              WHEN depth_plane = 'HORIZON' THEN MAX(0.9, MIN(1.0, z_depth))
              WHEN depth_plane = 'FG_NEAR' THEN MAX(0.0, MIN(0.07, z_depth))
              WHEN depth_plane = 'FG_MID' THEN MAX(0.08, MIN(0.14, z_depth))
              WHEN depth_plane = 'FG_FAR' THEN MAX(0.15, MIN(0.22, z_depth))
              WHEN depth_plane = 'STAGE' THEN MAX(0.25, MIN(0.38, z_depth))
              WHEN depth_plane = 'STRUCTURES' THEN MAX(0.4, MIN(0.54, z_depth))
              WHEN depth_plane = 'NEAR_BG' THEN MAX(0.58, MIN(0.72, z_depth))
              WHEN depth_plane = 'FAR_BG' THEN MAX(0.75, MIN(0.88, z_depth))
              ELSE MAX(0.9, MIN(1.0, z_depth))
            END,
            x_offset, y_offset, scale, sort_order,
            REPLACE(sprite_path, '_glow.png', '.png'),
            CASE
              WHEN emissive_path IS NOT NULL AND emissive_path LIKE '%_glow.png'
              THEN REPLACE(REPLACE(emissive_path, './assets/sprites/', './assets/sprites/glow_'), '_glow.png', '.png')
              ELSE emissive_path
            END,
            ${selGlow}, ${selFrame}, ${selFps}, light_color,
            light_intensity, sway_factor, casts_reflection, ${selFlipX}, ${selBrightness}, ${selOpacity}, allowed_times_of_day,
            allowed_weathers, required_world_tags, forbidden_world_tags, is_enabled,
            schema_status, dev_notes
          FROM _old_world_env_layers;
        `);
        this._db.run(`DROP TABLE _old_world_env_layers;`);
        if (createLayerIdx) this._db.run(createLayerIdx);
      }
      this._db.run('COMMIT;');
    } catch (err) {
      this._db.run('ROLLBACK;');
      throw err;
    }
  }

  /**
   * Reload the SQLite database in place from the configured storage adapter.
   * Re-enforces PRAGMA foreign_keys = ON and ensures schema/indexes/triggers exist.
   * @returns {Promise<boolean>} True if a persisted snapshot was loaded
   */
  async reloadFromStorage() {
    if (!this._SQL) {
      await this.init();
      return true;
    }
    const bytes = await this._storageAdapter.load(this._storageKey);
    if (!bytes) {
      return false;
    }
    if (this._db) {
      this._db.close();
    }
    this._db = new this._SQL.Database(bytes);
    this._db.run('PRAGMA foreign_keys = ON;');
    if (this.getForeignKeysPragma() !== 1) {
      throw new Error('Failed to re-enable SQLite foreign key enforcement after reload.');
    }
    this.createSchema();
    this._initialized = true;
    return true;
  }

  /**
   * Persist the current SQLite binary snapshot through the configured storage adapter.
   * @returns {Promise<Uint8Array>}
   */
  async save() {
    const bytes = this.exportBinary();
    await this._storageAdapter.save(this._storageKey, bytes);
    return bytes;
  }

  /**
   * Clear any persisted snapshot in the storage adapter.
   * @returns {Promise<void>}
   */
  async clearPersisted() {
    await this._storageAdapter.clear(this._storageKey);
  }

  /**
   * Return the numeric value of PRAGMA foreign_keys (1 = ON, 0 = OFF).
   * @returns {number}
   */
  getForeignKeysPragma() {
    this._assertReady(false);
    const res = this._db.exec('PRAGMA foreign_keys;');
    if (!res.length || !res[0].values.length) {
      return 0;
    }
    return Number(res[0].values[0][0]);
  }

  /**
   * @returns {boolean}
   */
  isForeignKeysEnabled() {
    return this.getForeignKeysPragma() === 1;
  }

  /**
   * Run SQLite PRAGMA foreign_key_check and return any violation rows.
   * @returns {Array<Record<string, any>>}
   */
  checkForeignKeys() {
    this._assertReady(false);
    return this.query('PRAGMA foreign_key_check;');
  }

  /**
   * Run SQLite PRAGMA integrity_check and return true when 'ok'.
   * @returns {boolean}
   */
  checkIntegrity() {
    this._assertReady(false);
    const res = this._db.exec('PRAGMA integrity_check;');
    return Boolean(res.length && res[0].values.length && res[0].values[0][0] === 'ok');
  }

  /**
   * List all user-defined tables in the SQLite database.
   * @returns {string[]}
   */
  listTables() {
    this._assertReady(false);
    const rows = this.query(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
       ORDER BY name ASC;`
    );
    return rows.map((r) => r.name);
  }

  /**
   * List all user-defined indexes in the SQLite database.
   * @returns {string[]}
   */
  listIndexes() {
    this._assertReady(false);
    const rows = this.query(
      `SELECT name FROM sqlite_master
       WHERE type = 'index' AND name NOT LIKE 'sqlite_%'
       ORDER BY name ASC;`
    );
    return rows.map((r) => r.name);
  }

  /**
   * Execute a write/DDL statement with optional bound parameters.
   * @param {string} sql
   * @param {Array<any>|Object} [params=[]]
   */
  run(sql, params = []) {
    this._assertReady();
    this._db.run(sql, params);
  }

  /**
   * Execute a SELECT query and return rows as plain objects.
   * @param {string} sql
   * @param {Array<any>|Object} [params=[]]
   * @returns {Array<Record<string, any>>}
   */
  query(sql, params = []) {
    this._assertReady(false);
    const stmt = this._db.prepare(sql);
    const rows = [];
    try {
      stmt.bind(params);
      while (stmt.step()) {
        rows.push(stmt.getAsObject());
      }
    } finally {
      stmt.free();
    }
    return rows;
  }

  /**
   * Execute a SELECT query and return the first row or null.
   * @param {string} sql
   * @param {Array<any>|Object} [params=[]]
   * @returns {Record<string, any>|null}
   */
  queryOne(sql, params = []) {
    const rows = this.query(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  /**
   * Run a synchronous callback inside a SQLite transaction.
   * Deferred foreign keys are verified upon COMMIT.
   * @param {Function} fn
   */
  transaction(fn) {
    this._assertReady();
    this._db.run('BEGIN TRANSACTION;');
    try {
      const result = fn(this);
      this._db.run('COMMIT;');
      return result;
    } catch (err) {
      this._db.run('ROLLBACK;');
      throw err;
    }
  }

  /**
   * Export the SQLite database as a Uint8Array for persistence.
   * @returns {Uint8Array}
   */
  exportBinary() {
    this._assertReady();
    return this._db.export();
  }

  /**
   * Close the underlying sql.js database instance and release WASM memory.
   */
  close() {
    if (this._db) {
      this._db.close();
      this._db = null;
    }
    this._initialized = false;
  }

  /**
   * Return the expected table contract metadata from core/.
   */
  static getSchemaContract() {
    return {
      expectedTables: ALL_DB_TABLES,
      excludedTables: EXCLUDED_DB_TABLES,
      schemas: TABLE_SCHEMAS,
    };
  }

  _assertReady(requireInitialized = true) {
    if (!this._db || (requireInitialized && !this._initialized)) {
      throw new Error('DatabaseConnection is not initialized. Call await db.init() first.');
    }
  }
}

export default DatabaseConnection;
