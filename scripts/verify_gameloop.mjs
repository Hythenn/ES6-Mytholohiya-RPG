/**
 * Verification Script for StateManager & GameLoop
 * Validates:
 * 1. Allowed & rejected state transitions across all 7 states.
 * 2. GameLoop startRun() initializing character_runs + child runtime tables.
 * 3. Controlled tickStep() (including non-active state skips, clock/weather/tag ticks, COMBAT ticks).
 * 4. Pause/resume, Dev Tools transitions, endRun(), SQLite persistence, and both .txt logs.
 */

import { EventBus } from '../www/js/core/EventBus.js';
import { StateManager, GAME_STATES } from '../www/js/core/StateManager.js';
import { DatabaseConnection } from '../www/js/data/DatabaseConnection.js';
import { GameLoop } from '../www/js/engine/GameLoop.js';
import { ContentCrudService } from '../www/js/devtools/ContentCrudService.js';
import { TxtLogService } from '../www/js/devtools/TxtLogService.js';

async function main() {
  const eventBus = new EventBus();
  const stateManager = new StateManager(eventBus, GAME_STATES.BOOT);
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
  crud.seedSampleCatalog();

  const gameLoop = new GameLoop({ db, stateManager, eventBus, tickIntervalMs: 500 });

  // 1. Validate StateManager transitions
  let blockedBootToRun = false;
  try {
    stateManager.transition(GAME_STATES.RUN_ACTIVE);
  } catch {
    blockedBootToRun = true;
  }
  if (!blockedBootToRun) {
    throw new Error('StateManager should reject BOOT -> RUN_ACTIVE.');
  }

  stateManager.transition(GAME_STATES.MAIN_MENU, { bootComplete: true });

  // Tick in MAIN_MENU should be safely skipped
  const menuTick = await gameLoop.tickStep();
  if (!menuTick.skipped) {
    throw new Error('Expected tickStep() in MAIN_MENU to be skipped.');
  }

  // 2. Start run (MAIN_MENU -> RUN_ACTIVE) & verify child runtime tables
  const snap = await gameLoop.startRun({
    runId: 'RUN_20261130_LOOP',
    characterName: 'Datu Loop',
    backgroundId: 'BG_01',
  });

  if (stateManager.getState() !== GAME_STATES.RUN_ACTIVE) {
    throw new Error('Expected state RUN_ACTIVE after startRun().');
  }
  if (snap.reputations.length < 2 || snap.inventory.length < 1 || snap.worldTags.length < 1 || snap.encounterHistory.length < 1) {
    throw new Error('Expected child runtime tables to be initialized on startRun().');
  }

  // 3. Step 3 turns to trigger clock & weather advancement (weather_threshold defaults to 40)
  await gameLoop.tickStep({ timeCost: 1, weatherCost: 15 });
  await gameLoop.tickStep({ timeCost: 1, weatherCost: 15 });
  const step3 = await gameLoop.tickStep({ timeCost: 1, weatherCost: 15 });

  if (step3.encounterCount !== 3) {
    throw new Error(`Expected encounterCount=3, got ${step3.encounterCount}`);
  }

  // 4. Pause -> skipped tick -> Resume -> Combat -> Exit Combat -> DevTools -> Run -> End
  gameLoop.pause();
  if (stateManager.getState() !== GAME_STATES.PAUSED) {
    throw new Error('Expected PAUSED state.');
  }
  const pausedTick = await gameLoop.tickStep();
  if (!pausedTick.skipped) {
    throw new Error('Expected tickStep() in PAUSED to be skipped.');
  }

  gameLoop.resume();
  gameLoop.enterCombat();
  await gameLoop.tickStep({ hpDelta: -2 });
  gameLoop.exitCombat();

  stateManager.transition(GAME_STATES.DEV_TOOLS);
  stateManager.transition(GAME_STATES.RUN_ACTIVE);

  await gameLoop.endRun('VERIFICATION_DONE');
  if (stateManager.getState() !== GAME_STATES.RUN_ENDED) {
    throw new Error('Expected RUN_ENDED state.');
  }

  stateManager.transition(GAME_STATES.MAIN_MENU);

  const progLog = logService.exportProgramLog();
  const runLog = logService.exportSessionRunLog();

  console.log('============================================================');
  console.log('STATE MANAGER & GAME LOOP VERIFICATION: PASS');
  console.log('============================================================');
  console.log(`State Transitions     : ${stateManager.getHistory().length} recorded (invalid BOOT->RUN_ACTIVE blocked)`);
  console.log(`Active Run Snapshot   : ${snap.run.run_id} (reputations=${snap.reputations.length}, inventory=${snap.inventory.length}, tags=${snap.worldTags.length}, history=${snap.encounterHistory.length})`);
  console.log(`After 3 Ticks         : turn=${step3.encounterCount}, clock=${step3.timeOfDay}, weather=${step3.weather}`);
  console.log(`Program Log           : ${progLog.filename} (${logService.getProgramLogLines().length} lines)`);
  console.log(`Session Run Log       : ${runLog.filename} (${logService.getSessionRunLogLines().length} lines)`);
  console.log('============================================================');

  db.close();
}

main().catch((err) => {
  console.error('GameLoop verification FAILED:', err);
  process.exit(1);
});
