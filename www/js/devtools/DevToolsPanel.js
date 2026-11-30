/**
 * Dev Tools Panel UI
 * Layer: devtools/ (UI layer; DOM calls allowed here)
 *
 * Allows inspecting any SQLite table, creating/editing/deleting/seeding records,
 * clearing tables, and viewing/clearing/exporting both the Program .txt log
 * and the active Session Run .txt log.
 */

export class DevToolsPanel {
  /**
   * @param {Object} deps
   * @param {HTMLElement} deps.container
   * @param {import('./ContentCrudService.js').ContentCrudService} deps.crudService
   * @param {import('./TxtLogService.js').TxtLogService} deps.logService
   * @param {import('../core/EventBus.js').EventBus} [deps.eventBus]
   */
  constructor({ container, crudService, logService, eventBus = null }) {
    if (!container) {
      throw new Error('DevToolsPanel requires a mount container HTMLElement.');
    }
    this._container = container;
    this._crud = crudService;
    this._logs = logService;
    this._eventBus = eventBus;

    this._selectedTable = 'factions';
    this._editingPk = null;
    this._statusMessage = '';
    this._statusType = 'info';
    this._skipConfirmActions = new Set();
    this._unsubscribers = [];
  }

  mount() {
    this._renderShell();
    this._bindEvents();
    this._refreshAll();
  }

  /**
   * Public refresh hook for cross-tab SQLite sync.
   */
  refresh() {
    this._refreshAll();
  }

  destroy() {
    for (const unsub of this._unsubscribers) {
      unsub();
    }
    this._unsubscribers = [];
    this._container.innerHTML = '';
  }

  _bindEvents() {
    if (this._eventBus) {
      this._unsubscribers.push(
        this._eventBus.on('devtools:log_updated', () => this._renderLogs())
      );
    }
  }

