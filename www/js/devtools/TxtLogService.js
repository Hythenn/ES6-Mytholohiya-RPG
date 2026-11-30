/**
 * .txt Log Service (Program Log & Session Run Log)
 * Layer: devtools/ (depends only on core/; zero DOM calls)
 *
 * Maintains two distinct plain-text (.txt) log streams:
 * 1. Program Log (program_<timestamp>.txt): startup, SQLite/FK status, CRUD, validation, high-level transitions.
 * 2. Session Run Log (run_<runId>_<timestamp>.txt): run start, encounter/state steps, checks/effects, clock/weather/tags, run end/reset.
 *
 * Buffered in memory for the DevToolsPanel, exportable as .txt payloads,
 * and persisted to disk when running in a Node/file-capable environment.
 */

import { IdValidator } from '../core/IdValidator.js';

function formatFileTimestamp(date = new Date()) {
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '_',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

function formatLineTimestamp(date = new Date()) {
  return date.toISOString();
}

function serializeMeta(meta) {
  if (meta === undefined || meta === null) {
    return '';
  }
  if (typeof meta === 'string') {
    return ` | ${meta}`;
  }
  try {
    return ` | ${JSON.stringify(meta)}`;
  } catch {
    return ` | [unserializable metadata]`;
  }
}

export class TxtLogService {
  /**
   * @param {Object} [options]
   * @param {string} [options.logDir] - Optional disk directory for Node.js .txt file output
   * @param {boolean} [options.writeToDisk=true] - Write .txt files to disk automatically in Node environments
   * @param {import('../core/EventBus.js').EventBus} [options.eventBus] - Optional EventBus to emit log update notifications
   */
  constructor(options = {}) {
    this._logDir = options.logDir || null;
    this._writeToDisk = options.writeToDisk !== false;
    this._eventBus = options.eventBus || null;
    this._fs = null;
    this._path = null;
    this._fsInitAttempted = false;
    this._unsubscribers = [];

    // Program log stream (starts immediately on launch)
    this._programFilename = `program_${formatFileTimestamp()}.txt`;
    this._programLines = [];

    // Active session run log stream
    this._activeRunId = null;
    this._sessionFilename = null;
    this._sessionLines = [];

    this.logProgram('INFO', 'STARTUP', 'Program log initialized.');
  }

  /**
   * Enable Node.js disk writing if running in a Node/file-capable runtime.
   * Safe no-op in browser environments.
   * @returns {Promise<boolean>}
   */
  async initFileWriter() {
    if (this._fsInitAttempted) {
      return Boolean(this._fs);
    }
    this._fsInitAttempted = true;

    if (!this._writeToDisk || typeof process === 'undefined' || !process.versions?.node) {
      return false;
    }

    try {
      const fsMod = await import('node:fs');
      const pathMod = await import('node:path');
      this._fs = fsMod.default || fsMod;
      this._path = pathMod.default || pathMod;

      if (!this._logDir) {
        this._logDir = this._path.resolve(process.cwd(), 'www', 'logs');
      }
      this._fs.mkdirSync(this._logDir, { recursive: true });

      // Flush buffered startup lines to program_<timestamp>.txt
      this._flushProgramToDisk();
      if (this._sessionFilename) {
        this._flushSessionToDisk();
      }
      return true;
    } catch {
      this._fs = null;
      return false;
    }
  }

  /**
   * Subscribe to EventBus CRUD and session run events to automatically populate both .txt logs.
   * @param {import('../core/EventBus.js').EventBus} eventBus
   */
  attachToEventBus(eventBus) {
    if (!eventBus) {
      return;
    }
    this._eventBus = eventBus;
    this.detachFromEventBus();

    const bind = (event, fn) => {
      const unsub = eventBus.on(event, fn);
      this._unsubscribers.push(unsub);
    };

    // Program log bindings
    bind('db:connected', (p) => this.logProgram('INFO', 'SQLITE', 'SQLite connection ready.', p));
    bind('crud:created', (p) => this.logProgram('INFO', 'CRUD_CREATE', `Created row in ${p.table}`, p.pk));
    bind('crud:updated', (p) => this.logProgram('INFO', 'CRUD_UPDATE', `Updated row in ${p.table}`, p.pk));
    bind('crud:deleted', (p) => this.logProgram('INFO', 'CRUD_DELETE', `Deleted row in ${p.table}`, p.pk));
    bind('crud:cleared', (p) => this.logProgram('WARN', 'CRUD_CLEAR', `Cleared table/scope`, p));
    bind('crud:seeded', (p) => this.logProgram('INFO', 'CRUD_SEED', 'Seeded sample static catalog.', p.inserted));
    bind('crud:validation_error', (p) => this.logProgram('ERROR', 'VALIDATION', `Validation error on ${p.table}`, p.errors));
    bind('app:state_transition', (p) => this.logProgram('INFO', 'STATE', 'High-level state transition.', p));

    // Session run log bindings
    bind('run:started', (p) => this.startSessionRunLog(p.runId || p.run_id, p));
    bind('run:step', (p) => this.logSessionRun('STEP', p.message || 'Encounter/state step', p));
    bind('run:check', (p) => this.logSessionRun('CHECK', p.message || 'Skill/passive check', p));
    bind('run:effect', (p) => this.logSessionRun('EFFECT', p.message || 'Effect resolved', p));
    bind('run:clock_weather', (p) => this.logSessionRun('CLOCK_WEATHER', p.message || 'Clock/weather updated', p));
    bind('run:tag_change', (p) => this.logSessionRun('WORLD_TAG', p.message || 'World tag mutated', p));
    bind('run:ended', (p) => this.endSessionRunLog(p.reason || 'ENDED', p));
    bind('run:reset', (p) => this.endSessionRunLog(p.reason || 'RESET', p));
  }

  detachFromEventBus() {
    for (const unsub of this._unsubscribers) {
      unsub();
    }
    this._unsubscribers = [];
  }

  // ---------------------------------------------------------------------------
  // Program Log API (program_<timestamp>.txt)
  // ---------------------------------------------------------------------------
  /**
   * Append a line to the Program .txt log.
   * @param {'INFO'|'WARN'|'ERROR'} level
   * @param {string} category
   * @param {string} message
   * @param {any} [meta]
   */
  logProgram(level, category, message, meta = undefined) {
    const line = `[${formatLineTimestamp()}] [${level}] [${category}] ${message}${serializeMeta(meta)}`;
    this._programLines.push(line);
    this._appendLineToDisk(this._programFilename, line);
    this._emitLogChanged('program');
    return line;
  }

  getProgramLogFilename() {
    return this._programFilename;
  }

  getProgramLogLines() {
    return [...this._programLines];
  }

  getProgramLogText() {
    return this._programLines.join('\n') + (this._programLines.length ? '\n' : '');
  }

  clearProgramLog() {
    this._programLines = [];
    this._flushProgramToDisk();
    this._emitLogChanged('program');
  }

  exportProgramLog() {
    return {
      filename: this._programFilename,
      content: this.getProgramLogText(),
      mimeType: 'text/plain;charset=utf-8',
      diskPath: this._resolveDiskPath(this._programFilename),
    };
  }

  // ---------------------------------------------------------------------------
  // Session Run Log API (run_<runId>_<timestamp>.txt)
  // ---------------------------------------------------------------------------
  /**
   * Start a new Session Run .txt log for a character_runs record.
   * @param {string|number} runId
   * @param {any} [meta]
   */
  startSessionRunLog(runId, meta = undefined) {
    const normalizedRunId = IdValidator.normalize(runId, { domain: 'RUN' });
    this._activeRunId = normalizedRunId;
    this._sessionFilename = `run_${normalizedRunId}_${formatFileTimestamp()}.txt`;
    this._sessionLines = [];

    this.logProgram('INFO', 'SESSION_START', `Started session run log ${this._sessionFilename}`, { runId: normalizedRunId });
    return this.logSessionRun('RUN_START', `Session run ${normalizedRunId} started.`, meta);
  }

  /**
   * Append a line to the active Session Run .txt log.
   * @param {string} category
   * @param {string} message
   * @param {any} [meta]
   */
  logSessionRun(category, message, meta = undefined) {
    if (!this._sessionFilename) {
      throw new Error('No active session run log. Call startSessionRunLog(runId) first.');
    }
    const line = `[${formatLineTimestamp()}] [RUN:${this._activeRunId}] [${category}] ${message}${serializeMeta(meta)}`;
    this._sessionLines.push(line);
    this._appendLineToDisk(this._sessionFilename, line);
    this._emitLogChanged('session');
    return line;
  }

  /**
   * Record run end/reset on the active Session Run .txt log.
   * @param {string} [reason='COMPLETED']
   * @param {any} [meta]
   */
  endSessionRunLog(reason = 'COMPLETED', meta = undefined) {
    if (!this._sessionFilename) {
      return null;
    }
    const line = this.logSessionRun('RUN_END', `Session run ${this._activeRunId} ended (${reason}).`, meta);
    this.logProgram('INFO', 'SESSION_END', `Ended session run ${this._activeRunId} (${reason}).`);
    return line;
  }

  getActiveRunId() {
    return this._activeRunId;
  }

  getSessionRunLogFilename() {
    return this._sessionFilename;
  }

  getSessionRunLogLines() {
    return [...this._sessionLines];
  }

  getSessionRunLogText() {
    return this._sessionLines.join('\n') + (this._sessionLines.length ? '\n' : '');
  }

  clearSessionRunLog() {
    this._sessionLines = [];
    if (this._sessionFilename) {
      this._flushSessionToDisk();
    }
    this._emitLogChanged('session');
  }

  exportSessionRunLog() {
    return {
      filename: this._sessionFilename || 'run_inactive.txt',
      content: this.getSessionRunLogText(),
      mimeType: 'text/plain;charset=utf-8',
      diskPath: this._sessionFilename ? this._resolveDiskPath(this._sessionFilename) : null,
    };
  }

  /**
   * Return a serializable snapshot of both .txt log streams for cross-tab syncing.
   */
  getSyncSnapshot() {
    return {
      programFilename: this._programFilename,
      programLines: [...this._programLines],
      activeRunId: this._activeRunId,
      sessionFilename: this._sessionFilename,
      sessionLines: [...this._sessionLines],
    };
  }

  /**
   * Apply a synced snapshot from another tab/window into this memory buffer.
   * @param {Object} snapshot
   */
  applySyncSnapshot(snapshot) {
    if (!snapshot) return;
    if (snapshot.programFilename) {
      this._programFilename = snapshot.programFilename;
    }
    if (Array.isArray(snapshot.programLines)) {
      this._programLines = [...snapshot.programLines];
    }
    if (snapshot.activeRunId !== undefined) {
      this._activeRunId = snapshot.activeRunId;
    }
    if (snapshot.sessionFilename !== undefined) {
      this._sessionFilename = snapshot.sessionFilename;
    }
    if (Array.isArray(snapshot.sessionLines)) {
      this._sessionLines = [...snapshot.sessionLines];
    }
    this._emitLogChanged('sync');
  }

  // ---------------------------------------------------------------------------
  // Internal Disk Helpers (Node-only when available)
  // ---------------------------------------------------------------------------
  _resolveDiskPath(filename) {
    if (!this._fs || !this._path || !this._logDir || !filename) {
      return null;
    }
    return this._path.join(this._logDir, filename);
  }

  _appendLineToDisk(filename, line) {
    const filePath = this._resolveDiskPath(filename);
    if (!filePath) {
      return;
    }
    try {
      this._fs.appendFileSync(filePath, `${line}\n`, 'utf8');
    } catch {
      // Non-fatal in restricted environments; memory buffer remains authoritative.
    }
  }

  _flushProgramToDisk() {
    const filePath = this._resolveDiskPath(this._programFilename);
    if (!filePath) {
      return;
    }
    try {
      this._fs.writeFileSync(filePath, this.getProgramLogText(), 'utf8');
    } catch {
      // Non-fatal
    }
  }

  _flushSessionToDisk() {
    const filePath = this._resolveDiskPath(this._sessionFilename);
    if (!filePath) {
      return;
    }
    try {
      this._fs.writeFileSync(filePath, this.getSessionRunLogText(), 'utf8');
    } catch {
      // Non-fatal
    }
  }

  _emitLogChanged(stream) {
    if (this._eventBus) {
      this._eventBus.emit('devtools:log_updated', { stream });
    }
  }
}

export default TxtLogService;
