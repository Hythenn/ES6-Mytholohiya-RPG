/**
 * Verification Script for DevTools Layer
 * Tests ContentCrudService, EventBus integration, and TxtLogService
 * (both Program .txt log and Session Run .txt log written to www/logs/).
 */

import fs from 'node:fs';
import { EventBus } from '../www/js/core/EventBus.js';
import { DatabaseConnection } from '../www/js/data/DatabaseConnection.js';
import { ContentCrudService } from '../www/js/devtools/ContentCrudService.js';
import { TxtLogService } from '../www/js/devtools/TxtLogService.js';

async function main() {
  const eventBus = new EventBus();
  const logService = new TxtLogService({ eventBus });
  await logService.initFileWriter();
  logService.attachToEventBus(eventBus);

  const db = new DatabaseConnection();
  await db.init();

  eventBus.emit('db:connected', {
    foreignKeys: db.getForeignKeysPragma(),
    tableCount: db.listTables().length,
  });

  const crud = new ContentCrudService(db, eventBus);

  // 1. Seed sample static catalog
  const seeded = crud.seedSampleCatalog();
  const totalSeeded = Object.values(seeded).reduce((a, b) => a + b, 0);

  // 2. Create, Read, Update, Delete a test faction record
  const created = crud.create('factions', {
    group_id: 'faction-03',
    display_name: 'River Boatmen',
    group_category: 'GUILD',
    region_origin: 'Mindanao',
    default_standing: 5,
    schema_status: 'PUBLISHED',
  });
  if (created.group_id !== 'FACTION_03') {
    throw new Error(`Expected normalized ID FACTION_03, got ${created.group_id}`);
  }

  const updated = crud.update('factions', 'FACTION_03', { default_standing: 15 });
  if (updated.default_standing !== 15) {
    throw new Error('Update failed for FACTION_03.');
  }

  // 3. Verify validation blocks broken FK and embedded display names
  let blockedInvalid = false;
  try {
    crud.create('faction_rivalries', {
      rivalry_id: 'RIV_99',
      faction_a_id: 'FACTION_01',
      faction_b_id: 'FACTION_99',
      proximity_gap_pct: 10,
      is_active: 1,
    });
  } catch {
    blockedInvalid = true;
  }
  if (!blockedInvalid) {
    throw new Error('Expected FK validation error for FACTION_99.');
  }

  // 4. Create a sample runtime character_runs row & log a Session Run .txt log
  const runId = 'RUN_20261130_TEST';
  crud.create('character_runs', {
    run_id: runId,
    character_name: 'Datu Test',
    background_id: 'BG_01',
    difficulty: 'NORMAL',
    current_time_of_day: 'DAWN',
    current_weather: 'CLEAR_SKY',
    current_environment_key: 'ENV_01',
    active_encounter_id: 'ENC_001',
    active_state_id: 'ENC_001_S01_ENTRY',
    hp_current: 20,
    hp_max: 20,
    stat_str: 10,
    stat_dex: 10,
    stat_con: 11,
    stat_int: 12,
    stat_wis: 14,
    stat_cha: 11,
  });

  eventBus.emit('run:started', { runId, background: 'BG_01', hp: 20 });
  eventBus.emit('run:step', { message: 'Entered ENC_001_S01_ENTRY', stateId: 'ENC_001_S01_ENTRY' });
  eventBus.emit('run:check', { message: 'WIS check passed (14 vs DC 12)', passed: true });
  eventBus.emit('run:effect', { message: 'Avoided Tikbalang illusion (+0 Spirit Threat)' });
  eventBus.emit('run:clock_weather', { message: 'Advanced clock to NIGHT, weather FOG_MIST' });
  eventBus.emit('run:tag_change', { message: 'Added TAG_FOREST_WARD (TTL: 3)' });
  eventBus.emit('run:ended', { reason: 'TEST_COMPLETE' });

  // Clean up test records
  crud.clearAllRuntimeTables();
  crud.delete('factions', 'FACTION_03');

  const progExport = logService.exportProgramLog();
  const runExport = logService.exportSessionRunLog();

  if (!progExport.diskPath || !fs.existsSync(progExport.diskPath)) {
    throw new Error('Program .txt log file was not written to disk.');
  }
  if (!runExport.diskPath || !fs.existsSync(runExport.diskPath)) {
    throw new Error('Session Run .txt log file was not written to disk.');
  }

  console.log('============================================================');
  console.log('DEVTOOLS CRUD & .TXT LOG VERIFICATION: PASS');
  console.log('============================================================');
  console.log(`Seeded Catalog Rows : ${totalSeeded}`);
  console.log(`Program Log File    : ${progExport.diskPath}`);
  console.log(`Session Run Log File: ${runExport.diskPath}`);
  console.log('\n--- Program Log Preview ---');
  console.log(progExport.content.trim());
  console.log('\n--- Session Run Log Preview ---');
  console.log(runExport.content.trim());
  console.log('============================================================');

  db.close();
}

main().catch((err) => {
  console.error('DevTools verification FAILED:', err);
  process.exit(1);
});