  _renderShell() {
    this._container.innerHTML = `
      <div class="devtools-panel">
        <div class="devtools-toolbar">
          <label class="devtools-field-inline">
            <span>Table:</span>
            <select id="dt-table-select"></select>
          </label>
          <div class="devtools-actions">
            <button type="button" id="dt-btn-new">New Record</button>
            <button type="button" id="dt-btn-seed">Seed Sample Catalog</button>
            <details id="dt-danger-menu" class="devtools-dropdown">
              <summary class="devtools-dropdown-toggle danger">Danger Actions &#9662;</summary>
              <div class="devtools-dropdown-menu">
                <button type="button" id="dt-btn-clear-table" class="danger">Clear Selected Table</button>
                <button type="button" id="dt-btn-clear-runtime" class="danger">Clear Runtime Tables</button>
              </div>
            </details>
          </div>
        </div>

        <div id="dt-confirm-modal" class="devtools-modal-backdrop" hidden>
          <div class="devtools-modal" role="dialog" aria-modal="true" aria-labelledby="dt-confirm-title">
            <h3 id="dt-confirm-title">Confirm Action</h3>
            <p id="dt-confirm-message"></p>
            <label class="devtools-confirm-check">
              <input type="checkbox" id="dt-confirm-skip" />
              <span>Do not ask again for this action during this session</span>
            </label>
            <div class="devtools-modal-actions">
              <button type="button" id="dt-confirm-cancel">Cancel</button>
              <button type="button" id="dt-confirm-ok" class="danger">Confirm</button>
            </div>
          </div>
        </div>

        <div id="dt-status" class="devtools-status" aria-live="polite"></div>

        <div class="devtools-grid">
          <section class="devtools-card">
            <div class="devtools-card-header">
              <h2 id="dt-records-heading">Records</h2>
            </div>
            <div id="dt-records-wrap" class="devtools-table-wrap"></div>
          </section>

          <section class="devtools-card">
            <div class="devtools-card-header">
              <h2 id="dt-form-heading">Create Record</h2>
            </div>
            <form id="dt-record-form" class="devtools-form"></form>
          </section>
        </div>

        <div class="devtools-grid devtools-logs-grid">
          <section class="devtools-card">
            <div class="devtools-card-header">
              <h2 id="dt-prog-log-title">Program Log</h2>
              <div class="devtools-actions">
                <button type="button" id="dt-btn-clear-prog">Clear</button>
                <button type="button" id="dt-btn-export-prog">Export .txt</button>
              </div>
            </div>
            <pre id="dt-prog-log-view" class="devtools-log-view"></pre>
          </section>

          <section class="devtools-card">
            <div class="devtools-card-header">
              <h2 id="dt-run-log-title">Session Run Log</h2>
              <div class="devtools-actions">
                <button type="button" id="dt-btn-start-run">Start Sample Run Log</button>
                <button type="button" id="dt-btn-clear-run">Clear</button>
                <button type="button" id="dt-btn-export-run">Export .txt</button>
              </div>
            </div>
            <pre id="dt-run-log-view" class="devtools-log-view"></pre>
          </section>
        </div>
      </div>
    `;

    this._container.querySelector('#dt-table-select').addEventListener('change', (e) => {
      this._selectedTable = e.target.value;
      this._editingPk = null;
      this._setStatus(`Selected table "${this._selectedTable}".`, 'info');
      this._renderRecords();
      this._renderForm();
    });

    this._container.querySelector('#dt-btn-new').addEventListener('click', () => {
      this._editingPk = null;
      this._renderForm();
      this._setStatus(`Ready to create a new record in "${this._selectedTable}".`, 'info');
    });

    this._container.querySelector('#dt-btn-seed').addEventListener('click', () => {
      try {
        const res = this._crud.seedSampleCatalog();
        const total = Object.values(res).reduce((a, b) => a + b, 0);
        this._setStatus(`Seeded ${total} sample catalog record(s).`, 'success');
        this._refreshAll();
      } catch (err) {
        this._setStatus(err.message, 'error');
      }
    });

    const dangerMenu = this._container.querySelector('#dt-danger-menu');

    this._container.querySelector('#dt-btn-clear-table').addEventListener('click', () => {
      if (dangerMenu) dangerMenu.open = false;
      const targetTable = this._selectedTable;
      this._confirmDangerousAction({
        actionKey: 'clear_table',
        title: `Clear Table "${targetTable}"`,
        message: `Are you sure you want to delete all rows from "${targetTable}"? This cannot be undone.`,
        onConfirm: () => {
          try {
            const count = this._crud.clearTable(targetTable);
            this._editingPk = null;
            this._setStatus(`Cleared ${count} row(s) from "${targetTable}".`, 'info');
            this._refreshAll();
          } catch (err) {
            this._setStatus(`Cannot clear "${targetTable}": ${err.message}`, 'error');
          }
        },
      });
    });

    this._container.querySelector('#dt-btn-clear-runtime').addEventListener('click', () => {
      if (dangerMenu) dangerMenu.open = false;
      this._confirmDangerousAction({
        actionKey: 'clear_runtime',
        title: 'Clear All Runtime Tables',
        message: 'Are you sure you want to clear all runtime tables (character runs, reputations, inventory, conditions, tags, history, profiles, and codex)? This cannot be undone.',
        onConfirm: () => {
          try {
            this._crud.clearAllRuntimeTables();
            this._editingPk = null;
            this._setStatus('Cleared all runtime tables in child-to-parent order.', 'info');
            this._refreshAll();
          } catch (err) {
            this._setStatus(err.message, 'error');
          }
        },
      });
    });

    this._container.querySelector('#dt-btn-clear-prog').addEventListener('click', () => {
      this._logs.clearProgramLog();
      this._renderLogs();
    });

    this._container.querySelector('#dt-btn-export-prog').addEventListener('click', () => {
      this._downloadTxt(this._logs.exportProgramLog());
    });

    this._container.querySelector('#dt-btn-start-run').addEventListener('click', () => {
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const shortId = Math.random().toString(36).slice(2, 6).toUpperCase();
      const runId = `RUN_${stamp}_${shortId}`;
      this._logs.startSessionRunLog(runId, { difficulty: 'NORMAL' });
      this._logs.logSessionRun('STEP', 'Entered ENC_001_S01_ENTRY');
      this._logs.logSessionRun('CLOCK_WEATHER', 'Clock=DAWN, Weather=CLEAR_SKY');
      this._setStatus(`Started session run log for ${runId}.`, 'success');
      this._renderLogs();
    });

    this._container.querySelector('#dt-btn-clear-run').addEventListener('click', () => {
      this._logs.clearSessionRunLog();
      this._renderLogs();
    });

    this._container.querySelector('#dt-btn-export-run').addEventListener('click', () => {
      this._downloadTxt(this._logs.exportSessionRunLog());
    });
  }

