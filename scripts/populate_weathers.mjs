/**
 * Populate world_weathers in db/mytholohiya.sqlite with all 14 weather patterns
 * and verify the rare 0.0002 high-altitude-only SNOWY rule in GameLoop.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventBus } from '../www/js/core/EventBus.js';
import { StateManager, GAME_STATES } from '../www/js/core/StateManager.js';
import { DatabaseConnection } from '../www/js/data/DatabaseConnection.js';
import { ContentCrudService } from '../www/js/devtools/ContentCrudService.js';
import { GameLoop } from '../www/js/engine/GameLoop.js';
import { WORLD_WEATHERS_DATA, RARE_SNOWY_CHANCE } from '../www/js/data/world_configs.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DB_PATH = path.resolve(__dirname, '..', 'db', 'mytholohiya.sqlite');

async function main() {
  const existingBytes = fs.existsSync(DB_PATH) ? new Uint8Array(fs.readFileSync(DB_PATH)) : null;
  const db = new DatabaseConnection();
  await db.init(existingBytes);

  const crud = new ContentCrudService(db);
  let inserted = 0;
  let updated = 0;

  db.transaction(() => {
    for (const w of WORLD_WEATHERS_DATA) {
      const existing = crud.readOne('world_weathers', { weather_key: w.weather_key });
      if (existing) {
        crud.update('world_weathers', { weather_key: w.weather_key }, w);
        updated += 1;
      } else {
        crud.create('world_weathers', w);
        inserted += 1;
      }
    }
  });

  const binary = db.exportBinary();
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, Buffer.from(binary));

  const rows = db.query('SELECT weather_key, display_name, base_weight, sanity_modifier FROM world_weathers ORDER BY base_weight DESC, weather_key ASC;');
  const fkCheck = db.checkForeignKeys();

  // Verify rare 0.0002 SNOWY rule in an isolated in-memory test DB
  const testDb = new DatabaseConnection();
  await testDb.init();
  const testCrud = new ContentCrudService(testDb);
  for (const w of WORLD_WEATHERS_DATA) testCrud.create('world_weathers', w);
  testCrud.create('world_environments', {
    environment_key: 'ENV_01',
    display_name: 'Lowland Valley',
    ambient_tags: '["LOWLAND"]',
  });
  testCrud.create('world_environments', {
    environment_key: 'ENV_02',
    display_name: 'Cordillera Summit Ridge',
    ambient_tags: '["HIGH_ALTITUDE","MOUNTAIN"]',
  });

  const bus = new EventBus();
  const sm = new StateManager(bus, GAME_STATES.MAIN_MENU);
  const loop = new GameLoop({ db: testDb, stateManager: sm, eventBus: bus });
  const allW = testDb.query('SELECT * FROM world_weathers ORDER BY weather_key ASC;');

  const lowlandPick = loop._pickNextWeather(allW, 'SUNSHINE', 'ENV_01', () => 0.00001);
  const highlandSnowPick = loop._pickNextWeather(allW, 'SUNSHINE', 'ENV_02', () => 0.00001);
  const highlandNormalPick = loop._pickNextWeather(allW, 'SUNSHINE', 'ENV_02', () => 0.5);

  if (lowlandPick === 'SNOWY') {
    throw new Error('SNOWY should NEVER trigger in lowland ENV_01.');
  }
  if (highlandSnowPick !== 'SNOWY') {
    throw new Error(`Expected SNOWY on high-altitude roll < ${RARE_SNOWY_CHANCE}, got ${highlandSnowPick}`);
  }
  if (highlandNormalPick === 'SNOWY') {
    throw new Error('SNOWY should not trigger on normal roll (0.5).');
  }

  testDb.close();
  db.close();

  console.log('============================================================');
  console.log('WORLD WEATHERS POPULATION & SNOWY RULE VERIFICATION: PASS');
  console.log('============================================================');
  console.log(`Database File       : ${DB_PATH}`);
  console.log(`Inserted / Updated  : ${inserted} / ${updated} (Total: ${rows.length})`);
  console.log(`FK Violations       : ${fkCheck.length}`);
  console.log(`Lowland Roll 0.00001: ${lowlandPick} (SNOWY blocked)`);
  console.log(`Highland Roll 0.00001: ${highlandSnowPick} (0.0002 rare chance triggered)`);
  console.log(`Highland Roll 0.5   : ${highlandNormalPick} (normal weighted weather)`);
  console.log('============================================================');
}

main().catch((err) => {
  console.error('World weathers population FAILED:', err);
  process.exit(1);
});
