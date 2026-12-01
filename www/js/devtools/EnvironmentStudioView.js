/**
 * Dev Tools Sandbox Environment Editor & Lighting Simulator
 * Layer: devtools/ (practical developer studio for authoring 2.5D environments
 * and testing dynamic time, weather, tag, and color/shader lighting recipes)
 *
 * Ergonomic Features:
 * - Embedded 25%-overscan 2.5D preview with an exact 16:9 Player Screen safe-frame border,
 *   synced live to the Title Screen over BroadcastChannel.
 * - Visual Sprite Asset Picker (click sprite thumbnails; auto-pairs glow_<name>.png masks).
 * - Uneditable Layer IDs, organized header sections, and (?) hover tooltips.
 * - Live parent-child sprite attachment (parent_layer_id) so banners move & scale with houses/posts.
 * - 10-step snapping sliders paired with click-to-type exact numeric pills.
 * - Progressive disclosure toggles for Night Emissive Glow and Wind Sway.
 * - Save + Duplicate + Delete workflow.
 */

import {
  WORLD_TIME_CYCLES_DATA,
  WORLD_WEATHERS_DATA,
} from '../data/world_configs.js';
import {
  ClockAndWeatherSys,
  TITLE_DEFAULT_TIME_KEY,
  TITLE_DEFAULT_WEATHER_KEY,
  TITLE_ENV_STORAGE_KEY,
  GROUND_COBBLESTONE_TAG,
  ALLOWED_GROUND_MODELS,
} from '../engine/ClockAndWeatherSys.js';
import {
  AtmosphereRenderer,
  SPRITE_DEFAULTS_STORAGE_KEY,
  deriveGlowSpritePath,
} from '../ui/AtmosphereRenderer.js';
import {
  ALLOWED_DEPTH_PLANES,
  ALLOWED_SCHEMA_STATUSES,
  DEPTH_PLANE_BANDS,
} from '../core/SchemaValidator.js';

const FALLBACK_SPRITE_CATALOG = Object.freeze([
  {
    filename: 'bahay_na_bato_001.png',
    label: 'bahay_na_bato_001',
    spritePath: './assets/sprites/bahay_na_bato_001.png',
    hasGlow: true,
    glowPath: './assets/sprites/glow_bahay_na_bato_001.png',
    defaultFrames: 1,
  },
  {
    filename: 'market_stall_001.png',
    label: 'market_stall_001',
    spritePath: './assets/sprites/market_stall_001.png',
    hasGlow: true,
    glowPath: './assets/sprites/glow_market_stall_001.png',
    defaultFrames: 1,
  },
  {
    filename: 'lamppost_001.png',
    label: 'lamppost_001',
    spritePath: './assets/sprites/lamppost_001.png',
    hasGlow: true,
    glowPath: './assets/sprites/glow_lamppost_001.png',
    defaultFrames: 1,
  },
  {
    filename: 'banner_001.png',
    label: 'banner_001',
    spritePath: './assets/sprites/banner_001.png',
    hasGlow: false,
    glowPath: null,
    defaultFrames: 4,
  },
  {
    filename: 'banner_002.png',
    label: 'banner_002',
    spritePath: './assets/sprites/banner_002.png',
    hasGlow: false,
    glowPath: null,
    defaultFrames: 4,
  },
  {
    filename: 'church_001.png',
    label: 'church_001',
    spritePath: './assets/sprites/church_001.png',
    hasGlow: false,
    glowPath: null,
    defaultFrames: 1,
  },
  {
    filename: 'tree_001.png',
    label: 'tree_001',
    spritePath: './assets/sprites/tree_001.png',
    hasGlow: false,
    glowPath: null,
    defaultFrames: 4,
  },
]);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderTip(helpText) {
  return `<span class="env-tip" tabindex="0" data-tip="${escapeHtml(helpText)}" aria-label="${escapeHtml(helpText)}">?</span>`;
}

function parseListField(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.map(String).filter(Boolean);
  const str = String(val).trim();
  if (!str) return [];
  if (str.startsWith('[')) {
    try {
      const arr = JSON.parse(str);
      return Array.isArray(arr) ? arr.map((x) => String(x).trim()).filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  return str
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

function formatListField(val) {
  return parseListField(val).join(', ');
}

function toJsonListOrNull(csvText) {
  const items = parseListField(csvText);
  return items.length > 0 ? JSON.stringify(items) : null;
}

function formatNumDisplay(val, decimals = 2) {
  const n = Number(val ?? 0);
  if (Number.isNaN(n)) return '0';
  if (decimals === 0) return String(Math.round(n));
  return Number(n.toFixed(decimals)).toString();
}

/**
 * Render a range slider (10-step snapping by default, or custom fixedStep without ticks)
 * paired with a click-to-type numeric pill and +/- increment/decrement buttons below.
 */
function renderSnapControl({
  id,
  label,
  tip,
  value,
  min,
  max,
  decimals = 2,
  hardMin = undefined,
  hardMax = undefined,
  fixedStep = undefined,
  showTicks = true,
  nudgeStep = undefined,
  isOverridden = false,
}) {
  const stepVal =
    fixedStep !== undefined ? fixedStep : Number(((max - min) / 10).toFixed(6));
  const clampedSliderVal = Math.max(min, Math.min(max, Number(value ?? min)));
  const ticksId = `${id}-ticks`;
  const tickOptions = [];
  if (showTicks) {
    for (let i = 0; i <= 10; i++) {
      tickOptions.push(`<option value="${Number((min + stepVal * i).toFixed(4))}"></option>`);
    }
  }
  const actualNudge =
    nudgeStep !== undefined ? nudgeStep : decimals === 0 ? 1 : 0.01;
  const nudgeLabel = actualNudge === 1 ? '1' : '0.01';

  return `
    <div class="env-slider-row ${isOverridden ? 'is-overridden' : ''}" data-snap-wrap="${escapeHtml(id)}">
      <div class="env-slider-head">
        <span class="env-label-with-tip">${escapeHtml(label)} ${tip ? renderTip(tip) : ''}</span>
        <button
          type="button"
          class="env-num-pill"
          data-num-pill="${escapeHtml(id)}"
          data-hard-min="${hardMin !== undefined ? hardMin : ''}"
          data-hard-max="${hardMax !== undefined ? hardMax : ''}"
          data-decimals="${decimals}"
          title="Click to type an exact value"
        >${escapeHtml(formatNumDisplay(value, decimals))}</button>
      </div>
      <input
        type="range"
        id="${escapeHtml(id)}"
        class="env-snap-range"
        ${showTicks ? `list="${escapeHtml(ticksId)}"` : ''}
        min="${min}"
        max="${max}"
        step="${stepVal}"
        value="${clampedSliderVal}"
      />
      ${
        showTicks
          ? `<div class="env-snap-ruler" aria-hidden="true">${Array.from({ length: 11 }, () => '<span></span>').join('')}</div>
             <datalist id="${escapeHtml(ticksId)}">${tickOptions.join('')}</datalist>`
          : ''
      }
      <div class="env-slider-nudge-row">
        <button type="button" class="env-nudge-btn" data-nudge="${-actualNudge}" title="Decrease by ${nudgeLabel}">-${nudgeLabel}</button>
        <button type="button" class="env-nudge-btn" data-nudge="${actualNudge}" title="Increase by ${nudgeLabel}">+${nudgeLabel}</button>
      </div>
    </div>
  `;
}

/**
 * Bind slider, +/-0.01 nudge buttons, and click-to-type exact numeric pill.
 */
function bindSnapControl(rootEl, id, onValueChange) {
  const wrap = rootEl.querySelector(`[data-snap-wrap="${id}"]`);
  if (!wrap) return;
  const rangeEl = wrap.querySelector(`#${id}`);
  const pillBtn = wrap.querySelector(`[data-num-pill="${id}"]`);
  if (!rangeEl || !pillBtn) return;

  const decimals = Number(pillBtn.getAttribute('data-decimals') || 2);
  const rawMin = pillBtn.getAttribute('data-hard-min');
  const rawMax = pillBtn.getAttribute('data-hard-max');
  const hardMin = rawMin !== '' && rawMin !== null ? Number(rawMin) : -Infinity;
  const hardMax = rawMax !== '' && rawMax !== null ? Number(rawMax) : Infinity;

  const getCurrentVal = () => {
    const parsed = Number(pillBtn.textContent.trim());
    return Number.isNaN(parsed) ? Number(rangeEl.value) : parsed;
  };

  const applyVal = (rawNum) => {
    if (Number.isNaN(rawNum)) return;
    let v = Math.max(hardMin, Math.min(hardMax, rawNum));
    if (decimals === 0) v = Math.round(v);
    else v = Number(v.toFixed(4));

    pillBtn.textContent = formatNumDisplay(v, decimals);
    const rMin = Number(rangeEl.min);
    const rMax = Number(rangeEl.max);
    rangeEl.value = String(Math.max(rMin, Math.min(rMax, v)));
    onValueChange(v, wrap);
  };

  rangeEl.addEventListener('input', () => {
    applyVal(Number(rangeEl.value));
  });

  wrap.querySelectorAll('[data-nudge]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const delta = Number(btn.getAttribute('data-nudge'));
      if (!Number.isNaN(delta)) {
        applyVal(getCurrentVal() + delta);
      }
    });
  });

  pillBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (wrap.querySelector('.env-num-inline-input')) return;

    const currentText = pillBtn.textContent.trim();
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.step = decimals === 0 ? '1' : 'any';
    inp.className = 'env-num-inline-input';
    inp.value = currentText;

    pillBtn.hidden = true;
    pillBtn.parentNode.insertBefore(inp, pillBtn.nextSibling);
    inp.focus();
    inp.select();

    let closed = false;
    const finish = (commit) => {
      if (closed) return;
      closed = true;
      const parsed = Number(inp.value);
      inp.remove();
      pillBtn.hidden = false;
      if (commit && inp.value.trim() !== '' && !Number.isNaN(parsed)) {
        applyVal(parsed);
      }
    };

    inp.addEventListener('keydown', (ke) => {
      if (ke.key === 'Enter') {
        ke.preventDefault();
        finish(true);
      } else if (ke.key === 'Escape') {
        ke.preventDefault();
        finish(false);
      }
    });
    inp.addEventListener('blur', () => finish(true));
  });
}

export class EnvironmentStudioView {
  /**
   * @param {Object} deps
   * @param {HTMLElement} deps.container
   * @param {import('./ContentCrudService.js').ContentCrudService} deps.crudService
   * @param {BroadcastChannel|null} [deps.channel=null]
   * @param {() => void} [deps.onDataChanged=null]
   */
  constructor({ container, crudService, channel = null, onDataChanged = null }) {
    this._container = container;
    this._crud = crudService;
    this._channel = channel;
    this._onDataChanged = onDataChanged;

    this._renderer = null;
    this._isVisible = false;
    this._liveSyncEnabled = true;

    // Discovered visual sprite catalog & per-asset right-click defaults
    this._spriteCatalog = [...FALLBACK_SPRITE_CATALOG];
    this._spriteDefaults = {};
    this._contextMenuEl = null;

    // Simulator state (defaults match Title Screen: SUNSET + PARTLY_CLOUDY)
    this._simTimeKey = TITLE_DEFAULT_TIME_KEY;
    this._simWeatherKey = TITLE_DEFAULT_WEATHER_KEY;
    this._simWorldTags = [];
    this._visualOverrides = {};
    this._autoCycleTimer = null;

    // Environment & Draft Layer Editor state
    this._selectedEnvKey = null;
    this._draftGroundModel = null;
    this._draftLayers = []; // Array<{ row: Object, isNew: boolean, isDirty: boolean }>
    this._selectedLayerId = null;
  }

