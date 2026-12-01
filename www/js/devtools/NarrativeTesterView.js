/**
 * Narrative .txt Tester & Previewer UI
 * Layer: devtools/ (UI component; DOM calls allowed here)
 */

import { parseNarrativeTxt } from '../data/NarrativeTextManager.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class NarrativeTesterView {
  constructor({ container, narrativeManager, crudService }) {
    if (!container) throw new Error('NarrativeTesterView requires a container HTMLElement.');
    if (!narrativeManager) throw new Error('NarrativeTesterView requires NarrativeTextManager.');
    this._container = container;
    this._manager = narrativeManager;
    this._crud = crudService;

    this._selectedSource = 'atmosphere.txt';
    this._selectedGroupId = '';
    this._parsedMap = new Map();
  }

  mount() {
    this._renderShell();
    this.refresh();
  }

  destroy() {
    this._container.innerHTML = '';
  }

  refresh() {
    this._populateFileSelector();
    this._reparseEditor();
  }

  _renderShell() {
    this._container.innerHTML = `
      <div class="nt-root">
        <div class="sg-toolbar">
          <div class="sg-toolbar-group">
            <label class="devtools-field-inline">
              <span>.txt File:</span>
              <select id="nt-file-select"></select>
            </label>
            <button type="button" id="nt-btn-load">Load File</button>
            <button type="button" id="nt-btn-export">Export .txt</button>
          </div>
          <div class="sg-toolbar-group">
            <button type="button" id="nt-btn-render">Render / Re-Roll</button>
            <button type="button" id="nt-btn-roll5">Roll 5 Variations</button>
          </div>
        </div>

        <div id="nt-status" class="devtools-status" aria-live="polite"></div>

        <div class="nt-grid">
          <section class="devtools-card">
            <div class="devtools-card-header">
              <h2 id="nt-editor-title">Narrative .txt Source</h2>
              <span id="nt-group-count" class="sg-muted">0 groups</span>
            </div>
            <textarea
              id="nt-source-editor"
              class="nt-editor"
              spellcheck="false"
              placeholder="[TXT_ENC_001_S01]&#10;@when weather=FOGGY&#10;Write your dynamic story text here...&#10;{{?35%:Optional mention of {{previous_weather}}.}}"
            ></textarea>
          </section>

          <section class="devtools-card">
            <div class="devtools-card-header">
              <h2>Context Simulator &amp; Output</h2>
            </div>

            <div class="nt-ctx-grid">
              <label class="devtools-form-row">
                <span>Text Group ID</span>
                <select id="nt-group-select"></select>
              </label>
              <label class="devtools-form-row">
                <span>Character Name</span>
                <input type="text" id="nt-ctx-name" value="" placeholder="Character name" />
              </label>
              <label class="devtools-form-row">
                <span>Current Weather</span>
                <input type="text" id="nt-ctx-weather" value="FOGGY" />
              </label>
              <label class="devtools-form-row">
                <span>Previous Weather</span>
                <input type="text" id="nt-ctx-prev-weather" value="THUNDERSTORM" />
              </label>
              <label class="devtools-form-row">
                <span>Time of Day</span>
                <input type="text" id="nt-ctx-time" value="MIDNIGHT" />
              </label>
              <label class="devtools-form-row">
                <span>Previous Time</span>
                <input type="text" id="nt-ctx-prev-time" value="EVENING" />
              </label>
              <label class="devtools-form-row">
                <span>Environment</span>
                <input type="text" id="nt-ctx-env" value="ENV_01" />
              </label>
              <label class="devtools-form-row">
                <span>Encounter Count</span>
                <input type="number" id="nt-ctx-count" value="1" />
              </label>
              <label class="devtools-form-row">
                <span>HP Current</span>
                <input type="number" id="nt-ctx-hp" value="20" />
              </label>
              <label class="devtools-form-row">
                <span>Spirit Threat</span>
                <input type="number" id="nt-ctx-threat" value="0" />
              </label>
              <label class="devtools-form-row nt-span-2">
                <span>Active World Tags (comma-separated)</span>
                <input type="text" id="nt-ctx-tags" value="" placeholder="TAG_WARDED, TAG_FOREST" />
              </label>
              <label class="devtools-form-row nt-span-2">
                <span>Resolved Encounters (comma-separated)</span>
                <input type="text" id="nt-ctx-resolved" value="" placeholder="ENC_001, ENC_002" />
              </label>
            </div>

            <div class="nt-output-wrap">
              <h3>Rendered Output</h3>
              <div id="nt-output" class="nt-output-box">(click Render / Re-Roll to preview)</div>
            </div>
          </section>
        </div>
      </div>
    `;

    this._container.querySelector('#nt-file-select').addEventListener('change', (e) => {
      this._selectedSource = e.target.value;
    });
    this._container.querySelector('#nt-btn-load').addEventListener('click', () => this._loadSelectedFile());
    this._container.querySelector('#nt-btn-export').addEventListener('click', () => this._exportCurrentFile());
    this._container.querySelector('#nt-source-editor').addEventListener('input', () => this._reparseEditor());
    this._container.querySelector('#nt-group-select').addEventListener('change', (e) => {
      this._selectedGroupId = e.target.value;
    });
    this._container.querySelector('#nt-btn-render').addEventListener('click', () => this._renderPreview(1));
    this._container.querySelector('#nt-btn-roll5').addEventListener('click', () => this._renderPreview(5));
  }

  _populateFileSelector() {
    const select = this._container.querySelector('#nt-file-select');
    const encounters = this._crud ? this._crud.readAll('encounters') : [];
    select.innerHTML = `
      <optgroup label="Shared .txt Files">
        <option value="atmosphere.txt" ${this._selectedSource === 'atmosphere.txt' ? 'selected' : ''}>atmosphere.txt</option>
        <option value="catalog.txt" ${this._selectedSource === 'catalog.txt' ? 'selected' : ''}>catalog.txt</option>
      </optgroup>
      <optgroup label="Encounter .txt Files (${encounters.length})">
        ${encounters
          .map((e) => {
            const val = `encounters/${e.encounter_id}.txt`;
            return `<option value="${escapeHtml(val)}" ${this._selectedSource === val ? 'selected' : ''}>${escapeHtml(val)}</option>`;
          })
          .join('')}
      </optgroup>
    `;
  }

  async _loadSelectedFile() {
    const statusEl = this._container.querySelector('#nt-status');
    const editor = this._container.querySelector('#nt-source-editor');
    const titleEl = this._container.querySelector('#nt-editor-title');

    try {
      await this._manager.loadSharedFiles(true);
      const res = await fetch(`./data/narratives/${this._selectedSource}`, { cache: 'no-cache' });
      if (!res.ok) {
        editor.value = '';
        titleEl.textContent = `Narrative .txt Source (${this._selectedSource} - new file)`;
        statusEl.textContent = `File "${this._selectedSource}" does not exist yet on disk. Write content here and click Export .txt to save it.`;
        statusEl.className = 'devtools-status';
      } else {
        editor.value = await res.text();
        titleEl.textContent = `Narrative .txt Source (${this._selectedSource})`;
        statusEl.textContent = `Loaded "${this._selectedSource}".`;
        statusEl.className = 'devtools-status devtools-status-success';
      }
      this._reparseEditor();
    } catch (err) {
      statusEl.textContent = `Failed to load "${this._selectedSource}": ${err.message}`;
      statusEl.className = 'devtools-status devtools-status-error';
    }
  }

  _exportCurrentFile() {
    const editor = this._container.querySelector('#nt-source-editor');
    const filename = this._selectedSource.split('/').pop() || 'narrative.txt';
    const blob = new Blob([editor.value], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  _reparseEditor() {
    const editor = this._container.querySelector('#nt-source-editor');
    const countEl = this._container.querySelector('#nt-group-count');
    const groupSelect = this._container.querySelector('#nt-group-select');

    this._parsedMap = parseNarrativeTxt(editor.value);
    const keys = Array.from(this._parsedMap.keys());
    countEl.textContent = `${keys.length} group(s)`;

    if (keys.length === 0) {
      this._selectedGroupId = '';
      groupSelect.innerHTML = '<option value="">(no [GROUP_ID] blocks found)</option>';
      return;
    }

    if (!keys.includes(this._selectedGroupId)) {
      this._selectedGroupId = keys[0];
    }

    groupSelect.innerHTML = keys
      .map(
        (k) =>
          `<option value="${escapeHtml(k)}" ${k === this._selectedGroupId ? 'selected' : ''}>${escapeHtml(k)} (${this._parsedMap.get(k).length} variant(s))</option>`
      )
      .join('');
  }

  _readSimulatedContext() {
    const val = (id) => this._container.querySelector(`#${id}`).value;
    const splitList = (raw) =>
      String(raw || '')
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);

    return {
      character_name: val('nt-ctx-name').trim(),
      weather: val('nt-ctx-weather').trim().toUpperCase(),
      previous_weather: val('nt-ctx-prev-weather').trim().toUpperCase(),
      time_of_day: val('nt-ctx-time').trim().toUpperCase(),
      previous_time_of_day: val('nt-ctx-prev-time').trim().toUpperCase(),
      environment: val('nt-ctx-env').trim().toUpperCase(),
      encounter_count: Number(val('nt-ctx-count') || 0),
      hp_current: Number(val('nt-ctx-hp') || 0),
      spirit_threat: Number(val('nt-ctx-threat') || 0),
      world_tags: splitList(val('nt-ctx-tags')),
      resolved_encounters: splitList(val('nt-ctx-resolved')),
    };
  }

  async _renderPreview(count = 1) {
    const outEl = this._container.querySelector('#nt-output');
    if (!this._selectedGroupId) {
      outEl.innerHTML = '<span class="sg-muted">Add a [TEXT_GROUP_ID] block in the editor first.</span>';
      return;
    }

    await this._manager.loadSharedFiles();
    const ctx = this._readSimulatedContext();
    const blocks = [];

    for (let i = 0; i < count; i++) {
      const res = this._manager.resolveFromMaps(this._selectedGroupId, ctx, {
        primaryMap: this._parsedMap,
      });
      const rollsSummary = res.rolls.length
        ? res.rolls
            .map((r) =>
              r.type === 'inline_pool'
                ? `pool -> "${r.chosen}"`
                : `${r.type} (${r.chance}%: roll ${r.roll} -> ${r.triggered ? 'HIT' : 'SKIP'})`
            )
            .join(' | ')
        : 'no random rolls';

      blocks.push(`
        <div class="nt-roll-card">
          <div class="nt-roll-meta">
            Roll #${i + 1} | Variant #${res.variantIndex + 1} of ${res.matchedCount} matched (priority ${res.priority ?? '-'}) | ${escapeHtml(rollsSummary)}
          </div>
          <div class="nt-roll-text">${escapeHtml(res.text || '(empty output)')}</div>
        </div>
      `);
    }

    outEl.innerHTML = blocks.join('');
  }
}

export default NarrativeTesterView;
