/**
 * Standalone Dev Tools Window / Tab Entrypoint
 * Runs in a separate browser tab or popup window (devtools.html) and stays
 * synchronized in real time with the Game tab via BroadcastChannel + localStorage.
 *
 * Initial catalog data is loaded directly from db/mytholohiya.sqlite via DatabaseConnection.
 * "Seed Sample (Sandbox)" runs in an isolated in-memory copy that is never persisted.
 */

import { EventBus } from '../core/EventBus.js';
import {
  DatabaseConnection,
  KeyValueStorageAdapter,
} from '../data/DatabaseConnection.js';
import { NarrativeTextManager } from '../data/NarrativeTextManager.js';
import { ContentCrudService } from './ContentCrudService.js';
import { TxtLogService } from './TxtLogService.js';
import { StoryGraphService } from './StoryGraphService.js';
import { BalancePatchService } from './BalancePatchService.js';
import { DevToolsPanel } from './DevToolsPanel.js';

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

async function bootstrapDevToolsWindow() {
  const eventBus = new EventBus();
  const logService = new TxtLogService({ eventBus });
  logService.attachToEventBus(eventBus);

  const storageAdapter = typeof localStorage !== 'undefined'
    ? new KeyValueStorageAdapter(localStorage)
    : undefined;

  const realDb = new DatabaseConnection({ storageAdapter });
  await realDb.init();
  await syncStaticCatalogIfManifestUpdated(realDb);
  if (typeof localStorage !== 'undefined' && localStorage.getItem('mytholohiya_title_actors_v2') !== '1') {
    const syncedActors = await realDb.syncActorsFromSeedDb({ replaceEnvKeys: ['ENV_01'] });
    if (syncedActors > 0) {
      localStorage.setItem('mytholohiya_title_actors_v2', '1');
    }
  }

  const fkPragma = realDb.getForeignKeysPragma();
  const tableCount = realDb.listTables().length;
  eventBus.emit('db:connected', { foreignKeys: fkPragma, tableCount, window: 'devtools' });

  const realCrud = new ContentCrudService(realDb, eventBus);
  const realGraph = new StoryGraphService(realDb);
  const narrativeManager = new NarrativeTextManager();
  const realBalance = new BalancePatchService({ crudService: realCrud, eventBus });

  const stageEl = document.getElementById('stage');
  const fkBadgeEl = document.getElementById('dt-fk-badge');
  const gameStateBadgeEl = document.getElementById('dt-game-state-badge');
  const syncBtn = document.getElementById('dt-btn-sync-now');

  fkBadgeEl.textContent = `SQLite FK=${fkPragma} (${tableCount} tables)`;

  let inSandbox = false;
  let sandboxDb = null;

  const channel = typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel(SYNC_CHANNEL_NAME)
    : null;

  let isApplyingRemote = false;

  const enterSandbox = async () => {
    if (sandboxDb) {
      sandboxDb.close();
      sandboxDb = null;
    }
    inSandbox = true;
    const cloneBytes = realDb.exportBinary();
    sandboxDb = new DatabaseConnection({ seedDbUrl: null });
    try {
      await sandboxDb.init(cloneBytes);

      const sandboxCrud = new ContentCrudService(sandboxDb, eventBus);
      const sandboxGraph = new StoryGraphService(sandboxDb);
      const sandboxBalance = new BalancePatchService({ crudService: sandboxCrud, eventBus });
      sandboxCrud.seedSampleCatalog();

      fkBadgeEl.textContent = `SANDBOX (In-Memory | ${tableCount} tables)`;
      return {
        crudService: sandboxCrud,
        graphService: sandboxGraph,
        balanceService: sandboxBalance,
      };
    } catch (err) {
      if (sandboxDb) {
        sandboxDb.close();
        sandboxDb = null;
      }
      inSandbox = false;
      fkBadgeEl.textContent = `SQLite FK=${fkPragma} (${tableCount} tables)`;
      throw err;
    }
  };

  const exitSandbox = () => {
    if (sandboxDb) {
      sandboxDb.close();
      sandboxDb = null;
    }
    inSandbox = false;
    fkBadgeEl.textContent = `SQLite FK=${fkPragma} (${tableCount} tables)`;
    return {
      crudService: realCrud,
      graphService: realGraph,
      balanceService: realBalance,
    };
  };

  const resetBrowserDb = async () => {
    const loadedFromDisk = await realDb.resetToSeedDb();
    if (channel) {
      channel.postMessage({ type: 'DB_UPDATED', source: 'devtools' });
    }
    return loadedFromDisk;
  };

  const panel = new DevToolsPanel({
    container: stageEl,
    crudService: realCrud,
    logService,
    graphService: realGraph,
    narrativeManager,
    balanceService: realBalance,
    channel,
    onEnterSandbox: enterSandbox,
    onExitSandbox: exitSandbox,
    onResetBrowserDb: resetBrowserDb,
    eventBus,
  });
  panel.mount();

  const persistAndNotify = async () => {
    if (isApplyingRemote || inSandbox) return;
    try {
      const bytes = await realDb.save();
      try {
        const res = await fetch('./db/mytholohiya.sqlite', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: bytes,
        });
        if (!res.ok) {
          logService.logProgram('WARN', 'STORAGE', `Disk .sqlite save returned HTTP ${res.status}.`);
        }
      } catch (diskErr) {
        logService.logProgram('WARN', 'STORAGE', 'Could not write to disk .sqlite (running offline or static host).', diskErr.message);
      }

      if (channel) {
        channel.postMessage({ type: 'DB_UPDATED', source: 'devtools' });
        channel.postMessage({
          type: 'LOG_SYNC',
          source: 'devtools',
          snapshot: logService.getSyncSnapshot(),
        });
      }
    } catch (err) {
      logService.logProgram('ERROR', 'STORAGE', 'DevTools failed to persist SQLite.', err.message);
    }
  };

  eventBus.on('crud:created', persistAndNotify);
  eventBus.on('crud:updated', persistAndNotify);
  eventBus.on('crud:deleted', persistAndNotify);
  eventBus.on('crud:cleared', persistAndNotify);

  const reloadFromGameTab = async () => {
    if (inSandbox) return;
    isApplyingRemote = true;
    try {
      await realDb.reloadFromStorage();
      panel.refresh();
    } finally {
      isApplyingRemote = false;
    }
  };

  if (channel) {
    channel.onmessage = async (event) => {
      const msg = event.data;
      if (!msg || msg.source === 'devtools') {
        return;
      }

      if (msg.type === 'DB_UPDATED') {
        await reloadFromGameTab();
      } else if (msg.type === 'LOG_SYNC' && msg.snapshot) {
        isApplyingRemote = true;
        try {
          logService.applySyncSnapshot(msg.snapshot);
        } finally {
          isApplyingRemote = false;
        }
      } else if (msg.type === 'GAME_STATE' && msg.state) {
        gameStateBadgeEl.textContent = `Game Tab: ${msg.state}`;
      } else if (msg.type === 'GRAPHICS_SETTINGS_UPDATED' && msg.settings) {
        panel.syncGraphicsSettings(msg.settings);
      }
    };

    channel.postMessage({ type: 'REQUEST_SYNC', source: 'devtools' });
  }

  syncBtn.addEventListener('click', async () => {
    await reloadFromGameTab();
    if (channel) {
      channel.postMessage({ type: 'REQUEST_SYNC', source: 'devtools' });
    }
  });
}

bootstrapDevToolsWindow().catch((err) => {
  console.error('DevTools window bootstrap failed:', err);
  const fkBadgeEl = document.getElementById('dt-fk-badge');
  if (fkBadgeEl) fkBadgeEl.textContent = 'SQLite: ERROR';
  const stageEl = document.getElementById('stage');
  if (stageEl) {
    stageEl.innerHTML = `<div class="menu-card"><h2>Dev Tools Initialization Error</h2><p class="devtools-status devtools-status-error">${String(err?.message || err)}</p></div>`;
  }
});
