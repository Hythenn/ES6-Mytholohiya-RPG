/**
 * Application Entrypoint & Top-Level UI Wiring
 * Layer: ui/entry (wires core/, data/, engine/, and devtools/)
 *
 * Flows:
 *   BOOT -> MAIN_MENU -> RUN_ACTIVE (step/loop/pause/resume/combat/end) -> DEV_TOOLS
 *   Supports opening Dev Tools in a separate synced window/tab (devtools.html)
 *   via BroadcastChannel + shared localStorage SQLite snapshots.
 */

import { EventBus } from './core/EventBus.js';
import { StateManager, GAME_STATES } from './core/StateManager.js';
import {
  DatabaseConnection,
  KeyValueStorageAdapter,
} from './data/DatabaseConnection.js';
import { GameLoop } from './engine/GameLoop.js';
import {
  ClockAndWeatherSys,
  TITLE_ENV_STORAGE_KEY,
} from './engine/ClockAndWeatherSys.js';
import { AtmosphereRenderer } from './ui/AtmosphereRenderer.js';
import { AudioSynth } from './ui/AudioSynth.js';
import { UIManager } from './ui/UIManager.js';
import { ContentCrudService } from './devtools/ContentCrudService.js';
import { TxtLogService } from './devtools/TxtLogService.js';

const SYNC_CHANNEL_NAME = 'mytholohiya_sync';
const DB_MANIFEST_STORAGE_KEY = 'mytholohiya_db_manifest_version';

