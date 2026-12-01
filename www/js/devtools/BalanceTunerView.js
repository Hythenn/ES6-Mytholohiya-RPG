/**
 * Balance & Patches Tuner UI
 * Layer: devtools/ (UI component; DOM calls allowed here)
 *
 * Provides fast inline editing of all compiled tunable attributes across static
 * SQLite tables, live patch diff tracking, Revert Last / Revert All, and
 * Export / Import of portable .json balance patch files.
 */

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class BalanceTunerView {
  /**
   * @param {Object} deps
   * @param {HTMLElement} deps.container
   * @param {import('./BalancePatchService.js').BalancePatchService} deps.balanceService
   * @param {Function} [deps.onDataChanged] - Optional callback to refresh sibling tabs after patch
   */
  constructor({ container, balanceService, onDataChanged = null }) {
    if (!container) throw new Error('BalanceTunerView requires a container HTMLElement.');
    if (!balanceService) throw new Error('BalanceTunerView requires BalancePatchService.');
    this._container = container;
    this._service = balanceService;
    this._onDataChanged = onDataChanged;

    this._selectedTable = 'creatures';
    this._searchQuery = '';
  }

  mount() {
    this._renderShell();
    this.refresh();
  }

  destroy() {
    this._container.innerHTML = '';
  }

  refresh() {
    this._renderTableSelector();
    this._renderAttributeGrid();
    this._renderPatchQueue();
  }

  _renderShell() {
    this._container.innerHTML = `
      <div class="bt-root">
        <div class="sg-toolbar">
          <div class="sg-toolbar-group">
            <label class="devtools-field-inline">
              <span>Balance Table:</span>
              <select id="bt-table-select"></select>
            </label>
            <input type="text" id="bt-search" placeholder="Filter by ID or name..." />
          </div>
          <div class="sg-toolbar-group">
            <button type="button" id="bt-btn-revert-last">Revert Last</button>
            <button type="button" id="bt-btn-revert-all" class="danger">Revert All</button>
            <button type="button" id="bt-btn-export">Export Patch .json</button>
            <button type="button" id="bt-btn-import">Import Patch .json</button>
            <input type="file" id="bt-file-input" accept=".json,application/json" hidden />
          </div>
        </div>

        <div id="bt-status" class="devtools-status" aria-live="polite"></div>

        <div class="bt-workspace">
          <section class="devtools-card">
            <div class="devtools-card-header">
              <h2 id="bt-grid-heading">Editable Attributes</h2>
            </div>
            <div id="bt-grid-wrap" class="devtools-table-wrap bt-table-wrap"></div>
          </section>

          <aside class="devtools-card bt-patch-pane">
            <div class="devtools-card-header">
              <h2 id="bt-patch-heading">Active Patch Diffs (0)</h2>
            </div>
            <div class="bt-patch-meta">
              <label class="devtools-form-row">
                <span>Patch Version</span>
                <input type="text" id="bt-patch-version" value="0.1.0" />
              </label>
              <label class="devtools-form-row">
                <span>Patch Title</span>
                <input type="text" id="bt-patch-title" value="Balance Adjustment" />
              </label>
              <label class="devtools-form-row">
                <span>Default Note (optional)</span>
                <input type="text" id="bt-patch-note" value="" placeholder="e.g. Nerf creature threat" />
              </label>
            </div>
            <div id="bt-diff-list" class="bt-diff-list"></div>
          </aside>
        </div>
      </div>
    `;

    this._container.querySelector('#bt-table-select').addEventListener('change', (e) => {
      this._selectedTable = e.target.value;
      this._renderAttributeGrid();
    });

    this._container.querySelector('#bt-search').addEventListener('input', (e) => {
      this._searchQuery = e.target.value.trim().toLowerCase();
      this._renderAttributeGrid();
    });

    this._container.querySelector('#bt-btn-revert-last').addEventListener('click', () => {
      try {
        const reverted = this._service.revertLastChange();
        if (!reverted) {
          this._setStatus('No patch changes to revert.', 'info');
          return;
        }
        this._setStatus(
          `Reverted ${reverted.table} ${JSON.stringify(reverted.pk)}.${reverted.column} back to ${reverted.oldValue}.`,
          'info'
        );
        this.refresh();
        if (this._onDataChanged) this._onDataChanged();
      } catch (err) {
        this._setStatus(err.message, 'error');
      }
    });

    this._container.querySelector('#bt-btn-revert-all').addEventListener('click', () => {
      try {
        const count = this._service.revertAllChanges();
        this._setStatus(`Reverted ${count} balance change(s).`, 'info');
        this.refresh();
        if (this._onDataChanged) this._onDataChanged();
      } catch (err) {
        this._setStatus(err.message, 'error');
      }
    });

    this._container.querySelector('#bt-btn-export').addEventListener('click', () => {
      const version = this._container.querySelector('#bt-patch-version').value.trim() || '0.1.0';
      const title = this._container.querySelector('#bt-patch-title').value.trim() || 'Balance Patch';
      const notes = this._container.querySelector('#bt-patch-note').value.trim();
      const patchObj = this._service.exportPatchJson({ version, title, notes });
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const filename = `patch_${version.replace(/[^A-Za-z0-9._-]/g, '_')}_${stamp}.json`;

      const blob = new Blob([JSON.stringify(patchObj, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      this._setStatus(`Exported ${patchObj.changeCount} change(s) to ${filename}.`, 'success');
    });

    const fileInput = this._container.querySelector('#bt-file-input');
    this._container.querySelector('#bt-btn-import').addEventListener('click', () => {
      fileInput.value = '';
      fileInput.click();
    });

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const res = this._service.applyPatchJson(text);
        const msg = `Applied ${res.appliedCount} change(s), skipped ${res.skippedCount}${res.errors.length ? `, errors: ${res.errors.join(' | ')}` : ''}.`;
        this._setStatus(msg, res.errors.length ? 'error' : 'success');
        this.refresh();
        if (this._onDataChanged) this._onDataChanged();
      } catch (err) {
        this._setStatus(`Patch import failed: ${err.message}`, 'error');
      }
    });
  }

  _renderTableSelector() {
    const select = this._container.querySelector('#bt-table-select');
    const registry = this._service.getRegistry();

    const byCategory = new Map();
    for (const [table, cfg] of Object.entries(registry)) {
      if (!byCategory.has(cfg.category)) byCategory.set(cfg.category, []);
      const rowCount = this._service.getTableRows(table).length;
      byCategory.get(cfg.category).push({ table, label: cfg.label, rowCount });
    }

    const groupsHtml = Array.from(byCategory.entries())
      .map(([cat, items]) => {
        const opts = items
          .map(
            (i) =>
              `<option value="${i.table}" ${i.table === this._selectedTable ? 'selected' : ''}>${escapeHtml(i.label)} (${i.rowCount})</option>`
          )
          .join('');
        return `<optgroup label="${escapeHtml(cat)}">${opts}</optgroup>`;
      })
      .join('');

    select.innerHTML = groupsHtml;
  }

  _renderAttributeGrid() {
    const heading = this._container.querySelector('#bt-grid-heading');
    const wrap = this._container.querySelector('#bt-grid-wrap');
    const registry = this._service.getRegistry();
    const cfg = registry[this._selectedTable];
    const allRows = this._service.getTableRows(this._selectedTable);

    const rows = this._searchQuery
      ? allRows.filter((r) => {
          const pkStr = cfg.primaryKeys.map((k) => String(r[k] ?? '')).join(' ').toLowerCase();
          const nameStr = String(r[cfg.nameColumn] ?? '').toLowerCase();
          return pkStr.includes(this._searchQuery) || nameStr.includes(this._searchQuery);
        })
      : allRows;

    heading.textContent = `${cfg.label} (${rows.length} row${rows.length === 1 ? '' : 's'})`;

    if (rows.length === 0) {
      wrap.innerHTML = `<p class="devtools-empty">No records in "${escapeHtml(this._selectedTable)}". Add records in the Tables &amp; Logs tab first.</p>`;
      return;
    }

    const headerAttrs = cfg.attributes
      .map((a) => `<th title="${escapeHtml(a.description)}">${escapeHtml(a.label)}</th>`)
      .join('');

    const bodyHtml = rows
      .map((row, idx) => {
        const pkLabel = cfg.primaryKeys.map((k) => row[k]).join(' / ');
        const nameLabel = cfg.nameColumn && !cfg.primaryKeys.includes(cfg.nameColumn) ? row[cfg.nameColumn] : '';

        const attrInputs = cfg.attributes
          .map((attr) => {
            const rawVal = row[attr.column];
            const valStr = rawVal === null || rawVal === undefined ? '' : String(rawVal);
            if (attr.type === 'INTEGER' || attr.type === 'REAL') {
              return `
                <td>
                  <input
                    type="number"
                    class="bt-num-input"
                    data-row="${idx}"
                    data-col="${escapeHtml(attr.column)}"
                    value="${escapeHtml(valStr)}"
                    ${attr.min !== undefined ? `min="${attr.min}"` : ''}
                    ${attr.max !== undefined ? `max="${attr.max}"` : ''}
                    ${attr.step !== undefined ? `step="${attr.step}"` : ''}
                  />
                </td>
              `;
            }
            return `
              <td>
                <input
                  type="text"
                  class="${attr.type === 'JSON' ? 'bt-json-input' : 'bt-text-input'}"
                  data-row="${idx}"
                  data-col="${escapeHtml(attr.column)}"
                  value="${escapeHtml(valStr)}"
                />
              </td>
            `;
          })
          .join('');

        return `
          <tr data-row-idx="${idx}">
            <td><code>${escapeHtml(pkLabel)}</code></td>
            <td>${escapeHtml(nameLabel || '-')}</td>
            ${attrInputs}
            <td><button type="button" data-apply-row="${idx}">Apply</button></td>
          </tr>
        `;
      })
      .join('');

    wrap.innerHTML = `
      <table class="devtools-table bt-table">
        <thead>
          <tr>
            <th>ID</th>
            <th>Name</th>
            ${headerAttrs}
            <th>Action</th>
          </tr>
        </thead>
        <tbody>${bodyHtml}</tbody>
      </table>
    `;

    wrap.querySelectorAll('button[data-apply-row]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-apply-row'));
        const row = rows[idx];
        const pkObj = {};
        for (const k of cfg.primaryKeys) {
          pkObj[k] = row[k];
        }

        const patch = {};
        wrap.querySelectorAll(`input[data-row="${idx}"]`).forEach((inp) => {
          const col = inp.getAttribute('data-col');
          patch[col] = inp.value;
        });

        const note = this._container.querySelector('#bt-patch-note').value.trim();

        try {
          const applied = this._service.applyRowChanges(this._selectedTable, pkObj, patch, note);
          if (applied.length === 0) {
            this._setStatus(`No changes detected for ${JSON.stringify(pkObj)}.`, 'info');
          } else {
            const summary = applied.map((c) => `${c.column}: ${c.oldValue} -> ${c.newValue}`).join(', ');
            this._setStatus(`Patched ${this._selectedTable} ${JSON.stringify(pkObj)} (${summary}).`, 'success');
            this.refresh();
            if (this._onDataChanged) this._onDataChanged();
          }
        } catch (err) {
          this._setStatus(err.message, 'error');
        }
      });
    });
  }

  _renderPatchQueue() {
    const heading = this._container.querySelector('#bt-patch-heading');
    const listEl = this._container.querySelector('#bt-diff-list');
    const changes = this._service.getChangeHistory();

    heading.textContent = `Active Patch Diffs (${changes.length})`;

    if (changes.length === 0) {
      listEl.innerHTML = '<p class="sg-muted">No balance tweaks recorded yet. Edit any attribute and click Apply to record a patch diff.</p>';
      return;
    }

    listEl.innerHTML = [...changes]
      .reverse()
      .map((c) => {
        const pkStr = Object.values(c.pk).join('/');
        return `
          <div class="bt-diff-item">
            <div class="bt-diff-head">
              <strong>${escapeHtml(c.table)}</strong> <code>${escapeHtml(pkStr)}.${escapeHtml(c.column)}</code>
            </div>
            <div class="bt-diff-vals">
              <span class="bt-old">${escapeHtml(c.oldValue ?? 'null')}</span>
              <span>-&gt;</span>
              <span class="bt-new">${escapeHtml(c.newValue ?? 'null')}</span>
            </div>
            ${c.note ? `<div class="bt-diff-note">${escapeHtml(c.note)}</div>` : ''}
          </div>
        `;
      })
      .join('');
  }

  _setStatus(message, type = 'info') {
    const el = this._container.querySelector('#bt-status');
    if (el) {
      el.textContent = message;
      el.className = `devtools-status devtools-status-${type}`;
    }
  }
}

export default BalanceTunerView;
