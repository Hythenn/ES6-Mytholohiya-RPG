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
import { ContentCrudService } from './devtools/ContentCrudService.js';
import { TxtLogService } from './devtools/TxtLogService.js';

const SYNC_CHANNEL_NAME = 'mytholohiya_v2_sync';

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

  const fkPragma = db.getForeignKeysPragma();
  const tableCount = db.listTables().length;
  eventBus.emit('db:connected', { foreignKeys: fkPragma, tableCount });

  const crudService = new ContentCrudService(db, eventBus);
  const gameLoop = new GameLoop({ db, stateManager, eventBus, tickIntervalMs: 1500 });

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

  const stageEl = document.getElementById('stage');
  const navEl = document.getElementById('app-nav');

  function renderNav(state) {
    const buttons = [];

    if (state !== GAME_STATES.MAIN_MENU && stateManager.canTransition(GAME_STATES.MAIN_MENU)) {
      buttons.push(`<button type="button" data-nav="MAIN_MENU">Main Menu</button>`);
    }
    buttons.push(`<button type="button" id="nav-devtools">Dev Tools</button>`);

    navEl.innerHTML = buttons.join('');
    navEl.querySelectorAll('button[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-nav');
        stateManager.transition(target, { source: 'nav' });
      });
    });

    const devToolsBtn = navEl.querySelector('#nav-devtools');
    if (devToolsBtn) {
      devToolsBtn.addEventListener('click', openDevToolsWindow);
    }
  }

  function renderMainMenu() {
    const savedRuns = db.query(`SELECT run_id, character_name, encounter_count, hp_current, hp_max FROM character_runs ORDER BY run_id DESC;`);
    const counts = crudService.getAllTableCounts();
    const hasCatalog = counts.character_backgrounds > 0 && counts.world_time_cycles > 0 && counts.world_weathers > 0;

    const resumeButtons = savedRuns
      .map(
        (r) =>
          `<button type="button" class="menu-btn" data-resume="${escapeHtml(r.run_id)}">
            Resume ${escapeHtml(r.character_name)} (${escapeHtml(r.run_id)} | Turn ${r.encounter_count} | HP ${r.hp_current}/${r.hp_max})
          </button>`
      )
      .join('');

    stageEl.innerHTML = `
      <div class="menu-card">
        <h2>Main Menu</h2>
        <p class="menu-sub">SQLite Engine Ready. Static catalog: <strong>${hasCatalog ? 'Populated' : 'Empty (add records in Dev Tools first)'}</strong></p>
        <div id="menu-error" class="devtools-status" aria-live="polite"></div>
        <div class="menu-form">
          <label>
            <span>Character Name</span>
            <input type="text" id="menu-char-name" value="" placeholder="Enter character name" />
          </label>
          <div class="menu-actions">
            <button type="button" id="btn-start-run" class="primary">Start New Run</button>
            <button type="button" id="btn-open-devtools">Dev Tools</button>
          </div>
        </div>
        ${savedRuns.length ? `<div class="menu-saved"><h3>Saved SQLite Runs</h3>${resumeButtons}</div>` : ''}
      </div>
    `;

    stageEl.querySelector('#btn-start-run').addEventListener('click', async () => {
      const errorEl = stageEl.querySelector('#menu-error');
      const name = stageEl.querySelector('#menu-char-name').value.trim();
      if (!name) {
        errorEl.textContent = 'Please enter a character name before starting a run.';
        errorEl.className = 'devtools-status devtools-status-error';
        return;
      }
      try {
        await gameLoop.startRun({ characterName: name });
      } catch (err) {
        logService.logProgram('ERROR', 'RUN_START', err.message);
        errorEl.textContent = err.message;
        errorEl.className = 'devtools-status devtools-status-error';
      }
    });

    stageEl.querySelector('#btn-open-devtools').addEventListener('click', openDevToolsWindow);

    stageEl.querySelectorAll('button[data-resume]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const runId = btn.getAttribute('data-resume');
        await gameLoop.loadRun(runId);
      });
    });
  }

  function renderRunView(state) {
    const snap = gameLoop.getActiveRunSnapshot();
    if (!snap) {
      stageEl.innerHTML = `<div class="menu-card"><p>No active run loaded.</p></div>`;
      return;
    }

    const { run, reputations, inventory, conditions, worldTags, encounterHistory } = snap;
    const isPaused = state === GAME_STATES.PAUSED;
    const isCombat = state === GAME_STATES.COMBAT;
    const isEnded = state === GAME_STATES.RUN_ENDED;
    const loopRunning = gameLoop.isRunning();

    stageEl.innerHTML = `
      <div class="run-layout">
        <section class="devtools-card">
          <div class="devtools-card-header">
            <h2>Active Run: ${escapeHtml(run.character_name)} (${escapeHtml(run.run_id)})</h2>
            <span class="state-badge">${escapeHtml(state)}</span>
          </div>

          <div class="run-stats-grid">
            <div><strong>HP:</strong> ${run.hp_current} / ${run.hp_max}</div>
            <div><strong>Turn / Encounters:</strong> ${run.encounter_count}</div>
            <div><strong>Clock:</strong> ${escapeHtml(run.current_time_of_day)} (acc ${run.time_accumulator})</div>
            <div><strong>Weather:</strong> ${escapeHtml(run.current_weather)} (acc ${run.weather_accumulator}/${run.weather_threshold})</div>
            <div><strong>Environment:</strong> ${escapeHtml(run.current_environment_key || 'NONE')}</div>
            <div><strong>Spirit Threat:</strong> ${run.spirit_threat}</div>
            <div><strong>Active Encounter:</strong> ${escapeHtml(run.active_encounter_id || 'NONE')}</div>
            <div><strong>Active State:</strong> ${escapeHtml(run.active_state_id || 'NONE')}</div>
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
            <button type="button" id="btn-run-devtools">Dev Tools</button>
            <button type="button" id="btn-reset-menu" class="danger">Reset to Main Menu</button>
          </div>

          <div class="run-tables-grid">
            <div>
              <h3>Factions (${reputations.length})</h3>
              <ul>${reputations.map((r) => `<li>${escapeHtml(r.group_id)}: ${r.current_standing} (${escapeHtml(r.reputation_tier)})</li>`).join('') || '<li>None</li>'}</ul>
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
      </div>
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
    bind('btn-run-devtools', openDevToolsWindow);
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
          renderCurrentState();
        } finally {
          isApplyingRemote = false;
        }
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
});
