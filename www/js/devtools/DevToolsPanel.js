/**
 * Dev Tools Panel UI
 * Layer: devtools/ (UI layer; DOM calls allowed here)
 *
 * Allows inspecting any SQLite table, creating/editing/deleting/seeding records,
 * clearing tables, and viewing/clearing/exporting both the Program .txt log
 * and the active Session Run .txt log.
 */

import { StoryGraphView } from './StoryGraphView.js';
import { NarrativeTesterView } from './NarrativeTesterView.js';
import { BalanceTunerView } from './BalanceTunerView.js';
import { EnvironmentStudioView } from './EnvironmentStudioView.js';

export class DevToolsPanel {
  /**
   * @param {Object} deps
   * @param {HTMLElement} deps.container
   * @param {import('./ContentCrudService.js').ContentCrudService} deps.crudService
   * @param {import('./TxtLogService.js').TxtLogService} deps.logService
   * @param {import('./StoryGraphService.js').StoryGraphService} [deps.graphService]
   * @param {import('../data/NarrativeTextManager.js').NarrativeTextManager} [deps.narrativeManager]
   * @param {import('./BalancePatchService.js').BalancePatchService} [deps.balanceService]
   * @param {import('../core/EventBus.js').EventBus} [deps.eventBus]
   */
  constructor({
    container,
    crudService,
    logService,
    graphService = null,
    narrativeManager = null,
    balanceService = null,
    channel = null,
    onEnterSandbox = null,
    onExitSandbox = null,
    onResetBrowserDb = null,
    eventBus = null,
  }) {
    if (!container) {
      throw new Error('DevToolsPanel requires a mount container HTMLElement.');
    }
    this._container = container;
    this._crud = crudService;
    this._logs = logService;
    this._graphService = graphService;
    this._narrativeManager = narrativeManager;
    this._balanceService = balanceService;
    this._channel = channel;
    this._onEnterSandbox = onEnterSandbox;
    this._onExitSandbox = onExitSandbox;
    this._onResetBrowserDb = onResetBrowserDb;
    this._eventBus = eventBus;

    this._inSandbox = false;
    this._activeTab = 'tables'; // 'tables' | 'graph' | 'narrative' | 'balance' | 'env'
    this._graphView = null;
    this._narrativeView = null;
    this._balanceView = null;
    this._envStudioView = null;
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

  syncGraphicsSettings(settings) {
    this._envStudioView?.syncGraphicsSettings(settings);
  }

  destroy() {
    if (this._graphView) {
      this._graphView.destroy();
      this._graphView = null;
    }
    if (this._narrativeView) {
      this._narrativeView.destroy();
      this._narrativeView = null;
    }
    if (this._balanceView) {
      this._balanceView.destroy();
      this._balanceView = null;
    }
    if (this._envStudioView) {
      this._envStudioView.destroy();
      this._envStudioView = null;
    }
    for (const unsub of this._unsubscribers) {
      unsub();
    }
    this._unsubscribers = [];
    this._container.innerHTML = '';
  }

  /**
   * Switch to Tables & Logs tab, select a table, and open a specific record in the Edit form.
   * @param {string} tableName
   * @param {Record<string, any>} pkObj
   */
  jumpToRecord(tableName, pkObj) {
    this._setActiveTab('tables');
    this._selectedTable = tableName;
    const row = this._crud.readOne(tableName, pkObj);
    this._editingPk = row ? pkObj : null;
    this._renderTableOptions();
    this._renderRecords();
    this._renderForm(row);
    this._setStatus(
      row
        ? `Jumped from Story Graph to "${tableName}" record ${JSON.stringify(pkObj)}.`
        : `Record ${JSON.stringify(pkObj)} not found in "${tableName}".`,
      row ? 'info' : 'error'
    );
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
        <div class="devtools-tabs" role="tablist">
          <button type="button" id="dt-tab-btn-tables" class="devtools-tab active" role="tab">Tables &amp; Logs</button>
          <button type="button" id="dt-tab-btn-env" class="devtools-tab" role="tab">Environment Studio</button>
          ${this._graphService ? '<button type="button" id="dt-tab-btn-graph" class="devtools-tab" role="tab">Story Graph</button>' : ''}
          ${this._narrativeManager ? '<button type="button" id="dt-tab-btn-narrative" class="devtools-tab" role="tab">Narrative Tester</button>' : ''}
          ${this._balanceService ? '<button type="button" id="dt-tab-btn-balance" class="devtools-tab" role="tab">Balance &amp; Patches</button>' : ''}
        </div>

        <div id="dt-sandbox-banner" class="devtools-sandbox-banner" hidden>
          <span><strong>SANDBOX MODE:</strong> In-memory sample data only. Changes will NOT be saved to your database and are discarded on refresh.</span>
          <button type="button" id="dt-btn-exit-sandbox">Exit Sandbox</button>
        </div>

        <div id="dt-tab-tables" class="devtools-tab-pane">
        <div class="devtools-toolbar">
          <label class="devtools-field-inline">
            <span>Table:</span>
            <select id="dt-table-select"></select>
          </label>
          <div class="devtools-actions">
            <button type="button" id="dt-btn-new">New Record</button>
            <button type="button" id="dt-btn-seed">Seed Sample (Sandbox)</button>
            <details id="dt-danger-menu" class="devtools-dropdown">
              <summary class="devtools-dropdown-toggle danger">Danger Actions &#9662;</summary>
              <div class="devtools-dropdown-menu">
                <button type="button" id="dt-btn-clear-table" class="danger">Clear Selected Table</button>
                <button type="button" id="dt-btn-clear-runtime" class="danger">Clear Runtime Tables</button>
                ${this._onResetBrowserDb ? '<button type="button" id="dt-btn-reset-disk" class="danger">Reset DB from Disk (.sqlite)</button>' : ''}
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

        <div id="dt-tab-env" class="devtools-tab-pane" hidden></div>
        <div id="dt-tab-graph" class="devtools-tab-pane" hidden></div>
        <div id="dt-tab-narrative" class="devtools-tab-pane" hidden></div>
        <div id="dt-tab-balance" class="devtools-tab-pane" hidden></div>
      </div>
    `;

    const tabTablesBtn = this._container.querySelector('#dt-tab-btn-tables');
    const tabEnvBtn = this._container.querySelector('#dt-tab-btn-env');
    const tabGraphBtn = this._container.querySelector('#dt-tab-btn-graph');
    const tabNarrativeBtn = this._container.querySelector('#dt-tab-btn-narrative');
    const tabBalanceBtn = this._container.querySelector('#dt-tab-btn-balance');
    if (tabTablesBtn) {
      tabTablesBtn.addEventListener('click', () => this._setActiveTab('tables'));
    }
    if (tabEnvBtn) {
      tabEnvBtn.addEventListener('click', () => this._setActiveTab('env'));
    }
    if (tabGraphBtn) {
      tabGraphBtn.addEventListener('click', () => this._setActiveTab('graph'));
    }
    if (tabNarrativeBtn) {
      tabNarrativeBtn.addEventListener('click', () => this._setActiveTab('narrative'));
    }
    if (tabBalanceBtn) {
      tabBalanceBtn.addEventListener('click', () => this._setActiveTab('balance'));
    }

    const envContainer = this._container.querySelector('#dt-tab-env');
    if (envContainer) {
      this._envStudioView = new EnvironmentStudioView({
        container: envContainer,
        crudService: this._crud,
        channel: this._channel,
        onDataChanged: () => {
          this._renderTableOptions();
          this._renderRecords();
          this._renderLogs();
        },
      });
      this._envStudioView.mount();
    }

    if (this._graphService) {
      const graphContainer = this._container.querySelector('#dt-tab-graph');
      this._graphView = new StoryGraphView({
        container: graphContainer,
        graphService: this._graphService,
        onJumpToRecord: (tableName, pkObj) => this.jumpToRecord(tableName, pkObj),
      });
      this._graphView.mount();
    }

    if (this._narrativeManager) {
      const narrativeContainer = this._container.querySelector('#dt-tab-narrative');
      this._narrativeView = new NarrativeTesterView({
        container: narrativeContainer,
        narrativeManager: this._narrativeManager,
        crudService: this._crud,
      });
      this._narrativeView.mount();
    }

    if (this._balanceService) {
      const balanceContainer = this._container.querySelector('#dt-tab-balance');
      this._balanceView = new BalanceTunerView({
        container: balanceContainer,
        balanceService: this._balanceService,
        onDataChanged: () => this._refreshAll(),
      });
      this._balanceView.mount();
    }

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

    this._container.querySelector('#dt-btn-seed').addEventListener('click', async () => {
      try {
        if (this._onEnterSandbox) {
          const sb = await this._onEnterSandbox();
          this._applyServices(sb, true);
          this._editingPk = null;
          this._setStatus('Entered temporary in-memory Sandbox with sample catalog data. Refresh or click Exit Sandbox to discard.', 'success');
          this._refreshAll();
        } else {
          const res = this._crud.seedSampleCatalog();
          const total = Object.values(res).reduce((a, b) => a + b, 0);
          this._setStatus(`Seeded ${total} sample catalog record(s).`, 'success');
          this._refreshAll();
        }
      } catch (err) {
        this._setStatus(err.message, 'error');
      }
    });

    const exitSandboxBtn = this._container.querySelector('#dt-btn-exit-sandbox');
    if (exitSandboxBtn) {
      exitSandboxBtn.addEventListener('click', () => {
        if (!this._onExitSandbox) return;
        const real = this._onExitSandbox();
        this._applyServices(real, false);
        this._editingPk = null;
        this._setStatus('Exited Sandbox and restored your real database.', 'info');
        this._refreshAll();
      });
    }

    const dangerMenu = this._container.querySelector('#dt-danger-menu');

    const resetDiskBtn = this._container.querySelector('#dt-btn-reset-disk');
    if (resetDiskBtn && this._onResetBrowserDb) {
      resetDiskBtn.addEventListener('click', () => {
        if (dangerMenu) dangerMenu.open = false;
        this._confirmDangerousAction({
          actionKey: 'reset_disk_db',
          title: 'Reset Browser DB from Disk (.sqlite)',
          message: 'Clear browser-cached SQLite changes and reload fresh from db/mytholohiya.sqlite? Any unsaved browser-only edits or runs will be lost.',
          onConfirm: async () => {
            try {
              if (this._inSandbox && this._onExitSandbox) {
                const real = this._onExitSandbox();
                this._applyServices(real, false);
              }
              const loadedFromDisk = await this._onResetBrowserDb();
              this._editingPk = null;
              this._setStatus(
                loadedFromDisk
                  ? 'Reloaded fresh database from db/mytholohiya.sqlite.'
                  : 'Disk .sqlite not reachable; initialized clean schema.',
                'info'
              );
              this._refreshAll();
            } catch (err) {
              this._setStatus(`Reset failed: ${err.message}`, 'error');
            }
          },
        });
      });
    }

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

  _applyServices({ crudService, graphService, balanceService }, inSandbox) {
    this._crud = crudService;
    this._graphService = graphService ?? this._graphService;
    this._balanceService = balanceService ?? this._balanceService;
    this._inSandbox = Boolean(inSandbox);

    const banner = this._container.querySelector('#dt-sandbox-banner');
    if (banner) banner.hidden = !this._inSandbox;

    if (this._graphView && this._graphService) {
      this._graphView._service = this._graphService;
    }
    if (this._narrativeView) {
      this._narrativeView._crud = this._crud;
    }
    if (this._balanceView && this._balanceService) {
      this._balanceView._service = this._balanceService;
    }
    if (this._envStudioView) {
      this._envStudioView.setCrudService(this._crud);
    }
  }

  _setActiveTab(tab) {
    this._activeTab = tab;
    const tablesPane = this._container.querySelector('#dt-tab-tables');
    const envPane = this._container.querySelector('#dt-tab-env');
    const graphPane = this._container.querySelector('#dt-tab-graph');
    const narrativePane = this._container.querySelector('#dt-tab-narrative');
    const balancePane = this._container.querySelector('#dt-tab-balance');
    const tablesBtn = this._container.querySelector('#dt-tab-btn-tables');
    const envBtn = this._container.querySelector('#dt-tab-btn-env');
    const graphBtn = this._container.querySelector('#dt-tab-btn-graph');
    const narrativeBtn = this._container.querySelector('#dt-tab-btn-narrative');
    const balanceBtn = this._container.querySelector('#dt-tab-btn-balance');

    if (tablesPane) tablesPane.hidden = tab !== 'tables';
    if (envPane) envPane.hidden = tab !== 'env';
    if (graphPane) graphPane.hidden = tab !== 'graph';
    if (narrativePane) narrativePane.hidden = tab !== 'narrative';
    if (balancePane) balancePane.hidden = tab !== 'balance';
    if (tablesBtn) tablesBtn.classList.toggle('active', tab === 'tables');
    if (envBtn) envBtn.classList.toggle('active', tab === 'env');
    if (graphBtn) graphBtn.classList.toggle('active', tab === 'graph');
    if (narrativeBtn) narrativeBtn.classList.toggle('active', tab === 'narrative');
    if (balanceBtn) balanceBtn.classList.toggle('active', tab === 'balance');

    if (this._envStudioView) {
      this._envStudioView.setActive(tab === 'env');
    }
    if (tab === 'graph' && this._graphView) {
      this._graphView.refresh();
    }
    if (tab === 'narrative' && this._narrativeView) {
      this._narrativeView.refresh();
    }
    if (tab === 'balance' && this._balanceView) {
      this._balanceView.refresh();
    }
  }

  _refreshAll() {
    this._renderTableOptions();
    this._renderRecords();
    this._renderForm();
    this._renderLogs();
    if (this._envStudioView && this._activeTab === 'env') {
      this._envStudioView.refresh();
    }
    if (this._graphView) {
      this._graphView.refresh();
    }
    if (this._narrativeView) {
      this._narrativeView.refresh();
    }
    if (this._balanceView) {
      this._balanceView.refresh();
    }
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

    const autoPkTables = new Set([
      'world_environments',
      'world_environment_layers',
      'world_environment_actors',
      'factions',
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
      'player_profiles',
      'character_runs',
      'run_inventory',
    ]);
    const hideAutoPk = autoPkTables.has(this._selectedTable) && schema.primaryKeys.length === 1;

    const fieldsHtml = schema.columns
      .filter((col) => !(hideAutoPk && schema.primaryKeys.includes(col.name)))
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
        if (hideAutoPk && schema.primaryKeys.includes(col.name)) {
          if (isEditing && existingRow) {
            payload[col.name] = existingRow[col.name];
          }
          continue;
        }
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
