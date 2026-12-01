/**
 * Populate world_time_cycles in db/mytholohiya.sqlite with all 12 day/night segments.
 * Uses a two-pass transaction (insert keys first, then link next_time_of_day_key)
 * so self-referencing foreign keys pass cleanly.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseConnection } from '../www/js/data/DatabaseConnection.js';
import { ContentCrudService } from '../www/js/devtools/ContentCrudService.js';
import { WORLD_TIME_CYCLES_DATA } from '../www/js/data/world_configs.js';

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
    // Pass 1: create or update base rows without next_time_of_day_key
    for (const seg of WORLD_TIME_CYCLES_DATA) {
      const existing = crud.readOne('world_time_cycles', { time_of_day_key: seg.time_of_day_key });
      if (existing) {
        crud.update('world_time_cycles', { time_of_day_key: seg.time_of_day_key }, {
          display_name: seg.display_name,
          sort_order: seg.sort_order,
          time_tags: seg.time_tags,
        });
        updated += 1;
      } else {
        crud.create('world_time_cycles', {
          ...seg,
          next_time_of_day_key: null,
        });
        inserted += 1;
      }
    }

    // Pass 2: link next_time_of_day_key in a closed 12-segment ring
    for (const seg of WORLD_TIME_CYCLES_DATA) {
      crud.update('world_time_cycles', { time_of_day_key: seg.time_of_day_key }, {
        next_time_of_day_key: seg.next_time_of_day_key,
      });
    }
  });

  const binary = db.exportBinary();
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, Buffer.from(binary));

  const rows = db.query('SELECT time_of_day_key, display_name, sort_order, next_time_of_day_key FROM world_time_cycles ORDER BY sort_order ASC;');
  const fkCheck = db.checkForeignKeys();
  db.close();

  console.log('============================================================');
  console.log('WORLD TIME CYCLES POPULATION: PASS');
  console.log('============================================================');
  console.log(`Database File : ${DB_PATH}`);
  console.log(`Inserted      : ${inserted} | Updated: ${updated} | Total: ${rows.length}`);
  console.log(`FK Violations : ${fkCheck.length}`);
  console.log('Cycle Chain   :');
  for (const r of rows) {
    console.log(`  ${String(r.sort_order).padStart(2, '0')}. ${r.time_of_day_key} (${r.display_name}) -> ${r.next_time_of_day_key}`);
  }
  console.log('============================================================');
}

main().catch((err) => {
  console.error('World time cycles population FAILED:', err);
  process.exit(1);
});