  setCrudService(crudService) {
    this._crud = crudService;
  }

  mount() {
    this._renderShell();
    this._renderer = new AtmosphereRenderer({ overscanMode: true });
    this._loadSpriteDefaults();
    this._fetchSpriteCatalog();
    this.refresh();
  }

  setActive(active) {
    this._isVisible = Boolean(active);
    const vp = this._container.querySelector('#env-studio-viewport');
    if (this._isVisible) {
      this._fetchSpriteCatalog();
      if (vp && this._renderer) {
        this._renderer.mount(vp);
      }
      this.refresh();
    } else {
      this._stopAutoCycle();
      if (this._renderer) {
        this._renderer.unmount();
      }
    }
  }

  refresh() {
    const envs = this._getEnvironments();
    const pinnedEnv = this._getPinnedTitleEnv();

    if (!this._selectedEnvKey || !envs.some((e) => e.environment_key === this._selectedEnvKey)) {
      this._selectedEnvKey = pinnedEnv && envs.some((e) => e.environment_key === pinnedEnv)
        ? pinnedEnv
        : envs.length > 0
          ? envs[0].environment_key
          : null;
      this._loadDraftLayersFromDb();
    } else if (!this._draftLayers.some((d) => d.isDirty || d.isNew)) {
      this._loadDraftLayersFromDb();
    }

    this._renderEnvToolbar(envs, pinnedEnv);
    this._renderSimulatorControls();
    this._renderLightingControls();
    this._renderLayerList();
    this._renderLayerInspector();
    this._applyAndBroadcastPreview();
  }

  destroy() {
    this._stopAutoCycle();
    this._closeSpriteDefaultsMenu();
    if (this._renderer) {
      this._renderer.dispose();
      this._renderer = null;
    }
    this._container.innerHTML = '';
  }