  _refreshAll() {
    this._renderTableOptions();
    this._renderRecords();
    this._renderForm();
    this._renderLogs();
  }

  _renderTableOptions() {
    const select = this._container.querySelector('#dt-table-select');
    const lists = this._crud.listManagedTables();
    const counts = this._crud.getAllTableCounts();

    const makeOptions = (tables) =>
      tables
        .map(
          (t) =>
            `<option value="${t}" ${t === this._selectedTable ? 'selected' : ''}>${t} (${counts[t] ?? 0})</option>`
        )
        .join('');

    select.innerHTML = `
      <optgroup label="Static Catalog / Lookup Tables (${lists.static.length})">
        ${makeOptions(lists.static)}
      </optgroup>
      <optgroup label="Runtime Tables (${lists.runtime.length})">
        ${makeOptions(lists.runtime)}
      </optgroup>
    `;
  }

  _renderRecords() {
    const heading = this._container.querySelector('#dt-records-heading');
    const wrap = this._container.querySelector('#dt-records-wrap');
    const schema = this._crud.getTableSchema(this._selectedTable);
    const rows = this._crud.readAll(this._selectedTable);

    heading.textContent = `${this._selectedTable} (${rows.length} row${rows.length === 1 ? '' : 's'})`;

    if (rows.length === 0) {
      wrap.innerHTML = '<p class="devtools-empty">No records in this table.</p>';
      return;
    }

    const previewCols = schema.columns.slice(0, 6).map((c) => c.name);
    const headerCells = previewCols.map((c) => `<th>${c}</th>`).join('');

    const bodyRows = rows
      .map((row, idx) => {
        const cells = previewCols
          .map((c) => `<td>${this._escapeHtml(row[c] ?? '')}</td>`)
          .join('');
        return `
          <tr>
            ${cells}
            <td class="devtools-row-actions">
              <button type="button" data-action="edit" data-idx="${idx}">Edit</button>
              <button type="button" data-action="delete" data-idx="${idx}" class="danger">Del</button>
            </td>
          </tr>
        `;
      })
      .join('');

    wrap.innerHTML = `
      <table class="devtools-table">
        <thead><tr>${headerCells}<th>Actions</th></tr></thead>
        <tbody>${bodyRows}</tbody>
      </table>
    `;

    wrap.querySelectorAll('button[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-idx'));
        const row = rows[idx];
        const pk = {};
        for (const k of schema.primaryKeys) {
          pk[k] = row[k];
        }

