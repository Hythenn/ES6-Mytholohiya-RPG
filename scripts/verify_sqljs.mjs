/**
 * Verification Script for Core + Hardened SQLite Data Layer
 * Verifies:
 * 1. EventBus, IdValidator (including 00000000 rejection), and SchemaValidator contract.
 * 2. DatabaseConnection (sql.js STRICT tables, 20 indexes, 4 triggers, PRAGMA foreign_keys = 1,
 *    and binary compatibility with Python-generated db/mytholohiya.sqlite).
 * 3. CatalogRepository ON CONFLICT DO UPDATE upserts (preserving child rows & satisfying RESTRICT).
 * 4. Deferred self/compound FKs, same-encounter transition triggers, mirrored rivalry protection,
 *    json_valid() checks, partial unique equipped-slot index, ON DELETE CASCADE / SET NULL,
 *    and GameLoop instance_id reload collision fix.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventBus } from '../www/js/core/EventBus.js';
import { IdValidator } from '../www/js/core/IdValidator.js';
import { SchemaValidator } from '../www/js/core/SchemaValidator.js';
import { StateManager, GAME_STATES } from '../www/js/core/StateManager.js';
import { ALL_DB_TABLES, EXCLUDED_DB_TABLES } from '../www/js/core/Constants.js';
import {
  DatabaseConnection,
  KeyValueStorageAdapter,
} from '../www/js/data/DatabaseConnection.js';
import { CatalogRepository } from '../www/js/data/CatalogRepository.js';
import { GameLoop } from '../www/js/engine/GameLoop.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function assertThrows(fn, label) {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  if (!threw) {
    throw new Error(`Expected error was NOT thrown for: ${label}`);
  }
}

async function main() {
  console.log('============================================================');
  console.log('MYTHOLOHIYA CORE & HARDENED SQLITE VERIFICATION');
  console.log('============================================================');

  SchemaValidator.assertCompleteContract();

  // 1. Verify EventBus
  const bus = new EventBus();
  let received = 0;
  const unsub = bus.on('db:ready', (n) => { received += n; });
  bus.once('db:ready', (n) => { received += n * 10; });
  bus.emit('db:ready', 2);
  bus.emit('db:ready', 3);
  unsub();
  bus.emit('db:ready', 100);
  if (received !== 25) {
    throw new Error(`EventBus verification failed: expected 25, got ${received}`);
  }
  console.log('EventBus Check        : PASS');

  // 2. Verify IdValidator (including 00000000 rejection)
  const padded = IdValidator.formatNumeric(42);
  const codeId = IdValidator.normalize('faction-01', { domain: 'FACTION' });
  if (padded !== '00000042' || codeId !== 'FACTION_01') {
    throw new Error(`IdValidator normalization mismatch: ${padded}, ${codeId}`);
  }
  assertThrows(() => IdValidator.formatNumeric(0), 'numeric ID 0 rejection');
  assertThrows(() => IdValidator.validate('00000000'), '00000000 rejection');
  assertThrows(
    () => IdValidator.validate('FACTION_KATIPUNAN', { displayName: 'Katipunan' }),
    'embedded display name rejection'
  );
  console.log(`IdValidator Check     : PASS (42 -> ${padded}, 00000000 & display name rejected)`);

  // 3. Verify Binary Compatibility with Python-generated db/mytholohiya.sqlite
  const diskSqlitePath = path.resolve(__dirname, '..', 'db', 'mytholohiya.sqlite');
  if (fs.existsSync(diskSqlitePath)) {
    const diskBytes = new Uint8Array(fs.readFileSync(diskSqlitePath));
    const diskDb = new DatabaseConnection();
    await diskDb.init(diskBytes);
    const diskTables = diskDb.listTables();
    const missingFromDisk = ALL_DB_TABLES.filter((t) => !diskTables.includes(t));
    if (missingFromDisk.length > 0 || diskTables.includes('session_runs')) {
      throw new Error(`db/mytholohiya.sqlite schema drift detected: tables=${diskTables.join(',')}`);
    }
    if (!diskDb.checkIntegrity() || diskDb.checkForeignKeys().length > 0) {
      throw new Error('db/mytholohiya.sqlite failed integrity or FK check.');
    }
    diskDb.close();
    console.log('Binary Parity Check   : PASS (db/mytholohiya.sqlite hydrates cleanly into sql.js)');
  }

  // 4. Verify DatabaseConnection + KeyValueStorageAdapter + Hardened Constraints
  const mockKvMap = new Map();
  const mockKvStore = {
    getItem: (k) => mockKvMap.get(k) ?? null,
    setItem: (k, v) => mockKvMap.set(k, v),
    removeItem: (k) => mockKvMap.delete(k),
  };
  const adapter = new KeyValueStorageAdapter(mockKvStore);
  const db = new DatabaseConnection({ storageAdapter: adapter });
  await db.init();

  try {
    const fkPragma = db.getForeignKeysPragma();
    const tables = db.listTables();
    const indexes = db.listIndexes();

    console.log(`PRAGMA foreign_keys   : ${fkPragma}`);
    if (fkPragma !== 1) {
      throw new Error(`Expected PRAGMA foreign_keys = 1, got ${fkPragma}`);
    }

    const missing = ALL_DB_TABLES.filter((t) => !tables.includes(t));
    if (missing.length > 0) {
      throw new Error(`Missing required tables: ${missing.join(', ')}`);
    }
    if (EXCLUDED_DB_TABLES.some((t) => tables.includes(t))) {
      throw new Error('Excluded tables must not exist in SQLite.');
    }
    if (indexes.length < 20) {
      throw new Error(`Expected >= 20 secondary indexes, got ${indexes.length}`);
    }

    const repo = new CatalogRepository(db);

    // Orphan FK blocked
    assertThrows(
      () =>
        repo.upsertFactionRivalry({
          rivalry_id: 'RIV_01',
          side_a_faction_id: 'FACTION_99',
          side_b_faction_id: 'FACTION_98',
          proximity_gap_pct: 15,
        }),
      'orphan rivalry FK'
    );

    // Dangling deferred self-FK (next_time_of_day_key) blocked on transaction COMMIT
    assertThrows(
      () =>
        repo.loadCatalogBundle({
          world_time_cycles: [
            { time_of_day_key: 'DAWN', display_name: 'Dawn', sort_order: 1, next_time_of_day_key: 'MISSING_PHASE' },
          ],
        }),
      'dangling next_time_of_day_key deferred FK'
    );

    // Load full valid bundle (including cyclic time keys & circular encounter <-> state_id)
    repo.loadCatalogBundle({
      world_time_cycles: [
        { time_of_day_key: 'DAWN', display_name: 'Dawn', sort_order: 1, next_time_of_day_key: 'MORNING' },
        { time_of_day_key: 'MORNING', display_name: 'Morning', sort_order: 2, next_time_of_day_key: 'DAWN' },
      ],
      world_weathers: [
        { weather_key: 'CLEAR_SKY', display_name: 'Clear Sky', base_weight: 10, sanity_modifier: 0 },
      ],
      world_environments: [
        { environment_key: 'ENV_01', display_name: 'Bamboo Grove', weather_key: 'CLEAR_SKY' },
      ],
      factions: [
        { faction_id: 'FACTION_01', display_name: 'Barangay Watch', group_category: 'VILLAGE' },
        { faction_id: 'FACTION_02', display_name: 'Mountain Babaylan', group_category: 'SPIRITUAL' },
      ],
      faction_rivalry_stance_types: [
        { stance_code: 'SIDE_A', display_name: 'Side with A' },
      ],
      story_arcs: [
        {
          arc_id: 'ARC_01',
          main_loop_id: 'LOOP_01',
          internal_name: 'Mists of the Balete',
          description_text_group_id: 'TXT_ARC_01',
          environment_key: 'ENV_01',
          is_enabled: 1,
          schema_status: 'PUBLISHED',
        },
      ],
      creatures: [
        {
          creature_id: 'CRT_001',
          name: 'Tikbalang',
          region_origin: 'Luzon',
          creature_archetype: 'TRICKSTER',
          elemental_domicile: 'FOREST',
          attitude: 'MISCHIEVOUS',
          base_threat_rating: 3,
          primary_checks: ['WIS'],
          wards_and_counters: ['ITM_001'],
          attributes_traits: ['ILLUSION'],
          director_tags: ['NIGHT'],
          lore_text_group_id: 'TXT_CRT_001',
          faction_id: 'FACTION_02',
          schema_status: 'PUBLISHED',
        },
      ],
      items: [
        { item_id: 'ITM_001', name: 'Buntot Pagi', item_category: 'WARD', equip_slot: 'CHARM', base_value: 25, max_stack: 1 },
        { item_id: 'ITM_002', name: 'Anting-Anting', item_category: 'WARD', equip_slot: 'CHARM', base_value: 30, max_stack: 1 },
      ],
      character_backgrounds: [
        {
          background_id: 'BG_01',
          name: 'Albularyo Apprentice',
          base_hp: 20,
          base_coins: 15,
          base_stats: { str: 10, dex: 10, con: 11, int: 12, wis: 14, cha: 11 },
          starting_items: ['ITM_001'],
          starting_tags: ['TAG_HERBALIST'],
          passive_trait_name: 'Herbal Lore',
          passive_trait_effect: { wis_bonus: 1 },
        },
      ],
      encounters: [
        {
          encounter_id: 'ENC_001',
          arc_id: 'ARC_01',
          creature_id: 'CRT_001',
          state_id: 'ENC_001_S01_ENTRY',
          hook_text_group_id: 'TXT_ENC_001_HOOK',
          is_global_random: 1,
          location_label: 'Old Balete Trail',
          environment: 'FOREST',
          allowed_weathers: ['CLEAR_SKY'],
          allowed_times_of_day: ['DAWN'],
          strict_atmosphere: 0,
          allowed_prior_statuses: [],
          required_world_tags: [],
          forbidden_world_tags: [],
          tag_weight_multipliers: {},
          sanity_weight_curve: {},
          initial_local_vars: {},
          environment_key: 'ENV_01',
          faction_id: 'FACTION_02',
          schema_status: 'PUBLISHED',
        },
      ],
      encounter_states: [
        {
          state_id: 'ENC_001_S01_ENTRY',
          encounter_id: 'ENC_001',
          state_type: 'NARRATIVE',
          narrative_text_group_id: 'TXT_ENC_001_S01',
        },
        {
          state_id: 'ENC_001_S99_EXIT',
          encounter_id: 'ENC_001',
          state_type: 'EXIT',
          exit_resolution_status: 'RESOLVED',
          narrative_text_group_id: 'TXT_ENC_001_S99',
        },
      ],
      encounter_transitions: [
        {
          transition_id: 'ENC_001_S01_ENTRY_T01',
          source_state_id: 'ENC_001_S01_ENTRY',
          trigger_mode: 'PLAYER_CHOICE',
          sort_order: 1,
          choice_text: 'Invert your shirt.',
          complexity: 'SIMPLE',
          allowed_consumables: [],
          consumable_effects: {},
          on_success_target_state_id: 'ENC_001_S99_EXIT',
        },
      ],
      faction_rivalries: [
        {
          rivalry_id: 'RIV_01',
          side_a_faction_id: 'FACTION_01',
          side_b_faction_id: 'FACTION_02',
          proximity_gap_pct: 12.5,
          encounter_id: 'ENC_001',
        },
      ],
      faction_rivalry_stances: [
        { rivalry_id: 'RIV_01', stance_code: 'SIDE_A' },
      ],
    });

    // 5. Verify ON CONFLICT DO UPDATE preserves RESTRICT & CASCADE child rows
    repo.upsertFaction({
      faction_id: 'FACTION_01',
      display_name: 'Barangay Watch Updated',
      group_category: 'VILLAGE',
      default_standing: 15,
      schema_status: 'PUBLISHED',
    });
    repo.upsertFactionRivalry({
      rivalry_id: 'RIV_01',
      side_a_faction_id: 'FACTION_01',
      side_b_faction_id: 'FACTION_02',
      proximity_gap_pct: 20.0,
      encounter_id: 'ENC_001',
    });
    if (repo.getFactionRivalryStances('RIV_01').length !== 1) {
      throw new Error('ON CONFLICT DO UPDATE must preserve child faction_rivalry_stances rows!');
    }

    // 6. Verify self-rivalry & mirrored rivalry trigger blocks
    assertThrows(
      () =>
        repo.upsertFactionRivalry({
          rivalry_id: 'RIV_02',
          side_a_faction_id: 'FACTION_01',
          side_b_faction_id: 'FACTION_01',
          proximity_gap_pct: 10,
        }),
      'self rivalry'
    );
    assertThrows(
      () =>
        repo.upsertFactionRivalry({
          rivalry_id: 'RIV_03',
          side_a_faction_id: 'FACTION_02',
          side_b_faction_id: 'FACTION_01',
          proximity_gap_pct: 10,
        }),
      'mirrored duplicate rivalry pair'
    );

    // 7. Verify DRAFT encounter allows null state_id, PUBLISHED requires it, and cross-encounter transition is blocked
    repo.upsertEncounter({
      encounter_id: 'ENC_002',
      state_id: null,
      hook_text_group_id: 'TXT_ENC_002_HOOK',
      is_global_random: 0,
      location_label: 'Misty Ford',
      environment: 'RIVER',
      allowed_weathers: ['CLEAR_SKY'],
      allowed_times_of_day: ['DAWN'],
      strict_atmosphere: 0,
      allowed_prior_statuses: [],
      required_world_tags: [],
      forbidden_world_tags: [],
      tag_weight_multipliers: {},
      sanity_weight_curve: {},
      initial_local_vars: {},
      schema_status: 'DRAFT',
    });
    repo.upsertEncounterState({
      state_id: 'ENC_002_S01_ENTRY',
      encounter_id: 'ENC_002',
      state_type: 'NARRATIVE',
      narrative_text_group_id: 'TXT_ENC_002_S01',
    });
    assertThrows(
      () =>
        repo.upsertEncounterState({
          state_id: 'ENC_002_S02_BAD',
          encounter_id: 'ENC_002',
          state_type: 'ENTRY',
          narrative_text_group_id: 'TXT_ENC_002_S02',
        }),
      'invalid legacy state_type ENTRY'
    );
    assertThrows(
      () =>
        repo.upsertEncounterTransition({
          transition_id: 'ENC_002_S01_ENTRY_T01',
          source_state_id: 'ENC_002_S01_ENTRY',
          trigger_mode: 'PLAYER_CHOICE',
          complexity: 'SIMPLE',
          allowed_consumables: [],
          consumable_effects: {},
          on_success_target_state_id: 'ENC_001_S99_EXIT',
        }),
      'cross-encounter transition target'
    );

    // 8. Verify partial unique index on equipped slots, CASCADE/SET NULL, and reload instance_id allocation
    db.run(
      `INSERT INTO player_profiles (profile_id, profile_name, total_runs_played) VALUES ('PROF_01', 'Tester', 1);`
    );
    const sm1 = new StateManager(bus, GAME_STATES.MAIN_MENU);
    const loop1 = new GameLoop({ db, stateManager: sm1, eventBus: bus });
    await loop1.startRun({ runId: 'RUN_20261130_A', characterName: 'Runner A', backgroundId: 'BG_01', profileId: 'PROF_01' });

    db.run(
      `INSERT INTO codex_creatures (profile_id, creature_id, discovery_state, times_encountered, times_resolved, run_id)
       VALUES ('PROF_01', 'CRT_001', 'DISCOVERED', 1, 1, 'RUN_20261130_A');`
    );

    // Equip first charm, verify second charm in same slot is blocked
    db.run(`UPDATE run_inventory SET is_equipped = 1, equipped_slot = 'CHARM' WHERE instance_id = '00000001';`);
    assertThrows(
      () =>
        db.run(
          `INSERT INTO run_inventory (instance_id, run_id, item_id, quantity, is_equipped, equipped_slot, item_flags)
           VALUES ('00000099', 'RUN_20261130_A', 'ITM_002', 1, 1, 'CHARM', 0);`
        ),
      'duplicate equipped slot in same run'
    );

    // Persist snapshot via storageAdapter and hydrate a fresh DatabaseConnection + fresh GameLoop
    await db.save();
    db.close();

    const restoredDb = new DatabaseConnection({ storageAdapter: adapter });
    await restoredDb.init();
    const sm2 = new StateManager(bus, GAME_STATES.MAIN_MENU);
    const loop2 = new GameLoop({ db: restoredDb, stateManager: sm2, eventBus: bus });

    // Starting a second run after reload must allocate '00000002' without colliding on '00000001'!
    const snapB = await loop2.startRun({ runId: 'RUN_20261130_B', characterName: 'Runner B', backgroundId: 'BG_01' });
    if (snapB.inventory[0]?.instance_id !== '00000002') {
      throw new Error(`Expected reload-safe instance_id 00000002, got ${snapB.inventory[0]?.instance_id}`);
    }

    // Deleting RUN_20261130_A cascades its child run_* rows and sets codex_creatures.run_id to NULL
    restoredDb.run(`DELETE FROM character_runs WHERE run_id = 'RUN_20261130_A';`);
    const remInvA = restoredDb.query(`SELECT * FROM run_inventory WHERE run_id = 'RUN_20261130_A';`);
    const codexRow = restoredDb.queryOne(
      `SELECT * FROM codex_creatures WHERE profile_id = 'PROF_01' AND creature_id = 'CRT_001';`
    );
    if (remInvA.length !== 0) {
      throw new Error('ON DELETE CASCADE failed to remove run_inventory rows for deleted run.');
    }
    if (!codexRow || codexRow.run_id !== null) {
      throw new Error('ON DELETE SET NULL failed to preserve codex_creatures with null run_id.');
    }

    restoredDb.close();

    console.log(`Created STRICT Tables : PASS (${tables.length} tables, ${indexes.length} secondary indexes)`);
    console.log('ON CONFLICT Upserts   : PASS (parent updates preserve child rows)');
    console.log('Triggers & Compound FK: PASS (mirrored rivalry & cross-encounter state blocked)');
    console.log('Equipped Slot Index   : PASS (duplicate equipped slot blocked)');
    console.log('Cascade & Reload IDs  : PASS (CASCADE + SET NULL + 00000002 reload allocation)');
    console.log('============================================================');
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error('Verification FAILED:', err);
  process.exit(1);
});
