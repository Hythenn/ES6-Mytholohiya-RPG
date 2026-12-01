/**
 * Verification Script for TunableAttributesRegistry & BalancePatchService
 * Tests live nerf/buff editing, diff tracking, JSON patch export, revert all,
 * and re-applying the exported JSON patch cleanly.
 */

import { DatabaseConnection } from '../www/js/data/DatabaseConnection.js';
import { ContentCrudService } from '../www/js/devtools/ContentCrudService.js';
import { listAllTunableAttributes } from '../www/js/data/TunableAttributesRegistry.js';
import { BalancePatchService } from '../www/js/devtools/BalancePatchService.js';

async function main() {
  const db = new DatabaseConnection();
  await db.init();
  const crud = new ContentCrudService(db);
  crud.seedSampleCatalog();

  const balance = new BalancePatchService({ crudService: crud });
  const allAttrs = listAllTunableAttributes();

  // 1. Nerf CRT_001 base_threat_rating (3 -> 2) and adjust ITM_001 base_value (25 -> 18)
  const d1 = balance.applyFieldChange('creatures', { creature_id: 'CRT_001' }, 'base_threat_rating', 2, 'Nerf early threat');
  const d2 = balance.applyFieldChange('items', { item_id: 'ITM_001' }, 'base_value', 18, 'Lower starter ward cost');

  if (!d1 || d1.oldValue !== 3 || d1.newValue !== 2) {
    throw new Error(`Expected CRT_001 diff 3 -> 2, got ${JSON.stringify(d1)}`);
  }
  if (!d2 || d2.oldValue !== 25 || d2.newValue !== 18) {
    throw new Error(`Expected ITM_001 diff 25 -> 18, got ${JSON.stringify(d2)}`);
  }

  // 2. Export portable JSON patch
  const patchJson = balance.exportPatchJson({ version: '0.1.1', title: 'Early Balance Pass' });
  if (patchJson.changeCount !== 2) {
    throw new Error(`Expected 2 changes in exported patch, got ${patchJson.changeCount}`);
  }

  // 3. Revert all and confirm DB values are restored
  const revertedCount = balance.revertAllChanges();
  const crtAfterRevert = crud.readOne('creatures', { creature_id: 'CRT_001' });
  const itmAfterRevert = crud.readOne('items', { item_id: 'ITM_001' });
  if (revertedCount !== 2 || crtAfterRevert.base_threat_rating !== 3 || itmAfterRevert.base_value !== 25) {
    throw new Error('Revert failed to restore original values.');
  }

  // 4. Re-apply exported JSON patch and verify values updated again
  const importRes = balance.applyPatchJson(JSON.stringify(patchJson));
  const crtAfterImport = crud.readOne('creatures', { creature_id: 'CRT_001' });
  const itmAfterImport = crud.readOne('items', { item_id: 'ITM_001' });
  if (
    importRes.appliedCount !== 2 ||
    importRes.errors.length !== 0 ||
    crtAfterImport.base_threat_rating !== 2 ||
    itmAfterImport.base_value !== 18
  ) {
    throw new Error(`Patch re-apply failed: ${JSON.stringify(importRes)}`);
  }

  console.log('============================================================');
  console.log('BALANCE REGISTRY & PATCH SERVICE VERIFICATION: PASS');
  console.log('============================================================');
  console.log(`Compiled Tunable Attributes : ${allAttrs.length} attributes across 12 tables`);
  console.log(`Live Nerf & Diff Tracking   : CRT_001 threat 3 -> 2, ITM_001 value 25 -> 18`);
  console.log(`Revert All                  : PASS (${revertedCount} reverted -> restored 3 and 25)`);
  console.log(`JSON Patch Export & Import  : PASS (${importRes.appliedCount} re-applied -> 2 and 18)`);
  console.log('============================================================');

  db.close();
}

main().catch((err) => {
  console.error('Balance patch verification FAILED:', err);
  process.exit(1);
});
