/**
 * SQLite Database Connection & Storage Adapter Layer (sql.js)
 * Layer: data/ (depends only on core/; zero DOM references)
 *
 * Initializes an in-memory or persisted sql.js SQLite instance,
 * enables PRAGMA foreign_keys = ON, and builds all 17 static catalog
 * and 9 runtime STRICT tables, secondary indexes, and integrity triggers
 * from core/SchemaValidator.js.
 */

import { ALL_DB_TABLES, EXCLUDED_DB_TABLES } from '../core/Constants.js';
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
export const DEFAULT_STORAGE_KEY = 'mytholohiya_v2_sqlite_db';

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

    const initialBytes = existingData || (await this._storageAdapter.load(this._storageKey));
    this._db = initialBytes ? new this._SQL.Database(initialBytes) : new this._SQL.Database();

    // Enforce foreign key constraints before creating or mutating any tables
    this._db.run('PRAGMA foreign_keys = ON;');
    if (this.getForeignKeysPragma() !== 1) {
      throw new Error('Failed to enable SQLite foreign key enforcement (PRAGMA foreign_keys != 1).');
    }

    this.createSchema();
    this._initialized = true;
    return this;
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