        if (btn.getAttribute('data-action') === 'edit') {
          this._editingPk = pk;
          this._renderForm(row);
          this._setStatus(`Editing record ${JSON.stringify(pk)}.`, 'info');
        } else {
          const targetTable = this._selectedTable;
          this._confirmDangerousAction({
            actionKey: 'delete_row',
            title: `Delete Record from "${targetTable}"`,
            message: `Delete record ${JSON.stringify(pk)} from "${targetTable}"?`,
            onConfirm: () => {
              try {
                this._crud.delete(targetTable, pk);
                this._editingPk = null;
                this._setStatus(`Deleted record ${JSON.stringify(pk)}.`, 'info');
                this._refreshAll();
              } catch (err) {
                this._setStatus(`Delete failed: ${err.message}`, 'error');
              }
            },
          });
        }
      });
    });
  }

  _renderForm(existingRow = null) {
    const heading = this._container.querySelector('#dt-form-heading');
    const form = this._container.querySelector('#dt-record-form');
    const schema = this._crud.getTableSchema(this._selectedTable);

    const isEditing = Boolean(this._editingPk && existingRow);
    heading.textContent = isEditing
      ? `Edit Record in ${this._selectedTable}`
      : `Create Record in ${this._selectedTable}`;

    const fieldsHtml = schema.columns
      .map((col) => {
        const rawVal = existingRow
          ? existingRow[col.name]
          : col.defaultValue !== undefined
            ? col.defaultValue
            : '';
        const val = rawVal === null || rawVal === undefined ? '' : String(rawVal);
        const isPk = schema.primaryKeys.includes(col.name);
        const readonlyAttr = isEditing && isPk ? 'readonly' : '';
        const reqBadge = col.required ? '<span class="req">*</span>' : '';

        return `
          <label class="devtools-form-row">
            <span>${col.name}${reqBadge} <small>(${col.type})</small></span>
            <input
              type="text"
              name="${col.name}"
              value="${this._escapeHtml(val)}"
              ${readonlyAttr}
            />
          </label>
        `;
      })
      .join('');

    form.innerHTML = `
      ${fieldsHtml}
      <div class="devtools-form-footer">
        <button type="submit">${isEditing ? 'Update Record' : 'Create Record'}</button>
      </div>
    `;

    form.onsubmit = (e) => {
      e.preventDefault();
      const formData = new FormData(form);
      const payload = {};
      for (const col of schema.columns) {
        payload[col.name] = formData.get(col.name);
      }

      try {
        if (isEditing) {
          this._crud.update(this._selectedTable, this._editingPk, payload);
          this._setStatus(`Updated record in "${this._selectedTable}".`, 'success');
        } else {
          this._crud.create(this._selectedTable, payload);
          this._setStatus(`Created record in "${this._selectedTable}".`, 'success');
        }
        this._editingPk = null;
        this._refreshAll();
      } catch (err) {
        this._setStatus(err.message, 'error');
      }
    };
  }

  _renderLogs() {
    const progTitle = this._container.querySelector('#dt-prog-log-title');
    const progView = this._container.querySelector('#dt-prog-log-view');
    const runTitle = this._container.querySelector('#dt-run-log-title');
    const runView = this._container.querySelector('#dt-run-log-view');

    if (!progView || !runView) {
      return;
    }

    progTitle.textContent = `Program Log (${this._logs.getProgramLogFilename()})`;
    progView.textContent = this._logs.getProgramLogText() || '(empty)';

    const runFile = this._logs.getSessionRunLogFilename();
    runTitle.textContent = runFile ? `Session Run Log (${runFile})` : 'Session Run Log (no active run)';
    runView.textContent = this._logs.getSessionRunLogText() || '(no active session run log)';
  }

  _confirmDangerousAction({ actionKey, title, message, onConfirm }) {
    if (this._skipConfirmActions.has(actionKey)) {
      onConfirm();
      return;
    }

    const modal = this._container.querySelector('#dt-confirm-modal');
    const titleEl = this._container.querySelector('#dt-confirm-title');
    const msgEl = this._container.querySelector('#dt-confirm-message');
    const skipEl = this._container.querySelector('#dt-confirm-skip');
    const cancelBtn = this._container.querySelector('#dt-confirm-cancel');
    const okBtn = this._container.querySelector('#dt-confirm-ok');

    titleEl.textContent = title;
    msgEl.textContent = message;
    skipEl.checked = false;
    modal.hidden = false;

    const close = () => {
      modal.hidden = true;
      cancelBtn.onclick = null;
      okBtn.onclick = null;
      modal.onclick = null;
    };

    cancelBtn.onclick = close;
    modal.onclick = (e) => {
      if (e.target === modal) close();
    };
    okBtn.onclick = () => {
      if (skipEl.checked) {
        this._skipConfirmActions.add(actionKey);
      }
      close();
      onConfirm();
    };
  }

  _setStatus(message, type = 'info') {
    this._statusMessage = message;
    this._statusType = type;
    const el = this._container.querySelector('#dt-status');
    if (el) {
      el.textContent = message;
      el.className = `devtools-status devtools-status-${type}`;
    }
  }

  _downloadTxt({ filename, content, mimeType }) {
    const blob = new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  _escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}

export default DevToolsPanel;
