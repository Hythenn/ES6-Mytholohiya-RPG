/**
 * Balance Patch Service
 * Layer: devtools/ (depends on core/ and data/; zero DOM calls)
 *
 * Applies live attribute tweaks through ContentCrudService, tracks a structured
 * diff history of all balance changes (nerfs/buffs), supports reverting changes,
 * and exports/imports portable .json balance patch files.
 */

import {
  TUNABLE_ATTRIBUTES_REGISTRY,
  TUNABLE_TABLES,
} from '../data/TunableAttributesRegistry.js';

export const PATCH_FORMAT_VERSION = 'mytholohiya_balance_patch_v1';

export class BalancePatchService {
  /**
   * @param {Object} deps
   * @param {import('./ContentCrudService.js').ContentCrudService} deps.crudService
   * @param {import('../core/EventBus.js').EventBus} [deps.eventBus]
   */
  constructor({ crudService, eventBus = null }) {
    if (!crudService) {
      throw new Error('BalancePatchService requires ContentCrudService.');
    }
    this._crud = crudService;
    this._eventBus = eventBus;
    /** @type {Array<{ id: number, timestamp: string, table: string, pk: Record<string, any>, column: string, oldValue: any, newValue: any, note: string }>} */
    this._changes = [];
    this._seq = 0;
  }

  /**
   * List all tunable table keys and descriptors.
   */
  getRegistry() {
    return TUNABLE_ATTRIBUTES_REGISTRY;
  }

  /**
   * Read rows for a tunable table.
   * @param {string} tableName
   */
  getTableRows(tableName) {
    if (!TUNABLE_TABLES.includes(tableName)) {
      throw new Error(`Table "${tableName}" is not registered in TunableAttributesRegistry.`);
    }
    return this._crud.readAll(tableName);
  }

  /**
   * Return the current tracked patch diff history.
   */
  getChangeHistory() {
    return [...this._changes];
  }

  /**
   * Apply a single tunable attribute change to SQLite and record its diff.
   * @param {string} tableName
   * @param {Record<string, any>} pkObj
   * @param {string} columnName
   * @param {any} newValue
   * @param {string} [note='']
   */
  applyFieldChange(tableName, pkObj, columnName, newValue, note = '') {
    const cfg = TUNABLE_ATTRIBUTES_REGISTRY[tableName];
    if (!cfg) {
      throw new Error(`Table "${tableName}" is not in TunableAttributesRegistry.`);
    }
    const attrMeta = cfg.attributes.find((a) => a.column === columnName);
    if (!attrMeta) {
      throw new Error(`Column "${columnName}" is not a registered tunable attribute of "${tableName}".`);
    }

    const existing = this._crud.readOne(tableName, pkObj);
    if (!existing) {
      throw new Error(`Record ${JSON.stringify(pkObj)} not found in "${tableName}".`);
    }

    const oldValue = existing[columnName];
    const updated = this._crud.update(tableName, pkObj, { [columnName]: newValue });
    const normalizedNew = updated[columnName];

    // Skip recording a no-op diff
    if (String(oldValue ?? '') === String(normalizedNew ?? '')) {
      return null;
    }

    this._seq += 1;
    const diffEntry = {
      id: this._seq,
      timestamp: new Date().toISOString(),
      table: tableName,
      pk: { ...pkObj },
      column: columnName,
      oldValue,
      newValue: normalizedNew,
      note: String(note || '').trim(),
    };
    this._changes.push(diffEntry);

    if (this._eventBus) {
      this._eventBus.emit('balance:patched', diffEntry);
    }

    return diffEntry;
  }

  /**
   * Apply multiple field edits to a single record at once.
   * @param {string} tableName
   * @param {Record<string, any>} pkObj
   * @param {Record<string, any>} fieldPatch
   * @param {string} [note='']
   */
  applyRowChanges(tableName, pkObj, fieldPatch, note = '') {
    const applied = [];
    for (const [col, val] of Object.entries(fieldPatch)) {
      const entry = this.applyFieldChange(tableName, pkObj, col, val, note);
      if (entry) {
        applied.push(entry);
      }
    }
    return applied;
  }

  /**
   * Revert the most recent tracked balance change.
   * @returns {Object|null} The reverted diff entry
   */
  revertLastChange() {
    if (this._changes.length === 0) {
      return null;
    }
    const last = this._changes.pop();
    this._crud.update(last.table, last.pk, { [last.column]: last.oldValue });
    if (this._eventBus) {
      this._eventBus.emit('balance:reverted', last);
    }
    return last;
  }

  /**
   * Revert all tracked balance changes in reverse order.
   * @returns {number} Count of reverted changes
   */
  revertAllChanges() {
    let count = 0;
    while (this._changes.length > 0) {
      this.revertLastChange();
      count += 1;
    }
    return count;
  }

  /**
   * Clear tracked patch history without reverting database values.
   */
  clearHistory() {
    this._changes = [];
  }

  /**
   * Export all tracked diffs as a portable JSON balance patch object.
   * @param {{ version?: string, title?: string, notes?: string }} [meta]
   */
  exportPatchJson(meta = {}) {
    return {
      format: PATCH_FORMAT_VERSION,
      version: meta.version || '0.1.0',
      title: meta.title || 'Balance Patch',
      notes: meta.notes || '',
      createdAt: new Date().toISOString(),
      changeCount: this._changes.length,
      changes: this._changes.map((c) => ({
        table: c.table,
        pk: c.pk,
        column: c.column,
        oldValue: c.oldValue,
        newValue: c.newValue,
        note: c.note,
      })),
    };
  }

  /**
   * Apply a portable JSON balance patch object (or JSON string) to SQLite.
   * @param {string|Object} patchInput
   * @returns {{ appliedCount: number, skippedCount: number, errors: string[] }}
   */
  applyPatchJson(patchInput) {
    const patch = typeof patchInput === 'string' ? JSON.parse(patchInput) : patchInput;
    if (!patch || patch.format !== PATCH_FORMAT_VERSION || !Array.isArray(patch.changes)) {
      throw new Error(`Invalid balance patch format. Expected format="${PATCH_FORMAT_VERSION}" with a "changes" array.`);
    }

    let appliedCount = 0;
    let skippedCount = 0;
    const errors = [];

    for (const change of patch.changes) {
      try {
        const res = this.applyFieldChange(
          change.table,
          change.pk,
          change.column,
          change.newValue,
          change.note || `Imported from ${patch.title || patch.version}`
        );
        if (res) appliedCount += 1;
        else skippedCount += 1;
      } catch (err) {
        errors.push(`${change.table} ${JSON.stringify(change.pk)}.${change.column}: ${err.message}`);
      }
    }

    return { appliedCount, skippedCount, errors };
  }
}

export default BalancePatchService;
