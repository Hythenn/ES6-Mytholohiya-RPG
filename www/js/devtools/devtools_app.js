/**
 * Standalone Dev Tools Window / Tab Entrypoint
 * Runs in a separate browser tab or popup window (devtools.html) and stays
 * synchronized in real time with the Game tab via BroadcastChannel + localStorage.
 */

import { EventBus } from '../core/EventBus.js';
import {
  DatabaseConnection,
  KeyValueStorageAdapter,
} from '../data/DatabaseConnection.js';
import { ContentCrudService } from './ContentCrudService.js';
import { TxtLogService } from './TxtLogService.js';
import { DevToolsPanel } from './DevToolsPanel.js';

const SYNC_CHANNEL_NAME = 'mytholohiya_v2_sync';

async function bootstrapDevToolsWindow() {
  const eventBus = new EventBus();
  const logService = new TxtLogService({ eventBus });
  logService.attachToEventBus(eventBus);

  const storageAdapter = typeof localStorage !== 'undefined'
    ? new KeyValueStorageAdapter(localStorage)
    : undefined;

  const db = new DatabaseConnection({ storageAdapter });
  await db.init();

  const fkPragma = db.getForeignKeysPragma();
  const tableCount = db.listTables().length;
  eventBus.emit('db:connected', { foreignKeys: fkPragma, tableCount, window: 'devtools' });

  const crudService = new ContentCrudService(db, eventBus);
  const stageEl = document.getElementById('stage');
  const fkBadgeEl = document.getElementById('dt-fk-badge');
  const gameStateBadgeEl = document.getElementById('dt-game-state-badge');
  const syncBtn = document.getElementById('dt-btn-sync-now');

  fkBadgeEl.textContent = `SQLite FK=${fkPragma} (${tableCount} tables)`;

  const panel = new DevToolsPanel({
    container: stageEl,
    crudService,
    logService,
    eventBus,
  });
  panel.mount();

  const channel = typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel(SYNC_CHANNEL_NAME)
    : null;

  let isApplyingRemote = false;

  const persistAndNotify = async () => {
    if (isApplyingRemote) return;
    try {
      await db.save();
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
  eventBus.on('crud:seeded', persistAndNotify);

  const reloadFromGameTab = async () => {
    isApplyingRemote = true;
    try {
      await db.reloadFromStorage();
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
      }
    };

    // Request immediate state + log sync from any open Game tab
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
});
