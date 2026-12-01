/**
 * Verification Script for NarrativeTextManager & GameLoop Narrative Context
 */

import { NarrativeTextManager } from '../www/js/data/NarrativeTextManager.js';
import { EventBus } from '../www/js/core/EventBus.js';
import { StateManager, GAME_STATES } from '../www/js/core/StateManager.js';
import { DatabaseConnection } from '../www/js/data/DatabaseConnection.js';
import { ContentCrudService } from '../www/js/devtools/ContentCrudService.js';
import { GameLoop } from '../www/js/engine/GameLoop.js';

async function main() {
  const manager = new NarrativeTextManager();

  manager.registerSharedText(`
[ATMOS_AFTER_STORM]
@when previous_weather=THUNDERSTORM
Puddles still mirror the dark canopy from the earlier storm.
---
@weight 1
The trail feels eerily still.
`);

  manager.registerEncounterText(
    'ENC_001',
    `
[TXT_ENC_001_S01]
@when weather=FOG_MIST
@when tag:TAG_HERBALIST
@priority 10
{{character_name}} steps into the {thick|clinging} mist. {{?50%:{{@ATMOS_AFTER_STORM}}}} {{?40%:Current weather: {{weather}}, earlier: {{previous_weather}}.}}
---
@priority 0
Fallback text for {{character_name}}.
`
  );

  const hitRes = await manager.getEncounterText(
    'ENC_001',
    'TXT_ENC_001_S01',
    {
      character_name: 'TestTraveler',
      weather: 'FOG_MIST',
      previous_weather: 'THUNDERSTORM',
      world_tags: ['TAG_HERBALIST'],
    },
    { rng: () => 0.1 }
  );

  if (
    !hitRes.text.includes('TestTraveler steps into the thick mist.') ||
    !hitRes.text.includes('Puddles still mirror the dark canopy') ||
    !hitRes.text.includes('Current weather: FOG_MIST, earlier: THUNDERSTORM.')
  ) {
    throw new Error(`Hit render mismatch: ${hitRes.text}`);
  }

  const skipRes = await manager.getEncounterText(
    'ENC_001',
    'TXT_ENC_001_S01',
    {
      character_name: 'TestTraveler',
      weather: 'FOG_MIST',
      previous_weather: 'THUNDERSTORM',
      world_tags: ['TAG_HERBALIST'],
    },
    { rng: () => 0.9 }
  );

  if (skipRes.text !== 'TestTraveler steps into the clinging mist.') {
    throw new Error(`Skip render mismatch: "${skipRes.text}"`);
  }

  const bus = new EventBus();
  const sm = new StateManager(bus, GAME_STATES.BOOT);
  sm.transition(GAME_STATES.MAIN_MENU);
  const db = new DatabaseConnection();
  await db.init();
  const crud = new ContentCrudService(db);
  crud.seedSampleCatalog();

  const loop = new GameLoop({ db, stateManager: sm, eventBus: bus });
  await loop.startRun({ runId: 'RUN_20261130_NAR1', characterName: 'TestTraveler', backgroundId: 'BG_01', weatherThreshold: 3 });
  await loop.tickStep({ timeCost: 1, weatherCost: 1 });
  await loop.tickStep({ timeCost: 1, weatherCost: 1 });
  await loop.tickStep({ timeCost: 1, weatherCost: 1 });

  const ctx = loop.getNarrativeContext();
  if (ctx.weather !== 'FOG_MIST' || ctx.previous_weather !== 'CLEAR_SKY') {
    throw new Error(`Expected weather=FOG_MIST, previous_weather=CLEAR_SKY, got ${JSON.stringify(ctx)}`);
  }
  db.close();

  console.log('============================================================');
  console.log('DYNAMIC NARRATIVE .TXT MANAGER VERIFICATION: PASS');
  console.log('============================================================');
  console.log(`Roll 10% (HIT)  : ${hitRes.text}`);
  console.log(`Roll 90% (SKIP) : ${skipRes.text}`);
  console.log(`GameLoop Context: weather=${ctx.weather}, previous_weather=${ctx.previous_weather}`);
  console.log('============================================================');
}

main().catch((err) => {
  console.error('Narrative verification FAILED:', err);
  process.exit(1);
});