  // ---------------------------------------------------------------------------
  // Per-Asset Right-Click Default Scale & X/Y Offset
  // ---------------------------------------------------------------------------
  async _loadSpriteDefaults() {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(SPRITE_DEFAULTS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            this._spriteDefaults = parsed;
            this._renderer?.setSpriteDefaults(this._spriteDefaults);
          }
        }
      }
    } catch {
      // Ignore malformed localStorage cache
    }
    if (typeof fetch !== 'function') return;
    try {
      const res = await fetch('./api/sprite-defaults', { cache: 'no-cache' });
      if (!res.ok) return;
      const disk = await res.json();
      if (disk && typeof disk === 'object') {
        this._spriteDefaults = { ...disk, ...this._spriteDefaults };
        this._renderer?.setSpriteDefaults(this._spriteDefaults);
        if (this._isVisible) {
          this._renderLayerInspector();
        }
      }
    } catch {
      // Optional when running without dev_server
    }
  }

  async _persistSpriteDefaults() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SPRITE_DEFAULTS_STORAGE_KEY, JSON.stringify(this._spriteDefaults));
      }
    } catch {
      // Ignore storage quota issues
    }
    this._renderer?.setSpriteDefaults(this._spriteDefaults);
    if (this._liveSyncEnabled && this._channel) {
      this._channel.postMessage({
        type: 'SPRITE_DEFAULTS_UPDATED',
        source: 'devtools',
        defaults: this._spriteDefaults,
      });
    }
    if (typeof fetch === 'function') {
      try {
        await fetch('./api/sprite-defaults', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this._spriteDefaults),
        });
      } catch {
        // Fallback to localStorage only
      }
    }
  }

  _closeSpriteDefaultsMenu() {
    if (this._contextMenuEl) {
      this._contextMenuEl.remove();
      this._contextMenuEl = null;
    }
    if (this._contextOutsideHandler) {
      document.removeEventListener('mousedown', this._contextOutsideHandler);
      this._contextOutsideHandler = null;
    }
  }

  _openSpriteDefaultsMenu(asset, clientX, clientY) {
    this._closeSpriteDefaultsMenu();
    if (typeof document === 'undefined') return;

    const existing = this._spriteDefaults[asset.spritePath] || {};
    const curBaseScale = Number(existing.baseScale ?? 1.0);
    const curDefX = Number(existing.defaultX ?? 0.0);
    const curDefY = Number(existing.defaultY ?? 0.0);

    const menu = document.createElement('div');
    menu.className = 'env-sprite-context-menu';
    const left = Math.min(window.innerWidth - 260, Math.max(8, clientX));
    const top = Math.min(window.innerHeight - 230, Math.max(8, clientY));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    menu.innerHTML = `
      <div class="env-ctx-head">
        <strong>${escapeHtml(asset.label)}</strong>
        <span>Default Asset Calibration</span>
      </div>
      <label class="env-ctx-field">
        <span>Default Scale (at 1.00)</span>
        <input type="number" id="ctx-base-scale" step="0.05" min="0.05" max="10" value="${curBaseScale}" />
      </label>
      <label class="env-ctx-field">
        <span>Default X Offset</span>
        <input type="number" id="ctx-def-x" step="0.05" value="${curDefX}" />
      </label>
      <label class="env-ctx-field">
        <span>Default Y Offset</span>
        <input type="number" id="ctx-def-y" step="0.05" value="${curDefY}" />
      </label>
      <div class="env-ctx-actions">
        <button type="button" id="ctx-save" class="primary">Save</button>
        <button type="button" id="ctx-reset">Reset</button>
        <button type="button" id="ctx-cancel">Cancel</button>
      </div>
    `;

    document.body.appendChild(menu);
    this._contextMenuEl = menu;

    this._contextOutsideHandler = (ev) => {
      if (!menu.contains(ev.target)) {
        this._closeSpriteDefaultsMenu();
      }
    };
    setTimeout(() => document.addEventListener('mousedown', this._contextOutsideHandler), 0);

    menu.querySelector('#ctx-save').addEventListener('click', async () => {
      const baseScale = Math.max(0.05, Number(menu.querySelector('#ctx-base-scale').value) || 1.0);
      const defaultX = Number(menu.querySelector('#ctx-def-x').value) || 0.0;
      const defaultY = Number(menu.querySelector('#ctx-def-y').value) || 0.0;
      this._spriteDefaults[asset.spritePath] = {
        baseScale: Number(baseScale.toFixed(3)),
        defaultX: Number(defaultX.toFixed(3)),
        defaultY: Number(defaultY.toFixed(3)),
      };
      this._closeSpriteDefaultsMenu();
      await this._persistSpriteDefaults();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      this._showStatus(
        `Saved defaults for "${asset.label}" (1.00 = ${baseScale.toFixed(2)}x, X=${defaultX}, Y=${defaultY}).`,
        'success'
      );
    });

    menu.querySelector('#ctx-reset').addEventListener('click', async () => {
      delete this._spriteDefaults[asset.spritePath];
      this._closeSpriteDefaultsMenu();
      await this._persistSpriteDefaults();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      this._showStatus(`Reset defaults for "${asset.label}" to 1.00x, X=0, Y=0.`, 'info');
    });

    menu.querySelector('#ctx-cancel').addEventListener('click', () => {
      this._closeSpriteDefaultsMenu();
    });
  }

  // ---------------------------------------------------------------------------
  // Sprite Asset Auto-Discovery (glow_ prefix paired automatically)
  // ---------------------------------------------------------------------------
  async _fetchSpriteCatalog() {
    if (typeof fetch !== 'function') return;
    try {
      const res = await fetch('./api/sprites', { cache: 'no-cache' });
      if (!res.ok) return;
      const data = await res.json();
      if (data && Array.isArray(data.sprites) && data.sprites.length > 0) {
        this._spriteCatalog = data.sprites.map((s) => ({
          ...s,
          defaultFrames: /^(banner|tree)_\d+/i.test(s.filename) ? 4 : 1,
        }));
        if (this._isVisible) {
          this._renderLayerInspector();
        }
      }
    } catch {
      // Static server without /api/sprites: keep FALLBACK_SPRITE_CATALOG
    }
  }

  _findCatalogAsset(spritePath) {
    if (!spritePath) return null;
    return this._spriteCatalog.find((s) => s.spritePath === spritePath) || null;
  }

  // ---------------------------------------------------------------------------
  // Database & Hierarchy Helpers
  // ---------------------------------------------------------------------------
  _getDb() {
    return this._crud._db;
  }

  _getEnvironments() {
    return this._crud.readAll('world_environments');
  }

  _getPinnedTitleEnv() {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(TITLE_ENV_STORAGE_KEY) || null;
  }

  _setPinnedTitleEnv(envKey) {
    if (typeof localStorage === 'undefined') return;
    if (envKey) {
      localStorage.setItem(TITLE_ENV_STORAGE_KEY, envKey);
    } else {
      localStorage.removeItem(TITLE_ENV_STORAGE_KEY);
    }
    if (this._channel) {
      this._channel.postMessage({
        type: 'TITLE_ENV_CHANGED',
        source: 'devtools',
        environmentKey: envKey || null,
      });
    }
  }

  _loadDraftLayersFromDb() {
    if (!this._selectedEnvKey) {
      this._draftLayers = [];
      this._selectedLayerId = null;
      if (!this._draftGroundModel) {
        this._draftGroundModel = 'FLAT_GROUND';
      }
      return;
    }
    const envRow = this._crud.readOne('world_environments', { environment_key: this._selectedEnvKey });
    const envTags = envRow ? parseListField(envRow.ambient_tags) : [];
    this._draftGroundModel = envTags.includes(GROUND_COBBLESTONE_TAG)
      ? 'COBBLESTONE_STREET'
      : 'FLAT_GROUND';

    const rows = this._getDb().query(
      `SELECT * FROM world_environment_layers
       WHERE environment_key = ?
       ORDER BY z_depth DESC, sort_order ASC, layer_id ASC;`,
      [this._selectedEnvKey]
    );
    this._draftLayers = rows.map((r) => ({
      row: {
        parent_layer_id: null,
        glow_enabled: 1,
        frame_count: 1,
        anim_fps: 6.0,
        ...r,
      },
      isNew: false,
      isDirty: false,
    }));
    if (
      !this._selectedLayerId ||
      !this._draftLayers.some((d) => d.row.layer_id === this._selectedLayerId)
    ) {
      this._selectedLayerId = this._draftLayers.length > 0 ? this._draftLayers[0].row.layer_id : null;
    }
  }

  _nextScopedLayerId(envKey) {
    let idx = 1;
    const existing = new Set(this._draftLayers.map((d) => d.row.layer_id));
    while (idx < 999) {
      const candidate = `${envKey}_L${String(idx).padStart(2, '0')}`;
      if (!existing.has(candidate)) return candidate;
      idx++;
    }
    return `${envKey}_L99`;
  }

  /**
   * Return IDs of all descendants of layerId so parent selector never allows cycles.
   */
  _getDescendantIds(layerId) {
    const descendants = new Set();
    let added = true;
    while (added) {
      added = false;
      for (const d of this._draftLayers) {
        const pid = d.row.parent_layer_id;
        const id = d.row.layer_id;
        if (pid && (pid === layerId || descendants.has(pid)) && !descendants.has(id)) {
          descendants.add(id);
          added = true;
        }
      }
    }
    return descendants;
  }

  /**
   * Resolve world transforms across all draft layers (ignoring visibility filters) for attach/detach math.
   */
  _resolveDraftWorldMap() {
    const allRows = this._draftLayers.map((d) => ({ ...d.row, is_enabled: 1, schema_status: 'DRAFT', allowed_times_of_day: null, allowed_weathers: null, required_world_tags: null, forbidden_world_tags: null }));
    const resolved = ClockAndWeatherSys.filterLayers(allRows, {
      timeOfDayKey: this._simTimeKey,
      weatherKey: this._simWeatherKey,
    });
    return new Map(resolved.map((r) => [r.layer_id, r]));
  }

  // ---------------------------------------------------------------------------
  // Shell & Sub-Renders
  // ---------------------------------------------------------------------------
  _renderShell() {
    this._container.innerHTML = `
      <div class="env-studio">
        <section class="devtools-card env-studio-stage-card">
          <div class="devtools-card-header">
            <h2 class="env-label-with-tip">
              Live 2.5D Viewport
              ${renderTip('Dashed amber box shows the exact locked 16:9 area players see on any window size. The outer shaded margin lets you see off-screen edges while placing sprites.')}
            </h2>
            <span id="env-studio-readout" class="fk-badge"></span>
          </div>
          <div id="env-studio-viewport" class="env-studio-viewport"></div>
          <div class="env-stage-footer-bar">
            <div class="env-actions-drawer is-collapsed" id="env-actions-drawer">
              <button
                type="button"
                id="env-btn-toggle-actions"
                class="env-actions-arrow"
                title="Expand or collapse floating layer action buttons"
                aria-expanded="false"
              >&#9664; Actions</button>
              <div class="devtools-actions env-actions-tray" id="env-actions-tray">
                <button type="button" id="env-btn-add-layer" title="Add a new sprite layer to this environment">+ New Layer</button>
                <button type="button" id="lyr-btn-save" class="primary" title="Save ONLY the currently selected layer to the database" disabled>Save Layer</button>
                <button type="button" id="lyr-btn-duplicate" title="Clone the selected layer (saved or unsaved)" disabled>Duplicate</button>
                <button type="button" id="lyr-btn-delete" class="danger" title="Delete the currently selected layer" disabled>Delete</button>
                <button type="button" id="env-btn-save-all" class="primary" title="Save ALL unsaved or reordered layers in this environment at once" disabled>Save All (0)</button>
                <button type="button" id="env-btn-revert-layers" title="Discard all unsaved layer edits and reload from database">Revert Unsaved</button>
              </div>
            </div>
          </div>
        </section>

        <div class="devtools-toolbar env-studio-topbar" id="env-studio-topbar"></div>

        <div id="env-studio-status" class="devtools-status devtools-status-info" hidden></div>

        <div class="env-studio-grid">
          <section class="devtools-card" id="env-studio-sim-panel"></section>
          <section class="devtools-card" id="env-studio-light-panel"></section>
          <section class="devtools-card env-studio-layers-card">
            <div class="devtools-card-header">
              <h2 class="env-label-with-tip">
                2D Sprite Scene Layers
                ${renderTip('Drag layers up to move in front or down to move to back. Click any number badge to type an exact value.')}
              </h2>
            </div>
            <div class="env-studio-layers-split">
              <div id="env-studio-layer-list" class="env-studio-layer-list"></div>
              <div id="env-studio-layer-inspector" class="env-studio-layer-inspector"></div>
            </div>
          </section>
        </div>
      </div>
    `;

    const drawerEl = this._container.querySelector('#env-actions-drawer');
    const toggleActionsBtn = this._container.querySelector('#env-btn-toggle-actions');
    if (drawerEl && toggleActionsBtn) {
      toggleActionsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const collapsed = drawerEl.classList.toggle('is-collapsed');
        toggleActionsBtn.innerHTML = collapsed ? '&#9664; Actions' : '&#9654; Actions';
        toggleActionsBtn.setAttribute('aria-expanded', String(!collapsed));
      });
    }

    this._container.querySelector('#env-btn-add-layer').addEventListener('click', () => {
      this._handleAddDraftLayer();
    });
    this._container.querySelector('#lyr-btn-save').addEventListener('click', () => {
      const draft = this._draftLayers.find((d) => d.row.layer_id === this._selectedLayerId);
      if (draft) this._saveSingleDraft(draft);
    });
    this._container.querySelector('#lyr-btn-duplicate').addEventListener('click', () => {
      const draft = this._draftLayers.find((d) => d.row.layer_id === this._selectedLayerId);
      if (draft) this._duplicateDraft(draft);
    });
    this._container.querySelector('#lyr-btn-delete').addEventListener('click', () => {
      const draft = this._draftLayers.find((d) => d.row.layer_id === this._selectedLayerId);
      if (draft) this._deleteSingleDraft(draft);
    });
    this._container.querySelector('#env-btn-save-all').addEventListener('click', () => {
      this._handleSaveAllDirtyLayers();
    });
    this._container.querySelector('#env-btn-revert-layers').addEventListener('click', () => {
      this._loadDraftLayersFromDb();
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      this._showStatus('Reverted unsaved layer drafts back to saved database state.', 'info');
    });
  }

  _renderEnvToolbar(envs, pinnedEnv) {
    const bar = this._container.querySelector('#env-studio-topbar');
    if (!bar) return;

    const optionsHtml = [
      `<option value="">(None / Empty 3D Stage)</option>`,
      ...envs.map(
        (e) =>
          `<option value="${escapeHtml(e.environment_key)}" ${
            e.environment_key === this._selectedEnvKey ? 'selected' : ''
          }>${escapeHtml(e.display_name || e.environment_key)}${
            e.environment_key === pinnedEnv ? ' [TITLE]' : ''
          }</option>`
      ),
    ].join('');

    const isPinned = Boolean(this._selectedEnvKey && this._selectedEnvKey === pinnedEnv);
    const activeGround = this._draftGroundModel || 'FLAT_GROUND';

    bar.innerHTML = `
      <div class="env-studio-bar-group">
        <label class="devtools-field-inline">
          <span class="env-label-with-tip">Environment ${renderTip('Select which ENV_<NN> scene you are editing.')}</span>
          <select id="env-select-key">${optionsHtml}</select>
        </label>
        <button type="button" id="env-btn-pin-title" ${!this._selectedEnvKey ? 'disabled' : ''}>
          ${isPinned ? 'Pinned on Title' : 'Pin to Title'}
        </button>
        <label class="devtools-field-inline">
          <span class="env-label-with-tip">Street Mesh ${renderTip('Switch between flat weathered earth or the 3D cobblestone road + raised 0.20m stone sidewalk curb.')}</span>
          <select id="env-select-ground">
            <option value="FLAT_GROUND" ${activeGround === 'FLAT_GROUND' ? 'selected' : ''}>Flat Earth Ground</option>
            <option value="COBBLESTONE_STREET" ${activeGround === 'COBBLESTONE_STREET' ? 'selected' : ''}>3D Cobble Road + Curb</option>
          </select>
        </label>
        <button type="button" id="env-btn-save-ground" ${!this._selectedEnvKey ? 'disabled' : ''}>Save Ground</button>
        <details class="env-quick-create">
          <summary>+ New ENV</summary>
          <div class="env-quick-create-pop">
            <input type="text" id="env-new-key" placeholder="ENV_01" maxlength="32" />
            <input type="text" id="env-new-name" placeholder="Display Name" maxlength="80" />
            <button type="button" id="env-btn-create-env" class="primary">Create</button>
          </div>
        </details>
      </div>

      <div class="env-studio-bar-group">
        <label class="env-inline-check">
          <input type="checkbox" id="env-chk-livesync" ${this._liveSyncEnabled ? 'checked' : ''} />
          <span class="env-label-with-tip">Live Title Sync ${renderTip('Mirror your current preview onto the Game tab Title Screen in real time.')}</span>
        </label>
        <button type="button" id="env-btn-reset-sim">
          Reset Sim (${TITLE_DEFAULT_TIME_KEY} + ${TITLE_DEFAULT_WEATHER_KEY})
        </button>
      </div>
    `;

    bar.querySelector('#env-select-key').addEventListener('change', (e) => {
      this._selectedEnvKey = e.target.value || null;
      this._loadDraftLayersFromDb();
      this._renderEnvToolbar(this._getEnvironments(), this._getPinnedTitleEnv());
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
    });

    bar.querySelector('#env-btn-pin-title').addEventListener('click', () => {
      if (!this._selectedEnvKey) return;
      this._setPinnedTitleEnv(this._selectedEnvKey);
      this._renderEnvToolbar(this._getEnvironments(), this._getPinnedTitleEnv());
      this._applyAndBroadcastPreview();
      this._showStatus(`Pinned "${this._selectedEnvKey}" as the Title Screen environment.`, 'success');
    });

    bar.querySelector('#env-select-ground').addEventListener('change', (e) => {
      const nextModel = e.target.value;
      if (ALLOWED_GROUND_MODELS.includes(nextModel)) {
        this._draftGroundModel = nextModel;
        this._applyAndBroadcastPreview();
      }
    });

    bar.querySelector('#env-btn-save-ground').addEventListener('click', () => {
      if (!this._selectedEnvKey) return;
      try {
        const envRow = this._crud.readOne('world_environments', { environment_key: this._selectedEnvKey });
        if (!envRow) return;
        const tags = parseListField(envRow.ambient_tags).filter((t) => t !== GROUND_COBBLESTONE_TAG);
        if (this._draftGroundModel === 'COBBLESTONE_STREET') {
          tags.push(GROUND_COBBLESTONE_TAG);
        }
        this._crud.update(
          'world_environments',
          { environment_key: this._selectedEnvKey },
          { ...envRow, ambient_tags: JSON.stringify(tags) }
        );
        this._onDataChanged?.();
        this._applyAndBroadcastPreview();
        this._showStatus(`Saved street model "${this._draftGroundModel}" onto "${this._selectedEnvKey}".`, 'success');
      } catch (err) {
        this._showStatus(err.message, 'error');
      }
    });

    bar.querySelector('#env-btn-create-env').addEventListener('click', () => {
      const rawKey = bar.querySelector('#env-new-key').value.trim();
      const rawName = bar.querySelector('#env-new-name').value.trim();
      if (!rawKey || !rawName) {
        this._showStatus('Provide both an ENV_<NN> ID and a display name.', 'error');
        return;
      }
      try {
        const created = this._crud.create('world_environments', {
          environment_key: rawKey,
          display_name: rawName,
          ambient_tags: '[]',
          weather_key: null,
        });
        this._selectedEnvKey = created.environment_key;
        if (!this._getPinnedTitleEnv()) {
          this._setPinnedTitleEnv(created.environment_key);
        }
        this._loadDraftLayersFromDb();
        this._onDataChanged?.();
        this.refresh();
        this._showStatus(`Created environment "${created.environment_key}".`, 'success');
      } catch (err) {
        this._showStatus(err.message, 'error');
      }
    });

    bar.querySelector('#env-chk-livesync').addEventListener('change', (e) => {
      this._liveSyncEnabled = e.target.checked;
      if (this._liveSyncEnabled) {
        this._applyAndBroadcastPreview();
      } else if (this._channel) {
        this._channel.postMessage({ type: 'ENV_SANDBOX_RESET', source: 'devtools' });
      }
    });

    bar.querySelector('#env-btn-reset-sim').addEventListener('click', () => {
      this._stopAutoCycle();
      this._simTimeKey = TITLE_DEFAULT_TIME_KEY;
      this._simWeatherKey = TITLE_DEFAULT_WEATHER_KEY;
      this._simWorldTags = [];
      this._visualOverrides = {};
      this._renderSimulatorControls();
      this._renderLightingControls();
      this._renderLayerList();
      this._applyAndBroadcastPreview({ resetTitle: true });
      this._showStatus(
        `Reset simulator to default (${TITLE_DEFAULT_TIME_KEY} + ${TITLE_DEFAULT_WEATHER_KEY}).`,
        'info'
      );
    });
  }

  // ---------------------------------------------------------------------------
  // Panel A: Atmosphere Simulator (Organized with Header Sections & Tooltips)
  // ---------------------------------------------------------------------------
  _renderSimulatorControls() {
    const panel = this._container.querySelector('#env-studio-sim-panel');
    if (!panel) return;

    const timeOpts = WORLD_TIME_CYCLES_DATA.map(
      (t) =>
        `<option value="${t.time_of_day_key}" ${
          t.time_of_day_key === this._simTimeKey ? 'selected' : ''
        }>${t.sort_order}. ${escapeHtml(t.display_name)}</option>`
    ).join('');

    const weatherOpts = WORLD_WEATHERS_DATA.map(
      (w) =>
        `<option value="${w.weather_key}" ${
          w.weather_key === this._simWeatherKey ? 'selected' : ''
        }>${escapeHtml(w.display_name)}</option>`
    ).join('');

    const tagChips = this._simWorldTags
      .map(
        (tag) =>
          `<button type="button" class="env-tag-chip" data-remove-tag="${escapeHtml(tag)}" title="Click to remove">${escapeHtml(tag)} &times;</button>`
      )
      .join('');

    panel.innerHTML = `
      <div class="devtools-card-header">
        <h2 class="env-label-with-tip">
          Atmosphere Simulator
          ${renderTip('Temporary sandbox controls to preview time, weather, and world tags without overwriting game presets.')}
        </h2>
      </div>

      <div class="env-sim-stack">
        <div class="env-section-block">
          <h3 class="env-section-heading">Clock &amp; Cycle</h3>
          <label class="env-form-row">
            <span class="env-label-with-tip">Time of Day ${renderTip('Preview any of the 12 daily lighting phases. Default Title Screen time is SUNSET.')}</span>
            <select id="env-sim-time">${timeOpts}</select>
          </label>
          <div class="devtools-actions">
            <button type="button" id="env-btn-step-time">Next Phase</button>
            <button type="button" id="env-btn-autocycle">
              ${this._autoCycleTimer ? 'Stop 24h Loop' : 'Auto-Cycle 24h'}
            </button>
          </div>
        </div>

        <div class="env-section-block">
          <h3 class="env-section-heading">Weather &amp; Storm</h3>
          <label class="env-form-row">
            <span class="env-label-with-tip">Weather State ${renderTip('Preview fog, wetness, wind speed, rain, or snow. Default Title Screen weather is PARTLY_CLOUDY.')}</span>
            <select id="env-sim-weather">${weatherOpts}</select>
          </label>
          <div class="devtools-actions">
            <button type="button" id="env-btn-lightning">Flash Lightning</button>
          </div>
        </div>

        <div class="env-section-block">
          <h3 class="env-section-heading">
            <span class="env-label-with-tip">World Tags ${renderTip('Simulate active TAG_* flags in memory to test conditional sprites that appear or hide based on story state.')}</span>
          </h3>
          <div class="env-tag-input-row">
            <input type="text" id="env-sim-tag-input" placeholder="TAG_RITUAL_WARD" />
            <button type="button" id="env-btn-add-tag">Add</button>
          </div>
          <div class="env-tag-chips">${tagChips || '<span class="env-muted">No simulated tags</span>'}</div>
        </div>
      </div>
    `;

    panel.querySelector('#env-sim-time').addEventListener('change', (e) => {
      this._simTimeKey = e.target.value;
      this._renderLightingControls();
      this._renderLayerList();
      this._applyAndBroadcastPreview();
    });

    panel.querySelector('#env-btn-step-time').addEventListener('click', () => {
      this._stepTimeCycle();
    });

    panel.querySelector('#env-btn-autocycle').addEventListener('click', () => {
      if (this._autoCycleTimer) {
        this._stopAutoCycle();
      } else {
        this._autoCycleTimer = setInterval(() => this._stepTimeCycle(), 2400);
      }
      this._renderSimulatorControls();
    });

    panel.querySelector('#env-sim-weather').addEventListener('change', (e) => {
      this._simWeatherKey = e.target.value;
      this._renderLightingControls();
      this._renderLayerList();
      this._applyAndBroadcastPreview();
    });

    panel.querySelector('#env-btn-lightning').addEventListener('click', () => {
      this._renderer?.triggerLightningFlash(0.95);
      if (this._liveSyncEnabled && this._channel) {
        this._channel.postMessage({
          type: 'ENV_SANDBOX_LIGHTNING',
          source: 'devtools',
          strength: 0.95,
        });
      }
    });

    const addTag = () => {
      const inp = panel.querySelector('#env-sim-tag-input');
      const raw = inp.value.trim().toUpperCase().replace(/[\s-]+/g, '_');
      if (!raw) return;
      const formatted = raw.startsWith('TAG_') ? raw : `TAG_${raw}`;
      if (!this._simWorldTags.includes(formatted)) {
        this._simWorldTags.push(formatted);
      }
      inp.value = '';
      this._renderSimulatorControls();
      this._renderLayerList();
      this._applyAndBroadcastPreview();
    };

    panel.querySelector('#env-btn-add-tag').addEventListener('click', addTag);
    panel.querySelector('#env-sim-tag-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addTag();
      }
    });

    panel.querySelectorAll('[data-remove-tag]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const t = chip.getAttribute('data-remove-tag');
        this._simWorldTags = this._simWorldTags.filter((x) => x !== t);
        this._renderSimulatorControls();
        this._renderLayerList();
        this._applyAndBroadcastPreview();
      });
    });
  }

  _stepTimeCycle() {
    const idx = WORLD_TIME_CYCLES_DATA.findIndex((t) => t.time_of_day_key === this._simTimeKey);
    const nextIdx = (idx + 1) % WORLD_TIME_CYCLES_DATA.length;
    this._simTimeKey = WORLD_TIME_CYCLES_DATA[nextIdx].time_of_day_key;
    this._renderSimulatorControls();
    this._renderLightingControls();
    this._renderLayerList();
    this._applyAndBroadcastPreview();
  }

  _stopAutoCycle() {
    if (this._autoCycleTimer !== null) {
      clearInterval(this._autoCycleTimer);
      this._autoCycleTimer = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Panel B: Color & Shader Lighting Overrides (10-Step + Click-to-Type)
  // ---------------------------------------------------------------------------
  _renderLightingControls() {
    const panel = this._container.querySelector('#env-studio-light-panel');
    if (!panel) return;

    const baseline = AtmosphereRenderer.computePresetBaseline(
      this._simTimeKey,
      this._simWeatherKey
    );
    const effective = { ...baseline, ...this._visualOverrides };
    const overrideCount = Object.keys(this._visualOverrides).length;

    const colorFields = [
      ['skyZenith', 'Sky Zenith', 'Top sky dome color.'],
      ['skyMid', 'Sky Midtone', 'Middle transition band of the sky dome (carries subtle twilight blue-violet at sunset).'],
      ['skyHorizon', 'Sky Horizon', 'Lower horizon band color.'],
      ['horizonGlow', 'Horizon Glow', 'Central sun/moon glow wash near horizon.'],
      ['fogColor', 'Depth Fog', 'Exponential distance fog tint applied to deeper Z-planes.'],
      ['ambientColor', 'Ambient Bleed', 'Global ambient fill color bleeding onto all 2D sprites.'],
      ['dirColor', 'Key Light', 'Directional sun or moon light color.'],
      ['groundColor', 'Earth Tint', 'Base ground plane color when using Flat Earth mode.'],
    ];

    const sliderFields = [
      ['ambientIntensity', 'Ambient Level', 'Overall brightness of ambient light bleeding onto sprites.', 0, 2.5, 2, 0, 4],
      ['dirIntensity', 'Key Level', 'Directional sun/moon light strength.', 0, 2.5, 2, 0, 4],
      ['lanternFactor', 'Night Glow', 'Global strength of emissive glow_ masks and point lights (0 = Day, 1 = Full Night).', 0, 1.0, 2, 0, 1],
      ['fogDensity', 'Fog Density', 'Thickness of 3D depth fog across Z-planes.', 0, 0.15, 3, 0, 0.25],
      ['wetness', 'Wetness', 'Ground specular sheen and puddle reflection strength.', 0, 1.0, 2, 0, 1],
      ['wind', 'Wind Speed', 'Global wind speed driving banner FPS, mist drift, and foliage sway.', 0, 1.2, 2, 0, 2],
      ['mistOpacity', 'Mist Layers', 'Opacity of drifting translucent mist sheets between Z-planes.', 0, 1.0, 2, 0, 1],
      ['precipDensity', 'Rain / Snow', 'Density of falling precipitation particles.', 0, 1.0, 2, 0, 1],
    ];

    panel.innerHTML = `
      <div class="devtools-card-header">
        <h2 class="env-label-with-tip">
          Lighting &amp; Shaders (${overrideCount})
          ${renderTip('Experiment with custom colors and shader levels. Click any number badge to type an exact value.')}
        </h2>
        <div class="devtools-actions">
          <button type="button" id="env-btn-copy-light">Copy JSON</button>
          <button type="button" id="env-btn-clear-light" ${overrideCount === 0 ? 'disabled' : ''}>Reset</button>
        </div>
      </div>

      <div class="env-section-block">
        <h3 class="env-section-heading">Palette Colors</h3>
        <div class="env-color-grid">
          ${colorFields
            .map(
              ([key, label, tip]) => `
              <label class="env-color-item ${this._visualOverrides[key] !== undefined ? 'is-overridden' : ''}">
                <span class="env-label-with-tip">${label} ${renderTip(tip)}</span>
                <div class="env-color-pair">
                  <input type="color" data-light-color="${key}" value="${effective[key]}" />
                  <code data-light-hex="${key}">${effective[key]}</code>
                </div>
              </label>
            `
            )
            .join('')}
        </div>
      </div>

      <div class="env-section-block">
        <h3 class="env-section-heading">Shader &amp; Weather Levels</h3>
        <div class="env-slider-list">
          <label class="env-form-row">
            <span class="env-label-with-tip">Precipitation Mode ${renderTip('Override particle type (NONE, RAIN, or SNOW).')}</span>
            <select id="env-light-precip-type">
              ${['NONE', 'RAIN', 'SNOW']
                .map((p) => `<option value="${p}" ${effective.precipType === p ? 'selected' : ''}>${p}</option>`)
                .join('')}
            </select>
          </label>

          ${sliderFields
            .map(([key, label, tip, min, max, decimals, hMin, hMax]) =>
              renderSnapControl({
                id: `env-lgt-${key}`,
                label,
                tip,
                value: effective[key],
                min,
                max,
                decimals,
                hardMin: hMin,
                hardMax: hMax,
                isOverridden: this._visualOverrides[key] !== undefined,
              })
            )
            .join('')}
        </div>
      </div>
    `;

    panel.querySelectorAll('[data-light-color]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const key = inp.getAttribute('data-light-color');
        this._visualOverrides[key] = inp.value;
        const codeEl = panel.querySelector(`[data-light-hex="${key}"]`);
        if (codeEl) codeEl.textContent = inp.value;
        inp.closest('.env-color-item')?.classList.add('is-overridden');
        const clearBtn = panel.querySelector('#env-btn-clear-light');
        if (clearBtn) clearBtn.disabled = false;
        this._applyAndBroadcastPreview();
      });
    });

    for (const [key] of sliderFields) {
      bindSnapControl(panel, `env-lgt-${key}`, (val, wrap) => {
        this._visualOverrides[key] = val;
        wrap.classList.add('is-overridden');
        const clearBtn = panel.querySelector('#env-btn-clear-light');
        if (clearBtn) clearBtn.disabled = false;
        this._applyAndBroadcastPreview();
      });
    }

    panel.querySelector('#env-light-precip-type').addEventListener('change', (e) => {
      this._visualOverrides.precipType = e.target.value;
      this._renderLightingControls();
      this._applyAndBroadcastPreview();
    });

    panel.querySelector('#env-btn-clear-light').addEventListener('click', () => {
      this._visualOverrides = {};
      this._renderLightingControls();
      this._applyAndBroadcastPreview();
    });

    panel.querySelector('#env-btn-copy-light').addEventListener('click', async () => {
      const payload = JSON.stringify(
        {
          time_of_day_key: this._simTimeKey,
          weather_key: this._simWeatherKey,
          effective_lighting: { ...baseline, ...this._visualOverrides },
        },
        null,
        2
      );
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(payload);
        this._showStatus('Copied lighting recipe JSON to clipboard.', 'success');
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Panel C: Layer Hierarchy List & Redesigned Inspector
  // ---------------------------------------------------------------------------
  _renderLayerList() {
    const listEl = this._container.querySelector('#env-studio-layer-list');
    if (!listEl) return;

    if (!this._selectedEnvKey) {
      listEl.innerHTML = `<p class="env-muted">Create or select an environment (e.g. ENV_01) above to start adding sprites.</p>`;
      return;
    }

    if (this._draftLayers.length === 0) {
      listEl.innerHTML = `<p class="env-muted">No sprites in ${escapeHtml(this._selectedEnvKey)} yet. Click "+ New Layer" to add one.</p>`;
      return;
    }

    const snap = this._buildCurrentSnapshot();
    const visibleSet = new Set((snap.layers || []).map((l) => l.layer_id));
    const worldMap = this._resolveDraftWorldMap();

    // Order roots by world Z-depth (far to near) with attached children grouped right under their parent
    const byParent = new Map();
    const allIds = new Set(this._draftLayers.map((d) => d.row.layer_id));
    const roots = [];

    for (const d of this._draftLayers) {
      const pid = d.row.parent_layer_id;
      if (pid && allIds.has(pid) && pid !== d.row.layer_id) {
        if (!byParent.has(pid)) byParent.set(pid, []);
        byParent.get(pid).push(d);
      } else {
        roots.push(d);
      }
    }

    const sortDrafts = (arr) =>
      arr.sort((a, b) => {
        const planeIdxA = ALLOWED_DEPTH_PLANES.indexOf(a.row.depth_plane);
        const planeIdxB = ALLOWED_DEPTH_PLANES.indexOf(b.row.depth_plane);
        if (!a.row.parent_layer_id && !b.row.parent_layer_id && planeIdxA !== planeIdxB) {
          return (planeIdxA === -1 ? 99 : planeIdxA) - (planeIdxB === -1 ? 99 : planeIdxB);
        }
        const za = worldMap.get(a.row.layer_id)?._world_z_depth ?? Number(a.row.z_depth ?? 0.47);
        const zb = worldMap.get(b.row.layer_id)?._world_z_depth ?? Number(b.row.z_depth ?? 0.47);
        if (Math.abs(za - zb) > 1e-6) return za - zb; // Front-to-back: top = closest to camera
        return Number(a.row.sort_order ?? 0) - Number(b.row.sort_order ?? 0);
      });

    sortDrafts(roots);

    const ordered = [];
    const walk = (item, depth) => {
      ordered.push({ item, depth });
      const kids = byParent.get(item.row.layer_id);
      if (kids) {
        sortDrafts(kids);
        for (const k of kids) walk(k, depth + 1);
      }
    };
    for (const root of roots) walk(root, 0);

    listEl.innerHTML = ordered
      .map(({ item, depth }) => {
        const r = item.row;
        const isSel = r.layer_id === this._selectedLayerId;
        const badge = item.isNew ? 'NEW*' : item.isDirty ? 'UNSAVED*' : 'SAVED';
        const vis = visibleSet.has(r.layer_id) ? 'VIS' : 'HIDDEN';
        const assetMeta = this._findCatalogAsset(r.sprite_path);
        const planeLabel = DEPTH_PLANE_BANDS[r.depth_plane]?.label || r.depth_plane;
        const thumbHtml = r.sprite_path
          ? `<span class="env-list-thumb" style="background-image:url('${escapeHtml(r.sprite_path)}'); background-size:${Number(r.frame_count || 1) > 1 ? `${Number(r.frame_count) * 100}% 100%` : 'contain'};"></span>`
          : `<span class="env-list-thumb is-empty"></span>`;

        return `
          <div
            class="env-layer-item ${isSel ? 'is-selected' : ''} ${depth > 0 ? 'is-child' : ''}"
            style="margin-left:${depth * 12}px"
            draggable="true"
            data-select-layer="${escapeHtml(r.layer_id)}"
            data-depth-plane="${escapeHtml(r.depth_plane)}"
            data-parent-id="${escapeHtml(r.parent_layer_id || '')}"
          >
            <span class="env-drag-handle" title="Drag up to move in front, drag down to move to back">&#8942;&#8942;</span>
            ${thumbHtml}
            <div class="env-layer-item-body">
              <div class="env-layer-item-top">
                <strong>${depth > 0 ? '&#8627; ' : ''}${escapeHtml(r.display_name || assetMeta?.label || r.layer_id)}</strong>
                <span class="env-mini-badge ${item.isDirty || item.isNew ? 'is-warn' : ''}">${badge}</span>
              </div>
              <div class="env-layer-item-sub">
                <span>${escapeHtml(r.layer_id)}</span>
                <span>${escapeHtml(depth > 0 ? (Number(r.z_depth) <= 0 ? 'Front' : 'Behind') : planeLabel)} · ${vis}</span>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    let draggedLayerId = null;
    listEl.querySelectorAll('[data-select-layer]').forEach((el) => {
      el.addEventListener('click', () => {
        this._selectedLayerId = el.getAttribute('data-select-layer');
        this._renderLayerList();
        this._renderLayerInspector();
      });

      el.addEventListener('dragstart', (e) => {
        draggedLayerId = el.getAttribute('data-select-layer');
        el.classList.add('is-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', draggedLayerId);
        }
      });

      el.addEventListener('dragend', () => {
        draggedLayerId = null;
        listEl.querySelectorAll('.env-layer-item').forEach((itemEl) => {
          itemEl.classList.remove('is-dragging', 'is-drop-above', 'is-drop-below');
        });
      });

      el.addEventListener('dragover', (e) => {
        if (!draggedLayerId) return;
        const targetId = el.getAttribute('data-select-layer');
        if (!targetId || targetId === draggedLayerId) return;
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const insertBefore = e.clientY < rect.top + rect.height / 2;
        el.classList.toggle('is-drop-above', insertBefore);
        el.classList.toggle('is-drop-below', !insertBefore);
      });

      el.addEventListener('dragleave', () => {
        el.classList.remove('is-drop-above', 'is-drop-below');
      });

      el.addEventListener('drop', (e) => {
        e.preventDefault();
        const srcId = draggedLayerId || e.dataTransfer?.getData('text/plain');
        const targetId = el.getAttribute('data-select-layer');
        el.classList.remove('is-drop-above', 'is-drop-below');
        if (!srcId || !targetId || srcId === targetId) return;
        const rect = el.getBoundingClientRect();
        const insertBefore = e.clientY < rect.top + rect.height / 2;
        this._reorderLayerByDrag(srcId, targetId, insertBefore);
      });
    });
  }

  _renderLayerInspector() {
    const inspEl = this._container.querySelector('#env-studio-layer-inspector');
    if (!inspEl) return;

    const draft = this._draftLayers.find((d) => d.row.layer_id === this._selectedLayerId);
    const dirtyCount = this._draftLayers.filter((d) => d.isDirty || d.isNew).length;
    const saveBtn = this._container.querySelector('#lyr-btn-save');
    const dupBtn = this._container.querySelector('#lyr-btn-duplicate');
    const delBtn = this._container.querySelector('#lyr-btn-delete');
    const saveAllBtn = this._container.querySelector('#env-btn-save-all');
    if (saveBtn) {
      saveBtn.disabled = !draft;
      saveBtn.textContent = draft && (draft.isDirty || draft.isNew) ? 'Save Layer*' : 'Save Layer';
    }
    if (dupBtn) dupBtn.disabled = !draft;
    if (delBtn) delBtn.disabled = !draft;
    if (saveAllBtn) {
      saveAllBtn.disabled = dirtyCount === 0;
      saveAllBtn.textContent = `Save All (${dirtyCount})`;
    }

    if (!draft) {
      inspEl.innerHTML = `<p class="env-muted">Select a layer on the left or click "+ New Layer" to choose a visual sprite and position it.</p>`;
      return;
    }

    const r = draft.row;
    const isAttached = Boolean(r.parent_layer_id);
    const glowEnabled = Number(r.glow_enabled ?? 1) === 1;
    const swayEnabled = Number(r.sway_factor ?? 0) > 0;
    const frameCount = Math.max(1, Math.floor(Number(r.frame_count ?? 1)));

    // Valid parent choices (exclude self and descendants to prevent circular attachment)
    const descendants = this._getDescendantIds(r.layer_id);
    const parentChoices = this._draftLayers.filter(
      (d) => d.row.layer_id !== r.layer_id && !descendants.has(d.row.layer_id)
    );

    const selectedCatalog = this._findCatalogAsset(r.sprite_path);
    const hasPairedGlowFile = Boolean(selectedCatalog?.hasGlow || r.emissive_path);

    const spriteGalleryHtml = this._spriteCatalog
      .map((asset) => {
        const isCurrent = r.sprite_path === asset.spritePath;
        const isStrip = asset.defaultFrames > 1;
        const bgSize = isStrip ? `${asset.defaultFrames * 100}% 100%` : 'contain';
        const bgPos = isStrip ? 'left center' : 'center bottom';
        const def = this._spriteDefaults[asset.spritePath];
        const hasDef = def && (Number(def.baseScale ?? 1) !== 1 || Number(def.defaultX ?? 0) !== 0 || Number(def.defaultY ?? 0) !== 0);
        return `
          <button
            type="button"
            class="env-sprite-card ${isCurrent ? 'is-selected' : ''}"
            data-pick-sprite="${escapeHtml(asset.spritePath)}"
            title="${escapeHtml(asset.filename)} (Right-click to set default scale & X/Y offset)"
          >
            <span
              class="env-sprite-thumb"
              style="background-image:url('${escapeHtml(asset.spritePath)}'); background-size:${bgSize}; background-position:${bgPos};"
            ></span>
            <span class="env-sprite-name">${escapeHtml(asset.label)}</span>
            <span class="env-sprite-tags">
              ${asset.hasGlow ? '<em class="env-tag-glow">GLOW</em>' : ''}
              ${isStrip ? `<em class="env-tag-frames">${asset.defaultFrames}F</em>` : ''}
              ${hasDef ? `<em class="env-tag-def">${formatNumDisplay(def.baseScale ?? 1, 2)}x</em>` : ''}
            </span>
          </button>
        `;
      })
      .join('');

    inspEl.innerHTML = `
      <div class="env-inspector-form">

        <!-- SECTION 1: IDENTITY & ATTACHMENT -->
        <div class="env-section-block">
          <h3 class="env-section-heading">1. Layer &amp; Parent Attachment</h3>

          <label class="env-form-row">
            <span class="env-label-with-tip">Display Name ${renderTip('Human-readable label shown in the hierarchy list and attachment dropdown (e.g. Left House, Front Lamppost).')}</span>
            <input type="text" id="lyr-name" value="${escapeHtml(r.display_name)}" placeholder="e.g. Left Lamppost" />
          </label>

          <div class="env-inspector-row-3">
            <label class="env-form-row">
              <span class="env-label-with-tip">Attach to Sprite ${renderTip('Link this sprite (like a banner) to a parent sprite (like a house or lamppost) so moving or scaling the parent automatically moves and scales this sprite with it.')}</span>
              <select id="lyr-parent">
                <option value="">(None - Independent Layer)</option>
                ${parentChoices
                  .map(
                    (p) =>
                      `<option value="${escapeHtml(p.row.layer_id)}" ${
                        r.parent_layer_id === p.row.layer_id ? 'selected' : ''
                      }>${escapeHtml(p.row.display_name || p.row.layer_id)}</option>`
                  )
                  .join('')}
              </select>
            </label>

            ${
              isAttached
                ? `<label class="env-form-row">
                    <span class="env-label-with-tip">Order on Parent ${renderTip('Place attached child sprite in front of or behind its parent sprite.')}</span>
                    <select id="lyr-parent-order">
                      <option value="-0.01" ${Number(r.z_depth) <= 0 ? 'selected' : ''}>In Front of Parent</option>
                      <option value="0.01" ${Number(r.z_depth) > 0 ? 'selected' : ''}>Behind Parent</option>
                    </select>
                  </label>`
                : `<label class="env-form-row">
                    <span class="env-label-with-tip">Depth Plane ${renderTip('Constrained depth band: FG_NEAR/MID/FAR (close 3-sub-layer foreground), STAGE (street & characters), STRUCTURES (buildings & stalls), NEAR_BG, FAR_BG, HORIZON. Drag layers up/down in the hierarchy list to reorder.')}</span>
                    <select id="lyr-plane">
                      ${ALLOWED_DEPTH_PLANES.map(
                        (p) =>
                          `<option value="${p}" ${r.depth_plane === p ? 'selected' : ''}>${escapeHtml(
                            DEPTH_PLANE_BANDS[p]?.label || p
                          )}</option>`
                      ).join('')}
                    </select>
                  </label>`
            }

            <label class="env-form-row">
              <span class="env-label-with-tip">Status ${renderTip('Publication status (DEPRECATED layers are hidden in game).')}</span>
              <select id="lyr-status">
                ${ALLOWED_SCHEMA_STATUSES.map(
                  (s) => `<option value="${s}" ${r.schema_status === s ? 'selected' : ''}>${s}</option>`
                ).join('')}
              </select>
            </label>
          </div>

          ${
            isAttached
              ? `<div class="env-attach-presets">
                  <span class="env-label-with-tip">Quick Mount Presets ${renderTip('One-click relative offsets tuned for hanging banners onto lampposts or houses.')}</span>
                  <button type="button" data-mount-preset="lamppost">Lamppost Crossbar</button>
                  <button type="button" data-mount-preset="house-right">House Upper-Right</button>
                  <button type="button" data-mount-preset="center-front">Parent Center</button>
                </div>`
              : ''
          }
        </div>

        <!-- SECTION 2: VISUAL SPRITE ASSET PICKER -->
        <div class="env-section-block">
          <div class="env-section-head-row">
            <h3 class="env-section-heading">
              <span class="env-label-with-tip">
                2. Sprite Asset
                ${renderTip('Click an asset thumbnail to assign it. Matching glow_<name>.png files are paired automatically without entering file paths.')}
              </span>
            </h3>
            <button type="button" class="env-mini-btn" id="lyr-btn-refresh-assets">Refresh Assets</button>
          </div>
          <div class="env-sprite-gallery">${spriteGalleryHtml}</div>
        </div>

        <!-- SECTION 3: POSITION & SCALE -->
        <div class="env-section-block">
          <h3 class="env-section-heading">
            3. ${isAttached ? 'Relative Offset &amp; Scale (Attached to Parent)' : 'Position &amp; Scale'}
          </h3>

          <div class="env-transform-grid">
            ${renderSnapControl({
              id: 'lyr-x',
              label: isAttached ? 'Relative X Offset' : 'X Offset',
              tip: isAttached
                ? 'Horizontal offset from parent center (scales automatically with parent).'
                : 'Horizontal position across the stage (-8 Left to +8 Right).',
              value: r.x_offset,
              min: isAttached ? -2.5 : -8.0,
              max: isAttached ? 2.5 : 8.0,
              decimals: 2,
              hardMin: -30,
              hardMax: 30,
              nudgeStep: 0.01,
            })}

            ${renderSnapControl({
              id: 'lyr-y',
              label: isAttached ? 'Relative Y Offset' : 'Y Offset',
              tip: isAttached
                ? 'Vertical height on parent sprite (0 = parent base, ~0.95 = lamppost crossbar, ~1.05 = house upper bay).'
                : 'Vertical elevation (0.00 = roadbed, 0.20 = top of raised stone sidewalk).',
              value: r.y_offset,
              min: isAttached ? -1.0 : -1.0,
              max: isAttached ? 2.5 : 4.0,
              decimals: 2,
              hardMin: -15,
              hardMax: 20,
              nudgeStep: 0.01,
            })}

            ${renderSnapControl({
              id: 'lyr-scale',
              label: isAttached ? 'Relative Scale' : 'Scale',
              tip: isAttached
                ? 'Size multiplier relative to parent sprite (slider steps by 0.25; use -0.01/+0.01 or click number for exact values).'
                : 'Overall sprite size multiplier (slider steps by 0.25; use -0.01/+0.01 or click number for exact values).',
              value: r.scale,
              min: 0.25,
              max: isAttached ? 2.0 : 3.5,
              decimals: 2,
              hardMin: 0.02,
              hardMax: 12,
              fixedStep: 0.25,
              showTicks: false,
              nudgeStep: 0.01,
            })}
          </div>
        </div>

        <!-- SECTION 4: ANIMATION, NIGHT GLOW & WIND SWAY -->
        <div class="env-section-block">
          <h3 class="env-section-heading">4. Animation, Night Glow &amp; Wind Effects</h3>

          <div class="env-toggle-strip">
            <button
              type="button"
              class="env-toggle-btn ${glowEnabled ? 'is-on' : ''}"
              id="lyr-toggle-glow"
            >
              <span>Night Emissive Glow: <strong>${glowEnabled ? 'ON' : 'OFF'}</strong></span>
              ${renderTip(
                hasPairedGlowFile
                  ? 'Paired glow_ mask detected! Toggle OFF to disable glowing windows/lanterns and point light on this sprite at night.'
                  : 'Enable or disable night point-light glow on this sprite.'
              )}
            </button>

            <button
              type="button"
              class="env-toggle-btn ${swayEnabled ? 'is-on' : ''}"
              id="lyr-toggle-sway"
            >
              <span>Sway When Windy: <strong>${swayEnabled ? 'ON' : 'OFF'}</strong></span>
              ${renderTip('When enabled, reveals Wind Sway Strength so foliage, hanging signs, or lanterns gently sway with weather wind.')}
            </button>

            <button
              type="button"
              class="env-toggle-btn ${Number(r.casts_reflection ?? 1) === 1 ? 'is-on' : ''}"
              id="lyr-toggle-reflect"
            >
              <span>Wet Reflection: <strong>${Number(r.casts_reflection ?? 1) === 1 ? 'ON' : 'OFF'}</strong></span>
              ${renderTip('Projects a mirrored puddle reflection onto wet ground during rain and storms.')}
            </button>

            <button
              type="button"
              class="env-toggle-btn ${Number(r.flip_x ?? 0) === 1 ? 'is-on' : ''}"
              id="lyr-toggle-flip"
            >
              <span>Flip Horizontal: <strong>${Number(r.flip_x ?? 0) === 1 ? 'ON' : 'OFF'}</strong></span>
              ${renderTip('Mirror this sprite horizontally left-to-right (along with its glow mask and reflection).')}
            </button>

            <button
              type="button"
              class="env-toggle-btn ${Number(r.is_enabled ?? 1) === 1 ? 'is-on' : ''}"
              id="lyr-toggle-enabled"
            >
              <span>Visible: <strong>${Number(r.is_enabled ?? 1) === 1 ? 'ON' : 'OFF'}</strong></span>
              ${renderTip('Temporarily hide or enable this layer in the scene.')}
            </button>
          </div>

          <div class="env-transform-grid">
            ${renderSnapControl({
              id: 'lyr-frames',
              label: 'Frame Count',
              tip: 'Number of horizontal frames in the sprite image (1 = Static sprite, 4 = 4-frame repeating strip).',
              value: frameCount,
              min: 1,
              max: 11,
              decimals: 0,
              hardMin: 1,
              hardMax: 64,
            })}

            ${
              frameCount > 1
                ? renderSnapControl({
                    id: 'lyr-fps',
                    label: 'Base Anim FPS',
                    tip: 'Playback frames per second in calm weather (automatically speeds up during WINDY, SQUALL, and THUNDERSTORM).',
                    value: r.anim_fps ?? 6.0,
                    min: 0,
                    max: 20,
                    decimals: 1,
                    hardMin: 0,
                    hardMax: 60,
                  })
                : ''
            }

            ${
              swayEnabled
                ? renderSnapControl({
                    id: 'lyr-sway',
                    label: 'Wind Sway Strength',
                    tip: 'How strongly wind tilts/sways this sprite (0.2 = subtle lantern swing, 1.0+ = heavy foliage gusting).',
                    value: r.sway_factor,
                    min: 0.1,
                    max: 2.0,
                    decimals: 2,
                    hardMin: 0.05,
                    hardMax: 2.0,
                  })
                : ''
            }

            ${
              glowEnabled
                ? renderSnapControl({
                    id: 'lyr-lint',
                    label: 'Point Light Reach',
                    tip: 'Strength of dynamic 3D warm lantern light cast onto nearby sprites and cobblestones at dusk/night.',
                    value: r.light_intensity ?? 0,
                    min: 0,
                    max: 3.0,
                    decimals: 2,
                    hardMin: 0,
                    hardMax: 8,
                  })
                : ''
            }
          </div>

          ${
            glowEnabled
              ? `<div class="env-inline-color-bar">
                  <span class="env-label-with-tip">Night Light Tint ${renderTip('Color of the 3D point light and glow mask tint at dusk/night.')}</span>
                  <div class="env-color-pair">
                    <input type="color" id="lyr-lcolor" value="${escapeHtml(r.light_color || '#d99b43')}" />
                    <code id="lyr-lcolor-hex">${escapeHtml(r.light_color || '#d99b43')}</code>
                  </div>
                </div>`
              : ''
          }
        </div>

        <!-- SECTION 5: CONDITIONAL VISIBILITY FILTERS -->
        <details class="env-section-details">
          <summary class="env-section-heading">
            <span class="env-label-with-tip">
              5. Conditional Visibility Rules (Optional)
              ${renderTip('Restrict this sprite to appear only during certain times of day, weathers, or active story TAG_* flags.')}
            </span>
          </summary>
          <div class="env-details-body">
            <div class="env-inspector-row-2">
              <label class="env-form-row">
                <span class="env-label-with-tip">Allowed Times ${renderTip('Comma-separated time keys or tags (e.g. NIGHT, DUSK, WITCHING_HOUR). Leave blank for all times.')}</span>
                <input type="text" id="lyr-times" value="${escapeHtml(formatListField(r.allowed_times_of_day))}" placeholder="Blank = Always" />
              </label>
              <label class="env-form-row">
                <span class="env-label-with-tip">Allowed Weathers ${renderTip('Comma-separated weather keys or tags (e.g. WET, FOGGY, THUNDERSTORM). Leave blank for all weathers.')}</span>
                <input type="text" id="lyr-weathers" value="${escapeHtml(formatListField(r.allowed_weathers))}" placeholder="Blank = Always" />
              </label>
            </div>
            <div class="env-inspector-row-2">
              <label class="env-form-row">
                <span class="env-label-with-tip">Required World Tags ${renderTip('Sprite only appears when ALL listed TAG_* flags are active.')}</span>
                <input type="text" id="lyr-req-tags" value="${escapeHtml(formatListField(r.required_world_tags))}" placeholder="TAG_RITUAL_WARD" />
              </label>
              <label class="env-form-row">
                <span class="env-label-with-tip">Forbidden World Tags ${renderTip('Sprite hides if ANY listed TAG_* flag is active.')}</span>
                <input type="text" id="lyr-forb-tags" value="${escapeHtml(formatListField(r.forbidden_world_tags))}" placeholder="TAG_SHRINE_DESTROYED" />
              </label>
            </div>
          </div>
        </details>
      </div>
    `;

    const markDirty = (reRenderInspector = false) => {
      draft.isDirty = true;
      this._renderLayerList();
      if (reRenderInspector) {
        this._renderLayerInspector();
      }
      this._applyAndBroadcastPreview();
    };

    // Identity & Attachment bindings
    inspEl.querySelector('#lyr-name').addEventListener('input', (e) => {
      r.display_name = e.target.value;
      markDirty(false);
    });

    inspEl.querySelector('#lyr-parent').addEventListener('change', (e) => {
      const nextParentId = e.target.value || null;
      this._handleParentAttachmentChange(draft, nextParentId);
    });

    const planeSelect = inspEl.querySelector('#lyr-plane');
    if (planeSelect) {
      planeSelect.addEventListener('change', (e) => {
        const nextPlane = e.target.value;
        const band = DEPTH_PLANE_BANDS[nextPlane] || DEPTH_PLANE_BANDS.STRUCTURES;
        r.depth_plane = nextPlane;
        // Only update the selected sprite's z_depth; never shift other sprites' Z positions
        r.z_depth = band.defaultZ;
        markDirty(false);
      });
    }

    const parentOrderSelect = inspEl.querySelector('#lyr-parent-order');
    if (parentOrderSelect) {
      parentOrderSelect.addEventListener('change', (e) => {
        r.z_depth = Number(e.target.value);
        markDirty(false);
      });
    }

    inspEl.querySelector('#lyr-status').addEventListener('change', (e) => {
      r.schema_status = e.target.value;
      markDirty(false);
    });

    inspEl.querySelectorAll('[data-mount-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = btn.getAttribute('data-mount-preset');
        if (preset === 'lamppost') {
          r.x_offset = 0.0;
          r.y_offset = 1.06;
          r.z_depth = -0.01;
          r.scale = 0.28;
        } else if (preset === 'house-right') {
          r.x_offset = 0.56;
          r.y_offset = 1.04;
          r.z_depth = -0.01;
          r.scale = 0.35;
        } else {
          r.x_offset = 0.0;
          r.y_offset = 0.8;
          r.z_depth = -0.01;
          r.scale = 0.4;
        }
        markDirty(true);
      });
    });

    // Visual Sprite Gallery Picker
    inspEl.querySelector('#lyr-btn-refresh-assets').addEventListener('click', () => {
      this._fetchSpriteCatalog();
    });

    inspEl.querySelectorAll('[data-pick-sprite]').forEach((card) => {
      card.addEventListener('click', () => {
        const chosenPath = card.getAttribute('data-pick-sprite');
        const meta = this._findCatalogAsset(chosenPath);
        const hadSprite = Boolean(r.sprite_path);
        r.sprite_path = chosenPath;
        // Automatically pair glow_<name>.png if available
        r.emissive_path = meta && meta.hasGlow ? meta.glowPath : null;
        if (meta && meta.defaultFrames > 1 && Number(r.frame_count ?? 1) === 1) {
          r.frame_count = meta.defaultFrames;
        } else if (meta && meta.defaultFrames === 1 && /^banner_/i.test(chosenPath) === false) {
          r.frame_count = 1;
        }
        if (!r.display_name && meta) {
          r.display_name = meta.label;
        }
        if (meta && meta.hasGlow && Number(r.light_intensity ?? 0) === 0 && Number(r.glow_enabled ?? 1) === 1) {
          r.light_intensity = 1.1;
        }
        markDirty(true);
      });

      card.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const chosenPath = card.getAttribute('data-pick-sprite');
        const meta = this._findCatalogAsset(chosenPath) || {
          spritePath: chosenPath,
          label: chosenPath.split('/').pop(),
        };
        this._openSpriteDefaultsMenu(meta, e.clientX, e.clientY);
      });
    });

    // Sliders + +/-0.01 Nudge + Click-to-Type Bindings
    bindSnapControl(inspEl, 'lyr-x', (v) => {
      r.x_offset = v;
      markDirty(false);
    });
    bindSnapControl(inspEl, 'lyr-y', (v) => {
      r.y_offset = v;
      markDirty(false);
    });
    bindSnapControl(inspEl, 'lyr-scale', (v) => {
      r.scale = v;
      markDirty(false);
    });
    bindSnapControl(inspEl, 'lyr-frames', (v) => {
      const prev = Number(r.frame_count ?? 1);
      const next = Math.max(1, Math.round(v));
      r.frame_count = next;
      markDirty((prev > 1) !== (next > 1));
    });
    if (frameCount > 1) {
      bindSnapControl(inspEl, 'lyr-fps', (v) => {
        r.anim_fps = v;
        markDirty(false);
      });
    }
    if (swayEnabled) {
      bindSnapControl(inspEl, 'lyr-sway', (v) => {
        r.sway_factor = v;
        markDirty(false);
      });
    }
    if (glowEnabled) {
      bindSnapControl(inspEl, 'lyr-lint', (v) => {
        r.light_intensity = v;
        markDirty(false);
      });
      const lcol = inspEl.querySelector('#lyr-lcolor');
      const lhex = inspEl.querySelector('#lyr-lcolor-hex');
      if (lcol) {
        lcol.addEventListener('input', () => {
          r.light_color = lcol.value;
          if (lhex) lhex.textContent = lcol.value;
          markDirty(false);
        });
      }
    }

    // Progressive Disclosure Toggles
    inspEl.querySelector('#lyr-toggle-glow').addEventListener('click', () => {
      const nextGlow = glowEnabled ? 0 : 1;
      r.glow_enabled = nextGlow;
      if (nextGlow === 1 && !r.emissive_path) {
        const meta = this._findCatalogAsset(r.sprite_path);
        if (meta?.hasGlow) {
          r.emissive_path = meta.glowPath || deriveGlowSpritePath(r.sprite_path);
        }
      }
      markDirty(true);
    });

    inspEl.querySelector('#lyr-toggle-sway').addEventListener('click', () => {
      r.sway_factor = swayEnabled ? 0.0 : 0.5;
      markDirty(true);
    });

    inspEl.querySelector('#lyr-toggle-reflect').addEventListener('click', () => {
      r.casts_reflection = Number(r.casts_reflection ?? 1) === 1 ? 0 : 1;
      markDirty(true);
    });

    inspEl.querySelector('#lyr-toggle-flip').addEventListener('click', () => {
      r.flip_x = Number(r.flip_x ?? 0) === 1 ? 0 : 1;
      markDirty(true);
    });

    inspEl.querySelector('#lyr-toggle-enabled').addEventListener('click', () => {
      r.is_enabled = Number(r.is_enabled ?? 1) === 1 ? 0 : 1;
      markDirty(true);
    });

    // Conditional Visibility Filters
    inspEl.querySelector('#lyr-times').addEventListener('change', (e) => {
      r.allowed_times_of_day = toJsonListOrNull(e.target.value);
      markDirty(false);
    });
    inspEl.querySelector('#lyr-weathers').addEventListener('change', (e) => {
      r.allowed_weathers = toJsonListOrNull(e.target.value);
      markDirty(false);
    });
    inspEl.querySelector('#lyr-req-tags').addEventListener('change', (e) => {
      r.required_world_tags = toJsonListOrNull(e.target.value);
      markDirty(false);
    });
    inspEl.querySelector('#lyr-forb-tags').addEventListener('change', (e) => {
      r.forbidden_world_tags = toJsonListOrNull(e.target.value);
      markDirty(false);
    });
  }

  /**
   * Media-editor style drag-and-drop: drag a layer up to move in front, or down to move to back.
   * Only updates the dragged layer's depth_plane/z_depth so other sprites stay completely still.
   */
  _reorderLayerByDrag(srcId, targetId, insertBefore) {
    const srcDraft = this._draftLayers.find((d) => d.row.layer_id === srcId);
    const tgtDraft = this._draftLayers.find((d) => d.row.layer_id === targetId);
    if (!srcDraft || !tgtDraft) return;

    // Case 1: Reordering children attached to the same parent
    if (
      srcDraft.row.parent_layer_id &&
      srcDraft.row.parent_layer_id === tgtDraft.row.parent_layer_id
    ) {
      const siblings = this._draftLayers
        .filter((d) => d.row.parent_layer_id === srcDraft.row.parent_layer_id)
        .sort(
          (a, b) =>
            Number(a.row.z_depth ?? 0) - Number(b.row.z_depth ?? 0) ||
            Number(a.row.sort_order ?? 0) - Number(b.row.sort_order ?? 0)
        );
      const filtered = siblings.filter((d) => d.row.layer_id !== srcId);
      let idx = filtered.findIndex((d) => d.row.layer_id === targetId);
      if (idx === -1) return;
      if (!insertBefore) idx += 1;
      filtered.splice(idx, 0, srcDraft);
      filtered.forEach((d, i) => {
        d.row.sort_order = i;
        if (d.row.layer_id === srcId) {
          d.row.z_depth = Number((-0.02 + i * 0.01).toFixed(3));
        }
        d.isDirty = true;
      });
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      return;
    }

    // Case 2: Reordering root layers (and optionally moving across depth planes)
    if (srcDraft.row.parent_layer_id) {
      this._handleParentAttachmentChange(srcDraft, null);
    }

    const effectiveTarget = tgtDraft.row.parent_layer_id
      ? this._draftLayers.find((d) => d.row.layer_id === tgtDraft.row.parent_layer_id) || tgtDraft
      : tgtDraft;

    const targetPlane = ALLOWED_DEPTH_PLANES.includes(effectiveTarget.row.depth_plane)
      ? effectiveTarget.row.depth_plane
      : 'STRUCTURES';
    const band = DEPTH_PLANE_BANDS[targetPlane];

    srcDraft.row.depth_plane = targetPlane;

    // Place srcDraft strictly between its new neighbors in targetPlane without moving any neighbor's z_depth
    const planePeers = this._draftLayers
      .filter((d) => !d.row.parent_layer_id && d.row.layer_id !== srcId && d.row.depth_plane === targetPlane)
      .sort(
        (a, b) =>
          Number(a.row.z_depth ?? band.defaultZ) - Number(b.row.z_depth ?? band.defaultZ) ||
          Number(a.row.sort_order ?? 0) - Number(b.row.sort_order ?? 0)
      );

    let peerIdx = planePeers.findIndex((d) => d.row.layer_id === effectiveTarget.row.layer_id);
    if (peerIdx === -1) peerIdx = planePeers.length;
    else if (!insertBefore) peerIdx += 1;

    let nextZ = band.defaultZ;
    if (planePeers.length > 0) {
      const prevZ = peerIdx > 0 ? Number(planePeers[peerIdx - 1].row.z_depth) : band.minZ;
      const afterZ = peerIdx < planePeers.length ? Number(planePeers[peerIdx].row.z_depth) : band.maxZ;
      nextZ = Number(((prevZ + afterZ) / 2).toFixed(4));
      nextZ = Math.max(band.minZ, Math.min(band.maxZ, nextZ));
    }

    srcDraft.row.z_depth = nextZ;
    srcDraft.row.sort_order = peerIdx;
    srcDraft.isDirty = true;

    this._renderLayerList();
    this._renderLayerInspector();
    this._applyAndBroadcastPreview();
  }

  _handleParentAttachmentChange(draft, nextParentId) {
    const r = draft.row;
    const worldMap = this._resolveDraftWorldMap();
    const curWorld = worldMap.get(r.layer_id);

    if (!nextParentId) {
      // Detach to independent world coordinates cleanly so sprite stays where it currently sits
      if (curWorld) {
        r.x_offset = Number(curWorld._world_x.toFixed(3));
        r.y_offset = Number(curWorld._world_y.toFixed(3));
        r.z_depth = Number(curWorld._world_z_depth.toFixed(3));
        r.scale = Number(curWorld._world_scale.toFixed(3));
      }
      r.parent_layer_id = null;
    } else {
      const parentWorld = worldMap.get(nextParentId);
      const isFreshDefault =
        !r.parent_layer_id &&
        Math.abs(Number(r.x_offset || 0)) < 0.001 &&
        Math.abs(Number(r.y_offset || 0)) < 0.001;

      r.parent_layer_id = nextParentId;

      if (isFreshDefault) {
        // Smart mount defaults when attaching a freshly created sprite (like banner_001 / banner_002)
        const isTwinBanner = String(r.sprite_path || '').includes('banner_002');
        const isHouseBanner = String(r.sprite_path || '').includes('banner_001');
        if (isTwinBanner) {
          r.x_offset = 0.0;
          r.y_offset = 1.06;
          r.z_depth = -0.01;
          r.scale = 0.28;
        } else if (isHouseBanner) {
          r.x_offset = 0.56;
          r.y_offset = 1.04;
          r.z_depth = -0.01;
          r.scale = 0.35;
        } else {
          r.x_offset = 0.0;
          r.y_offset = 0.8;
          r.z_depth = -0.01;
          r.scale = 0.5;
        }
      } else if (curWorld && parentWorld) {
        const pScale = Math.max(0.01, parentWorld._world_scale);
        r.x_offset = Number(((curWorld._world_x - parentWorld._world_x) / pScale).toFixed(3));
        r.y_offset = Number(((curWorld._world_y - parentWorld._world_y) / pScale).toFixed(3));
        r.z_depth = Number(
          Math.max(-1, Math.min(1, curWorld._world_z_depth - parentWorld._world_z_depth)).toFixed(3)
        );
        r.scale = Number(Math.max(0.02, curWorld._world_scale / pScale).toFixed(3));
      }
    }

    draft.isDirty = true;
    this._renderLayerList();
    this._renderLayerInspector();
    this._applyAndBroadcastPreview();
  }

  _handleAddDraftLayer() {
    if (!this._selectedEnvKey) {
      this._showStatus('Create or select an ENV_<NN> environment first before adding layers.', 'error');
      return;
    }
    const newId = this._nextScopedLayerId(this._selectedEnvKey);
    const defaultY = this._draftGroundModel === 'COBBLESTONE_STREET' ? 0.2 : 0.0;
    const newRow = {
      layer_id: newId,
      environment_key: this._selectedEnvKey,
      parent_layer_id: null,
      display_name: '',
      depth_plane: 'STRUCTURES',
      z_depth: DEPTH_PLANE_BANDS.STRUCTURES.defaultZ,
      x_offset: 0.0,
      y_offset: defaultY,
      scale: 1.0,
      sort_order: this._draftLayers.length,
      sprite_path: '',
      emissive_path: null,
      glow_enabled: 1,
      frame_count: 1,
      anim_fps: 6.0,
      light_color: '#d99b43',
      light_intensity: 0.0,
      sway_factor: 0.0,
      casts_reflection: 1,
      flip_x: 0,
      allowed_times_of_day: null,
      allowed_weathers: null,
      required_world_tags: null,
      forbidden_world_tags: null,
      is_enabled: 1,
      schema_status: 'DRAFT',
      dev_notes: null,
    };

    this._draftLayers.push({ row: newRow, isNew: true, isDirty: true });
    this._selectedLayerId = newId;
    this._renderLayerList();
    this._renderLayerInspector();
    this._applyAndBroadcastPreview();
    this._showStatus(`Added "${newId}". Click a sprite card in Section 2 to assign its graphic.`, 'info');
  }

  _duplicateDraft(sourceDraft) {
    if (!this._selectedEnvKey || !sourceDraft) return;
    const newId = this._nextScopedLayerId(this._selectedEnvKey);
    const src = sourceDraft.row;
    const baseName = (src.display_name || '').trim();
    const copyName = baseName ? `${baseName} Copy`.slice(0, 80) : '';

    const clonedRow = {
      ...src,
      layer_id: newId,
      display_name: copyName,
      sort_order: Number(src.sort_order ?? 0) + 1,
    };

    this._draftLayers.push({ row: clonedRow, isNew: true, isDirty: true });
    this._selectedLayerId = newId;
    this._renderLayerList();
    this._renderLayerInspector();
    this._applyAndBroadcastPreview();
    this._showStatus(`Duplicated "${src.layer_id}" into "${newId}". Click Save to persist.`, 'info');
  }

  _saveSingleDraft(draft) {
    try {
      // If parent is still an unsaved new draft, save parent first so foreign key succeeds cleanly
      if (draft.row.parent_layer_id) {
        const parentDraft = this._draftLayers.find(
          (d) => d.row.layer_id === draft.row.parent_layer_id
        );
        if (parentDraft && parentDraft.isNew) {
          this._saveSingleDraft(parentDraft);
        }
      }

      const payload = {
        ...draft.row,
        display_name: (draft.row.display_name || '').trim() || draft.row.layer_id,
      };

      if (draft.isNew) {
        const saved = this._crud.create('world_environment_layers', payload);
        draft.row = { ...saved };
        draft.isNew = false;
        draft.isDirty = false;
      } else {
        const saved = this._crud.update(
          'world_environment_layers',
          { layer_id: draft.row.layer_id },
          payload
        );
        draft.row = { ...saved };
        draft.isDirty = false;
      }
      this._selectedLayerId = draft.row.layer_id;
      this._onDataChanged?.();
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      this._showStatus(`Saved "${draft.row.layer_id}".`, 'success');
    } catch (err) {
      this._showStatus(err.message, 'error');
    }
  }

  _handleSaveAllDirtyLayers() {
    const dirty = this._draftLayers.filter((d) => d.isNew || d.isDirty);
    if (dirty.length === 0) {
      this._showStatus('All layers are already saved.', 'info');
      return;
    }
    try {
      // Save parents before children so parent_layer_id foreign keys always resolve cleanly
      const ordered = [
        ...dirty.filter((d) => !d.row.parent_layer_id),
        ...dirty.filter((d) => Boolean(d.row.parent_layer_id)),
      ];
      for (const d of ordered) {
        if (!d.isNew && !d.isDirty) continue;
        const payload = {
          ...d.row,
          display_name: (d.row.display_name || '').trim() || d.row.layer_id,
        };
        if (d.isNew) {
          d.row = { ...this._crud.create('world_environment_layers', payload) };
          d.isNew = false;
          d.isDirty = false;
        } else {
          d.row = {
            ...this._crud.update('world_environment_layers', { layer_id: d.row.layer_id }, payload),
          };
          d.isDirty = false;
        }
      }
      this._onDataChanged?.();
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      this._showStatus(`Saved ${dirty.length} layer(s).`, 'success');
    } catch (err) {
      this._showStatus(err.message, 'error');
    }
  }

  _deleteSingleDraft(draft) {
    try {
      const deletedId = draft.row.layer_id;
      if (!draft.isNew) {
        this._crud.delete('world_environment_layers', { layer_id: deletedId });
        this._onDataChanged?.();
      }
      // Detach any draft children that pointed to deletedId
      for (const d of this._draftLayers) {
        if (d.row.parent_layer_id === deletedId) {
          d.row.parent_layer_id = null;
          d.row.z_depth = Math.max(0, Math.min(1, Number(d.row.z_depth || 0.4)));
          d.isDirty = true;
        }
      }
      this._draftLayers = this._draftLayers.filter((d) => d !== draft);
      this._selectedLayerId = this._draftLayers.length > 0 ? this._draftLayers[0].row.layer_id : null;
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      this._showStatus(`Deleted "${deletedId}".`, 'info');
    } catch (err) {
      this._showStatus(err.message, 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Snapshot Resolution & Live Broadcast
  // ---------------------------------------------------------------------------
  _buildCurrentSnapshot() {
    const clockSys = new ClockAndWeatherSys({ db: this._getDb() });
    const hasVisualOverrides = Object.keys(this._visualOverrides).length > 0;
    return clockSys.resolveAtmosphere(null, {
      environmentKey: this._selectedEnvKey || null,
      groundModel: this._draftGroundModel || undefined,
      timeOfDayKey: this._simTimeKey,
      weatherKey: this._simWeatherKey,
      worldTags: this._simWorldTags,
      layersOverride: this._selectedEnvKey ? this._draftLayers.map((d) => d.row) : [],
      visualOverrides: hasVisualOverrides ? { ...this._visualOverrides } : null,
    });
  }

  _applyAndBroadcastPreview(opts = {}) {
    const snapshot = this._buildCurrentSnapshot();
    snapshot.spriteDefaults = { ...this._spriteDefaults };
    if (this._renderer && this._isVisible) {
      this._renderer.applySnapshot(snapshot);
    }

    const readoutEl = this._container.querySelector('#env-studio-readout');
    if (readoutEl) {
      const overrideCount = Object.keys(this._visualOverrides).length;
      readoutEl.textContent = `Env: ${snapshot.environmentKey || 'NONE'} (${snapshot.groundModel}) | ${snapshot.timeOfDayKey} + ${snapshot.weatherKey} | Layers: ${snapshot.layers.length}/${this._draftLayers.length} | Overrides: ${overrideCount}`;
    }

    if (!this._channel) return;
    if (opts.resetTitle) {
      this._channel.postMessage({ type: 'ENV_SANDBOX_RESET', source: 'devtools' });
    } else if (this._liveSyncEnabled && this._isVisible) {
      this._channel.postMessage({
        type: 'ENV_SANDBOX_PREVIEW',
        source: 'devtools',
        snapshot,
      });
    }
  }

  _showStatus(msg, kind = 'info') {
    const el = this._container.querySelector('#env-studio-status');
    if (!el) return;
    el.hidden = false;
    el.textContent = msg;
    el.className = `devtools-status devtools-status-${kind}`;
  }
}

export default EnvironmentStudioView;
