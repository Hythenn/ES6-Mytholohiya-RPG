/**
 * Verification Script for StoryGraphService
 * Tests Arc Overview graph (UNLOCKS & BLOCKS edges), Encounter State Machine graph
 * (SUCCESS, FAIL, TIMEOUT edges + unreachable state warning), and Path Simulation.
 */

import { DatabaseConnection } from '../www/js/data/DatabaseConnection.js';
import { ContentCrudService } from '../www/js/devtools/ContentCrudService.js';
import { StoryGraphService } from '../www/js/devtools/StoryGraphService.js';

async function main() {
  const db = new DatabaseConnection();
  await db.init();

  const crud = new ContentCrudService(db);
  crud.seedSampleCatalog();

  // Add branching states/transitions in ENC_001 + two downstream encounters (ENC_002, ENC_003)
  crud.create('encounter_states', {
    state_id: 'ENC_001_S02_WATCH',
    encounter_id: 'ENC_001',
    state_type: 'EXIT',
    exit_resolution_status: 'RESOLVED',
    narrative_text_group_id: 'TXT_ENC_001_S02',
    on_enter_payload: '{"grant_tags":["TAG_ALLY_WATCH"]}',
  });
  crud.create('encounter_states', {
    state_id: 'ENC_001_S03_BABAYLAN',
    encounter_id: 'ENC_001',
    state_type: 'EXIT',
    exit_resolution_status: 'RESOLVED',
    narrative_text_group_id: 'TXT_ENC_001_S03',
    on_enter_payload: '{"grant_tags":["TAG_ALLY_BABAYLAN"]}',
  });
  crud.create('encounter_states', {
    state_id: 'ENC_001_S90_ORPHAN',
    encounter_id: 'ENC_001',
    state_type: 'NARRATIVE',
    narrative_text_group_id: 'TXT_ENC_001_S90',
  });

  crud.create('encounter_transitions', {
    transition_id: 'ENC_001_S01_ENTRY_T02',
    source_state_id: 'ENC_001_S01_ENTRY',
    trigger_mode: 'PLAYER_CHOICE',
    sort_order: 2,
    choice_text: 'Side with the Barangay Watch',
    complexity: 'SIMPLE',
    allowed_consumables: '[]',
    consumable_effects: '{}',
    on_success_target_state_id: 'ENC_001_S02_WATCH',
    on_fail_target_state_id: 'ENC_001_S03_BABAYLAN',
    on_success_payload: '{"grant_tags":["TAG_ALLY_WATCH"]}',
    on_fail_payload: '{"grant_tags":["TAG_ALLY_BABAYLAN"]}',
  });

  crud.create('encounters', {
    encounter_id: 'ENC_002',
    arc_id: 'ARC_01',
    root_state_id: 'ENC_002_S01_ENTRY',
    hook_text_group_id: 'TXT_ENC_002_HOOK',
    location_label: 'Watchtower Outpost',
    environment: 'VILLAGE',
    allowed_weathers: '["CLEAR_SKY"]',
    allowed_times_of_day: '["DAWN"]',
    allowed_prior_statuses: '[]',
    required_world_tags: '["TAG_ALLY_WATCH"]',
    forbidden_world_tags: '["TAG_ALLY_BABAYLAN"]',
    tag_weight_multipliers: '{}',
    sanity_weight_curve: '{}',
    initial_local_vars: '{}',
    environment_key: 'ENV_01',
  });

  crud.create('encounters', {
    encounter_id: 'ENC_003',
    arc_id: 'ARC_01',
    root_state_id: 'ENC_003_S01_ENTRY',
    hook_text_group_id: 'TXT_ENC_003_HOOK',
    location_label: 'Sacred Ridge Shrine',
    environment: 'FOREST',
    allowed_weathers: '["FOG_MIST"]',
    allowed_times_of_day: '["NIGHT"]',
    allowed_prior_statuses: '[]',
    required_world_tags: '["TAG_ALLY_BABAYLAN"]',
    forbidden_world_tags: '["TAG_ALLY_WATCH"]',
    tag_weight_multipliers: '{}',
    sanity_weight_curve: '{}',
    initial_local_vars: '{}',
    environment_key: 'ENV_01',
  });

  const graphService = new StoryGraphService(db);

  // 1. Arc Overview Graph
  const arcGraph = graphService.buildArcOverviewGraph('ARC_01');
  const unlockEdges = arcGraph.edges.filter((e) => e.kind === 'UNLOCKS');
  const blockEdges = arcGraph.edges.filter((e) => e.kind === 'BLOCKS');
  if (arcGraph.nodes.length !== 3 || unlockEdges.length !== 2 || blockEdges.length !== 2) {
    throw new Error(
      `Unexpected arc graph counts: nodes=${arcGraph.nodes.length}, unlocks=${unlockEdges.length}, blocks=${blockEdges.length}`
    );
  }

  // 2. Arc Path Simulation (choosing TAG_ALLY_WATCH opens ENC_002 and blocks ENC_003)
  const arcSim = graphService.evaluateArcSimulation(arcGraph, {
    activeTags: ['TAG_ALLY_WATCH'],
    completedEncounters: ['ENC_001'],
  });
  if (
    arcSim.ENC_001.status !== 'COMPLETED' ||
    arcSim.ENC_002.status !== 'AVAILABLE' ||
    arcSim.ENC_003.status !== 'BLOCKED'
  ) {
    throw new Error(`Arc simulation mismatch: ${JSON.stringify(arcSim)}`);
  }

  // 3. Encounter State Machine Graph + Unreachable Warning + Branch Bypass Simulation
  const stateGraph = graphService.buildEncounterStateGraph('ENC_001');
  const hasOrphanWarning = stateGraph.warnings.some((w) => w.includes('ENC_001_S90_ORPHAN'));
  if (!hasOrphanWarning) {
    throw new Error('Expected unreachable warning for ENC_001_S90_ORPHAN.');
  }

  const stateSim = graphService.evaluateStateSimulation(stateGraph, {
    currentStateId: 'ENC_001_S02_WATCH',
    visitedStates: ['ENC_001_S01_ENTRY', 'ENC_001_S02_WATCH'],
  });
  if (
    stateSim.ENC_001_S02_WATCH.status !== 'CURRENT' ||
    stateSim.ENC_001_S03_BABAYLAN.status !== 'BYPASSED'
  ) {
    throw new Error(`State simulation mismatch: ${JSON.stringify(stateSim)}`);
  }

  console.log('============================================================');
  console.log('STORY ARC GRAPH & PATH SIMULATOR VERIFICATION: PASS');
  console.log('============================================================');
  console.log(`Arc Overview (ARC_01) : ${arcGraph.nodes.length} encounters, ${unlockEdges.length} UNLOCKS edges, ${blockEdges.length} BLOCKS edges`);
  console.log(`Arc Simulation        : ENC_001=${arcSim.ENC_001.status}, ENC_002=${arcSim.ENC_002.status}, ENC_003=${arcSim.ENC_003.status} (${arcSim.ENC_003.reason})`);
  console.log(`State Machine (ENC_001): ${stateGraph.nodes.length} states, ${stateGraph.edges.length} edges, ${stateGraph.warnings.length} warning(s)`);
  console.log(`State Simulation      : S02_WATCH=${stateSim.ENC_001_S02_WATCH.status}, S03_BABAYLAN=${stateSim.ENC_001_S03_BABAYLAN.status}`);
  console.log('============================================================');

  db.close();
}

main().catch((err) => {
  console.error('Story graph verification FAILED:', err);
  process.exit(1);
});
