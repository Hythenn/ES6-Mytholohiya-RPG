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
  GROUND_MODEL_TAG_MAP,
  ALLOWED_GROUND_MODELS,
  BUILTIN_SPRITE_SHELTER_DEFAULTS,
  BUILTIN_WORLD_TAGS,
  ACTOR_ROLE_PRESETS,
  BUILTIN_ACTOR_ASSET_PRESETS,
  resolveActorAssetPreset,
  applyActorPresetToRow,
  resolveGroundModelFromTags,
} from '../engine/ClockAndWeatherSys.js';
import {
  AtmosphereRenderer,
  SPRITE_DEFAULTS_STORAGE_KEY,
  DEFAULT_GRAPHICS_SETTINGS,
  DEFAULT_GRAPHICS_CALIBRATION,
  deriveGlowSpritePath,
  mapZNormToWorldZ,
} from '../ui/AtmosphereRenderer.js';
import {
  ALLOWED_DEPTH_PLANES,
  ALLOWED_SCHEMA_STATUSES,
  ALLOWED_ACTOR_CATEGORIES,
  ALLOWED_SPAWNER_MODES,
  ALLOWED_RAIN_BEHAVIORS,
  ALLOWED_CROWD_TIERS,
  ALLOWED_WALK_DIRECTIONS,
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

    // Simulator state (defaults match Title Screen: SUNSET + PARTLY_CLOUDY, with AUTO crowd bustle)
    this._simTimeKey = TITLE_DEFAULT_TIME_KEY;
    this._simWeatherKey = TITLE_DEFAULT_WEATHER_KEY;
    this._simWorldTags = [];
    this._simCrowdTier = 'AUTO';
    this._lastSnapshot = null;
    this._simSpiritThreat = 0;
    this._simFactionId = '';
    this._simStanceCode = '';
    this._simActorSeed = 1;
    this._showShelterZones = false;
    this._visualOverrides = {};
    this._autoCycleTimer = null;

    // Environment, Layer & Actor Editor state
    this._workspaceMode = 'LAYERS'; // 'LAYERS' | 'ACTORS'
    this._selectedEnvKey = null;
    this._draftGroundModel = null;
    this._draftLayers = []; // Array<{ row: Object, isNew: boolean, isDirty: boolean }>
    this._selectedLayerId = null;
    this._selectedLayerIds = new Set();
    this._lastClickedLayerId = null;
    this._selectedGroupName = null;
    this._collapsedGroups = new Set();
    this._emptyGroups = new Set();
    this._draftActors = []; // Array<{ row: Object, isNew: boolean, isDirty: boolean }>
    this._selectedActorId = null;
    this._soloSnapshot = null;
    this._keyHandler = null;
  }

  setCrudService(crudService) {
    this._crud = crudService;
  }

  syncGraphicsSettings(settings) {
    if (!settings || typeof settings !== 'object') return;
    this._renderer?.updateGraphicsSettings(settings, { persist: false });
    if (this._isVisible) {
      this._renderLightingControls();
    }
  }

  mount() {
    this._renderShell();
    this._renderer = new AtmosphereRenderer({ overscanMode: true });
    this._renderer.setActorStatsListener(() => {
      if (this._isVisible) {
        this._updateLiveActorCounterReadouts();
      }
    });
    this._loadSpriteDefaults();
    this._fetchSpriteCatalog();
    this._bindKeyboardShortcuts();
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
      this._loadDraftActorsFromDb();
    } else {
      if (!this._draftLayers.some((d) => d.isDirty || d.isNew)) {
        this._loadDraftLayersFromDb();
      }
      if (!this._draftActors.some((d) => d.isDirty || d.isNew)) {
        this._loadDraftActorsFromDb();
      }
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
    if (this._keyHandler && typeof document !== 'undefined') {
      document.removeEventListener('keydown', this._keyHandler);
      this._keyHandler = null;
    }
    if (this._renderer) {
      this._renderer.dispose();
      this._renderer = null;
    }
    this._container.innerHTML = '';
  }

  _getLayerGroup(row) {
    if (!row || !row.dev_notes) return '';
    try {
      const parsed = JSON.parse(row.dev_notes);
      if (parsed && typeof parsed === 'object' && typeof parsed.group === 'string') {
        return parsed.group.trim();
      }
    } catch {
      // Plain text dev_notes has no group
    }
    return '';
  }

  _setLayerGroup(row, groupName) {
    if (!row) return;
    const trimmed = String(groupName || '').trim();
    let obj = {};
    if (row.dev_notes) {
      try {
        const parsed = JSON.parse(row.dev_notes);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          obj = { ...parsed };
        } else {
          obj = { notes: String(row.dev_notes) };
        }
      } catch {
        obj = { notes: String(row.dev_notes) };
      }
    }
    if (trimmed) {
      obj.group = trimmed;
    } else {
      delete obj.group;
    }
    row.dev_notes = Object.keys(obj).length > 0 ? JSON.stringify(obj) : null;
  }

  _getAllGroups() {
    const groups = new Set(this._emptyGroups);
    for (const d of this._draftLayers) {
      const g = this._getLayerGroup(d.row);
      if (g) groups.add(g);
    }
    return Array.from(groups).sort((a, b) => a.localeCompare(b));
  }

  _bindKeyboardShortcuts() {
    if (typeof document === 'undefined') return;
    if (this._keyHandler) {
      document.removeEventListener('keydown', this._keyHandler);
    }
    this._keyHandler = (e) => {
      if (!this._isVisible) return;
      const tag = (e.target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;

      if (this._workspaceMode === 'ACTORS') {
        if (mod && e.key.toLowerCase() === 'd') {
          e.preventDefault();
          this._duplicateSelectedActor();
          return;
        }
        if (e.key === 'Delete' || e.key === 'Backspace') {
          if (this._selectedActorId) {
            e.preventDefault();
            this._deleteSelectedActor();
          }
          return;
        }
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
          const draft = this._draftActors.find((d) => d.row.actor_id === this._selectedActorId);
          if (!draft) return;
          e.preventDefault();
          const step = e.shiftKey ? 0.25 : 0.01;
          const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
          const dy = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0;
          draft.row.x_offset = Number((Number(draft.row.x_offset || 0) + dx).toFixed(2));
          draft.row.y_offset = Number((Number(draft.row.y_offset || 0) + dy).toFixed(2));
          draft.isDirty = true;
          this._updateSaveAllButton();
          this._renderLayerList();
          this._renderLayerInspector();
          this._applyAndBroadcastPreview();
        }
        return;
      }

      // Ctrl+G / Ctrl+Shift+G: Group / Ungroup
      if (mod && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        if (e.shiftKey) {
          this._ungroupSelection();
        } else {
          this._groupSelectionWithPrompt();
        }
        return;
      }

      // Ctrl+D: Duplicate selected layer(s)
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        this._duplicateSelection();
        return;
      }

      // Ctrl+A: Select all layers
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        this._selectedGroupName = null;
        this._selectedLayerIds = new Set(this._draftLayers.map((d) => d.row.layer_id));
        if (!this._selectedLayerId && this._draftLayers.length > 0) {
          this._selectedLayerId = this._draftLayers[0].row.layer_id;
        }
        this._renderLayerList();
        this._renderLayerInspector();
        return;
      }

      // Delete / Backspace: Delete selected layer(s)
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (this._selectedLayerIds.size > 0 || this._selectedLayerId) {
          e.preventDefault();
          this._deleteSelection();
        }
        return;
      }

      // Escape: Clear multi-selection
      if (e.key === 'Escape') {
        if (this._selectedLayerIds.size > 1 || this._selectedGroupName) {
          this._selectedGroupName = null;
          this._selectedLayerIds = this._selectedLayerId ? new Set([this._selectedLayerId]) : new Set();
          this._renderLayerList();
          this._renderLayerInspector();
        }
        return;
      }

      // Arrow keys: Nudge X / Y (0.01 normal, 0.25 with Shift)
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        const targets = this._getTargetDraftsForBulk();
        if (targets.length === 0) return;
        e.preventDefault();
        const step = e.shiftKey ? 0.25 : 0.01;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0;
        for (const d of targets) {
          d.row.x_offset = Number((Number(d.row.x_offset || 0) + dx).toFixed(2));
          d.row.y_offset = Number((Number(d.row.y_offset || 0) + dy).toFixed(2));
          d.isDirty = true;
        }
        this._renderLayerList();
        this._renderLayerInspector();
        this._applyAndBroadcastPreview();
      }
    };
    document.addEventListener('keydown', this._keyHandler);
  }

  _getTargetDraftsForBulk() {
    if (this._selectedGroupName) {
      return this._draftLayers.filter((d) => this._getLayerGroup(d.row) === this._selectedGroupName);
    }
    if (this._selectedLayerIds.size > 0) {
      return this._draftLayers.filter((d) => this._selectedLayerIds.has(d.row.layer_id));
    }
    if (this._selectedLayerId) {
      const single = this._draftLayers.find((d) => d.row.layer_id === this._selectedLayerId);
      return single ? [single] : [];
    }
    return [];
  }

  _renderEyeIcon(isVisible) {
    if (isVisible) {
      return `<svg class="env-eye-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"/><circle cx="12" cy="12" r="3"/></svg>`;
    }
    return `<svg class="env-eye-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a21.77 21.77 0 0 1 5.06-5.94"/><path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 11 7 11 7a21.8 21.8 0 0 1-3.16 4.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;
  }

  _nextAutoGroupName() {
    const existing = new Set(this._getAllGroups().map((g) => g.toLowerCase()));
    let n = 1;
    while (existing.has(`group ${n}`)) {
      n += 1;
    }
    return `Group ${n}`;
  }

  _nextCopyGroupName(baseName) {
    const existing = new Set(this._getAllGroups().map((g) => g.toLowerCase()));
    const first = `${baseName} Copy`;
    if (!existing.has(first.toLowerCase())) return first;
    let n = 2;
    while (existing.has(`${first} ${n}`.toLowerCase())) {
      n += 1;
    }
    return `${first} ${n}`;
  }

  _renameGroup(oldName, newName) {
    const trimmed = String(newName || '').trim();
    if (!trimmed || trimmed === oldName) return false;
    const targets = this._draftLayers.filter((d) => this._getLayerGroup(d.row) === oldName);
    this._emptyGroups.delete(oldName);
    if (targets.length === 0) {
      this._emptyGroups.add(trimmed);
    }
    for (const d of targets) {
      this._setLayerGroup(d.row, trimmed);
      d.isDirty = true;
    }
    if (this._collapsedGroups.has(oldName)) {
      this._collapsedGroups.delete(oldName);
      this._collapsedGroups.add(trimmed);
    }
    if (this._selectedGroupName === oldName) {
      this._selectedGroupName = trimmed;
    }
    this._renderLayerList();
    this._renderLayerInspector();
    this._showStatus(`Renamed group "${oldName}" to "${trimmed}".`, 'success');
    return true;
  }

  _groupSelectionWithPrompt(explicitName = null) {
    const targets = this._getTargetDraftsForBulk();
    if (targets.length === 0) {
      this._showStatus('Select one or more layers first, then press Ctrl+G to group them.', 'error');
      return;
    }
    const groupName = explicitName !== null && String(explicitName).trim()
      ? String(explicitName).trim()
      : this._nextAutoGroupName();

    this._emptyGroups.add(groupName);
    for (const d of targets) {
      this._setLayerGroup(d.row, groupName);
      d.isDirty = true;
    }
    this._collapsedGroups.delete(groupName);
    this._selectedGroupName = groupName;
    this._renderLayerList();
    this._renderLayerInspector();
    this._showStatus(`Grouped ${targets.length} layer(s) into "${groupName}" (double-click group name to rename).`, 'success');
  }

  _ungroupSelection() {
    const targets = this._getTargetDraftsForBulk();
    if (targets.length === 0) return;
    for (const d of targets) {
      this._setLayerGroup(d.row, '');
      d.isDirty = true;
    }
    if (this._selectedGroupName) {
      this._emptyGroups.delete(this._selectedGroupName);
      this._selectedGroupName = null;
    }
    this._renderLayerList();
    this._renderLayerInspector();
    this._showStatus(`Ungrouped ${targets.length} layer(s).`, 'info');
  }

  _duplicateSelection() {
    if (this._selectedGroupName) {
      const sourceGroup = this._selectedGroupName;
      const members = this._draftLayers.filter((d) => this._getLayerGroup(d.row) === sourceGroup);
      const nextGroupName = this._nextCopyGroupName(sourceGroup);
      this._emptyGroups.add(nextGroupName);

      const idMap = new Map();
      const createdPairs = [];
      for (const src of members) {
        const oldId = src.row.layer_id;
        const created = this._duplicateDraft(src, { silent: true });
        if (created) {
          created.row.sort_order = Number(src.row.sort_order ?? 0);
          this._setLayerGroup(created.row, nextGroupName);
          idMap.set(oldId, created.row.layer_id);
          createdPairs.push({ src, created });
        }
      }
      // Remap parent_layer_id within the duplicated group so child sprites stay attached to their new parent
      for (const { src, created } of createdPairs) {
        const oldParent = src.row.parent_layer_id;
        if (oldParent && idMap.has(oldParent)) {
          created.row.parent_layer_id = idMap.get(oldParent);
        }
      }

      const newIds = createdPairs.map((p) => p.created.row.layer_id);
      this._collapsedGroups.delete(nextGroupName);
      this._selectedGroupName = nextGroupName;
      this._selectedLayerIds.clear();
      this._selectedLayerId = null;
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      this._showStatus(
        `Duplicated group "${sourceGroup}" into "${nextGroupName}" (${newIds.length} layer(s)). Click Save All to persist.`,
        'info'
      );
      return;
    }

    const targets = this._getTargetDraftsForBulk();
    if (targets.length === 0) return;
    const newIds = [];
    for (const src of targets) {
      const created = this._duplicateDraft(src, { silent: true });
      if (created) newIds.push(created.row.layer_id);
    }
    if (newIds.length > 0) {
      this._selectedGroupName = null;
      this._selectedLayerIds = new Set(newIds);
      this._selectedLayerId = newIds[newIds.length - 1];
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      this._showStatus(`Duplicated ${newIds.length} layer(s). Click Save to persist.`, 'info');
    }
  }

  _deleteSelection() {
    const deletingGroup = this._selectedGroupName;
    const targets = this._getTargetDraftsForBulk();
    if (targets.length === 0 && !deletingGroup) return;
    for (const d of [...targets]) {
      this._deleteSingleDraft(d, { silent: true });
    }
    if (deletingGroup) {
      this._emptyGroups.delete(deletingGroup);
      this._collapsedGroups.delete(deletingGroup);
    }
    this._selectedLayerIds.clear();
    this._selectedGroupName = null;
    this._renderLayerList();
    this._renderLayerInspector();
    this._applyAndBroadcastPreview();
    this._showStatus(
      deletingGroup
        ? `Deleted group "${deletingGroup}" (${targets.length} layer(s)).`
        : `Deleted ${targets.length} layer(s).`,
      'info'
    );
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
        this._spriteDefaults = { ...this._spriteDefaults, ...disk };
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(SPRITE_DEFAULTS_STORAGE_KEY, JSON.stringify(this._spriteDefaults));
          } catch {
            // Ignore quota issues
          }
        }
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
        const res = await fetch('./api/sprite-defaults', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this._spriteDefaults),
        });
        if (!res.ok) {
          this._setStatus(`Saved to browser cache, but disk sprite_defaults.json returned HTTP ${res.status}.`, 'error');
        }
      } catch {
        // Fallback to localStorage only when running without dev_server
      }
    }
  }

  async _persistGraphicsCalibration() {
    if (!this._renderer) return;
    const calibration = this._renderer.getGraphicsCalibration();
    this._channel?.postMessage({
      type: 'GRAPHICS_CALIBRATION_UPDATED',
      source: 'devtools',
      calibration,
    });
    if (typeof fetch === 'function') {
      try {
        const res = await fetch('./api/graphics-calibration', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(calibration),
        });
        if (!res.ok) {
          this._setStatus(
            `Saved calibration to browser cache, but disk graphics_calibration.json returned HTTP ${res.status}.`,
            'error'
          );
        }
      } catch {
        // Fallback to localStorage only when running without dev_server
      }
    }
  }

  _schedulePersistGraphicsCalibration() {
    if (this._calPersistTimer) {
      clearTimeout(this._calPersistTimer);
    }
    this._calPersistTimer = setTimeout(() => {
      this._calPersistTimer = null;
      this._persistGraphicsCalibration();
    }, 220);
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

    const isActor = this._isActorAsset(asset);
    const builtin = BUILTIN_SPRITE_SHELTER_DEFAULTS[asset.spritePath] || {};
    const existing = { ...builtin, ...(this._spriteDefaults[asset.spritePath] || {}) };
    const curBaseScale = Number(existing.baseScale ?? (isActor ? 0.28 : 1.0));
    const curDefX = Number(existing.defaultX ?? 0.0);
    const curDefY = Number(existing.defaultY ?? 0.0);
    const curShelter = Array.isArray(existing.shelterZones) && existing.shelterZones.length > 0
      ? existing.shelterZones[0]
      : null;
    const resolvedActorPreset = isActor
      ? resolveActorAssetPreset(asset.spritePath, this._spriteDefaults) || ACTOR_ROLE_PRESETS.IDLE_TOWNSFOLK
      : null;

    const menu = document.createElement('div');
    menu.className = 'env-sprite-context-menu';
    const left = Math.min(window.innerWidth - 300, Math.max(8, clientX));
    const top = Math.min(window.innerHeight - 420, Math.max(8, clientY));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    const actorSectionHtml = isActor
      ? `
        <div class="env-ctx-divider">Built-in Actor Preset</div>
        <label class="env-ctx-field">
          <span>Role Preset</span>
          <select id="ctx-act-role">
            ${Object.values(ACTOR_ROLE_PRESETS)
              .map(
                (p) =>
                  `<option value="${escapeHtml(p.presetKey)}" ${
                    p.presetKey === resolvedActorPreset.presetKey ? 'selected' : ''
                  }>${escapeHtml(p.defaultName)}</option>`
              )
              .join('')}
          </select>
        </label>
        <label class="env-ctx-field">
          <span>Frame Count</span>
          <input type="number" id="ctx-act-frames" step="1" min="1" max="64" value="${Number(resolvedActorPreset.frame_count ?? asset.defaultFrames ?? 1)}" />
        </label>
        <label class="env-ctx-field">
          <span>Anim FPS</span>
          <input type="number" id="ctx-act-fps" step="0.5" min="0" max="60" value="${Number(resolvedActorPreset.anim_fps ?? 6.0)}" />
        </label>
        <label class="env-ctx-field">
          <span>Rain Rule</span>
          <select id="ctx-act-rain">
            ${ALLOWED_RAIN_BEHAVIORS.map(
              (rb) =>
                `<option value="${rb}" ${
                  rb === resolvedActorPreset.rain_behavior ? 'selected' : ''
                }>${rb}</option>`
            ).join('')}
          </select>
        </label>
        <label class="env-ctx-field">
          <span>Min Bustle</span>
          <select id="ctx-act-crowd">
            ${ALLOWED_CROWD_TIERS.map(
              (ct) =>
                `<option value="${ct}" ${
                  ct === resolvedActorPreset.min_crowd_tier ? 'selected' : ''
                }>${ct}</option>`
            ).join('')}
          </select>
        </label>
      `
      : `
        <div class="env-ctx-divider">2D Rain Shelter Canopy</div>
        <label class="env-ctx-field">
          <span>Grants Rain Shelter</span>
          <input type="checkbox" id="ctx-has-shelter" style="width:auto;" ${curShelter ? 'checked' : ''} />
        </label>
        <div id="ctx-shelter-fields" style="display:${curShelter ? 'flex' : 'none'}; flex-direction:column; gap:0.35rem;">
          <label class="env-ctx-field">
            <span>Canopy Left U (-0.5..0.5)</span>
            <input type="number" id="ctx-sh-umin" step="0.02" min="-0.6" max="0.6" value="${Number(curShelter?.uMin ?? -0.42)}" />
          </label>
          <label class="env-ctx-field">
            <span>Canopy Right U (-0.5..0.5)</span>
            <input type="number" id="ctx-sh-umax" step="0.02" min="-0.6" max="0.6" value="${Number(curShelter?.uMax ?? 0.42)}" />
          </label>
          <label class="env-ctx-field">
            <span>Ceiling Height V (0..1)</span>
            <input type="number" id="ctx-sh-vceil" step="0.02" min="0.05" max="1.0" value="${Number(curShelter?.vCeiling ?? 0.5)}" />
          </label>
          <label class="env-ctx-field">
            <span>Forward Z Reach (0.02..0.4)</span>
            <input type="number" id="ctx-sh-zreach" step="0.01" min="0.02" max="0.4" value="${Number(curShelter?.zReach ?? 0.16)}" />
          </label>
        </div>
      `;

    menu.innerHTML = `
      <div class="env-ctx-head">
        <strong>${escapeHtml(asset.label)}</strong>
        <span>${isActor ? 'Default Actor Asset &amp; Behavior Preset' : 'Default Asset &amp; Shelter Canopy Calibration'}</span>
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
      ${actorSectionHtml}
      <div class="env-ctx-actions">
        <button type="button" id="ctx-save" class="primary">Save</button>
        <button type="button" id="ctx-reset">Reset</button>
        <button type="button" id="ctx-cancel">Cancel</button>
      </div>
    `;

    document.body.appendChild(menu);
    this._contextMenuEl = menu;

    const shelterChk = menu.querySelector('#ctx-has-shelter');
    const shelterFields = menu.querySelector('#ctx-shelter-fields');
    if (shelterChk && shelterFields) {
      shelterChk.addEventListener('change', () => {
        shelterFields.style.display = shelterChk.checked ? 'flex' : 'none';
      });
    }

    const roleSel = menu.querySelector('#ctx-act-role');
    if (roleSel) {
      roleSel.addEventListener('change', () => {
        const picked = ACTOR_ROLE_PRESETS[roleSel.value];
        if (!picked) return;
        const fEl = menu.querySelector('#ctx-act-frames');
        const fpsEl = menu.querySelector('#ctx-act-fps');
        const rEl = menu.querySelector('#ctx-act-rain');
        const cEl = menu.querySelector('#ctx-act-crowd');
        if (fEl) fEl.value = String(picked.frame_count ?? 1);
        if (fpsEl) fpsEl.value = String(picked.anim_fps ?? 6.0);
        if (rEl) rEl.value = picked.rain_behavior || 'HIDE_IN_RAIN';
        if (cEl) cEl.value = picked.min_crowd_tier || 'SPARSE';
      });
    }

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
      const nextEntry = {
        ...existing,
        baseScale: Number(baseScale.toFixed(3)),
        defaultX: Number(defaultX.toFixed(3)),
        defaultY: Number(defaultY.toFixed(3)),
      };
      if (isActor) {
        const chosenRoleKey = menu.querySelector('#ctx-act-role')?.value || 'IDLE_TOWNSFOLK';
        const roleBase = ACTOR_ROLE_PRESETS[chosenRoleKey] || ACTOR_ROLE_PRESETS.IDLE_TOWNSFOLK;
        const frames = Math.max(1, Math.min(64, Math.floor(Number(menu.querySelector('#ctx-act-frames')?.value) || 1)));
        const animFps = Math.max(0, Math.min(60, Number(menu.querySelector('#ctx-act-fps')?.value) || 6.0));
        const rainBehavior = menu.querySelector('#ctx-act-rain')?.value || roleBase.rain_behavior;
        const minCrowdTier = menu.querySelector('#ctx-act-crowd')?.value || roleBase.min_crowd_tier;
        nextEntry.actorPreset = {
          ...(existing.actorPreset && typeof existing.actorPreset === 'object' ? existing.actorPreset : {}),
          presetKey: chosenRoleKey,
          defaultName: resolvedActorPreset?.defaultName || roleBase.defaultName,
          actor_category: roleBase.actor_category,
          spawner_mode: roleBase.spawner_mode === 'POOL' ? 'SINGLE' : roleBase.spawner_mode,
          depth_plane: roleBase.depth_plane,
          frame_count: frames,
          anim_fps: animFps,
          rain_behavior: rainBehavior,
          min_crowd_tier: minCrowdTier,
          allowed_times_of_day: roleBase.allowed_times_of_day,
          forbidden_world_tags: roleBase.forbidden_world_tags,
        };
      } else if (shelterChk && shelterChk.checked) {
        const uMin = Number(menu.querySelector('#ctx-sh-umin').value);
        const uMax = Number(menu.querySelector('#ctx-sh-umax').value);
        const vCeiling = Math.max(0.05, Math.min(1.0, Number(menu.querySelector('#ctx-sh-vceil').value) || 0.5));
        const zReach = Math.max(0.02, Math.min(0.4, Number(menu.querySelector('#ctx-sh-zreach').value) || 0.16));
        nextEntry.shelterZones = [
          {
            uMin: Number((Number.isNaN(uMin) ? -0.42 : uMin).toFixed(3)),
            uMax: Number((Number.isNaN(uMax) ? 0.42 : uMax).toFixed(3)),
            vCeiling: Number(vCeiling.toFixed(3)),
            zReach: Number(zReach.toFixed(3)),
          },
        ];
      } else {
        nextEntry.shelterZones = [];
      }
      this._spriteDefaults[asset.spritePath] = nextEntry;
      this._closeSpriteDefaultsMenu();
      await this._persistSpriteDefaults();
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      this._showStatus(
        isActor
          ? `Saved actor preset defaults for "${asset.label}" (${nextEntry.actorPreset.presetKey}).`
          : `Saved defaults for "${asset.label}" (1.00 = ${baseScale.toFixed(2)}x, shelter=${shelterChk?.checked ? 'ON' : 'OFF'}).`,
        'success'
      );
    });

    menu.querySelector('#ctx-reset').addEventListener('click', async () => {
      if (isActor && this._spriteDefaults[asset.spritePath]) {
        const clone = { ...this._spriteDefaults[asset.spritePath] };
        delete clone.actorPreset;
        this._spriteDefaults[asset.spritePath] = clone;
      } else {
        delete this._spriteDefaults[asset.spritePath];
      }
      this._closeSpriteDefaultsMenu();
      await this._persistSpriteDefaults();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      this._showStatus(`Reset defaults for "${asset.label}" back to built-in values.`, 'info');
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
        this._spriteCatalog = data.sprites.map((s) => {
          const actorPreset = resolveActorAssetPreset(s.spritePath, this._spriteDefaults);
          let defaultFrames = actorPreset?.frame_count || 1;
          if (!actorPreset) {
            if (/^(banner|tree)_\d+/i.test(s.filename)) {
              defaultFrames = 4;
            }
          }
          return { ...s, defaultFrames };
        });
        let autoPairedGlow = false;
        for (const d of this._draftLayers) {
          if (!d.row.sprite_path) continue;
          const meta = this._findCatalogAsset(d.row.sprite_path);
          if (Number(d.row.glow_enabled ?? 1) === 1 && !d.row.emissive_path && meta?.hasGlow && meta.glowPath) {
            d.row.emissive_path = meta.glowPath;
            d.isDirty = true;
            autoPairedGlow = true;
          } else if (meta && !meta.hasGlow && !d.row.emissive_path && Number(d.row.light_intensity ?? 0) > 0) {
            d.row.light_intensity = 0.0;
            d.isDirty = true;
            autoPairedGlow = true;
          }
        }
        if (this._isVisible) {
          if (autoPairedGlow) {
            this._updateSaveAllButton();
            this._applyAndBroadcastPreview();
          }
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

  _isActorAsset(asset) {
    const fname = String(asset?.filename || asset?.label || '');
    return /^(vendor|townsfolk|guardia|watch|cuadrillero|pedestrian|walker|bg_crowd|bg_walker|actor)_/i.test(fname);
  }

  _renderSpriteCardHtml(asset, selectedPath, pickAttr) {
    const isCurrent = selectedPath === asset.spritePath;
    const isActor = this._isActorAsset(asset);
    const actorPreset = isActor
      ? resolveActorAssetPreset(asset.spritePath, this._spriteDefaults)
      : null;
    const effFrames = Number(actorPreset?.frame_count || asset.defaultFrames || 1);
    const isStrip = effFrames > 1;
    const bgSize = isStrip ? `${effFrames * 100}% 100%` : 'contain';
    const bgPos = isStrip ? 'left center' : 'center bottom';
    const def = this._spriteDefaults[asset.spritePath];
    const hasDef =
      def &&
      (Number(def.baseScale ?? 1) !== 1 ||
        Number(def.defaultX ?? 0) !== 0 ||
        Number(def.defaultY ?? 0) !== 0);
    const hasCanopy = Boolean(
      def?.shelterZones?.length ||
        BUILTIN_SPRITE_SHELTER_DEFAULTS[asset.spritePath]?.shelterZones?.length
    );

    const shortRoleMap = {
      MARKET_VENDOR: 'VENDOR',
      IDLE_TOWNSFOLK: 'IDLE',
      SHELTERED_TOWNSFOLK: 'SHELTER',
      NIGHT_WATCHMAN: 'WATCH',
      STREET_PEDESTRIAN: 'WALK',
      STREET_PEDESTRIAN_POOL: 'POOL',
      RAIN_WALKER: 'RAIN',
      BG_CROWD_IDLE: 'BG-IDLE',
      BG_CROWD_CLUSTER: 'BG-POOL',
      BG_CROWD_WALKER: 'BG-WALK',
      BG_CROWD_WALKER_POOL: 'BG-LANE',
    };
    const roleTag = actorPreset
      ? shortRoleMap[actorPreset.presetKey] || actorPreset.presetKey
      : '';
    const cardTitle = isActor
      ? `${asset.filename} (Preset: ${actorPreset?.defaultName || 'Actor'} - Right-click to customize asset defaults)`
      : `${asset.filename} (Right-click to calibrate scale & rain canopy)`;

    return `
      <button
        type="button"
        class="env-sprite-card ${isCurrent ? 'is-selected' : ''}"
        ${pickAttr}="${escapeHtml(asset.spritePath)}"
        title="${escapeHtml(cardTitle)}"
      >
        <span
          class="env-sprite-thumb"
          style="background-image:url('${escapeHtml(asset.spritePath)}'); background-size:${bgSize}; background-position:${bgPos};"
        ></span>
        <span class="env-sprite-name">${escapeHtml(asset.label)}</span>
        <span class="env-sprite-tags">
          ${asset.hasGlow ? '<em class="env-tag-glow">GLOW</em>' : ''}
          ${isStrip ? `<em class="env-tag-frames">${effFrames}F</em>` : ''}
          ${roleTag ? `<em class="env-tag-def">${escapeHtml(roleTag)}</em>` : ''}
          ${hasCanopy ? '<em class="env-tag-def">CANOPY</em>' : ''}
          ${hasDef ? `<em class="env-tag-def">${formatNumDisplay(def.baseScale ?? 1, 2)}x</em>` : ''}
        </span>
      </button>
    `;
  }

  _renderCategorizedSpriteGallery({ selectedPath, pickAttr, preferActorsFirst = false }) {
    const envAssets = this._spriteCatalog.filter((a) => !this._isActorAsset(a));
    const actorAssets = this._spriteCatalog.filter((a) => this._isActorAsset(a));

    const groups = preferActorsFirst
      ? [
          { label: 'Actor Assets', items: actorAssets, emptyMsg: 'No actor sprites yet.' },
          { label: 'Environment Assets', items: envAssets, emptyMsg: 'No environment sprites yet.' },
        ]
      : [
          { label: 'Environment Assets', items: envAssets, emptyMsg: 'No environment sprites yet.' },
          { label: 'Actor Assets', items: actorAssets, emptyMsg: 'No actor sprites yet.' },
        ];

    return groups
      .map(
        (g) => `
          <div class="env-asset-cat-group">
            <div class="env-asset-cat-label">${escapeHtml(g.label)} (${g.items.length})</div>
            ${
              g.items.length > 0
                ? `<div class="env-sprite-gallery">${g.items
                    .map((a) => this._renderSpriteCardHtml(a, selectedPath, pickAttr))
                    .join('')}</div>`
                : `<span class="env-muted" style="font-size:0.74rem;">${escapeHtml(g.emptyMsg)}</span>`
            }
          </div>
        `
      )
      .join('');
  }

  _renderCategorizedSelectOptions(selectedPath) {
    const actorAssets = this._spriteCatalog.filter((a) => this._isActorAsset(a));
    const envAssets = this._spriteCatalog.filter((a) => !this._isActorAsset(a));
    const renderOpts = (list) =>
      list
        .map(
          (s) =>
            `<option value="${escapeHtml(s.spritePath)}" ${
              s.spritePath === selectedPath ? 'selected' : ''
            }>${escapeHtml(s.label)}</option>`
        )
        .join('');
    return `
      ${actorAssets.length > 0 ? `<optgroup label="Actor Assets">${renderOpts(actorAssets)}</optgroup>` : ''}
      ${envAssets.length > 0 ? `<optgroup label="Environment Assets">${renderOpts(envAssets)}</optgroup>` : ''}
    `;
  }

  /**
   * Collect all existing world tags across built-in atmosphere constants, world/encounter SQLite tables,
   * active Environment Studio drafts, and active simulator tags (excluding character talent traits).
   */
  _collectAvailableWorldTags() {
    const groundTagSet = new Set(Object.values(GROUND_MODEL_TAG_MAP));
    const atmosphereSet = new Set(BUILTIN_WORLD_TAGS);
    const storySet = new Set();

    const addTagTo = (targetSet, raw) => {
      if (!raw) return;
      const t = String(raw).trim().toUpperCase();
      if (!t || groundTagSet.has(t)) return;
      if (atmosphereSet.has(t)) return;
      if (t.startsWith('TAG_TLT_')) return;
      if (t.startsWith('TAG_')) {
        targetSet.add(t);
      }
    };

    const harvestList = (targetSet, val) => {
      for (const item of parseListField(val)) {
        addTagTo(targetSet, item);
      }
    };

    const harvestJsonTextTokens = (targetSet, rawJson) => {
      if (!rawJson) return;
      const str = typeof rawJson === 'string' ? rawJson : JSON.stringify(rawJson);
      const matches = str.match(/\bTAG_[A-Z0-9_]+\b/g);
      if (matches) {
        for (const m of matches) addTagTo(targetSet, m);
      }
    };

    const safeReadAll = (table) => {
      try {
        return this._crud.readAll(table) || [];
      } catch {
        return [];
      }
    };

    for (const row of safeReadAll('world_environments')) {
      harvestList(storySet, row.ambient_tags);
    }
    for (const row of safeReadAll('world_environment_layers')) {
      harvestList(storySet, row.required_world_tags);
      harvestList(storySet, row.forbidden_world_tags);
    }
    for (const row of safeReadAll('world_environment_actors')) {
      harvestList(storySet, row.required_world_tags);
      harvestList(storySet, row.forbidden_world_tags);
    }
    for (const row of safeReadAll('encounters')) {
      harvestList(storySet, row.required_world_tags);
      harvestList(storySet, row.forbidden_world_tags);
      harvestJsonTextTokens(storySet, row.tag_weight_multipliers);
    }
    for (const row of safeReadAll('encounter_states')) {
      harvestJsonTextTokens(storySet, row.on_enter_payload);
    }
    for (const row of safeReadAll('encounter_transitions')) {
      harvestJsonTextTokens(storySet, row.world_tag_conditions);
      harvestJsonTextTokens(storySet, row.on_success_payload);
      harvestJsonTextTokens(storySet, row.on_fail_payload);
    }
    for (const row of safeReadAll('shrine_boons')) {
      addTagTo(storySet, row.granted_tag);
    }
    for (const row of safeReadAll('character_backgrounds')) {
      harvestList(storySet, row.starting_tags);
    }
    for (const row of safeReadAll('run_world_tags')) {
      addTagTo(storySet, row.tag_key);
    }

    // Also include unsaved draft tags & simulator tags in memory
    for (const d of this._draftLayers || []) {
      harvestList(storySet, d.row?.required_world_tags);
      harvestList(storySet, d.row?.forbidden_world_tags);
    }
    for (const d of this._draftActors || []) {
      harvestList(storySet, d.row?.required_world_tags);
      harvestList(storySet, d.row?.forbidden_world_tags);
    }
    for (const t of this._simWorldTags || []) {
      addTagTo(storySet, t);
    }

    return [
      {
        label: 'Atmosphere & Crowd Tags',
        tags: Array.from(atmosphereSet).sort(),
      },
      {
        label: 'World, Story & Encounter Tags',
        tags: Array.from(storySet).sort(),
      },
    ].filter((g) => g.tags.length > 0);
  }

  /**
   * Render a grouped world-tag dropdown paired with removable tag chips and (?) hover tooltip.
   */
  _renderWorldTagPickerHtml({
    id,
    label = '',
    tip = '',
    selectedTags = [],
    variant = 'normal',
    emptyText = 'None',
    placeholder = '+ Select world tag...',
  }) {
    const selected = parseListField(selectedTags);
    const selectedSet = new Set(selected);
    const groups = this._collectAvailableWorldTags();

    const optGroupsHtml = groups
      .map((g) => {
        const avail = g.tags.filter((t) => !selectedSet.has(t));
        if (avail.length === 0) return '';
        return `<optgroup label="${escapeHtml(g.label)}">${avail
          .map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`)
          .join('')}</optgroup>`;
      })
      .filter(Boolean)
      .join('');

    const chipsHtml =
      selected.length > 0
        ? selected
            .map(
              (t) =>
                `<button type="button" class="env-tag-chip ${
                  variant === 'forbidden' ? 'is-forbidden' : ''
                }" data-remove-picker-tag="${escapeHtml(t)}" title="Click to remove ${escapeHtml(
                  t
                )}">${escapeHtml(t)} &times;</button>`
            )
            .join('')
        : `<span class="env-muted" style="font-size:0.72rem;">${escapeHtml(emptyText)}</span>`;

    return `
      <div class="env-form-row env-tag-picker-wrap" data-tag-picker="${escapeHtml(id)}">
        ${
          label
            ? `<span class="env-label-with-tip">${escapeHtml(label)} ${tip ? renderTip(tip) : ''}</span>`
            : ''
        }
        <select id="${escapeHtml(id)}" class="env-tag-select">
          <option value="">${escapeHtml(placeholder)}</option>
          ${optGroupsHtml}
          <option value="__CUSTOM__">+ Custom TAG_*...</option>
        </select>
        <div class="env-tag-custom-slot"></div>
        <div class="env-tag-chips">${chipsHtml}</div>
      </div>
    `;
  }

  /**
   * Bind selection, chip removal, and optional custom-tag creation for a world-tag dropdown picker.
   */
  _bindWorldTagPicker(
    rootEl,
    {
      id,
      getTags,
      onChange,
      label = '',
      tip = '',
      variant = 'normal',
      emptyText = 'None',
      placeholder = '+ Select world tag...',
    }
  ) {
    const wrap = rootEl.querySelector(`[data-tag-picker="${id}"]`);
    if (!wrap) return;

    const refreshSelf = () => {
      const temp = document.createElement('div');
      temp.innerHTML = this._renderWorldTagPickerHtml({
        id,
        label,
        tip,
        selectedTags: getTags(),
        variant,
        emptyText,
        placeholder,
      }).trim();
      const nextEl = temp.firstElementChild;
      if (nextEl && wrap.parentNode) {
        wrap.replaceWith(nextEl);
        this._bindWorldTagPicker(rootEl, {
          id,
          getTags,
          onChange,
          label,
          tip,
          variant,
          emptyText,
          placeholder,
        });
      }
    };

    const commitAddTag = (rawInput) => {
      const cleaned = String(rawInput || '')
        .trim()
        .toUpperCase()
        .replace(/[\s-]+/g, '_')
        .replace(/[^A-Z0-9_]/g, '');
      if (!cleaned) return;
      const formatted = cleaned.startsWith('TAG_') ? cleaned : `TAG_${cleaned}`;
      const cur = parseListField(getTags());
      if (!cur.includes(formatted)) {
        const next = [...cur, formatted];
        onChange(next);
      }
      refreshSelf();
    };

    const selectEl = wrap.querySelector(`#${id}`);
    const customSlot = wrap.querySelector('.env-tag-custom-slot');
    if (selectEl) {
      selectEl.addEventListener('change', () => {
        const val = selectEl.value;
        if (!val) return;
        if (val === '__CUSTOM__') {
          selectEl.value = '';
          if (!customSlot || customSlot.querySelector('input')) return;
          customSlot.innerHTML = `
            <div class="env-tag-custom-inline">
              <input type="text" placeholder="TAG_CUSTOM_FLAG" />
              <button type="button" class="primary" data-commit-custom-tag>Add</button>
              <button type="button" data-cancel-custom-tag>&times;</button>
            </div>
          `;
          const inp = customSlot.querySelector('input');
          inp?.focus();
          customSlot.querySelector('[data-commit-custom-tag]')?.addEventListener('click', () => {
            commitAddTag(inp?.value || '');
          });
          customSlot.querySelector('[data-cancel-custom-tag]')?.addEventListener('click', () => {
            customSlot.innerHTML = '';
          });
          inp?.addEventListener('keydown', (ke) => {
            if (ke.key === 'Enter') {
              ke.preventDefault();
              commitAddTag(inp.value);
            } else if (ke.key === 'Escape') {
              ke.preventDefault();
              customSlot.innerHTML = '';
            }
          });
          return;
        }
        commitAddTag(val);
      });
    }

    wrap.querySelectorAll('[data-remove-picker-tag]').forEach((chip) => {
      chip.addEventListener('click', (ev) => {
        ev.preventDefault();
        const tagToRemove = chip.getAttribute('data-remove-picker-tag');
        const next = parseListField(getTags()).filter((t) => t !== tagToRemove);
        onChange(next);
        refreshSelf();
      });
    });
  }

  /**
   * Detect if an actor row's current behavior & Shelter/Spawn fields match one of ACTOR_ROLE_PRESETS.
   */
  _detectMatchingActorPresetKey(row) {
    if (!row) return '';
    const rowTimes = parseListField(row.allowed_times_of_day).join(',');
    const rowForb = parseListField(row.forbidden_world_tags).join(',');
    for (const preset of Object.values(ACTOR_ROLE_PRESETS)) {
      const pTimes = parseListField(preset.allowed_times_of_day).join(',');
      const pForb = parseListField(preset.forbidden_world_tags).join(',');
      if (
        row.actor_category === preset.actor_category &&
        row.spawner_mode === preset.spawner_mode &&
        row.depth_plane === preset.depth_plane &&
        row.rain_behavior === preset.rain_behavior &&
        row.min_crowd_tier === preset.min_crowd_tier &&
        rowTimes === pTimes &&
        rowForb === pForb
      ) {
        return preset.presetKey;
      }
    }
    return '';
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
    this._draftGroundModel = resolveGroundModelFromTags(envTags);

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

  _loadDraftActorsFromDb() {
    if (!this._selectedEnvKey) {
      this._draftActors = [];
      this._selectedActorId = null;
      return;
    }
    const rows = this._getDb().query(
      `SELECT * FROM world_environment_actors
       WHERE environment_key = ?
       ORDER BY z_depth DESC, sort_order ASC, actor_id ASC;`,
      [this._selectedEnvKey]
    );
    this._draftActors = rows.map((r) => ({
      row: {
        actor_category: 'STATIONARY_STAGE',
        spawner_mode: 'SINGLE',
        depth_plane: 'STAGE',
        z_depth: 0.31,
        x_offset: 0.0,
        y_offset: 0.0,
        scale: 1.0,
        sort_order: 0,
        glow_enabled: 1,
        light_intensity: 0.0,
        frame_count: 1,
        anim_fps: 6.0,
        max_concurrent: 1,
        spread_x: 0.0,
        direction_mode: 'BOTH',
        walk_speed: 0.85,
        respawn_min_sec: 1.5,
        respawn_max_sec: 5.0,
        use_custom_bounds: 0,
        min_x: -6.0,
        max_x: 6.0,
        flip_x: 0,
        casts_reflection: 1,
        brightness: 50,
        opacity: 1.0,
        spawn_chance: 1.0,
        rain_behavior: 'HIDE_IN_RAIN',
        min_crowd_tier: 'SPARSE',
        is_enabled: 1,
        schema_status: 'DRAFT',
        ...r,
      },
      isNew: false,
      isDirty: false,
    }));
    if (
      !this._selectedActorId ||
      !this._draftActors.some((d) => d.row.actor_id === this._selectedActorId)
    ) {
      this._selectedActorId = this._draftActors.length > 0 ? this._draftActors[0].row.actor_id : null;
    }
  }

  _nextScopedActorId(envKey) {
    let idx = 1;
    const existing = new Set(this._draftActors.map((d) => d.row.actor_id));
    while (idx < 999) {
      const candidate = `${envKey}_A${String(idx).padStart(2, '0')}`;
      if (!existing.has(candidate)) return candidate;
      idx++;
    }
    return `${envKey}_A99`;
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
            <div class="devtools-card-header" style="justify-content:space-between; flex-wrap:wrap; gap:0.5rem;">
              <div class="env-workspace-tabs" role="tablist">
                <button type="button" id="env-tab-layers" class="env-workspace-tab-btn is-active">
                  Structure Layers (0)
                </button>
                <button type="button" id="env-tab-actors" class="env-workspace-tab-btn">
                  Actors &amp; Crowd (0)
                </button>
              </div>
              <span class="env-muted" style="font-size:0.74rem;" id="env-workspace-hint">
                Drag layers to reorder Z-depth. Right-click any sprite thumbnail to calibrate scale &amp; 2D rain shelter canopy.
              </span>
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
    const toggleActionsBtn = this._container.querySelector('#env-actions-drawer #env-btn-toggle-actions');
    if (drawerEl && toggleActionsBtn) {
      toggleActionsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const collapsed = drawerEl.classList.toggle('is-collapsed');
        toggleActionsBtn.innerHTML = collapsed ? '&#9664; Actions' : '&#9654; Actions';
        toggleActionsBtn.setAttribute('aria-expanded', String(!collapsed));
      });
    }

    this._container.querySelector('#env-tab-layers').addEventListener('click', () => {
      this._workspaceMode = 'LAYERS';
      this._renderLayerList();
      this._renderLayerInspector();
    });

    this._container.querySelector('#env-tab-actors').addEventListener('click', () => {
      this._workspaceMode = 'ACTORS';
      this._renderLayerList();
      this._renderLayerInspector();
    });

    this._container.querySelector('#env-btn-add-layer').addEventListener('click', () => {
      if (this._workspaceMode === 'ACTORS') {
        this._handleAddDraftActor();
      } else {
        this._handleAddDraftLayer();
      }
    });
    this._container.querySelector('#lyr-btn-save').addEventListener('click', () => {
      if (this._workspaceMode === 'ACTORS') {
        const draft = this._draftActors.find((d) => d.row.actor_id === this._selectedActorId);
        if (draft) this._saveSingleActorDraft(draft);
      } else {
        const draft = this._draftLayers.find((d) => d.row.layer_id === this._selectedLayerId);
        if (draft) this._saveSingleDraft(draft);
      }
    });
    this._container.querySelector('#lyr-btn-duplicate').addEventListener('click', () => {
      if (this._workspaceMode === 'ACTORS') {
        this._duplicateSelectedActor();
      } else {
        this._duplicateSelection();
      }
    });
    this._container.querySelector('#lyr-btn-delete').addEventListener('click', () => {
      if (this._workspaceMode === 'ACTORS') {
        this._deleteSelectedActor();
      } else {
        this._deleteSelection();
      }
    });
    this._container.querySelector('#env-btn-revert-layers').addEventListener('click', () => {
      if (this._workspaceMode === 'ACTORS') {
        this._loadDraftActorsFromDb();
        this._updateSaveAllButton();
        this._renderLayerList();
        this._renderLayerInspector();
        this._applyAndBroadcastPreview();
        this._showStatus('Reverted unsaved actor drafts back to saved database state.', 'info');
      } else {
        this._loadDraftLayersFromDb();
        this._updateSaveAllButton();
        this._renderLayerList();
        this._renderLayerInspector();
        this._applyAndBroadcastPreview();
        this._showStatus('Reverted unsaved layer drafts back to saved database state.', 'info');
      }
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
          <span class="env-label-with-tip">Environment ${renderTip('Select which environment scene you are editing.')}</span>
          <select id="env-select-key">${optionsHtml}</select>
        </label>
        <button type="button" id="env-btn-pin-title" ${!this._selectedEnvKey ? 'disabled' : ''}>
          ${isPinned ? 'Pinned on Title' : 'Pin to Title'}
        </button>
        <label class="devtools-field-inline">
          <span class="env-label-with-tip">Ground Mesh ${renderTip('Choose the 3D ground mesh stage: flat earth, cobblestone street, waterfront bridge + water, grassy trail, lush rainforest floor, or craggy mountain ridge.')}</span>
          <select id="env-select-ground">
            <option value="FLAT_GROUND" ${activeGround === 'FLAT_GROUND' ? 'selected' : ''}>Flat Earth Ground</option>
            <option value="COBBLESTONE_STREET" ${activeGround === 'COBBLESTONE_STREET' ? 'selected' : ''}>3D Cobble Road + Curb</option>
            <option value="WATERFRONT_BRIDGE" ${activeGround === 'WATERFRONT_BRIDGE' ? 'selected' : ''}>3D Waterfront Bridge + Water</option>
            <option value="GRASSY_TRAIL" ${activeGround === 'GRASSY_TRAIL' ? 'selected' : ''}>3D Grassy Trail</option>
            <option value="RAINFOREST_FLOOR" ${activeGround === 'RAINFOREST_FLOOR' ? 'selected' : ''}>3D Rainforest Floor (Lush)</option>
            <option value="MOUNTAIN_RIDGE" ${activeGround === 'MOUNTAIN_RIDGE' ? 'selected' : ''}>3D Mountain Ridge</option>
          </select>
        </label>
        <button type="button" id="env-btn-save-all" class="primary" title="Save all environment, layer, actor, ground, and JSON settings">Save All</button>
        <details class="env-quick-create">
          <summary>+ New Environment</summary>
          <div class="env-quick-create-pop">
            <input type="text" id="env-new-name" placeholder="Environment Name (e.g. Town Plaza)" maxlength="80" />
            <button type="button" id="env-btn-create-env" class="primary">Create</button>
          </div>
        </details>
      </div>

      <div class="env-studio-bar-group">
        <label class="env-inline-check">
          <input type="checkbox" id="env-chk-livesync" ${this._liveSyncEnabled ? 'checked' : ''} />
          <span class="env-label-with-tip">Live Title Sync ${renderTip('Mirror your current preview onto the Game tab Title Screen in real time.')}</span>
        </label>
      </div>
    `;

    bar.querySelector('#env-select-key').addEventListener('change', (e) => {
      this._selectedEnvKey = e.target.value || null;
      this._loadDraftLayersFromDb();
      this._loadDraftActorsFromDb();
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
        this._updateSaveAllButton();
        this._applyAndBroadcastPreview();
      }
    });

    bar.querySelector('#env-btn-save-all').addEventListener('click', () => {
      this._handleSaveAllSettings();
    });
    this._updateSaveAllButton();

    bar.querySelector('#env-btn-create-env').addEventListener('click', () => {
      const rawName = bar.querySelector('#env-new-name').value.trim();
      if (!rawName) {
        this._showStatus('Provide a display name for the new environment.', 'error');
        return;
      }
      try {
        const created = this._crud.create('world_environments', {
          display_name: rawName,
          ambient_tags: '[]',
          weather_key: null,
        });
        this._selectedEnvKey = created.environment_key;
        if (!this._getPinnedTitleEnv()) {
          this._setPinnedTitleEnv(created.environment_key);
        }
        this._loadDraftLayersFromDb();
        this._loadDraftActorsFromDb();
        this._onDataChanged?.();
        this.refresh();
        this._showStatus(`Created environment "${created.display_name}".`, 'success');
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
        }>${escapeHtml(t.display_name)}</option>`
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

    const crowdOpts = [
      `<option value="AUTO" ${this._simCrowdTier === 'AUTO' ? 'selected' : ''}>AUTO (By Time &amp; Weather)</option>`,
      ...ALLOWED_CROWD_TIERS.map(
        (tier) =>
          `<option value="${tier}" ${tier === this._simCrowdTier ? 'selected' : ''}>${tier} (Manual Lock)</option>`
      ),
    ].join('');

    const factions = this._crud.readAll('factions');
    const factionOpts = [
      `<option value="">(None / Any)</option>`,
      ...factions.map(
        (f) =>
          `<option value="${escapeHtml(f.faction_id)}" ${
            f.faction_id === this._simFactionId ? 'selected' : ''
          }>${escapeHtml(f.display_name || f.faction_id)}</option>`
      ),
    ].join('');

    const stances = this._crud.readAll('faction_rivalry_stance_types');
    const stanceOpts = [
      `<option value="">(None / Any)</option>`,
      ...stances.map(
        (s) =>
          `<option value="${escapeHtml(s.stance_code)}" ${
            s.stance_code === this._simStanceCode ? 'selected' : ''
          }>${escapeHtml(s.display_name || s.stance_code)}</option>`
      ),
    ].join('');

    panel.innerHTML = `
      <div class="devtools-card-header">
        <h2 class="env-label-with-tip">
          Atmosphere Simulator
          ${renderTip('Temporary sandbox controls to preview time, weather, crowd bustle, dread, and world tags without overwriting game presets.')}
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
          <div class="devtools-actions" style="flex-wrap:wrap; gap:0.4rem;">
            <button type="button" id="env-btn-lightning">Flash Lightning</button>
            <label class="env-inline-check" style="font-size:0.75rem;">
              <input type="checkbox" id="env-chk-shelters" ${this._showShelterZones ? 'checked' : ''} />
              <span class="env-label-with-tip">Show Shelter Zones ${renderTip('Draw 3D canopy overhang boxes from 2D building/stall sprites so you can visually verify rain shelter placement.')}</span>
            </label>
          </div>
        </div>

        <div class="env-section-block">
          <h3 class="env-section-heading">
            <span class="env-label-with-tip">Crowd, Dread &amp; Factions ${renderTip('AUTO scales Crowd Bustle naturally by Time of Day, Weather, Spirit Threat, and World Tags (TAG_CURFEW / TAG_FESTIVAL), enforcing per-tier Stage & Background actor caps and walker cadence.')}</span>
          </h3>
          <div class="env-actor-counter-card" id="env-live-actor-counter">
            <div class="env-actor-counter-head">
              <span id="env-cnt-bustle-reason">Active Bustle</span>
              <span class="env-bustle-tier-pill" id="env-cnt-bustle-pill">NORMAL</span>
            </div>
            <div class="env-actor-counter-grid">
              <div class="env-actor-counter-cell">
                <span class="cnt-label">On-Screen Now</span>
                <strong class="cnt-val" id="env-cnt-onscreen">0</strong>
                <span class="cnt-sub" id="env-cnt-onscreen-sub">Stage 0 · BG 0 · Walk 0</span>
              </div>
              <div class="env-actor-counter-cell">
                <span class="cnt-label">Spawned Pool / Cap</span>
                <strong class="cnt-val" id="env-cnt-pool">0 / 15</strong>
                <span class="cnt-sub" id="env-cnt-pool-sub">Stage 0/8 · BG 0/7</span>
              </div>
            </div>
          </div>
          <div class="env-inspector-row-2" style="margin-top:0.35rem;">
            <label class="env-form-row">
              <span>Crowd Bustle</span>
              <select id="env-sim-crowd">${crowdOpts}</select>
            </label>
            <label class="env-form-row">
              <span>Spirit Threat</span>
              <input type="number" id="env-sim-threat" min="0" max="100" step="1" value="${this._simSpiritThreat}" />
            </label>
          </div>
          <div class="env-inspector-row-2">
            <label class="env-form-row">
              <span>Active Faction</span>
              <select id="env-sim-faction">${factionOpts}</select>
            </label>
            <label class="env-form-row">
              <span>Rivalry Stance</span>
              <select id="env-sim-stance">${stanceOpts}</select>
            </label>
          </div>
          <div class="devtools-actions">
            <button type="button" id="env-btn-reroll-seed" title="Re-roll deterministic seed for slot_key and spawn_chance">Re-roll Actor Seed</button>
          </div>
        </div>

        <div class="env-section-block">
          <h3 class="env-section-heading">
            <span class="env-label-with-tip">World Tags ${renderTip('Simulate active TAG_* flags in memory to test conditional sprites and actors that appear or hide based on story state.')}</span>
          </h3>
          ${this._renderWorldTagPickerHtml({
            id: 'env-sim-tag-picker',
            selectedTags: this._simWorldTags,
            emptyText: 'No simulated tags',
            placeholder: '+ Simulate world tag...',
          })}
        </div>

        <button type="button" id="env-btn-reset-sim" class="env-sim-reset-btn">Reset</button>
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

    panel.querySelector('#env-chk-shelters')?.addEventListener('change', (e) => {
      this._showShelterZones = e.target.checked;
      this._renderer?.setShowShelterZones(this._showShelterZones);
    });

    panel.querySelector('#env-sim-crowd')?.addEventListener('change', (e) => {
      this._simCrowdTier = e.target.value;
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
    });

    panel.querySelector('#env-sim-threat')?.addEventListener('input', (e) => {
      this._simSpiritThreat = Math.max(0, Number(e.target.value) || 0);
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
    });

    panel.querySelector('#env-sim-faction')?.addEventListener('change', (e) => {
      this._simFactionId = e.target.value || '';
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
    });

    panel.querySelector('#env-sim-stance')?.addEventListener('change', (e) => {
      this._simStanceCode = e.target.value || '';
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
    });

    panel.querySelector('#env-btn-reroll-seed')?.addEventListener('click', () => {
      this._simActorSeed += 1;
      this._renderSimulatorControls();
      this._renderLayerList();
      this._applyAndBroadcastPreview();
    });

    this._bindWorldTagPicker(panel, {
      id: 'env-sim-tag-picker',
      getTags: () => this._simWorldTags,
      emptyText: 'No simulated tags',
      placeholder: '+ Simulate world tag...',
      onChange: (nextTags) => {
        this._simWorldTags = nextTags;
        this._renderLayerList();
        this._renderLayerInspector();
        this._applyAndBroadcastPreview();
      },
    });

    panel.querySelector('#env-btn-reset-sim').addEventListener('click', () => {
      this._stopAutoCycle();
      this._simTimeKey = TITLE_DEFAULT_TIME_KEY;
      this._simWeatherKey = TITLE_DEFAULT_WEATHER_KEY;
      this._simWorldTags = [];
      this._simCrowdTier = 'AUTO';
      this._simSpiritThreat = 0;
      this._simFactionId = '';
      this._simStanceCode = '';
      this._simActorSeed = 1;
      this._visualOverrides = {};
      this._renderSimulatorControls();
      this._renderLightingControls();
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview({ resetTitle: true });
      this._showStatus(
        `Reset simulator to default (${TITLE_DEFAULT_TIME_KEY} + ${TITLE_DEFAULT_WEATHER_KEY}).`,
        'info'
      );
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
    const gfx = this._renderer?.getGraphicsSettings?.() || { ...DEFAULT_GRAPHICS_SETTINGS };

    const gfxSliderFields = [
      ['fogIntensity', 'Fog Scale', 'Fine-tune global aerial perspective haze and valley mist strength (1.00 = calibrated default).', 0, 2.0, 0, 2.0],
      ['bloomIntensity', 'Bloom Scale', 'Fine-tune soft halation strength around lit lanterns and capiz windows.', 0, 2.5, 0, 2.5],
      ['dofIntensity', 'Depth Blur Scale', 'Fine-tune Gaussian depth-of-field blur radius on FAR_BG, HORIZON, and FG_NEAR.', 0, 2.5, 0, 2.5],
      ['volumetricLightIntensity', 'Volumetric Light Scale', 'Fine-tune lantern light cones, warm ground light pools, crepuscular shafts, and rim catchlight.', 0, 2.5, 0, 2.5],
      ['shadowStrength', 'Shadow Strength', 'Fine-tune directional sun/moon shadow contrast and grounded contact shadow darkness.', 0, 2.0, 0, 2.0],
    ];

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
          Graphics &amp; Lighting (${overrideCount})
          ${renderTip('Configure shared game Graphics settings, effect intensities, and custom scene lighting overrides.')}
        </h2>
        <div class="devtools-actions">
          <button type="button" id="env-btn-reset-gfx" title="Reset shared Graphics settings and effect scales to defaults">Reset Graphics</button>
          <button type="button" id="env-btn-copy-light">Copy JSON</button>
          <button type="button" id="env-btn-clear-light" ${overrideCount === 0 ? 'disabled' : ''}>Reset Lighting</button>
        </div>
      </div>

      <div class="env-section-block">
        <h3 class="env-section-heading">Graphics Quality</h3>
        <div class="env-slider-list">
          <label class="env-form-row">
            <span class="env-label-with-tip">Shadow Quality ${renderTip('Controls directional shadow map resolution (512 / 1024 / 2048), filter softness, and primary stage lantern shadow casting.')}</span>
            <select data-dt-gfx-select="shadowQuality">
              ${['LOW', 'MEDIUM', 'HIGH']
                .map((q) => `<option value="${q}" ${gfx.shadowQuality === q ? 'selected' : ''}>${q}</option>`)
                .join('')}
            </select>
          </label>
          <label class="env-form-row">
            <span class="env-label-with-tip">Anti-Aliasing ${renderTip('Toggles bandlimited sub-pixel sprite texel AA and directional post-process edge anti-aliasing.')}</span>
            <select data-dt-gfx-bool="antiAliasing">
              <option value="true" ${gfx.antiAliasing ? 'selected' : ''}>Enabled</option>
              <option value="false" ${!gfx.antiAliasing ? 'selected' : ''}>Disabled</option>
            </select>
          </label>
          <label class="env-form-row">
            <span class="env-label-with-tip">Bloom &amp; Lighting Effects ${renderTip('Controls post-process soft bloom, volumetric downward lantern cones, warm ground pools, and crepuscular shafts.')}</span>
            <select data-dt-gfx-select="lightingEffects">
              ${['OFF', 'LOW', 'MEDIUM', 'HIGH']
                .map((t) => `<option value="${t}" ${gfx.lightingEffects === t ? 'selected' : ''}>${t}</option>`)
                .join('')}
            </select>
          </label>
          <label class="env-form-row">
            <span class="env-label-with-tip">Depth of Field Blur ${renderTip('Toggles depth-aware separable Gaussian blur on distant backgrounds and extreme near-lens framing.')}</span>
            <select data-dt-gfx-bool="depthOfField">
              <option value="true" ${gfx.depthOfField ? 'selected' : ''}>Enabled</option>
              <option value="false" ${!gfx.depthOfField ? 'selected' : ''}>Disabled</option>
            </select>
          </label>
          <label class="env-form-row">
            <span class="env-label-with-tip">Atmospheric Fog ${renderTip('Scales aerial perspective distance haze and drifting mist bands (LOW / MEDIUM / HIGH).')}</span>
            <select data-dt-gfx-select="atmosphericFog">
              ${['LOW', 'MEDIUM', 'HIGH']
                .map((t) => `<option value="${t}" ${gfx.atmosphericFog === t ? 'selected' : ''}>${t}</option>`)
                .join('')}
            </select>
          </label>
          <label class="env-form-row">
            <span class="env-label-with-tip">Surface Reflections ${renderTip('Toggles wet planar ground reflections for sprites and stage actors.')}</span>
            <select data-dt-gfx-bool="surfaceReflections">
              <option value="true" ${gfx.surfaceReflections ? 'selected' : ''}>Enabled</option>
              <option value="false" ${!gfx.surfaceReflections ? 'selected' : ''}>Disabled</option>
            </select>
          </label>
        </div>
      </div>

      <div class="env-section-block">
        <div class="env-section-head-row">
          <h3 class="env-section-heading" style="margin:0;">
            <span class="env-label-with-tip">Effect Intensity ${renderTip('Adjustments here are saved as the default highest (HIGH / ON) baseline for in-game Options -> Graphics. MEDIUM and LOW scale down proportionally from these values.')}</span>
          </h3>
          <button type="button" class="env-mini-btn" id="env-btn-reset-cal" title="Reset calibrated HIGH baselines back to 1.00x">Reset 1.00x</button>
        </div>
        <div class="env-slider-list" style="margin-top:0.4rem;">
          ${gfxSliderFields
            .map(([key, label, tip, min, max, hMin, hMax]) =>
              renderSnapControl({
                id: `env-gfx-${key}`,
                label,
                tip,
                value: gfx[key] ?? DEFAULT_GRAPHICS_CALIBRATION[key],
                min,
                max,
                decimals: 2,
                fixedStep: 0.05,
                showTicks: false,
                nudgeStep: 0.01,
                hardMin: hMin,
                hardMax: hMax,
                isOverridden:
                  Math.abs(Number(gfx[key] ?? 1) - Number(DEFAULT_GRAPHICS_CALIBRATION[key] ?? 1)) > 0.001,
              })
            )
            .join('')}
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

    const applyAndSyncGfx = (patch) => {
      if (!this._renderer) return;
      const updated = this._renderer.updateGraphicsSettings(patch);
      this._channel?.postMessage({
        type: 'GRAPHICS_SETTINGS_UPDATED',
        source: 'devtools',
        settings: updated,
      });
    };

    panel.querySelectorAll('[data-dt-gfx-select]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const key = sel.getAttribute('data-dt-gfx-select');
        if (key) applyAndSyncGfx({ [key]: sel.value });
      });
    });

    panel.querySelectorAll('[data-dt-gfx-bool]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const key = sel.getAttribute('data-dt-gfx-bool');
        if (key) applyAndSyncGfx({ [key]: sel.value === 'true' });
      });
    });

    for (const [key] of gfxSliderFields) {
      bindSnapControl(panel, `env-gfx-${key}`, (val, wrap) => {
        const defVal = Number(DEFAULT_GRAPHICS_CALIBRATION[key] ?? 1);
        wrap.classList.toggle('is-overridden', Math.abs(val - defVal) > 0.001);
        if (this._renderer) {
          const updated = this._renderer.updateGraphicsCalibration({ [key]: val });
          this._channel?.postMessage({
            type: 'GRAPHICS_CALIBRATION_UPDATED',
            source: 'devtools',
            calibration: this._renderer.getGraphicsCalibration(),
          });
          this._channel?.postMessage({
            type: 'GRAPHICS_SETTINGS_UPDATED',
            source: 'devtools',
            settings: updated,
          });
          this._schedulePersistGraphicsCalibration();
        }
      });
    }

    panel.querySelector('#env-btn-reset-gfx')?.addEventListener('click', () => {
      const updated = this._renderer?.resetGraphicsSettings();
      if (updated) {
        this._channel?.postMessage({
          type: 'GRAPHICS_SETTINGS_UPDATED',
          source: 'devtools',
          settings: updated,
        });
      }
      this._renderLightingControls();
      this._showStatus('Reset Graphics quality tiers back to HIGH / Enabled (preserving calibrated max effect scales).', 'info');
    });

    panel.querySelector('#env-btn-reset-cal')?.addEventListener('click', async () => {
      const updated = this._renderer?.resetGraphicsCalibration();
      if (updated) {
        await this._persistGraphicsCalibration();
        this._channel?.postMessage({
          type: 'GRAPHICS_SETTINGS_UPDATED',
          source: 'devtools',
          settings: updated,
        });
      }
      this._renderLightingControls();
      this._showStatus('Reset calibrated max Effect Intensity baselines back to 1.00x.', 'info');
    });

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
  _syncWorkspaceTabsChrome() {
    const tabLayers = this._container.querySelector('#env-tab-layers');
    const tabActors = this._container.querySelector('#env-tab-actors');
    const hintEl = this._container.querySelector('#env-workspace-hint');
    const addBtn = this._container.querySelector('#env-btn-add-layer');
    const saveBtn = this._container.querySelector('#lyr-btn-save');
    const dupBtn = this._container.querySelector('#lyr-btn-duplicate');
    const delBtn = this._container.querySelector('#lyr-btn-delete');
    const isActors = this._workspaceMode === 'ACTORS';

    if (tabLayers) {
      tabLayers.classList.toggle('is-active', !isActors);
      tabLayers.textContent = `Structure Layers (${this._draftLayers.length})`;
    }
    if (tabActors) {
      tabActors.classList.toggle('is-active', isActors);
      tabActors.textContent = `Actors & Crowd (${this._draftActors.length})`;
    }
    if (hintEl) {
      hintEl.textContent = isActors
        ? 'Configure stationary/mobile stage & background characters, crowd pools, and 2D rain shelter rules.'
        : 'Drag layers to reorder Z-depth. Right-click any sprite thumbnail to calibrate scale & 2D rain shelter canopy.';
    }
    if (addBtn) {
      addBtn.textContent = isActors ? '+ New Actor' : '+ New Layer';
      addBtn.disabled = !this._selectedEnvKey;
    }
    if (isActors) {
      const selActor = this._draftActors.find((d) => d.row.actor_id === this._selectedActorId);
      if (saveBtn) {
        saveBtn.textContent = 'Save Actor';
        saveBtn.disabled = !selActor;
      }
      if (dupBtn) dupBtn.disabled = !selActor;
      if (delBtn) delBtn.disabled = !selActor;
    } else {
      if (saveBtn) saveBtn.textContent = 'Save Layer';
    }
  }

  _renderLayerList() {
    this._syncWorkspaceTabsChrome();
    if (this._workspaceMode === 'ACTORS') {
      this._renderActorList();
      return;
    }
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

    // Organize into collapsible Group folders + ungrouped items
    const groupsMap = new Map();
    for (const gName of this._emptyGroups) {
      groupsMap.set(gName, []);
    }
    const ungrouped = [];
    for (const entry of ordered) {
      const gName = this._getLayerGroup(entry.item.row);
      if (gName) {
        if (!groupsMap.has(gName)) groupsMap.set(gName, []);
        groupsMap.get(gName).push(entry);
      } else {
        ungrouped.push(entry);
      }
    }

    const renderLayerRow = ({ item, depth }, inGroup = false) => {
      const r = item.row;
      const isPrimary = r.layer_id === this._selectedLayerId;
      const isMulti = this._selectedLayerIds.has(r.layer_id);
      const isSel = !this._selectedGroupName && (isPrimary || isMulti);
      const badge = item.isNew ? 'NEW*' : item.isDirty ? 'UNSAVED*' : 'SAVED';
      const isVis = visibleSet.has(r.layer_id);
      const eyeIcon = this._renderEyeIcon(isVis);
      const assetMeta = this._findCatalogAsset(r.sprite_path);
      const planeLabel = DEPTH_PLANE_BANDS[r.depth_plane]?.label || r.depth_plane;
      const indentPx = (inGroup ? 14 : 0) + depth * 12;
      const thumbHtml = r.sprite_path
        ? `<span class="env-list-thumb" style="background-image:url('${escapeHtml(r.sprite_path)}'); background-size:${Number(r.frame_count || 1) > 1 ? `${Number(r.frame_count) * 100}% 100%` : 'contain'};"></span>`
        : `<span class="env-list-thumb is-empty"></span>`;

      return `
        <div
          class="env-layer-item ${isSel ? 'is-selected' : ''} ${depth > 0 ? 'is-child' : ''}"
          style="margin-left:${indentPx}px"
          draggable="true"
          data-select-layer="${escapeHtml(r.layer_id)}"
          data-depth-plane="${escapeHtml(r.depth_plane)}"
          data-parent-id="${escapeHtml(r.parent_layer_id || '')}"
        >
          <span class="env-drag-handle" title="Drag up/down to reorder, or drop onto a Group folder">&#8942;&#8942;</span>
          ${thumbHtml}
          <div class="env-layer-item-body">
            <div class="env-layer-item-top">
              <strong>${depth > 0 ? '&#8627; ' : ''}${escapeHtml(r.display_name || assetMeta?.label || r.layer_id)}</strong>
              <span class="env-mini-badge ${item.isDirty || item.isNew ? 'is-warn' : ''}">${badge}</span>
            </div>
            <div class="env-layer-item-sub">
              <span>${escapeHtml(r.layer_id)}</span>
              <span>${escapeHtml(depth > 0 ? (Number(r.z_depth) <= 0 ? 'Front' : 'Behind') : planeLabel)} · <button type="button" class="env-vis-pill ${isVis ? '' : 'is-off'}" data-toggle-vis="${escapeHtml(r.layer_id)}" title="${isVis ? 'Visible (click to hide, Alt+Click to Solo)' : 'Hidden (click to show, Alt+Click to Solo)'}">${eyeIcon}</button></span>
            </div>
          </div>
        </div>
      `;
    };

    const groupNamesSorted = Array.from(groupsMap.keys()).sort((a, b) => a.localeCompare(b));
    const groupSectionsHtml = groupNamesSorted
      .map((gName) => {
        const members = groupsMap.get(gName) || [];
        const isCollapsed = this._collapsedGroups.has(gName);
        const isGroupSel = this._selectedGroupName === gName;
        const anyVis = members.some((m) => Number(m.item.row.is_enabled ?? 1) === 1);
        const groupEyeIcon = this._renderEyeIcon(anyVis);
        const membersHtml = isCollapsed ? '' : members.map((m) => renderLayerRow(m, true)).join('');
        return `
          <div class="env-group-block">
            <div class="env-group-header ${isGroupSel ? 'is-selected' : ''}" data-select-group="${escapeHtml(gName)}">
              <button type="button" class="env-group-collapse" data-toggle-collapse="${escapeHtml(gName)}" title="Collapse/Expand Group">${isCollapsed ? '&#9656;' : '&#9662;'}</button>
              <span class="env-group-title" data-rename-group="${escapeHtml(gName)}" title="Double-click to rename group">${escapeHtml(gName)}</span>
              <span class="env-group-count">${members.length}</span>
              <button type="button" class="env-vis-pill ${anyVis ? '' : 'is-off'}" data-toggle-group-vis="${escapeHtml(gName)}" title="${anyVis ? 'Group visible (click to hide all)' : 'Group hidden (click to show all)'}">${groupEyeIcon}</button>
            </div>
            ${membersHtml}
          </div>
        `;
      })
      .join('');

    const ungroupedHtml = ungrouped.map((entry) => renderLayerRow(entry, false)).join('');
    const shortcutsBarHtml = `<div class="env-shortcut-hint">Click: Select · Ctrl+Click: Multi · Shift+Click: Range · Alt+Click: Duplicate · Ctrl+G: Group</div>`;

    listEl.innerHTML = `${shortcutsBarHtml}${groupSectionsHtml}${ungroupedHtml}`;

    const visibleOrderedIds = Array.from(listEl.querySelectorAll('[data-select-layer]')).map((el) =>
      el.getAttribute('data-select-layer')
    );

    // Group folder click / collapse / visibility / drop handlers
    listEl.querySelectorAll('[data-toggle-collapse]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const gName = btn.getAttribute('data-toggle-collapse');
        if (this._collapsedGroups.has(gName)) this._collapsedGroups.delete(gName);
        else this._collapsedGroups.add(gName);
        this._renderLayerList();
      });
    });

    listEl.querySelectorAll('[data-toggle-group-vis]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const gName = btn.getAttribute('data-toggle-group-vis');
        const members = this._draftLayers.filter((d) => this._getLayerGroup(d.row) === gName);
        if (members.length === 0) return;
        const anyVis = members.some((m) => Number(m.row.is_enabled ?? 1) === 1);
        const nextVal = anyVis ? 0 : 1;
        for (const m of members) {
          m.row.is_enabled = nextVal;
          m.isDirty = true;
        }
        this._renderLayerList();
        this._renderLayerInspector();
        this._applyAndBroadcastPreview();
      });
    });

    listEl.querySelectorAll('[data-select-group]').forEach((hdr) => {
      hdr.addEventListener('click', (e) => {
        if (e.target.closest('.env-group-rename-input')) return;
        const gName = hdr.getAttribute('data-select-group');
        this._selectedGroupName = gName;
        this._selectedLayerId = null;
        this._selectedLayerIds.clear();
        this._renderLayerList();
        this._renderLayerInspector();
      });

      const titleEl = hdr.querySelector('[data-rename-group]');
      if (titleEl) {
        titleEl.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          const oldName = titleEl.getAttribute('data-rename-group');
          const input = document.createElement('input');
          input.type = 'text';
          input.className = 'env-group-rename-input';
          input.value = oldName;
          titleEl.replaceWith(input);
          input.focus();
          input.select();

          let done = false;
          const commit = () => {
            if (done) return;
            done = true;
            const next = input.value.trim();
            if (!next || next === oldName) {
              this._renderLayerList();
            } else {
              this._renameGroup(oldName, next);
            }
          };
          const cancel = () => {
            if (done) return;
            done = true;
            this._renderLayerList();
          };

          input.addEventListener('click', (ev) => ev.stopPropagation());
          input.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') {
              ev.preventDefault();
              commit();
            } else if (ev.key === 'Escape') {
              ev.preventDefault();
              cancel();
            }
          });
          input.addEventListener('blur', commit);
        });
      }

      hdr.addEventListener('dragover', (e) => {
        e.preventDefault();
        hdr.classList.add('is-drop-group');
      });
      hdr.addEventListener('dragleave', () => {
        hdr.classList.remove('is-drop-group');
      });
      hdr.addEventListener('drop', (e) => {
        e.preventDefault();
        hdr.classList.remove('is-drop-group');
        const gName = hdr.getAttribute('data-select-group');
        const srcId = draggedLayerId || e.dataTransfer?.getData('text/plain');
        if (!srcId || !gName) return;
        const idsToMove = this._selectedLayerIds.has(srcId) && this._selectedLayerIds.size > 1
          ? Array.from(this._selectedLayerIds)
          : [srcId];
        for (const id of idsToMove) {
          const d = this._draftLayers.find((x) => x.row.layer_id === id);
          if (d) {
            this._setLayerGroup(d.row, gName);
            d.isDirty = true;
          }
        }
        this._collapsedGroups.delete(gName);
        this._renderLayerList();
        this._renderLayerInspector();
        this._showStatus(`Moved ${idsToMove.length} layer(s) into "${gName}".`, 'success');
      });
    });

    // Per-layer visibility toggle & Alt+Click Solo
    listEl.querySelectorAll('[data-toggle-vis]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-toggle-vis');
        const draft = this._draftLayers.find((d) => d.row.layer_id === id);
        if (!draft) return;

        if (e.altKey) {
          if (this._soloSnapshot) {
            for (const d of this._draftLayers) {
              if (this._soloSnapshot.has(d.row.layer_id)) {
                d.row.is_enabled = this._soloSnapshot.get(d.row.layer_id);
                d.isDirty = true;
              }
            }
            this._soloSnapshot = null;
            this._showStatus('Restored visibility for all layers.', 'info');
          } else {
            this._soloSnapshot = new Map(this._draftLayers.map((d) => [d.row.layer_id, d.row.is_enabled]));
            for (const d of this._draftLayers) {
              d.row.is_enabled = d.row.layer_id === id ? 1 : 0;
              d.isDirty = true;
            }
            this._showStatus(`Soloed "${draft.row.display_name || id}". Alt+Click visibility again to restore.`, 'info');
          }
        } else {
          draft.row.is_enabled = Number(draft.row.is_enabled ?? 1) === 1 ? 0 : 1;
          draft.isDirty = true;
        }
        this._renderLayerList();
        this._renderLayerInspector();
        this._applyAndBroadcastPreview();
      });
    });

    let draggedLayerId = null;
    listEl.querySelectorAll('[data-select-layer]').forEach((el) => {
      el.addEventListener('click', (e) => {
        const clickedId = el.getAttribute('data-select-layer');
        const draft = this._draftLayers.find((d) => d.row.layer_id === clickedId);

        if (e.altKey && draft) {
          // Alt+Click: quick duplicate
          this._selectedGroupName = null;
          const copy = this._duplicateDraft(draft);
          if (copy) {
            this._selectedLayerIds = new Set([copy.row.layer_id]);
            this._lastClickedLayerId = copy.row.layer_id;
          }
          return;
        }

        this._selectedGroupName = null;

        if (e.shiftKey && this._lastClickedLayerId && visibleOrderedIds.includes(this._lastClickedLayerId)) {
          const a = visibleOrderedIds.indexOf(this._lastClickedLayerId);
          const b = visibleOrderedIds.indexOf(clickedId);
          const [start, end] = a <= b ? [a, b] : [b, a];
          if (!e.ctrlKey && !e.metaKey) {
            this._selectedLayerIds.clear();
          }
          for (let i = start; i <= end; i++) {
            this._selectedLayerIds.add(visibleOrderedIds[i]);
          }
          this._selectedLayerId = clickedId;
        } else if (e.ctrlKey || e.metaKey) {
          if (this._selectedLayerIds.size === 0 && this._selectedLayerId) {
            this._selectedLayerIds.add(this._selectedLayerId);
          }
          if (this._selectedLayerIds.has(clickedId)) {
            this._selectedLayerIds.delete(clickedId);
            if (this._selectedLayerId === clickedId) {
              this._selectedLayerId = Array.from(this._selectedLayerIds)[0] || null;
            }
          } else {
            this._selectedLayerIds.add(clickedId);
            this._selectedLayerId = clickedId;
          }
          this._lastClickedLayerId = clickedId;
        } else {
          this._selectedLayerIds = new Set([clickedId]);
          this._selectedLayerId = clickedId;
          this._lastClickedLayerId = clickedId;
        }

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
    this._syncWorkspaceTabsChrome();
    if (this._workspaceMode === 'ACTORS') {
      this._renderActorInspector();
      return;
    }
    const inspEl = this._container.querySelector('#env-studio-layer-inspector');
    if (!inspEl) return;

    const draft = this._draftLayers.find((d) => d.row.layer_id === this._selectedLayerId);
    const bulkTargets = this._getTargetDraftsForBulk();
    const saveBtn = this._container.querySelector('#lyr-btn-save');
    const dupBtn = this._container.querySelector('#lyr-btn-duplicate');
    const delBtn = this._container.querySelector('#lyr-btn-delete');
    if (saveBtn) {
      saveBtn.disabled = !draft;
      saveBtn.textContent = draft && (draft.isDirty || draft.isNew) ? 'Save Layer*' : 'Save Layer';
    }
    if (dupBtn) dupBtn.disabled = bulkTargets.length === 0;
    if (delBtn) delBtn.disabled = bulkTargets.length === 0;
    this._updateSaveAllButton();

    // Group Inspector (when a Group folder is selected)
    if (this._selectedGroupName) {
      this._renderGroupInspector(inspEl, this._selectedGroupName);
      return;
    }

    // Multi-Select Inspector (when 2+ layers are selected)
    if (this._selectedLayerIds.size > 1) {
      this._renderMultiSelectInspector(inspEl, bulkTargets);
      return;
    }

    if (!draft) {
      inspEl.innerHTML = `<p class="env-muted">Select a layer or Group on the left, or click "+ New Layer" to add a sprite.</p>`;
      return;
    }

    const r = draft.row;
    const currentGroup = this._getLayerGroup(r);
    const allGroups = this._getAllGroups();
    const glowEnabled = Number(r.glow_enabled ?? 1) === 1;
    const swayEnabled = Number(r.sway_factor ?? 0) > 0;
    const frameCount = Math.max(1, Math.floor(Number(r.frame_count ?? 1)));

    const selectedCatalog = this._findCatalogAsset(r.sprite_path);
    const hasPairedGlowFile = Boolean(selectedCatalog?.hasGlow || r.emissive_path);

    const spriteGalleryHtml = this._renderCategorizedSpriteGallery({
      selectedPath: r.sprite_path,
      pickAttr: 'data-pick-sprite',
      preferActorsFirst: false,
    });

    inspEl.innerHTML = `
      <div class="env-inspector-form">

        <div class="env-section-block">
          <h3 class="env-section-heading">Layer &amp; Group</h3>

          <label class="env-form-row">
            <span class="env-label-with-tip">Display Name ${renderTip('Human-readable label shown in the hierarchy list (e.g. Left House, Front Lamppost).')}</span>
            <input type="text" id="lyr-name" value="${escapeHtml(r.display_name)}" placeholder="e.g. Left Lamppost" />
          </label>

          <div class="env-inspector-row-3">
            <label class="env-form-row">
              <span class="env-label-with-tip">Group ${renderTip('Assign this sprite to a collapsible Group folder so you can organize, hide, or move/scale the group together while keeping each sprite\'s own Depth Plane and X/Y/Scale.')}</span>
              <div class="env-group-select-row">
                <select id="lyr-group">
                  <option value="">(None - Ungrouped)</option>
                  ${allGroups
                    .map(
                      (g) =>
                        `<option value="${escapeHtml(g)}" ${currentGroup === g ? 'selected' : ''}>${escapeHtml(g)}</option>`
                    )
                    .join('')}
                </select>
                <button type="button" class="env-mini-btn" id="lyr-btn-new-group" title="Create new Group (Ctrl+G)">+ Group</button>
              </div>
            </label>

            <label class="env-form-row">
              <span class="env-label-with-tip">Depth Plane ${renderTip('Constrained depth band: FG_NEAR/MID/FAR (close 3-sub-layer foreground), STAGE (street & actors), STRUCTURES (buildings & stalls), NEAR_BG, FAR_BG, HORIZON. Drag layers up/down in the hierarchy list to reorder.')}</span>
              <select id="lyr-plane">
                ${ALLOWED_DEPTH_PLANES.map(
                  (p) =>
                    `<option value="${p}" ${r.depth_plane === p ? 'selected' : ''}>${escapeHtml(
                      DEPTH_PLANE_BANDS[p]?.label || p
                    )}</option>`
                ).join('')}
              </select>
            </label>

            <label class="env-form-row">
              <span class="env-label-with-tip">Status ${renderTip('Publication status (DEPRECATED layers are hidden in game).')}</span>
              <select id="lyr-status">
                ${ALLOWED_SCHEMA_STATUSES.map(
                  (s) => `<option value="${s}" ${r.schema_status === s ? 'selected' : ''}>${s}</option>`
                ).join('')}
              </select>
            </label>
          </div>
        </div>

        <div class="env-section-block">
          <div class="env-section-head-row">
            <h3 class="env-section-heading">
              <span class="env-label-with-tip">
                Environment Assets
                ${renderTip('Click an asset thumbnail to assign it. Matching glow_<name>.png files are paired automatically without entering file paths.')}
              </span>
            </h3>
            <button type="button" class="env-mini-btn" id="lyr-btn-refresh-assets">Refresh Assets</button>
          </div>
          ${spriteGalleryHtml}
        </div>

        <div class="env-section-block">
          <h3 class="env-section-heading">Position &amp; Scale</h3>

          <div class="env-transform-grid">
            ${renderSnapControl({
              id: 'lyr-x',
              label: 'X Offset',
              tip: 'Horizontal position across the stage (slider steps by 0.25; use -0.01/+0.01 or click number for exact values).',
              value: r.x_offset,
              min: -20.0,
              max: 20.0,
              decimals: 2,
              hardMin: -30,
              hardMax: 30,
              fixedStep: 0.25,
              showTicks: false,
              nudgeStep: 0.01,
            })}

            ${renderSnapControl({
              id: 'lyr-y',
              label: 'Y Offset',
              tip: 'Vertical elevation (0.00 = roadbed, 0.20 = top of sidewalk; slider steps by 0.25; use -0.01/+0.01 or click number for exact values).',
              value: r.y_offset,
              min: -20.0,
              max: 20.0,
              decimals: 2,
              hardMin: -20,
              hardMax: 20,
              fixedStep: 0.25,
              showTicks: false,
              nudgeStep: 0.01,
            })}

            ${renderSnapControl({
              id: 'lyr-scale',
              label: 'Scale',
              tip: 'Overall sprite size multiplier (slider steps by 0.25; use -0.01/+0.01 or click number for exact values).',
              value: r.scale,
              min: 0.25,
              max: 3.5,
              decimals: 2,
              hardMin: 0.02,
              hardMax: 12,
              fixedStep: 0.25,
              showTicks: false,
              nudgeStep: 0.01,
            })}
          </div>
        </div>

        <div class="env-section-block">
          <h3 class="env-section-heading">Effects &amp; Animation</h3>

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
              id: 'lyr-brightness',
              label: 'Brightness',
              tip: 'Asset brightness multiplier (0 = dark, 50 = neutral default, 100 = 2x bright).',
              value: r.brightness ?? 50,
              min: 0,
              max: 100,
              decimals: 0,
              hardMin: 0,
              hardMax: 100,
              nudgeStep: 1,
            })}

            ${renderSnapControl({
              id: 'lyr-opacity',
              label: 'Opacity',
              tip: 'Asset transparency (0.00 = invisible, 1.00 = fully opaque; slider steps by 0.05; use -0.01/+0.01 or click number for exact values).',
              value: r.opacity ?? 1.0,
              min: 0,
              max: 1,
              decimals: 2,
              hardMin: 0,
              hardMax: 1,
              fixedStep: 0.05,
              showTicks: false,
              nudgeStep: 0.01,
            })}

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

        <details class="env-section-details">
          <summary class="env-section-heading">
            <span class="env-label-with-tip">
              Visibility Rules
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
              ${this._renderWorldTagPickerHtml({
                id: 'lyr-req-tags',
                label: 'Required World Tags',
                tip: 'Sprite only appears when ALL selected TAG_* world flags are currently active.',
                selectedTags: r.required_world_tags,
                variant: 'normal',
                emptyText: 'None required',
              })}
              ${this._renderWorldTagPickerHtml({
                id: 'lyr-forb-tags',
                label: 'Forbidden World Tags',
                tip: 'Sprite hides if ANY selected TAG_* world flag is currently active.',
                selectedTags: r.forbidden_world_tags,
                variant: 'forbidden',
                emptyText: 'None forbidden',
              })}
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

    // Identity & Group bindings
    inspEl.querySelector('#lyr-name').addEventListener('input', (e) => {
      r.display_name = e.target.value;
      markDirty(false);
    });

    inspEl.querySelector('#lyr-group').addEventListener('change', (e) => {
      this._setLayerGroup(r, e.target.value);
      markDirty(false);
    });

    inspEl.querySelector('#lyr-btn-new-group').addEventListener('click', () => {
      this._groupSelectionWithPrompt();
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

    inspEl.querySelector('#lyr-status').addEventListener('change', (e) => {
      r.schema_status = e.target.value;
      markDirty(false);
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
        if (meta && meta.hasGlow) {
          if (Number(r.light_intensity ?? 0) === 0 && Number(r.glow_enabled ?? 1) === 1) {
            r.light_intensity = 1.1;
          }
        } else {
          r.light_intensity = 0.0;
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
    bindSnapControl(inspEl, 'lyr-brightness', (v) => {
      r.brightness = Math.max(0, Math.min(100, Math.round(v)));
      markDirty(false);
    });
    bindSnapControl(inspEl, 'lyr-opacity', (v) => {
      r.opacity = Math.max(0, Math.min(1, Number(v.toFixed(2))));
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
    this._bindWorldTagPicker(inspEl, {
      id: 'lyr-req-tags',
      label: 'Required World Tags',
      tip: 'Sprite only appears when ALL selected TAG_* world flags are currently active.',
      variant: 'normal',
      emptyText: 'None required',
      getTags: () => parseListField(r.required_world_tags),
      onChange: (nextTags) => {
        r.required_world_tags = nextTags.length > 0 ? JSON.stringify(nextTags) : null;
        markDirty(false);
      },
    });
    this._bindWorldTagPicker(inspEl, {
      id: 'lyr-forb-tags',
      label: 'Forbidden World Tags',
      tip: 'Sprite hides if ANY selected TAG_* world flag is currently active.',
      variant: 'forbidden',
      emptyText: 'None forbidden',
      getTags: () => parseListField(r.forbidden_world_tags),
      onChange: (nextTags) => {
        r.forbidden_world_tags = nextTags.length > 0 ? JSON.stringify(nextTags) : null;
        markDirty(false);
      },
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
    const defaultY =
      this._draftGroundModel === 'COBBLESTONE_STREET' ||
      this._draftGroundModel === 'WATERFRONT_BRIDGE' ||
      this._draftGroundModel === 'MOUNTAIN_RIDGE'
        ? 0.2
        : 0.0;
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
      brightness: 50,
      opacity: 1.0,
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

  _duplicateDraft(sourceDraft, { silent = false } = {}) {
    if (!this._selectedEnvKey || !sourceDraft) return null;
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

    const created = { row: clonedRow, isNew: true, isDirty: true };
    this._draftLayers.push(created);
    this._selectedLayerId = newId;
    if (!silent) {
      this._selectedLayerIds = new Set([newId]);
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      this._showStatus(`Duplicated "${src.layer_id}" into "${newId}". Click Save to persist.`, 'info');
    }
    return created;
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

  _isGroundDirty() {
    if (!this._selectedEnvKey) return false;
    const envRow = this._crud.readOne('world_environments', { environment_key: this._selectedEnvKey });
    const envTags = envRow ? parseListField(envRow.ambient_tags) : [];
    const savedModel = resolveGroundModelFromTags(envTags);
    return (this._draftGroundModel || 'FLAT_GROUND') !== savedModel;
  }

  _updateSaveAllButton() {
    const saveAllBtn = this._container.querySelector('#env-btn-save-all');
    if (!saveAllBtn) return;
    const dirtyLayers = this._draftLayers.filter((d) => d.isDirty || d.isNew).length;
    const dirtyActors = this._draftActors.filter((d) => d.isDirty || d.isNew).length;
    const dirtyGround = this._isGroundDirty() ? 1 : 0;
    const totalDirty = dirtyLayers + dirtyActors + dirtyGround;
    saveAllBtn.disabled = !this._selectedEnvKey && totalDirty === 0;
    saveAllBtn.textContent = totalDirty > 0 ? `Save All (${totalDirty})` : 'Save All';
  }

  async _handleSaveAllSettings() {
    const dirty = this._draftLayers.filter((d) => d.isNew || d.isDirty);
    const dirtyActors = this._draftActors.filter((d) => d.isNew || d.isDirty);
    const groundDirty = this._isGroundDirty();
    const savedParts = [];

    try {
      if (dirty.length > 0) {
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
        savedParts.push(`${dirty.length} layer(s)`);
      }

      if (dirtyActors.length > 0) {
        for (const d of dirtyActors) {
          const payload = this._normalizeActorPayload(d.row);
          if (d.isNew) {
            d.row = { ...this._crud.create('world_environment_actors', payload) };
            d.isNew = false;
            d.isDirty = false;
          } else {
            d.row = {
              ...this._crud.update('world_environment_actors', { actor_id: d.row.actor_id }, payload),
            };
            d.isDirty = false;
          }
        }
        savedParts.push(`${dirtyActors.length} actor(s)`);
      }

      if (groundDirty && this._selectedEnvKey) {
        const envRow = this._crud.readOne('world_environments', { environment_key: this._selectedEnvKey });
        if (envRow) {
          const groundTagValues = new Set(Object.values(GROUND_MODEL_TAG_MAP));
          const tags = parseListField(envRow.ambient_tags).filter((t) => !groundTagValues.has(t));
          const nextGroundTag = GROUND_MODEL_TAG_MAP[this._draftGroundModel];
          if (nextGroundTag) {
            tags.push(nextGroundTag);
          }
          this._crud.update(
            'world_environments',
            { environment_key: this._selectedEnvKey },
            { ...envRow, ambient_tags: JSON.stringify(tags) }
          );
          savedParts.push(`ground model "${this._draftGroundModel}"`);
        }
      }

      await this._persistSpriteDefaults();
      savedParts.push('sprite_defaults.json');
      await this._persistGraphicsCalibration();
      savedParts.push('graphics_calibration.json');

      if (dirty.length > 0 || dirtyActors.length > 0 || groundDirty) {
        this._onDataChanged?.();
      }
      this._updateSaveAllButton();
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      this._showStatus(`Saved all settings (${savedParts.join(', ')}).`, 'success');
    } catch (err) {
      this._showStatus(err.message, 'error');
    }
  }

  _deleteSingleDraft(draft, { silent = false } = {}) {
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
      this._selectedLayerIds.delete(deletedId);
      if (this._selectedLayerId === deletedId) {
        this._selectedLayerId = this._draftLayers.length > 0 ? this._draftLayers[0].row.layer_id : null;
      }
      if (!silent) {
        this._renderLayerList();
        this._renderLayerInspector();
        this._applyAndBroadcastPreview();
        this._showStatus(`Deleted "${deletedId}".`, 'info');
      }
    } catch (err) {
      this._showStatus(err.message, 'error');
    }
  }

  _renderGroupInspector(inspEl, groupName) {
    const members = this._draftLayers.filter((d) => this._getLayerGroup(d.row) === groupName);
    this._renderBulkTransformInspector(inspEl, {
      title: `Group: ${groupName}`,
      subtitle: `${members.length} sprite(s) in this group (each keeps its own Depth Plane & X/Y/Scale).`,
      targets: members,
      isGroup: true,
      groupName,
    });
  }

  _renderMultiSelectInspector(inspEl, targets) {
    this._renderBulkTransformInspector(inspEl, {
      title: `Multi-Selection (${targets.length} layers)`,
      subtitle: 'Adjust position/scale together, press Ctrl+G to group, Ctrl+D to duplicate, or Del to delete.',
      targets,
      isGroup: false,
      groupName: null,
    });
  }

  _renderBulkTransformInspector(inspEl, { title, subtitle, targets, isGroup, groupName }) {
    const anyVis = targets.some((d) => Number(d.row.is_enabled ?? 1) === 1);
    inspEl.innerHTML = `
      <div class="env-inspector-form">
        <div class="env-section-block">
          <h3 class="env-section-heading">${escapeHtml(title)}</h3>
          <p class="env-muted">${escapeHtml(subtitle)}</p>

          ${
            isGroup
              ? `<label class="env-form-row">
                  <span>Rename Group</span>
                  <div class="env-group-select-row">
                    <input type="text" id="blk-group-name" value="${escapeHtml(groupName)}" />
                    <button type="button" class="env-mini-btn" id="blk-btn-rename">Rename</button>
                  </div>
                </label>`
              : ''
          }

          <div class="env-actions" style="margin-top:0.5rem;">
            ${!isGroup ? '<button type="button" id="blk-btn-group">Group Selected (Ctrl+G)</button>' : ''}
            <button type="button" id="blk-btn-ungroup">${isGroup ? 'Ungroup All (Ctrl+Shift+G)' : 'Remove from Group'}</button>
            <button type="button" id="blk-btn-vis">${anyVis ? 'Hide All' : 'Show All'}</button>
            <button type="button" id="blk-btn-dup">Duplicate (Ctrl+D)</button>
            <button type="button" id="blk-btn-del" class="danger">Delete (Del)</button>
          </div>
        </div>

        <div class="env-section-block">
          <h3 class="env-section-heading">Move &amp; Scale Together</h3>
          <div class="env-transform-grid">
            ${renderSnapControl({
              id: 'blk-dx',
              label: 'X Offset',
              tip: 'Shift all selected sprites horizontally (slider steps by 0.25; use -0.01/+0.01 or click number for exact values).',
              value: 0,
              min: -8.0,
              max: 8.0,
              decimals: 2,
              hardMin: -30,
              hardMax: 30,
              fixedStep: 0.25,
              showTicks: false,
              nudgeStep: 0.01,
            })}

            ${renderSnapControl({
              id: 'blk-dy',
              label: 'Y Offset',
              tip: 'Shift all selected sprites vertically (slider steps by 0.25; use -0.01/+0.01 or click number for exact values).',
              value: 0,
              min: -4.0,
              max: 4.0,
              decimals: 2,
              hardMin: -15,
              hardMax: 20,
              fixedStep: 0.25,
              showTicks: false,
              nudgeStep: 0.01,
            })}

            ${renderSnapControl({
              id: 'blk-scale',
              label: 'Scale',
              tip: 'Scale multiplier applied to all selected sprites (slider steps by 0.25; use -0.01/+0.01 or click number for exact values).',
              value: 1.0,
              min: 0.25,
              max: 3.5,
              decimals: 2,
              hardMin: 0.05,
              hardMax: 12,
              fixedStep: 0.25,
              showTicks: false,
              nudgeStep: 0.01,
            })}
          </div>
        </div>
      </div>
    `;

    inspEl.querySelector('#blk-btn-rename')?.addEventListener('click', () => {
      const nextName = inspEl.querySelector('#blk-group-name')?.value.trim();
      if (!nextName || nextName === groupName) return;
      this._renameGroup(groupName, nextName);
    });

    inspEl.querySelector('#blk-btn-group')?.addEventListener('click', () => this._groupSelectionWithPrompt());
    inspEl.querySelector('#blk-btn-ungroup')?.addEventListener('click', () => this._ungroupSelection());
    inspEl.querySelector('#blk-btn-dup')?.addEventListener('click', () => this._duplicateSelection());
    inspEl.querySelector('#blk-btn-del')?.addEventListener('click', () => this._deleteSelection());
    inspEl.querySelector('#blk-btn-vis')?.addEventListener('click', () => {
      const nextVal = anyVis ? 0 : 1;
      for (const d of targets) {
        d.row.is_enabled = nextVal;
        d.isDirty = true;
      }
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
    });

    const targetIdSet = new Set(targets.map((d) => d.row.layer_id));
    const effectiveTargets = targets.filter(
      (d) => !(d.row.parent_layer_id && targetIdSet.has(d.row.parent_layer_id))
    );

    const baselines = effectiveTargets.map((d) => {
      const zWorld = mapZNormToWorldZ(Number(d.row.z_depth ?? 0.47));
      const dist = Math.max(0.5, 7.6 - zWorld);
      return {
        draft: d,
        x: Number(d.row.x_offset || 0),
        y: Number(d.row.y_offset || 0),
        scale: Number(d.row.scale || 1),
        dist,
      };
    });
    const pivotDist =
      baselines.length > 0
        ? baselines.reduce((sum, b) => sum + b.dist, 0) / baselines.length
        : 1.0;
    const pivotX =
      baselines.length > 0
        ? baselines.reduce((sum, b) => sum + b.x * (pivotDist / b.dist), 0) / baselines.length
        : 0.0;
    const pivotY =
      baselines.length > 0 ? Math.min(...baselines.map((b) => b.y)) : 0.0;

    let curDx = 0;
    let curDy = 0;
    let curScaleMult = 1;

    const applyBulkTransform = () => {
      for (const b of baselines) {
        const depthRatio = b.dist / pivotDist;
        const relX = b.x / depthRatio - pivotX;
        const nextX = (pivotX + relX * curScaleMult + curDx) * depthRatio;
        const nextY = pivotY + (b.y - pivotY) * curScaleMult + curDy * depthRatio;
        const nextScale = Math.max(0.02, b.scale * curScaleMult);
        b.draft.row.x_offset = Number(nextX.toFixed(3));
        b.draft.row.y_offset = Number(nextY.toFixed(3));
        b.draft.row.scale = Number(nextScale.toFixed(3));
        b.draft.isDirty = true;
      }
      this._updateSaveAllButton();
      this._renderLayerList();
      this._applyAndBroadcastPreview();
    };

    bindSnapControl(inspEl, 'blk-dx', (v) => {
      curDx = v;
      applyBulkTransform();
    });
    bindSnapControl(inspEl, 'blk-dy', (v) => {
      curDy = v;
      applyBulkTransform();
    });
    bindSnapControl(inspEl, 'blk-scale', (v) => {
      curScaleMult = Math.max(0.05, v);
      applyBulkTransform();
    });
  }

  // ---------------------------------------------------------------------------
  // Actors & Crowd Sub-Tab (world_environment_actors)
  // ---------------------------------------------------------------------------
  _parsePoolArray(rawPool) {
    if (!rawPool) return [];
    try {
      const parsed = typeof rawPool === 'string' ? JSON.parse(rawPool) : rawPool;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  _normalizeActorPayload(row) {
    const clean = { ...row };
    clean.display_name = (clean.display_name || '').trim() || clean.actor_id;
    // Strip transient evaluation fields added by ClockAndWeatherSys
    delete clean._is_sheltered;
    delete clean._sheltered_by_layer_id;
    delete clean._sheltered_by_name;
    delete clean._effective_concurrent;

    if (!clean.slot_key || !String(clean.slot_key).trim()) {
      clean.slot_key = null;
    } else {
      clean.slot_key = String(clean.slot_key).trim().toUpperCase().replace(/[\s-]+/g, '_');
    }
    clean.faction_id = clean.faction_id ? String(clean.faction_id).trim() : null;
    clean.stance_code = clean.stance_code ? String(clean.stance_code).trim() : null;
    clean.min_spirit_threat =
      clean.min_spirit_threat === '' || clean.min_spirit_threat === null || clean.min_spirit_threat === undefined
        ? null
        : Math.max(0, Math.floor(Number(clean.min_spirit_threat)));
    clean.max_spirit_threat =
      clean.max_spirit_threat === '' || clean.max_spirit_threat === null || clean.max_spirit_threat === undefined
        ? null
        : Math.max(0, Math.floor(Number(clean.max_spirit_threat)));

    if (clean.spawner_mode === 'POOL') {
      const poolArr = this._parsePoolArray(clean.sprite_pool);
      if (poolArr.length === 0) {
        const fallbackSprite = clean.sprite_path || this._spriteCatalog[0]?.spritePath || './assets/sprites/lamppost_001.png';
        poolArr.push({
          sprite_path: fallbackSprite,
          frame_count: Number(clean.frame_count ?? 1),
          anim_fps: Number(clean.anim_fps ?? 6.0),
          weight: 1.0,
        });
      }
      clean.sprite_pool = JSON.stringify(poolArr);
    } else {
      clean.sprite_pool = null;
      if (!clean.sprite_path) {
        clean.sprite_path = this._spriteCatalog[0]?.spritePath || './assets/sprites/lamppost_001.png';
      }
    }
    return clean;
  }

  _handleAddDraftActor() {
    if (!this._selectedEnvKey) {
      this._showStatus('Create or select an environment first before adding actors.', 'error');
      return;
    }
    const newId = this._nextScopedActorId(this._selectedEnvKey);
    const defaultAsset =
      this._spriteCatalog.find((a) => this._isActorAsset(a)) ||
      this._spriteCatalog[0] ||
      FALLBACK_SPRITE_CATALOG[0];
    const preset = resolveActorAssetPreset(defaultAsset?.spritePath, this._spriteDefaults);
    const isSidewalkGround =
      this._draftGroundModel === 'COBBLESTONE_STREET' ||
      this._draftGroundModel === 'WATERFRONT_BRIDGE';
    const isStationaryStage =
      (preset?.actor_category || 'STATIONARY_STAGE') === 'STATIONARY_STAGE';

    const row = {
      actor_id: newId,
      environment_key: this._selectedEnvKey,
      display_name: preset?.defaultName || `Actor ${this._draftActors.length + 1}`,
      actor_category: 'STATIONARY_STAGE',
      spawner_mode: 'SINGLE',
      depth_plane: 'STAGE',
      z_depth: DEPTH_PLANE_BANDS.STAGE.defaultZ,
      x_offset: 0.0,
      y_offset: isSidewalkGround && isStationaryStage ? 0.2 : 0.0,
      scale: 1.0,
      sort_order: this._draftActors.length,
      sprite_path: defaultAsset?.spritePath || './assets/sprites/lamppost_001.png',
      emissive_path: null,
      glow_enabled: 0,
      light_color: '#d99b43',
      light_intensity: 0.0,
      frame_count: defaultAsset?.defaultFrames || 1,
      anim_fps: 6.0,
      sprite_pool: null,
      max_concurrent: 1,
      spread_x: 0.0,
      direction_mode: 'BOTH',
      walk_speed: 0.85,
      respawn_min_sec: 1.5,
      respawn_max_sec: 5.0,
      use_custom_bounds: 0,
      min_x: -5.0,
      max_x: 5.0,
      flip_x: 0,
      casts_reflection: 1,
      brightness: 50,
      opacity: 1.0,
      slot_key: null,
      spawn_chance: 1.0,
      rain_behavior: 'HIDE_IN_RAIN',
      min_crowd_tier: 'SPARSE',
      allowed_times_of_day: null,
      allowed_weathers: null,
      required_world_tags: null,
      forbidden_world_tags: null,
      min_spirit_threat: null,
      max_spirit_threat: null,
      faction_id: null,
      stance_code: null,
      is_enabled: 1,
      schema_status: 'DRAFT',
      dev_notes: null,
    };

    if (preset) {
      applyActorPresetToRow(row, preset, {
        preservePlacement: false,
        hasGlow: Boolean(defaultAsset?.hasGlow),
        glowPath: defaultAsset?.glowPath || null,
      });
    }

    this._draftActors.push({ row, isNew: true, isDirty: true });
    this._selectedActorId = newId;
    this._updateSaveAllButton();
    this._renderLayerList();
    this._renderLayerInspector();
    this._applyAndBroadcastPreview();
  }

  _duplicateSelectedActor() {
    const draft = this._draftActors.find((d) => d.row.actor_id === this._selectedActorId);
    if (!draft || !this._selectedEnvKey) return;
    const newId = this._nextScopedActorId(this._selectedEnvKey);
    const cloned = {
      ...draft.row,
      actor_id: newId,
      display_name: `${draft.row.display_name || draft.row.actor_id} Copy`,
      x_offset: Number((Number(draft.row.x_offset || 0) + 0.45).toFixed(2)),
    };
    this._draftActors.push({ row: cloned, isNew: true, isDirty: true });
    this._selectedActorId = newId;
    this._updateSaveAllButton();
    this._renderLayerList();
    this._renderLayerInspector();
    this._applyAndBroadcastPreview();
    this._showStatus(`Duplicated actor into "${newId}".`, 'info');
  }

  _saveSingleActorDraft(draft) {
    try {
      const payload = this._normalizeActorPayload(draft.row);
      if (draft.isNew) {
        draft.row = { ...this._crud.create('world_environment_actors', payload) };
        draft.isNew = false;
        draft.isDirty = false;
      } else {
        draft.row = {
          ...this._crud.update('world_environment_actors', { actor_id: draft.row.actor_id }, payload),
        };
        draft.isDirty = false;
      }
      this._selectedActorId = draft.row.actor_id;
      this._onDataChanged?.();
      this._updateSaveAllButton();
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      this._showStatus(`Saved actor "${draft.row.actor_id}".`, 'success');
    } catch (err) {
      this._showStatus(err.message, 'error');
    }
  }

  _deleteSelectedActor() {
    const draft = this._draftActors.find((d) => d.row.actor_id === this._selectedActorId);
    if (!draft) return;
    try {
      const deletedId = draft.row.actor_id;
      if (!draft.isNew) {
        this._crud.delete('world_environment_actors', { actor_id: deletedId });
        this._onDataChanged?.();
      }
      this._draftActors = this._draftActors.filter((d) => d !== draft);
      this._selectedActorId = this._draftActors.length > 0 ? this._draftActors[0].row.actor_id : null;
      this._updateSaveAllButton();
      this._renderLayerList();
      this._renderLayerInspector();
      this._applyAndBroadcastPreview();
      this._showStatus(`Deleted actor "${deletedId}".`, 'info');
    } catch (err) {
      this._showStatus(err.message, 'error');
    }
  }

  _renderActorList() {
    const listEl = this._container.querySelector('#env-studio-layer-list');
    if (!listEl) return;

    if (!this._selectedEnvKey) {
      listEl.innerHTML = `<p class="env-muted">Create or select an environment above to start adding characters.</p>`;
      return;
    }

    if (this._draftActors.length === 0) {
      listEl.innerHTML = `<p class="env-muted">No actors in ${escapeHtml(this._selectedEnvKey)} yet. Click "+ New Actor" in Actions (or below) to add one.</p>
        <button type="button" id="actor-empty-add-btn" class="primary" style="margin-top:0.5rem;">+ Add First Actor</button>`;
      listEl.querySelector('#actor-empty-add-btn')?.addEventListener('click', () => this._handleAddDraftActor());
      return;
    }

    const snap = this._buildCurrentSnapshot();
    const activeIds = new Set((snap.actors || []).map((a) => a.actor_id));
    const shelterZones = snap.shelterZones || [];
    const diags = snap.actorDiagnostics || {};
    const sum = snap.actorSummary || {
      crowdTier: snap.crowdTier || 'NORMAL',
      stageSpawned: 0,
      stageCap: 8,
      bgSpawned: 0,
      bgCap: 7,
      totalSpawned: 0,
      totalCap: 15,
    };

    const catShort = {
      STATIONARY_STAGE: 'STAT-STAGE',
      MOBILE_STAGE: 'MOB-STAGE',
      STATIONARY_BG: 'STAT-BG',
      MOBILE_BG: 'MOB-BG',
    };

    const diagBadgeClass = (diag) => {
      if (!diag) return '';
      if (diag.status === 'ACTIVE') {
        return diag.code === 'ACTIVE_CAPPED' ? 'is-warn' : 'is-active';
      }
      if (diag.code === 'FORB_TAG' || diag.code === 'REQ_TAG' || diag.code === 'THREAT_HIGH' || diag.code === 'THREAT_LOW') {
        return 'is-blocked';
      }
      if (diag.code === 'BUSTLE' || diag.code === 'BUDGET_CAP' || diag.code === 'SLOT_LOST' || diag.code === 'CHANCE_ROLL') {
        return 'is-warn';
      }
      return '';
    };

    const itemsHtml = this._draftActors
      .map((d) => {
        const r = d.row;
        const isSel = r.actor_id === this._selectedActorId;
        const isSpawnedNow = activeIds.has(r.actor_id);
        const isEnabled = Number(r.is_enabled ?? 1) === 1;
        const shelter = ClockAndWeatherSys.checkActorShelter(r, shelterZones, this._spriteDefaults);
        const diag = diags[r.actor_id] || null;
        const modeTag =
          r.spawner_mode === 'POOL' ? `POOL x${r.max_concurrent || 1}` : 'SINGLE';
        const statusBadgeHtml = diag
          ? `<span class="env-actor-diag-badge ${diagBadgeClass(diag)}" title="${escapeHtml(diag.detail || diag.badge)}">${escapeHtml(diag.badge)}</span>`
          : '';
        return `
          <div class="env-layer-item ${isSel ? 'is-selected' : ''} ${!isSpawnedNow ? 'is-filtered-out' : ''}" data-select-actor="${escapeHtml(r.actor_id)}">
            <div class="env-layer-row-top" style="display:flex; align-items:center; justify-content:space-between; gap:0.35rem;">
              <div style="min-width:0; flex:1;">
                <strong style="display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                  ${escapeHtml(r.display_name || r.actor_id)}${d.isDirty || d.isNew ? ' *' : ''}
                </strong>
                <div style="display:flex; flex-wrap:wrap; gap:0.25rem; margin-top:0.2rem; font-size:0.68rem;">
                  ${statusBadgeHtml}
                  <span class="env-actor-cat-pill">${catShort[r.actor_category] || r.actor_category}</span>
                  <span class="fk-badge">${escapeHtml(modeTag)}</span>
                  <span class="fk-badge" title="${shelter.isSheltered ? `Sheltered by ${shelter.shelteredByName}` : 'Exposed to open sky'}">
                    ${shelter.isSheltered ? 'SHELTERED' : 'EXPOSED'}
                  </span>
                </div>
              </div>
              <button type="button" class="env-vis-btn ${isEnabled ? 'is-on' : 'is-off'}" data-toggle-actor-vis="${escapeHtml(r.actor_id)}" title="Toggle enabled">
                ${this._renderEyeIcon(isEnabled)}
              </button>
            </div>
          </div>
        `;
      })
      .join('');

    const liveStats = this._renderer?.getActorRuntimeStats() || { onScreenTotal: 0 };
    listEl.innerHTML = `
      <div class="env-actor-list-summary" data-actor-list-live-summary>
        Bustle: <strong>${escapeHtml(sum.crowdTier)}</strong> · On-Screen: <strong data-list-onscreen>${liveStats.onScreenTotal}</strong> · Pool: <strong>${sum.totalSpawned}/${sum.totalCap}</strong> (Stage ${sum.stageSpawned}/${sum.stageCap}, BG ${sum.bgSpawned}/${sum.bgCap})
      </div>
      <div class="devtools-actions" style="margin-bottom:0.4rem;">
        <button type="button" id="actor-list-add-btn" class="primary" style="width:100%;">+ New Actor</button>
      </div>
      ${itemsHtml}
    `;

    listEl.querySelector('#actor-list-add-btn')?.addEventListener('click', () => this._handleAddDraftActor());

    listEl.querySelectorAll('[data-select-actor]').forEach((el) => {
      el.addEventListener('click', () => {
        this._selectedActorId = el.getAttribute('data-select-actor');
        this._renderLayerList();
        this._renderLayerInspector();
      });
    });

    listEl.querySelectorAll('[data-toggle-actor-vis]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-toggle-actor-vis');
        const draft = this._draftActors.find((d) => d.row.actor_id === id);
        if (!draft) return;
        draft.row.is_enabled = Number(draft.row.is_enabled ?? 1) === 1 ? 0 : 1;
        draft.isDirty = true;
        this._updateSaveAllButton();
        this._renderLayerList();
        this._renderLayerInspector();
        this._applyAndBroadcastPreview();
      });
    });
  }

  _renderActorInspector() {
    const inspEl = this._container.querySelector('#env-studio-layer-inspector');
    if (!inspEl) return;

    if (!this._selectedEnvKey) {
      inspEl.innerHTML = `<p class="env-muted">Select an environment to configure scene actors.</p>`;
      return;
    }

    const draft = this._draftActors.find((d) => d.row.actor_id === this._selectedActorId);
    if (!draft) {
      inspEl.innerHTML = `<p class="env-muted">Select an actor on the left or click "+ New Actor" to add a stationary or mobile character.</p>`;
      return;
    }

    const r = draft.row;
    const isStage = r.actor_category === 'STATIONARY_STAGE' || r.actor_category === 'MOBILE_STAGE';
    const isMobile = r.actor_category === 'MOBILE_STAGE' || r.actor_category === 'MOBILE_BG';
    const isPool = r.spawner_mode === 'POOL';
    const allowedPlanes = isStage ? ['STAGE'] : ['NEAR_BG', 'FAR_BG'];
    const activeBand = DEPTH_PLANE_BANDS[r.depth_plane] || DEPTH_PLANE_BANDS.STAGE;

    const snap = this._buildCurrentSnapshot();
    const shelter = ClockAndWeatherSys.checkActorShelter(r, snap.shelterZones || [], this._spriteDefaults);

    const catLabels = {
      STATIONARY_STAGE: 'Stationary - Stage (High Detail, Shadows, Fixed Activity)',
      MOBILE_STAGE: 'Mobile - Stage (High Detail, Shadows, Off-Screen Walker)',
      STATIONARY_BG: 'Stationary - Background (Low Pixel, Crowd Anchor)',
      MOBILE_BG: 'Mobile - Background (Low Pixel, High-Count Crowd Walker)',
    };

    const rainLabels = {
      HIDE_IN_RAIN: 'Hide Indoors in Rain',
      REQUIRE_SHELTER: 'Require 2D Canopy Shelter in Rain',
      ALL_WEATHER: 'All Weather (Unbothered / Rain Gear)',
      RAIN_ONLY: 'Rain Only (Storm / Umbrella Variant)',
    };

    const factions = this._crud.readAll('factions');
    const stances = this._crud.readAll('faction_rivalry_stance_types');

    const poolItems = this._parsePoolArray(r.sprite_pool);
    const poolRowsHtml = isPool
      ? poolItems
          .map(
            (item, idx) => `
            <div class="env-pool-row" data-pool-idx="${idx}">
              <select data-pool-sprite="${idx}">
                ${this._renderCategorizedSelectOptions(item.sprite_path)}
              </select>
              <input type="number" data-pool-frames="${idx}" min="1" max="64" step="1" value="${Number(item.frame_count ?? 1)}" title="Frame Count" />
              <input type="number" data-pool-fps="${idx}" min="0" max="60" step="0.5" value="${Number(item.anim_fps ?? 6)}" title="Anim FPS" />
              <button type="button" class="danger" data-pool-del="${idx}" title="Remove from pool">&times;</button>
            </div>
          `
          )
          .join('')
      : '';

    const actorGalleryHtml = !isPool
      ? this._renderCategorizedSpriteGallery({
          selectedPath: r.sprite_path,
          pickAttr: 'data-pick-actor-sprite',
          preferActorsFirst: true,
        })
      : '';

    const actorGlowEnabled = Number(r.glow_enabled ?? 0) === 1;
    const matchedPresetKey = this._detectMatchingActorPresetKey(r);

    inspEl.innerHTML = `
      <div class="env-inspector-form">
        <div class="env-section-block">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; flex-wrap:wrap;">
            <h3 class="env-section-heading" style="margin:0;">Actor &amp; Category</h3>
            <div class="devtools-actions">
              <button type="button" id="act-btn-save" class="primary">Save Actor</button>
              <button type="button" id="act-btn-dup">Duplicate</button>
              <button type="button" id="act-btn-del" class="danger">Delete</button>
            </div>
          </div>

          <div class="env-inspector-row-2" style="margin-top:0.45rem;">
            <label class="env-form-row">
              <span>Display Name</span>
              <input type="text" id="act-name" value="${escapeHtml(r.display_name || '')}" maxlength="80" placeholder="e.g. Market Vendor" />
            </label>
            <label class="env-form-row">
              <span>Status</span>
              <select id="act-status">
                ${ALLOWED_SCHEMA_STATUSES.map(
                  (s) => `<option value="${s}" ${r.schema_status === s ? 'selected' : ''}>${s}</option>`
                ).join('')}
              </select>
            </label>
          </div>

          <div class="env-form-row">
            <span class="env-label-with-tip">Behavior Preset ${renderTip('Pick a role preset to fill category, animation, motion, and Shelter & Spawn rules automatically while preserving X/Y/Scale. Clicking an actor sprite below also applies its built-in preset.')}</span>
            <div class="env-preset-row">
              <select id="act-preset">
                <option value="" ${!matchedPresetKey ? 'selected' : ''}>(Custom / Modified Rules)</option>
                ${Object.values(ACTOR_ROLE_PRESETS)
                  .map(
                    (p) =>
                      `<option value="${escapeHtml(p.presetKey)}" ${
                        p.presetKey === matchedPresetKey ? 'selected' : ''
                      }>${escapeHtml(p.label)}</option>`
                  )
                  .join('')}
              </select>
              ${
                !isPool && r.sprite_path
                  ? `<button type="button" class="env-mini-btn" id="act-btn-save-asset-preset" title="Save this actor's current behavior and Shelter &amp; Spawn rules as the default preset for ${escapeHtml(r.sprite_path.split('/').pop())}">Save to Asset</button>`
                  : ''
              }
            </div>
          </div>

          <div class="env-inspector-row-2">
            <label class="env-form-row">
              <span class="env-label-with-tip">Actor Category ${renderTip('Stage actors use lineless ~120px flat-shaded sprites with real-time shadows on STAGE. Background actors use ~70%-reduced muted dark sprites on NEAR_BG / FAR_BG with zero shadow-map cost.')}</span>
              <select id="act-category">
                ${ALLOWED_ACTOR_CATEGORIES.map(
                  (c) => `<option value="${c}" ${c === r.actor_category ? 'selected' : ''}>${escapeHtml(catLabels[c] || c)}</option>`
                ).join('')}
              </select>
            </label>
            <label class="env-form-row">
              <span class="env-label-with-tip">Spawner Mode ${renderTip('SINGLE places one distinct actor; POOL randomly draws up to Max Concurrent actors from a sprite pool (scaled by Crowd Bustle).')}</span>
              <select id="act-spawner-mode">
                ${ALLOWED_SPAWNER_MODES.map(
                  (m) => `<option value="${m}" ${m === r.spawner_mode ? 'selected' : ''}>${m === 'POOL' ? 'POOL (Crowd Lane / Cluster)' : 'SINGLE (Distinct Actor)'}</option>`
                ).join('')}
              </select>
            </label>
          </div>
        </div>

        <div class="env-section-block">
          <div class="env-section-head-row">
            <h3 class="env-section-heading">Actor Assets</h3>
            <button type="button" class="env-mini-btn" id="act-btn-refresh-assets">Refresh Assets</button>
          </div>
          ${
            !isPool
              ? `${actorGalleryHtml}
                 <div class="env-transform-grid" style="margin-top:0.5rem;">
                   ${renderSnapControl({
                     id: 'act-frames',
                     label: 'Frame Count',
                     tip: 'Horizontal frames in this actor strip (e.g. 4-8 for stage activity/walk, 2-4 for background).',
                     value: Number(r.frame_count ?? 1),
                     min: 1,
                     max: 11,
                     decimals: 0,
                     hardMin: 1,
                     hardMax: 64,
                   })}
                   ${renderSnapControl({
                     id: 'act-fps',
                     label: 'Anim FPS',
                     tip: 'Wind-independent actor animation playback speed.',
                     value: Number(r.anim_fps ?? 6.0),
                     min: 0,
                     max: 20,
                     decimals: 1,
                     hardMin: 0,
                     hardMax: 60,
                   })}
                 </div>`
              : `<p class="env-muted" style="font-size:0.74rem;">Pool Mode: Add actor sprites below (Sprite | Frames | FPS). Crowd Bustle scales Max Concurrent automatically.</p>
                 <div class="env-pool-list">${poolRowsHtml || '<span class="env-muted">No sprites in pool yet.</span>'}</div>
                 <div class="devtools-actions" style="margin-top:0.35rem;">
                   <button type="button" id="act-pool-add">+ Add Sprite to Pool</button>
                 </div>
                 <div class="env-transform-grid" style="margin-top:0.5rem;">
                   ${renderSnapControl({
                     id: 'act-max-conc',
                     label: 'Max Concurrent',
                     tip: 'Base crowd count at NORMAL bustle (scales x0.5 at SPARSE and x1.65 at BUSTLING).',
                     value: Number(r.max_concurrent ?? 3),
                     min: 1,
                     max: 16,
                     decimals: 0,
                     hardMin: 1,
                     hardMax: 32,
                   })}
                 </div>`
          }
        </div>

        <div class="env-section-block">
          <h3 class="env-section-heading">Position &amp; Scale</h3>
          <div class="env-inspector-row-2">
            <label class="env-form-row">
              <span>Depth Plane</span>
              <select id="act-plane">
                ${allowedPlanes
                  .map(
                    (p) =>
                      `<option value="${p}" ${p === r.depth_plane ? 'selected' : ''}>${escapeHtml(DEPTH_PLANE_BANDS[p].label)}</option>`
                  )
                  .join('')}
              </select>
            </label>
            <label class="env-form-row">
              <span class="env-label-with-tip">Base Sprite Facing ${renderTip('Unchecked = PNG faces Right by default; Checked = PNG faces Left by default. Mobile walkers auto-flip to match travel direction.')}</span>
              <label class="env-inline-check" style="margin-top:0.3rem;">
                <input type="checkbox" id="act-flipx" ${Number(r.flip_x ?? 0) === 1 ? 'checked' : ''} />
                <span>Flip Horizontal</span>
              </label>
            </label>
          </div>

          <div class="env-transform-grid">
            ${renderSnapControl({
              id: 'act-z',
              label: 'Z-Depth',
              tip: `Depth within ${r.depth_plane} (${activeBand.minZ}..${activeBand.maxZ}). Move closer to a structure Z to tuck underneath its 2D rain canopy.`,
              value: Number(r.z_depth ?? activeBand.defaultZ),
              min: activeBand.minZ,
              max: activeBand.maxZ,
              decimals: 2,
              hardMin: activeBand.minZ,
              hardMax: activeBand.maxZ,
              fixedStep: 0.01,
              showTicks: false,
              nudgeStep: 0.01,
            })}
            ${
              !isMobile
                ? renderSnapControl({
                    id: 'act-x',
                    label: 'X Offset',
                    tip: 'Horizontal position across the stage (slider steps by 0.25; use -0.01/+0.01 or click number for exact values).',
                    value: Number(r.x_offset ?? 0.0),
                    min: -20.0,
                    max: 20.0,
                    decimals: 2,
                    hardMin: -30,
                    hardMax: 30,
                    fixedStep: 0.25,
                    showTicks: false,
                    nudgeStep: 0.01,
                  })
                : ''
            }
            ${
              !isMobile && isPool
                ? renderSnapControl({
                    id: 'act-spread',
                    label: 'Cluster Spread',
                    tip: 'Horizontal scatter width for stationary background clusters (slider steps by 0.25).',
                    value: Number(r.spread_x ?? 1.5),
                    min: 0.0,
                    max: 10.0,
                    decimals: 2,
                    hardMin: 0,
                    hardMax: 20,
                    fixedStep: 0.25,
                    showTicks: false,
                    nudgeStep: 0.01,
                  })
                : ''
            }
            ${renderSnapControl({
              id: 'act-y',
              label: 'Y Offset',
              tip: 'Vertical elevation (0.00 = roadbed, 0.20 = top of sidewalk; slider steps by 0.25; use -0.01/+0.01 or click number for exact values).',
              value: Number(r.y_offset ?? 0.0),
              min: -20.0,
              max: 20.0,
              decimals: 2,
              hardMin: -20,
              hardMax: 20,
              fixedStep: 0.25,
              showTicks: false,
              nudgeStep: 0.01,
            })}
            ${renderSnapControl({
              id: 'act-scale',
              label: 'Scale',
              tip: 'Overall actor size multiplier (slider steps by 0.25; use -0.01/+0.01 or click number for exact values).',
              value: Number(r.scale ?? 1.0),
              min: 0.25,
              max: 3.5,
              decimals: 2,
              hardMin: 0.02,
              hardMax: 12,
              fixedStep: 0.25,
              showTicks: false,
              nudgeStep: 0.01,
            })}
          </div>
        </div>

        ${
          isMobile
            ? `<div class="env-section-block">
                 <h3 class="env-section-heading">Motion &amp; Bounds</h3>
                 <div class="env-inspector-row-2">
                   <label class="env-form-row">
                     <span>Walk Direction</span>
                     <select id="act-dir">
                       ${ALLOWED_WALK_DIRECTIONS.map(
                         (d) => `<option value="${d}" ${d === r.direction_mode ? 'selected' : ''}>${d}</option>`
                       ).join('')}
                     </select>
                   </label>
                   <label class="env-form-row">
                     <span class="env-label-with-tip">Spawn / Despawn Borders ${renderTip('Unchecked = automatic off-screen left/right viewport edges. Checked = custom occluded min_x..max_x span (e.g. walking between two background buildings or under an arcade).')}</span>
                     <label class="env-inline-check" style="margin-top:0.3rem;">
                       <input type="checkbox" id="act-custom-bounds" ${Number(r.use_custom_bounds ?? 0) === 1 ? 'checked' : ''} />
                       <span>Use Custom Occluded Span</span>
                     </label>
                   </label>
                 </div>
                 <div class="env-transform-grid">
                   ${renderSnapControl({
                     id: 'act-speed',
                     label: 'Walk Speed',
                     tip: 'Horizontal travel speed in world units/sec (slider steps by 0.25; use -0.01/+0.01 or click number for exact values).',
                     value: Number(r.walk_speed ?? 0.85),
                     min: 0.25,
                     max: 3.0,
                     decimals: 2,
                     hardMin: 0.05,
                     hardMax: 8.0,
                     fixedStep: 0.25,
                     showTicks: false,
                     nudgeStep: 0.01,
                   })}
                   ${renderSnapControl({
                     id: 'act-respawn-min',
                     label: 'Respawn Min (s)',
                     tip: 'Minimum seconds hidden off-screen before re-entering.',
                     value: Number(r.respawn_min_sec ?? 1.5),
                     min: 0.0,
                     max: 20.0,
                     decimals: 1,
                     hardMin: 0,
                     hardMax: 120,
                     fixedStep: 0.5,
                     showTicks: false,
                     nudgeStep: 0.1,
                   })}
                   ${renderSnapControl({
                     id: 'act-respawn-max',
                     label: 'Respawn Max (s)',
                     tip: 'Maximum seconds hidden off-screen before re-entering.',
                     value: Number(r.respawn_max_sec ?? 5.0),
                     min: 0.5,
                     max: 30.0,
                     decimals: 1,
                     hardMin: 0,
                     hardMax: 180,
                     fixedStep: 0.5,
                     showTicks: false,
                     nudgeStep: 0.1,
                   })}
                 </div>
                 ${
                   Number(r.use_custom_bounds ?? 0) === 1
                     ? `<div class="env-transform-grid" style="margin-top:0.4rem;">
                          ${renderSnapControl({
                            id: 'act-minx',
                            label: 'Left Border X',
                            tip: 'Left occluded spawn/despawn X coordinate (slider steps by 0.25).',
                            value: Number(r.min_x ?? -5.0),
                            min: -20.0,
                            max: 20.0,
                            decimals: 2,
                            hardMin: -40,
                            hardMax: 40,
                            fixedStep: 0.25,
                            showTicks: false,
                            nudgeStep: 0.01,
                          })}
                          ${renderSnapControl({
                            id: 'act-maxx',
                            label: 'Right Border X',
                            tip: 'Right occluded spawn/despawn X coordinate (slider steps by 0.25).',
                            value: Number(r.max_x ?? 5.0),
                            min: -20.0,
                            max: 20.0,
                            decimals: 2,
                            hardMin: -40,
                            hardMax: 40,
                            fixedStep: 0.25,
                            showTicks: false,
                            nudgeStep: 0.01,
                          })}
                        </div>`
                     : ''
                 }
               </div>`
            : ''
        }

        <div class="env-section-block">
          <h3 class="env-section-heading">Effects</h3>
          <div class="env-toggle-strip">
            <button type="button" class="env-toggle-btn ${actorGlowEnabled ? 'is-on' : ''}" id="act-toggle-glow">
              <span>Night Glow: <strong>${actorGlowEnabled ? 'ON' : 'OFF'}</strong></span>
            </button>
            <button type="button" class="env-toggle-btn ${Number(r.casts_reflection ?? 1) === 1 ? 'is-on' : ''}" id="act-toggle-reflect">
              <span>Wet Reflection: <strong>${Number(r.casts_reflection ?? 1) === 1 ? 'ON' : 'OFF'}</strong></span>
            </button>
            <button type="button" class="env-toggle-btn ${Number(r.is_enabled ?? 1) === 1 ? 'is-on' : ''}" id="act-toggle-enabled">
              <span>Visible: <strong>${Number(r.is_enabled ?? 1) === 1 ? 'ON' : 'OFF'}</strong></span>
            </button>
          </div>
          <div class="env-transform-grid" style="margin-top:0.45rem;">
            ${renderSnapControl({
              id: 'act-brightness',
              label: 'Brightness',
              tip: 'Actor brightness multiplier (0 = dark, 50 = neutral default, 100 = 2x bright).',
              value: Number(r.brightness ?? 50),
              min: 0,
              max: 100,
              decimals: 0,
              hardMin: 0,
              hardMax: 100,
              nudgeStep: 1,
            })}
            ${renderSnapControl({
              id: 'act-opacity',
              label: 'Opacity',
              tip: 'Actor transparency (0.00 = invisible, 1.00 = fully opaque; slider steps by 0.05).',
              value: Number(r.opacity ?? 1.0),
              min: 0,
              max: 1,
              decimals: 2,
              hardMin: 0,
              hardMax: 1,
              fixedStep: 0.05,
              showTicks: false,
              nudgeStep: 0.01,
            })}
            ${
              actorGlowEnabled
                ? renderSnapControl({
                    id: 'act-lint',
                    label: 'Lantern Reach',
                    tip: 'Dynamic 3D warm lantern light cast by this actor (e.g. Night Watchman) onto nearby walls and cobblestones.',
                    value: Number(r.light_intensity ?? 0.75),
                    min: 0,
                    max: 2.5,
                    decimals: 2,
                    hardMin: 0,
                    hardMax: 6,
                    fixedStep: 0.05,
                    showTicks: false,
                    nudgeStep: 0.01,
                  })
                : ''
            }
          </div>
        </div>

        <div class="env-section-block">
          <h3 class="env-section-heading">Shelter &amp; Spawn Rules</h3>
          <div class="env-shelter-banner ${shelter.isSheltered ? 'is-sheltered' : 'is-exposed'}">
            <span>
              <strong>${shelter.isSheltered ? 'SHELTERED FROM RAIN' : 'EXPOSED TO OPEN SKY'}</strong>
              ${
                shelter.isSheltered
                  ? ` under "${escapeHtml(shelter.shelteredByName)}"`
                  : ' (Move under a 2D stall awning / balcony overhang to qualify as sheltered)'
              }
            </span>
          </div>

          <div class="env-inspector-row-2" style="margin-top:0.45rem;">
            <label class="env-form-row">
              <span class="env-label-with-tip">Rain Behavior ${renderTip('REQUIRE_SHELTER keeps this actor active during rain ONLY when physically positioned inside a 2D structure canopy zone.')}</span>
              <select id="act-rain">
                ${ALLOWED_RAIN_BEHAVIORS.map(
                  (rb) => `<option value="${rb}" ${rb === r.rain_behavior ? 'selected' : ''}>${escapeHtml(rainLabels[rb] || rb)}</option>`
                ).join('')}
              </select>
            </label>
            <label class="env-form-row">
              <span class="env-label-with-tip">Minimum Crowd Bustle ${renderTip('Actor only spawns when the scene Crowd Bustle tier is at or above this level.')}</span>
              <select id="act-crowd-tier">
                ${ALLOWED_CROWD_TIERS.map(
                  (ct) => `<option value="${ct}" ${ct === r.min_crowd_tier ? 'selected' : ''}>${ct}</option>`
                ).join('')}
              </select>
            </label>
          </div>

          <div class="env-inspector-row-2">
            <label class="env-form-row">
              <span class="env-label-with-tip">Mutual-Exclusion Slot Key ${renderTip('Optional slot ID (e.g. SLOT_DOORWAY_LEFT). At most ONE candidate sharing the same slot_key spawns per visit.')}</span>
              <input type="text" id="act-slot" value="${escapeHtml(r.slot_key || '')}" placeholder="Optional: SLOT_CORNER_01" />
            </label>
            <label class="env-form-row">
              <span class="env-label-with-tip">Spawn Probability (0..1) ${renderTip('Deterministic per-node spawn chance (1.0 = always when conditions pass, 0.5 = 50% chance).')}</span>
              <input type="number" id="act-chance" min="0" max="1" step="0.05" value="${Number(r.spawn_chance ?? 1.0)}" />
            </label>
          </div>

          <div class="env-inspector-row-2">
            <label class="env-form-row">
              <span class="env-label-with-tip">Allowed Times (CSV) ${renderTip('Comma-separated time_of_day_key or time_tags (e.g. SUNRISE, NOON, SUNSET, DUSK). Leave blank for all times.')}</span>
              <input type="text" id="act-times" value="${escapeHtml(formatListField(r.allowed_times_of_day))}" placeholder="Blank = All Times" />
            </label>
            <label class="env-form-row">
              <span class="env-label-with-tip">Allowed Weathers (CSV) ${renderTip('Comma-separated weather_key or weather_tags (e.g. CLEAR, WET, FOGGY). Leave blank for all weathers.')}</span>
              <input type="text" id="act-weathers" value="${escapeHtml(formatListField(r.allowed_weathers))}" placeholder="Blank = All Weathers" />
            </label>
          </div>

          <div class="env-inspector-row-2">
            ${this._renderWorldTagPickerHtml({
              id: 'act-req-tags',
              label: 'Required World Tags',
              tip: 'Actor only spawns when ALL selected TAG_* world flags are currently active in the run or simulator.',
              selectedTags: r.required_world_tags,
              variant: 'normal',
              emptyText: 'None required',
            })}
            ${this._renderWorldTagPickerHtml({
              id: 'act-forb-tags',
              label: 'Forbidden World Tags',
              tip: 'Actor is prevented from spawning if ANY selected TAG_* world flag is currently active (e.g. TAG_CURFEW clears daytime civilians).',
              selectedTags: r.forbidden_world_tags,
              variant: 'forbidden',
              emptyText: 'None forbidden',
            })}
          </div>

          <div class="env-inspector-row-2">
            <label class="env-form-row">
              <span>Min Spirit Threat</span>
              <input type="number" id="act-min-threat" min="0" max="100" step="1" value="${r.min_spirit_threat ?? ''}" placeholder="None" />
            </label>
            <label class="env-form-row">
              <span>Max Spirit Threat</span>
              <input type="number" id="act-max-threat" min="0" max="100" step="1" value="${r.max_spirit_threat ?? ''}" placeholder="None" />
            </label>
          </div>

          <div class="env-inspector-row-2">
            <label class="env-form-row">
              <span>Required Faction</span>
              <select id="act-faction">
                <option value="">(Any / None)</option>
                ${factions
                  .map(
                    (f) =>
                      `<option value="${escapeHtml(f.faction_id)}" ${
                        f.faction_id === r.faction_id ? 'selected' : ''
                      }>${escapeHtml(f.display_name || f.faction_id)}</option>`
                  )
                  .join('')}
              </select>
            </label>
            <label class="env-form-row">
              <span>Required Rivalry Stance</span>
              <select id="act-stance">
                <option value="">(Any / None)</option>
                ${stances
                  .map(
                    (s) =>
                      `<option value="${escapeHtml(s.stance_code)}" ${
                        s.stance_code === r.stance_code ? 'selected' : ''
                      }>${escapeHtml(s.display_name || s.stance_code)}</option>`
                  )
                  .join('')}
              </select>
            </label>
          </div>
        </div>
      </div>
    `;

    const markActorDirty = (reRenderInspector = false) => {
      draft.isDirty = true;
      this._updateSaveAllButton();
      this._renderLayerList();
      if (reRenderInspector) {
        this._renderLayerInspector();
      }
      this._applyAndBroadcastPreview();
    };

    inspEl.querySelector('#act-btn-save')?.addEventListener('click', () => this._saveSingleActorDraft(draft));
    inspEl.querySelector('#act-btn-dup')?.addEventListener('click', () => this._duplicateSelectedActor());
    inspEl.querySelector('#act-btn-del')?.addEventListener('click', () => this._deleteSelectedActor());

    inspEl.querySelector('#act-name')?.addEventListener('input', (e) => {
      r.display_name = e.target.value;
      markActorDirty(false);
    });

    inspEl.querySelector('#act-status')?.addEventListener('change', (e) => {
      r.schema_status = e.target.value;
      markActorDirty(false);
    });

    const isGenericActorName = (nameStr) => {
      const n = String(nameStr || '').trim();
      if (!n) return true;
      if (/^Actor\s+\d+(\s+Copy)*$/i.test(n)) return true;
      for (const p of Object.values(ACTOR_ROLE_PRESETS)) {
        if (p.defaultName.toLowerCase() === n.toLowerCase()) return true;
      }
      for (const p of Object.values(BUILTIN_ACTOR_ASSET_PRESETS)) {
        if (p.defaultName.toLowerCase() === n.toLowerCase()) return true;
      }
      return false;
    };

    inspEl.querySelector('#act-preset')?.addEventListener('change', (e) => {
      const presetKey = e.target.value;
      const preset = ACTOR_ROLE_PRESETS[presetKey];
      if (!preset) return;
      const meta = this._findCatalogAsset(r.sprite_path);
      applyActorPresetToRow(r, preset, {
        preservePlacement: true,
        hasGlow: Boolean(meta?.hasGlow),
        glowPath: meta?.glowPath || null,
      });
      if (isGenericActorName(r.display_name)) {
        r.display_name = preset.defaultName;
      }
      markActorDirty(true);
      this._showStatus(`Applied "${preset.label}" preset.`, 'info');
    });

    inspEl.querySelector('#act-btn-save-asset-preset')?.addEventListener('click', async () => {
      if (!r.sprite_path) return;
      const existing = { ...(this._spriteDefaults[r.sprite_path] || {}) };
      const curRole = this._detectMatchingActorPresetKey(r) || existing.actorPreset?.presetKey || 'IDLE_TOWNSFOLK';
      existing.actorPreset = {
        presetKey: curRole,
        defaultName: (r.display_name || '').trim() || 'Scene Actor',
        actor_category: r.actor_category,
        spawner_mode: r.spawner_mode === 'POOL' ? 'SINGLE' : r.spawner_mode,
        depth_plane: r.depth_plane,
        defaultZ: Number(r.z_depth ?? 0.31),
        frame_count: Number(r.frame_count ?? 1),
        anim_fps: Number(r.anim_fps ?? 6.0),
        glow_enabled: Number(r.glow_enabled ?? 0),
        light_color: r.light_color || '#d99b43',
        light_intensity: Number(r.light_intensity ?? 0.0),
        direction_mode: r.direction_mode || 'BOTH',
        walk_speed: Number(r.walk_speed ?? 0.85),
        respawn_min_sec: Number(r.respawn_min_sec ?? 1.5),
        respawn_max_sec: Number(r.respawn_max_sec ?? 5.0),
        casts_reflection: Number(r.casts_reflection ?? 1),
        spawn_chance: Number(r.spawn_chance ?? 1.0),
        rain_behavior: r.rain_behavior || 'HIDE_IN_RAIN',
        min_crowd_tier: r.min_crowd_tier || 'SPARSE',
        allowed_times_of_day: parseListField(r.allowed_times_of_day),
        allowed_weathers: parseListField(r.allowed_weathers),
        required_world_tags: parseListField(r.required_world_tags),
        forbidden_world_tags: parseListField(r.forbidden_world_tags),
        min_spirit_threat: r.min_spirit_threat ?? null,
        max_spirit_threat: r.max_spirit_threat ?? null,
      };
      this._spriteDefaults[r.sprite_path] = existing;
      await this._persistSpriteDefaults();
      this._renderLayerInspector();
      this._showStatus(
        `Saved current behavior and Shelter & Spawn rules as the default preset for "${r.sprite_path.split('/').pop()}".`,
        'success'
      );
    });

    inspEl.querySelector('#act-btn-refresh-assets')?.addEventListener('click', () => {
      this._fetchSpriteCatalog();
    });

    inspEl.querySelector('#act-toggle-glow')?.addEventListener('click', () => {
      const nextGlow = actorGlowEnabled ? 0 : 1;
      r.glow_enabled = nextGlow;
      if (nextGlow === 1) {
        const meta = this._findCatalogAsset(r.sprite_path);
        if (!r.emissive_path) {
          r.emissive_path = meta?.hasGlow
            ? meta.glowPath
            : deriveGlowSpritePath(r.sprite_path);
        }
        if (Number(r.light_intensity ?? 0) === 0) {
          r.light_intensity = 0.75;
        }
      }
      markActorDirty(true);
    });

    inspEl.querySelector('#act-toggle-reflect')?.addEventListener('click', () => {
      r.casts_reflection = Number(r.casts_reflection ?? 1) === 1 ? 0 : 1;
      markActorDirty(true);
    });

    inspEl.querySelector('#act-toggle-enabled')?.addEventListener('click', () => {
      r.is_enabled = Number(r.is_enabled ?? 1) === 1 ? 0 : 1;
      markActorDirty(true);
    });

    bindSnapControl(inspEl, 'act-brightness', (v) => {
      r.brightness = Math.max(0, Math.min(100, Math.round(v)));
      markActorDirty(false);
    });

    bindSnapControl(inspEl, 'act-opacity', (v) => {
      r.opacity = Math.max(0, Math.min(1, v));
      markActorDirty(false);
    });

    if (actorGlowEnabled) {
      bindSnapControl(inspEl, 'act-lint', (v) => {
        r.light_intensity = Math.max(0, v);
        markActorDirty(false);
      });
    }

    inspEl.querySelector('#act-category')?.addEventListener('change', (e) => {
      r.actor_category = e.target.value;
      const nextStage =
        r.actor_category === 'STATIONARY_STAGE' || r.actor_category === 'MOBILE_STAGE';
      if (nextStage) {
        r.depth_plane = 'STAGE';
        r.z_depth = DEPTH_PLANE_BANDS.STAGE.defaultZ;
        r.casts_reflection = 1;
      } else {
        if (r.depth_plane !== 'NEAR_BG' && r.depth_plane !== 'FAR_BG') {
          r.depth_plane = 'NEAR_BG';
        }
        r.z_depth = DEPTH_PLANE_BANDS[r.depth_plane].defaultZ;
        r.casts_reflection = 0;
      }
      markActorDirty(true);
    });

    inspEl.querySelector('#act-spawner-mode')?.addEventListener('change', (e) => {
      r.spawner_mode = e.target.value;
      if (r.spawner_mode === 'POOL') {
        const cur = this._parsePoolArray(r.sprite_pool);
        if (cur.length === 0) {
          r.sprite_pool = JSON.stringify([
            {
              sprite_path: r.sprite_path || this._spriteCatalog[0]?.spritePath,
              frame_count: Number(r.frame_count ?? 1),
              anim_fps: Number(r.anim_fps ?? 6.0),
              weight: 1.0,
            },
          ]);
        }
        if (Number(r.max_concurrent ?? 1) < 2) {
          r.max_concurrent = 3;
        }
      } else {
        r.max_concurrent = 1;
      }
      markActorDirty(true);
    });

    // Single-sprite picker + automatic per-asset preset + right-click calibration
    inspEl.querySelectorAll('[data-pick-actor-sprite]').forEach((btn) => {
      const sp = btn.getAttribute('data-pick-actor-sprite');
      btn.addEventListener('click', () => {
        r.sprite_path = sp;
        const meta = this._findCatalogAsset(sp);
        const assetPreset = resolveActorAssetPreset(sp, this._spriteDefaults);
        if (assetPreset) {
          applyActorPresetToRow(r, assetPreset, {
            preservePlacement: true,
            preserveSpawnerMode: true,
            hasGlow: Boolean(meta?.hasGlow),
            glowPath: meta?.glowPath || null,
          });
          if (isGenericActorName(r.display_name)) {
            r.display_name = assetPreset.defaultName;
          }
        } else {
          if (meta?.hasGlow && meta.glowPath) {
            r.emissive_path = meta.glowPath;
          } else {
            r.emissive_path = null;
            r.light_intensity = 0.0;
          }
          if (meta?.defaultFrames > 1) {
            r.frame_count = meta.defaultFrames;
          }
        }
        markActorDirty(true);
      });
      btn.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        const meta = this._findCatalogAsset(sp) || {
          spritePath: sp,
          filename: sp.split('/').pop(),
          label: sp.split('/').pop().replace(/\.[a-z0-9]+$/i, ''),
        };
        this._openSpriteDefaultsMenu(meta, ev.clientX, ev.clientY);
      });
    });

    // Pool list bindings (auto-populate frames & anim_fps from asset preset)
    inspEl.querySelector('#act-pool-add')?.addEventListener('click', () => {
      const arr = this._parsePoolArray(r.sprite_pool);
      const def =
        this._spriteCatalog.find((a) => this._isActorAsset(a)) ||
        this._spriteCatalog[0] ||
        FALLBACK_SPRITE_CATALOG[0];
      const sp = def?.spritePath || './assets/sprites/lamppost_001.png';
      const p = resolveActorAssetPreset(sp, this._spriteDefaults);
      arr.push({
        sprite_path: sp,
        frame_count: p?.frame_count || def?.defaultFrames || 1,
        anim_fps: p?.anim_fps ?? 6.0,
        weight: 1.0,
      });
      r.sprite_pool = JSON.stringify(arr);
      markActorDirty(true);
    });

    inspEl.querySelectorAll('[data-pool-sprite]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const idx = Number(sel.getAttribute('data-pool-sprite'));
        const arr = this._parsePoolArray(r.sprite_pool);
        if (arr[idx]) {
          arr[idx].sprite_path = sel.value;
          const p = resolveActorAssetPreset(sel.value, this._spriteDefaults);
          if (p) {
            arr[idx].frame_count = Number(p.frame_count ?? arr[idx].frame_count ?? 1);
            arr[idx].anim_fps = Number(p.anim_fps ?? arr[idx].anim_fps ?? 6.0);
          }
          r.sprite_pool = JSON.stringify(arr);
          markActorDirty(true);
        }
      });
    });

    inspEl.querySelectorAll('[data-pool-frames]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const idx = Number(inp.getAttribute('data-pool-frames'));
        const arr = this._parsePoolArray(r.sprite_pool);
        if (arr[idx]) {
          arr[idx].frame_count = Math.max(1, Math.min(64, Math.floor(Number(inp.value) || 1)));
          r.sprite_pool = JSON.stringify(arr);
          markActorDirty(false);
        }
      });
    });

    inspEl.querySelectorAll('[data-pool-fps]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const idx = Number(inp.getAttribute('data-pool-fps'));
        const arr = this._parsePoolArray(r.sprite_pool);
        if (arr[idx]) {
          arr[idx].anim_fps = Math.max(0, Math.min(60, Number(inp.value) || 0));
          r.sprite_pool = JSON.stringify(arr);
          markActorDirty(false);
        }
      });
    });

    inspEl.querySelectorAll('[data-pool-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-pool-del'));
        const arr = this._parsePoolArray(r.sprite_pool);
        if (arr.length <= 1) {
          this._showStatus('Pool mode requires at least 1 sprite entry.', 'error');
          return;
        }
        arr.splice(idx, 1);
        r.sprite_pool = JSON.stringify(arr);
        markActorDirty(true);
      });
    });

    if (!isPool) {
      bindSnapControl(inspEl, 'act-frames', (v) => {
        r.frame_count = Math.max(1, Math.round(v));
        markActorDirty(false);
      });
      bindSnapControl(inspEl, 'act-fps', (v) => {
        r.anim_fps = Math.max(0, v);
        markActorDirty(false);
      });
    } else {
      bindSnapControl(inspEl, 'act-max-conc', (v) => {
        r.max_concurrent = Math.max(1, Math.min(32, Math.round(v)));
        markActorDirty(false);
      });
    }

    inspEl.querySelector('#act-plane')?.addEventListener('change', (e) => {
      r.depth_plane = e.target.value;
      const band = DEPTH_PLANE_BANDS[r.depth_plane];
      if (band) r.z_depth = band.defaultZ;
      markActorDirty(true);
    });

    inspEl.querySelector('#act-flipx')?.addEventListener('change', (e) => {
      r.flip_x = e.target.checked ? 1 : 0;
      markActorDirty(false);
    });

    bindSnapControl(inspEl, 'act-z', (v) => {
      r.z_depth = v;
      markActorDirty(true);
    });

    if (!isMobile) {
      bindSnapControl(inspEl, 'act-x', (v) => {
        r.x_offset = v;
        markActorDirty(true);
      });
      if (isPool) {
        bindSnapControl(inspEl, 'act-spread', (v) => {
          r.spread_x = Math.max(0, v);
          markActorDirty(true);
        });
      }
    } else {
      inspEl.querySelector('#act-dir')?.addEventListener('change', (e) => {
        r.direction_mode = e.target.value;
        markActorDirty(false);
      });
      inspEl.querySelector('#act-custom-bounds')?.addEventListener('change', (e) => {
        r.use_custom_bounds = e.target.checked ? 1 : 0;
        markActorDirty(true);
      });
      bindSnapControl(inspEl, 'act-speed', (v) => {
        r.walk_speed = Math.max(0.05, v);
        markActorDirty(false);
      });
      bindSnapControl(inspEl, 'act-respawn-min', (v) => {
        r.respawn_min_sec = Math.max(0, v);
        if (Number(r.respawn_max_sec) < r.respawn_min_sec) {
          r.respawn_max_sec = r.respawn_min_sec;
        }
        markActorDirty(false);
      });
      bindSnapControl(inspEl, 'act-respawn-max', (v) => {
        r.respawn_max_sec = Math.max(Number(r.respawn_min_sec || 0), v);
        markActorDirty(false);
      });
      if (Number(r.use_custom_bounds ?? 0) === 1) {
        bindSnapControl(inspEl, 'act-minx', (v) => {
          r.min_x = v;
          if (Number(r.max_x) < r.min_x) r.max_x = Number((r.min_x + 0.5).toFixed(2));
          markActorDirty(true);
        });
        bindSnapControl(inspEl, 'act-maxx', (v) => {
          r.max_x = Math.max(Number(r.min_x || -5), v);
          markActorDirty(true);
        });
      }
    }

    bindSnapControl(inspEl, 'act-y', (v) => {
      r.y_offset = v;
      markActorDirty(true);
    });
    bindSnapControl(inspEl, 'act-scale', (v) => {
      r.scale = Math.max(0.05, v);
      markActorDirty(true);
    });

    inspEl.querySelector('#act-rain')?.addEventListener('change', (e) => {
      r.rain_behavior = e.target.value;
      markActorDirty(false);
    });
    inspEl.querySelector('#act-crowd-tier')?.addEventListener('change', (e) => {
      r.min_crowd_tier = e.target.value;
      markActorDirty(false);
    });
    inspEl.querySelector('#act-slot')?.addEventListener('input', (e) => {
      r.slot_key = e.target.value.trim() ? e.target.value.trim().toUpperCase().replace(/[\s-]+/g, '_') : null;
      markActorDirty(false);
    });
    inspEl.querySelector('#act-chance')?.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      r.spawn_chance = Number.isNaN(val) ? 1.0 : Math.max(0, Math.min(1, val));
      markActorDirty(false);
    });
    inspEl.querySelector('#act-times')?.addEventListener('change', (e) => {
      r.allowed_times_of_day = toJsonListOrNull(e.target.value);
      markActorDirty(false);
    });
    inspEl.querySelector('#act-weathers')?.addEventListener('change', (e) => {
      r.allowed_weathers = toJsonListOrNull(e.target.value);
      markActorDirty(false);
    });
    this._bindWorldTagPicker(inspEl, {
      id: 'act-req-tags',
      label: 'Required World Tags',
      tip: 'Actor only spawns when ALL selected TAG_* world flags are currently active in the run or simulator.',
      variant: 'normal',
      emptyText: 'None required',
      getTags: () => parseListField(r.required_world_tags),
      onChange: (nextTags) => {
        r.required_world_tags = nextTags.length > 0 ? JSON.stringify(nextTags) : null;
        markActorDirty(false);
      },
    });
    this._bindWorldTagPicker(inspEl, {
      id: 'act-forb-tags',
      label: 'Forbidden World Tags',
      tip: 'Actor is prevented from spawning if ANY selected TAG_* world flag is currently active (e.g. TAG_CURFEW clears daytime civilians).',
      variant: 'forbidden',
      emptyText: 'None forbidden',
      getTags: () => parseListField(r.forbidden_world_tags),
      onChange: (nextTags) => {
        r.forbidden_world_tags = nextTags.length > 0 ? JSON.stringify(nextTags) : null;
        markActorDirty(false);
      },
    });
    inspEl.querySelector('#act-min-threat')?.addEventListener('input', (e) => {
      r.min_spirit_threat = e.target.value === '' ? null : Math.max(0, Math.floor(Number(e.target.value) || 0));
      markActorDirty(false);
    });
    inspEl.querySelector('#act-max-threat')?.addEventListener('input', (e) => {
      r.max_spirit_threat = e.target.value === '' ? null : Math.max(0, Math.floor(Number(e.target.value) || 0));
      markActorDirty(false);
    });
    inspEl.querySelector('#act-faction')?.addEventListener('change', (e) => {
      r.faction_id = e.target.value || null;
      markActorDirty(false);
    });
    inspEl.querySelector('#act-stance')?.addEventListener('change', (e) => {
      r.stance_code = e.target.value || null;
      markActorDirty(false);
    });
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
      crowdTier: this._simCrowdTier,
      spiritThreat: this._simSpiritThreat,
      factionId: this._simFactionId || null,
      stanceCode: this._simStanceCode || null,
      actorSeed: this._simActorSeed,
      spriteDefaults: this._spriteDefaults,
      layersOverride: this._selectedEnvKey ? this._draftLayers.map((d) => d.row) : [],
      actorsOverride: this._selectedEnvKey ? this._draftActors.map((d) => d.row) : [],
      visualOverrides: hasVisualOverrides ? { ...this._visualOverrides } : null,
    });
  }

  _updateLiveActorCounterReadouts() {
    const snapshot = this._lastSnapshot || this._buildCurrentSnapshot();
    const live = this._renderer?.getActorRuntimeStats() || {
      onScreenTotal: 0,
      onScreenStage: 0,
      onScreenBg: 0,
      onScreenWalking: 0,
      poolTotal: 0,
      poolStage: 0,
      poolBg: 0,
    };
    const sum = snapshot.actorSummary || {
      crowdTier: snapshot.crowdTier || 'NORMAL',
      stageSpawned: live.poolStage,
      stageCap: snapshot.crowdBudget?.stageCap ?? 8,
      bgSpawned: live.poolBg,
      bgCap: snapshot.crowdBudget?.bgCap ?? 7,
      totalSpawned: live.poolTotal,
      totalCap: (snapshot.crowdBudget?.stageCap ?? 8) + (snapshot.crowdBudget?.bgCap ?? 7),
    };

    const pillEl = this._container.querySelector('#env-cnt-bustle-pill');
    if (pillEl) {
      pillEl.textContent = snapshot.crowdTier || 'NORMAL';
      pillEl.className = `env-bustle-tier-pill tier-${snapshot.crowdTier || 'NORMAL'}`;
    }
    const reasonEl = this._container.querySelector('#env-cnt-bustle-reason');
    if (reasonEl) {
      reasonEl.textContent = snapshot.crowdReason || 'Active Bustle';
    }
    const onScreenEl = this._container.querySelector('#env-cnt-onscreen');
    if (onScreenEl) {
      onScreenEl.textContent = String(live.onScreenTotal);
    }
    const onScreenSubEl = this._container.querySelector('#env-cnt-onscreen-sub');
    if (onScreenSubEl) {
      onScreenSubEl.textContent = `Stage ${live.onScreenStage} · BG ${live.onScreenBg} · Walk ${live.onScreenWalking}`;
    }
    const poolEl = this._container.querySelector('#env-cnt-pool');
    if (poolEl) {
      poolEl.textContent = `${sum.totalSpawned} / ${sum.totalCap}`;
    }
    const poolSubEl = this._container.querySelector('#env-cnt-pool-sub');
    if (poolSubEl) {
      poolSubEl.textContent = `Stage ${sum.stageSpawned}/${sum.stageCap} · BG ${sum.bgSpawned}/${sum.bgCap}`;
    }
    const listOnScreenEl = this._container.querySelector('[data-list-onscreen]');
    if (listOnScreenEl) {
      listOnScreenEl.textContent = String(live.onScreenTotal);
    }

    const readoutEl = this._container.querySelector('#env-studio-readout');
    if (readoutEl) {
      const overrideCount = Object.keys(this._visualOverrides).length;
      const envLabel = snapshot.environmentName || (snapshot.environmentKey ? 'Untitled' : 'Empty Stage');
      readoutEl.textContent = `${envLabel} (${snapshot.groundModel}) | ${snapshot.timeOfDayKey} + ${snapshot.weatherKey} | Bustle: ${snapshot.crowdTier} | Layers: ${snapshot.layers.length}/${this._draftLayers.length} | Actors On-Screen: ${live.onScreenTotal}/${sum.totalSpawned} (Cap ${sum.totalCap}) | Overrides: ${overrideCount}`;
    }
  }

  _applyAndBroadcastPreview(opts = {}) {
    const snapshot = this._buildCurrentSnapshot();
    snapshot.spriteDefaults = { ...this._spriteDefaults };
    this._lastSnapshot = snapshot;
    if (this._renderer && this._isVisible) {
      this._renderer.setShowShelterZones(this._showShelterZones);
      this._renderer.applySnapshot(snapshot);
    }

    this._updateLiveActorCounterReadouts();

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