async function syncStaticCatalogIfManifestUpdated(db) {
  if (typeof localStorage === 'undefined' || typeof fetch !== 'function') return false;
  try {
    const res = await fetch('./assets/db_manifest.json', { cache: 'no-cache' });
    if (!res.ok) return false;
    const manifest = await res.json();
    const remoteVersion = Number(manifest && manifest.version);
    if (!Number.isFinite(remoteVersion) || remoteVersion <= 0) return false;
    const localVersion = Number(localStorage.getItem(DB_MANIFEST_STORAGE_KEY) || '0');
    if (remoteVersion > localVersion) {
      await db.syncStaticCatalogFromSeedDb();
      localStorage.setItem(DB_MANIFEST_STORAGE_KEY, String(remoteVersion));
      return true;
    }
  } catch {
    // Offline or no manifest available
  }
  return false;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function bootstrap() {
  const eventBus = new EventBus();
  const stateManager = new StateManager(eventBus, GAME_STATES.BOOT);
  const logService = new TxtLogService({ eventBus });
  logService.attachToEventBus(eventBus);

  const storageAdapter = typeof localStorage !== 'undefined'
    ? new KeyValueStorageAdapter(localStorage)
    : undefined;

  const db = new DatabaseConnection({ storageAdapter });
  await db.init();
  await syncStaticCatalogIfManifestUpdated(db);
  if (typeof localStorage !== 'undefined' && localStorage.getItem('mytholohiya_title_actors_v2') !== '1') {
    const syncedActors = await db.syncActorsFromSeedDb({ replaceEnvKeys: ['ENV_01'] });
    if (syncedActors > 0) {
      localStorage.setItem('mytholohiya_title_actors_v2', '1');
    }
  }

  const fkPragma = db.getForeignKeysPragma();
  const tableCount = db.listTables().length;
  eventBus.emit('db:connected', { foreignKeys: fkPragma, tableCount });

  const crudService = new ContentCrudService(db, eventBus);
  const gameLoop = new GameLoop({ db, stateManager, eventBus, tickIntervalMs: 1500 });
  const clockAndWeatherSys = new ClockAndWeatherSys({ db, eventBus });
  const atmosphereRenderer = new AtmosphereRenderer();

  clockAndWeatherSys.bindToRuntime(() => gameLoop.getActiveRunId());
  eventBus.on('atmosphere:updated', (snapshot) => {
    if (stateManager.getState() !== GAME_STATES.MAIN_MENU) {
      atmosphereRenderer.applySnapshot(snapshot);
    }
  });

  const channel = typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel(SYNC_CHANNEL_NAME)
    : null;

  let isApplyingRemote = false;
  let devToolsWindowRef = null;

  const broadcastStateAndLogs = () => {
    if (!channel || isApplyingRemote) return;
    channel.postMessage({
      type: 'GAME_STATE',
      source: 'game',
      state: stateManager.getState(),
    });
    channel.postMessage({
      type: 'LOG_SYNC',
      source: 'game',
      snapshot: logService.getSyncSnapshot(),
    });
  };

  const broadcastDbUpdate = async () => {
    if (isApplyingRemote) return;
    try {
      await db.save();
      if (channel) {
        channel.postMessage({ type: 'DB_UPDATED', source: 'game' });
      }
      broadcastStateAndLogs();
    } catch (err) {
      logService.logProgram('ERROR', 'STORAGE', 'Failed to persist SQLite snapshot.', err.message);
    }
  };

  const openDevToolsWindow = async () => {
    await db.save();
    const targetUrl = './devtools.html';
    if (devToolsWindowRef && !devToolsWindowRef.closed) {
      devToolsWindowRef.focus();
    } else {
      devToolsWindowRef = window.open(targetUrl, 'mytholohiya_devtools');
    }
    broadcastStateAndLogs();
  };

  // Auto-persist & notify separate Dev Tools window on CRUD and run events
  eventBus.on('crud:created', broadcastDbUpdate);
  eventBus.on('crud:updated', broadcastDbUpdate);
  eventBus.on('crud:deleted', broadcastDbUpdate);
  eventBus.on('crud:cleared', broadcastDbUpdate);
  eventBus.on('crud:seeded', broadcastDbUpdate);
  eventBus.on('run:started', broadcastDbUpdate);
  eventBus.on('run:ended', broadcastDbUpdate);
  eventBus.on('run:reset', broadcastDbUpdate);
  eventBus.on('gameloop:tick', broadcastDbUpdate);
  eventBus.on('devtools:log_updated', broadcastStateAndLogs);

  const appRootEl = document.getElementById('app-root');
  const stageEl = document.getElementById('stage');
  const navEl = document.getElementById('app-nav');
  const audioSynth = new AudioSynth({ eventBus });
  const uiManager = new UIManager({
    appRootEl,
    stageEl,
    atmosphereRenderer,
    clockAndWeatherSys,
    audioSynth,
    onGraphicsChanged: (settings) => {
      channel?.postMessage({
        type: 'GRAPHICS_SETTINGS_UPDATED',
        source: 'game',
        settings,
      });
    },
  });
  const subtleDevToolsEl = document.getElementById('devtools-subtle-trigger');
  if (subtleDevToolsEl) {
    subtleDevToolsEl.addEventListener('click', openDevToolsWindow);
  }

  function renderNav(state) {
    const buttons = [];

    if (state !== GAME_STATES.MAIN_MENU && stateManager.canTransition(GAME_STATES.MAIN_MENU)) {
      buttons.push(`<button type="button" data-nav="MAIN_MENU">Main Menu</button>`);
    }

    navEl.innerHTML = buttons.join('');
    navEl.querySelectorAll('button[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-nav');
        stateManager.transition(target, { source: 'nav' });
      });
    });
  }

  function queryTitleMenuData() {
    const savedRuns = db.query(
      `SELECT run_id, character_name, encounter_count, hp_current, hp_max, time_of_day_key, weather_key
       FROM character_runs
       ORDER BY run_id DESC;`
    );

    let pinnedEnvKey = null;
    if (typeof localStorage !== 'undefined') {
      const candidate = localStorage.getItem(TITLE_ENV_STORAGE_KEY);
      if (candidate) {
        const exists = db.queryOne(
          `SELECT environment_key FROM world_environments WHERE environment_key = ?;`,
          [candidate]
        );
        if (exists) pinnedEnvKey = exists.environment_key;
      }
    }

    if (!pinnedEnvKey) {
      const firstEnv = db.queryOne(
        `SELECT environment_key FROM world_environments ORDER BY environment_key ASC LIMIT 1;`
      );
      pinnedEnvKey = firstEnv ? firstEnv.environment_key : null;
    }

    return {
      savedRuns,
      defaultEnvironmentKey: pinnedEnvKey,
    };
  }

  function renderMainMenu() {
    const { savedRuns, defaultEnvironmentKey } = queryTitleMenuData();
    uiManager.renderTitleScreen({
      savedRuns,
      defaultEnvironmentKey,
      onStartNewGame: async (characterName) => {
        try {
          await gameLoop.startRun({ characterName });
        } catch (err) {
          logService.logProgram('ERROR', 'RUN_START', err.message);
          throw err;
        }
      },
      onLoadRun: async (runId) => {
        await gameLoop.loadRun(runId);
      },
    });
  }

  function renderRunView(state) {
    uiManager.setTitleMode(false);
    const snap = gameLoop.getActiveRunSnapshot();
    if (!snap) {
      atmosphereRenderer.unmount();
      stageEl.innerHTML = `<div class="menu-card"><p>No active run loaded.</p></div>`;
      return;
    }

    const { run, reputations, inventory, conditions, worldTags, encounterHistory } = snap;
    const isPaused = state === GAME_STATES.PAUSED;
    const isCombat = state === GAME_STATES.COMBAT;
    const isEnded = state === GAME_STATES.RUN_ENDED;
    const loopRunning = gameLoop.isRunning();

    let viewportEl = stageEl.querySelector('#diorama-viewport');
    let dockedEl = stageEl.querySelector('#run-docked-content');
    const isFirstMount = !viewportEl || !dockedEl;

    if (isFirstMount) {
      stageEl.innerHTML = `
        <div class="run-layout">
          <section class="diorama-stage-frame" aria-label="Environment Scenery">
            <div id="diorama-viewport" class="diorama-stage-canvas"></div>
          </section>
          <div id="run-docked-content" class="run-docked-content"></div>
        </div>
      `;
      viewportEl = stageEl.querySelector('#diorama-viewport');
      dockedEl = stageEl.querySelector('#run-docked-content');
      atmosphereRenderer.mount(viewportEl);
    }

    atmosphereRenderer.applySnapshot(
      clockAndWeatherSys.resolveAtmosphere(run.run_id),
      { immediate: isFirstMount }
    );

    dockedEl.innerHTML = `
      <section class="devtools-card">
        <div class="devtools-card-header">
          <h2>Active Run: ${escapeHtml(run.character_name)} (${escapeHtml(run.run_id)})</h2>
          <span class="state-badge">${escapeHtml(state)}</span>
        </div>

        <div class="run-stats-grid">
          <div><strong>HP:</strong> ${run.hp_current} / ${run.hp_max}</div>
          <div><strong>Turn / Encounters:</strong> ${run.encounter_count}</div>
          <div><strong>Clock:</strong> ${escapeHtml(run.time_of_day_key)} (acc ${run.time_accumulator})</div>
          <div><strong>Weather:</strong> ${escapeHtml(run.weather_key)} (acc ${run.weather_accumulator}/${run.weather_threshold})</div>
          <div><strong>Environment:</strong> ${escapeHtml(run.environment_key || 'NONE')}</div>
          <div><strong>Spirit Threat:</strong> ${run.spirit_threat}</div>
          <div><strong>Active Encounter:</strong> ${escapeHtml(run.encounter_id || 'NONE')}</div>
          <div><strong>Active State:</strong> ${escapeHtml(run.state_id || 'NONE')}</div>
        </div>

        <div class="devtools-actions">
          ${!isEnded ? `<button type="button" id="btn-step" ${isPaused ? 'disabled' : ''}>Step Turn (tickStep)</button>` : ''}
          ${state === GAME_STATES.RUN_ACTIVE ? `<button type="button" id="btn-toggle-loop">${loopRunning ? 'Stop Auto-Loop' : 'Start Auto-Loop'}</button>` : ''}
          ${state === GAME_STATES.RUN_ACTIVE ? `<button type="button" id="btn-pause">Pause</button>` : ''}
          ${isPaused ? `<button type="button" id="btn-resume">Resume</button>` : ''}
          ${state === GAME_STATES.RUN_ACTIVE ? `<button type="button" id="btn-combat">Enter Combat</button>` : ''}
          ${isCombat ? `<button type="button" id="btn-exit-combat">Exit Combat</button>` : ''}
          ${!isEnded && stateManager.canTransition(GAME_STATES.RUN_ENDED) ? `<button type="button" id="btn-end-run" class="danger">End Run</button>` : ''}
          ${isEnded ? `<button type="button" id="btn-new-after-end">Start Another Run</button>` : ''}
          <button type="button" id="btn-reset-menu" class="danger">Reset to Main Menu</button>
        </div>

        <div class="run-tables-grid">
          <div>
            <h3>Factions (${reputations.length})</h3>
            <ul>${reputations.map((r) => `<li>${escapeHtml(r.faction_id)}: ${r.current_standing} (${escapeHtml(r.reputation_tier)})</li>`).join('') || '<li>None</li>'}</ul>
          </div>
          <div>
            <h3>Inventory (${inventory.length})</h3>
            <ul>${inventory.map((i) => `<li>${escapeHtml(i.instance_id)} -> ${escapeHtml(i.item_id)} x${i.quantity}</li>`).join('') || '<li>Empty</li>'}</ul>
          </div>
          <div>
            <h3>World Tags (${worldTags.length})</h3>
            <ul>${worldTags.map((t) => `<li>${escapeHtml(t.tag_key)} (${t.is_permanent ? 'PERM' : `TTL ${t.remaining_encounters}`})</li>`).join('') || '<li>None</li>'}</ul>
          </div>
          <div>
            <h3>Conditions (${conditions.length}) & History (${encounterHistory.length})</h3>
            <ul>${encounterHistory.map((h) => `<li>${escapeHtml(h.encounter_id)}: ${escapeHtml(h.resolution_status)} (last turn ${h.last_encounter_count})</li>`).join('') || '<li>None</li>'}</ul>
          </div>
        </div>
      </section>

      <section class="devtools-card">
        <div class="devtools-card-header">
          <h2>Live Session Run Log (${escapeHtml(logService.getSessionRunLogFilename() || 'inactive')})</h2>
        </div>
        <pre class="devtools-log-view">${escapeHtml(logService.getSessionRunLogText() || '(empty)')}</pre>
      </section>
    `;

    const bind = (id, fn) => {
      const el = stageEl.querySelector(`#${id}`);
      if (el) el.addEventListener('click', fn);
    };

    bind('btn-step', async () => {
      await gameLoop.tickStep();
      renderCurrentState();
    });
    bind('btn-toggle-loop', () => {
      if (gameLoop.isRunning()) gameLoop.stop();
      else gameLoop.start();
      renderCurrentState();
    });
    bind('btn-pause', () => gameLoop.pause());
    bind('btn-resume', () => gameLoop.resume());
    bind('btn-combat', () => gameLoop.enterCombat());
    bind('btn-exit-combat', () => gameLoop.exitCombat());
    bind('btn-end-run', async () => {
      await gameLoop.endRun('PLAYER_ENDED');
    });
    bind('btn-new-after-end', async () => {
      await gameLoop.startRun({ characterName: run.character_name });
    });
    bind('btn-reset-menu', async () => {
      await gameLoop.resetRun();
    });
  }

  function renderCurrentState() {
    const state = stateManager.getState();
    renderNav(state);

    if (state === GAME_STATES.MAIN_MENU) {
      renderMainMenu();
    } else if (
      state === GAME_STATES.RUN_ACTIVE ||
      state === GAME_STATES.PAUSED ||
      state === GAME_STATES.COMBAT ||
      state === GAME_STATES.RUN_ENDED
    ) {
      renderRunView(state);
    }
  }

  // Listen for sync messages from the detached Dev Tools tab/window
  if (channel) {
    channel.onmessage = async (event) => {
      const msg = event.data;
      if (!msg || msg.source === 'game') {
        return;
      }

      if (msg.type === 'REQUEST_SYNC') {
        await db.save();
        channel.postMessage({ type: 'DB_UPDATED', source: 'game' });
        broadcastStateAndLogs();
      } else if (msg.type === 'DB_UPDATED') {
        isApplyingRemote = true;
        try {
          await db.reloadFromStorage();
          if (stateManager.getState() === GAME_STATES.MAIN_MENU) {
            if (!uiManager.syncTitleData(queryTitleMenuData())) {
              renderMainMenu();
            }
          } else {
            renderCurrentState();
          }
        } finally {
          isApplyingRemote = false;
        }
      } else if (msg.type === 'ENV_SANDBOX_PREVIEW' && msg.snapshot) {
        if (stateManager.getState() === GAME_STATES.MAIN_MENU) {
          uiManager.applySandboxPreview(msg.snapshot);
        }
      } else if (msg.type === 'ENV_SANDBOX_RESET') {
        if (stateManager.getState() === GAME_STATES.MAIN_MENU) {
          const { defaultEnvironmentKey } = queryTitleMenuData();
          uiManager.clearSandboxPreview(defaultEnvironmentKey);
        }
      } else if (msg.type === 'ENV_SANDBOX_LIGHTNING') {
        if (stateManager.getState() === GAME_STATES.MAIN_MENU) {
          uiManager.triggerSandboxLightning(msg.strength);
        }
      } else if (msg.type === 'TITLE_ENV_CHANGED') {
        if (stateManager.getState() === GAME_STATES.MAIN_MENU) {
          uiManager.syncTitleData(queryTitleMenuData());
        }
      } else if (msg.type === 'SPRITE_DEFAULTS_UPDATED' && msg.defaults) {
        atmosphereRenderer.setSpriteDefaults(msg.defaults);
      } else if (msg.type === 'GRAPHICS_CALIBRATION_UPDATED' && msg.calibration) {
        atmosphereRenderer.updateGraphicsCalibration(msg.calibration, { persist: true });
        uiManager.refreshOpenOptionsIfActive();
      } else if (msg.type === 'GRAPHICS_SETTINGS_UPDATED' && msg.settings) {
        atmosphereRenderer.updateGraphicsSettings(msg.settings, { persist: false });
        uiManager.refreshOpenOptionsIfActive();
      }
    };
  }

  eventBus.on('state:changed', () => {
    renderCurrentState();
    broadcastStateAndLogs();
  });
  eventBus.on('gameloop:tick', () => {
    const s = stateManager.getState();
    if (s === GAME_STATES.RUN_ACTIVE || s === GAME_STATES.COMBAT) {
      renderRunView(s);
    }
  });

  // Transition BOOT -> MAIN_MENU
  stateManager.transition(GAME_STATES.MAIN_MENU, { bootComplete: true });
}

bootstrap().catch((err) => {
  console.error('Bootstrap failed:', err);
  const stageEl = document.getElementById('stage');
  if (stageEl) {
    stageEl.innerHTML = `<div class="menu-card"><h2>Initialization Error</h2><p class="devtools-status devtools-status-error">${escapeHtml(err?.message || String(err))}</p></div>`;
  }
});
