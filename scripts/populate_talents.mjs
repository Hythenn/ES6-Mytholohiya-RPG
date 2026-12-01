/**
 * Populate the talents table in db/mytholohiya.sqlite with all 42 TALENTS_DATA rows.
 * Uses sql.js + ContentCrudService validation so schema/ID rules are strictly enforced.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseConnection } from '../www/js/data/DatabaseConnection.js';
import { ContentCrudService } from '../www/js/devtools/ContentCrudService.js';
import { TALENTS_DATA } from '../www/js/data/talents.js';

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
    for (const talent of TALENTS_DATA) {
      const existing = crud.readOne('talents', { talent_id: talent.talent_id });
      if (existing) {
        crud.update('talents', { talent_id: talent.talent_id }, talent);
        updated += 1;
      } else {
        crud.create('talents', talent);
        inserted += 1;
      }
    }
  });

  const binary = db.exportBinary();
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, Buffer.from(binary));

  const total = db.queryOne('SELECT COUNT(*) AS cnt FROM talents;').cnt;
  const fkCheck = db.checkForeignKeys();
  db.close();

  console.log('============================================================');
  console.log('TALENTS TABLE POPULATION: PASS');
  console.log('============================================================');
  console.log(`Database File : ${DB_PATH}`);
  console.log(`Inserted      : ${inserted}`);
  console.log(`Updated       : ${updated}`);
  console.log(`Total Talents : ${total}`);
  console.log(`FK Violations : ${fkCheck.length}`);
  console.log('============================================================');
}

main().catch((err) => {
  console.error('Talents population FAILED:', err);
  process.exit(1);
});
