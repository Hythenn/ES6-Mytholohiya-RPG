/**
 * Compact DB & Scene Digest CLI
 *
 * Outputs low-token (~25 to 45 line) digests of db/mytholohiya.sqlite,
 * sprite calibration defaults, 3D shelter canopies, story graphs, and
 * narrative .txt coverage so content authoring never needs raw SQL dumps
 * or large engine file reads.
 *
 * Usage:
 *   node scripts/inspect_digest.mjs summary
 *   node scripts/inspect_digest.mjs env [ENV_KEY]
 *   node scripts/inspect_digest.mjs arc [ARC_ID]
 *   node scripts/inspect_digest.mjs enc <ENC_ID>
 *   node scripts/inspect_digest.mjs catalog [table_name]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { STATIC_CATALOG_TABLES, RUNTIME_TABLES } from '../www/js/core/Constants.js';
import { TABLE_SCHEMAS } from '../www/js/core/SchemaValidator.js';
import { DatabaseConnection } from '../www/js/data/DatabaseConnection.js';
import { parseNarrativeTxt } from '../www/js/data/NarrativeTextManager.js';
import { ContentCrudService } from '../www/js/devtools/ContentCrudService.js';
import { StoryGraphService, extractTagsFromPayload } from '../www/js/devtools/StoryGraphService.js';
import {
  BUILTIN_WORLD_TAGS,
  ClockAndWeatherSys,
  GROUND_MODEL_TAG_MAP,
} from '../www/js/engine/ClockAndWeatherSys.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT_DIR, 'db', 'mytholohiya.sqlite');
const SPRITES_DIR = path.join(ROOT_DIR, 'www', 'assets', 'sprites');
const SPRITE_DEFAULTS_PATH = path.join(SPRITES_DIR, 'sprite_defaults.json');
const NARRATIVES_DIR = path.join(ROOT_DIR, 'www', 'data', 'narratives');

function safeJsonParse(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function loadSpriteDefaults() {
  if (!fs.existsSync(SPRITE_DEFAULTS_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(SPRITE_DEFAULTS_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function loadAllNarrativeGroupIds() {
  const groups = new Map();
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.txt')) {
        const rel = path.relative(NARRATIVES_DIR, fullPath).replace(/\\/g, '/');
        const parsed = parseNarrativeTxt(fs.readFileSync(fullPath, 'utf8'), rel);
        for (const groupId of parsed.keys()) {
          if (!groups.has(groupId)) groups.set(groupId, []);
          groups.get(groupId).push(rel);
        }
      }
    }
  };
  walk(NARRATIVES_DIR);
  return groups;
}

function collectWorldTags(db) {
  const talentTags = new Set();
  for (const row of db.query('SELECT granted_tags FROM talents;')) {
    for (const tag of safeJsonParse(row.granted_tags, [])) {
      if (typeof tag === 'string' && tag.trim()) {
        talentTags.add(tag.trim().toUpperCase());
      }
    }
  }

  const worldTags = new Set(BUILTIN_WORLD_TAGS);
  const addTag = (raw) => {
    const t = String(raw || '').trim().toUpperCase();
    if (!t || !t.startsWith('TAG_')) return;
    if (t.startsWith('TAG_TLT_') || talentTags.has(t)) return;
    worldTags.add(t);
  };
  const addJsonTags = (rawJson) => {
    const arr = safeJsonParse(rawJson, []);
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (typeof item === 'string') addTag(item);
        else if (item && typeof item === 'object') {
          addTag(item.tag_key || item.tag || item.key);
        }
      }
    }
  };

  for (const r of db.query('SELECT required_world_tags, forbidden_world_tags FROM world_environment_layers;')) {
    addJsonTags(r.required_world_tags);
    addJsonTags(r.forbidden_world_tags);
  }
  for (const r of db.query('SELECT required_world_tags, forbidden_world_tags FROM world_environment_actors;')) {
    addJsonTags(r.required_world_tags);
    addJsonTags(r.forbidden_world_tags);
  }
  for (const r of db.query('SELECT required_world_tags, forbidden_world_tags, tag_weight_multipliers FROM encounters;')) {
    addJsonTags(r.required_world_tags);
    addJsonTags(r.forbidden_world_tags);
    const mult = safeJsonParse(r.tag_weight_multipliers, {});
    if (mult && typeof mult === 'object' && !Array.isArray(mult)) {
      Object.keys(mult).forEach(addTag);
    }
  }
  for (const r of db.query('SELECT on_enter_payload FROM encounter_states;')) {
    const p = extractTagsFromPayload(r.on_enter_payload);
    p.granted.forEach(addTag);
    p.removed.forEach(addTag);
  }
  for (const r of db.query('SELECT world_tag_conditions, on_success_payload, on_fail_payload FROM encounter_transitions;')) {
    addJsonTags(r.world_tag_conditions);
    const s = extractTagsFromPayload(r.on_success_payload);
    const f = extractTagsFromPayload(r.on_fail_payload);
    s.granted.forEach(addTag);
    s.removed.forEach(addTag);
    f.granted.forEach(addTag);
    f.removed.forEach(addTag);
  }
  for (const r of db.query('SELECT granted_tag FROM shrine_boons;')) {
    addTag(r.granted_tag);
  }
  for (const r of db.query('SELECT cure_tags FROM survival_conditions;')) {
    addJsonTags(r.cure_tags);
  }

  return Array.from(worldTags).sort();
}

function resolveGroundModelFromTags(ambientTagsRaw) {
  const tags = new Set(safeJsonParse(ambientTagsRaw, []));
  for (const [model, tag] of Object.entries(GROUND_MODEL_TAG_MAP)) {
    if (tags.has(tag)) return model;
  }
  return 'FLAT_GROUND';
}

function checkBrokenAssetsAndNarratives(db, narrativeGroups) {
  const warnings = [];
  const checkSprite = (relPath, owner) => {
    if (!relPath) return;
    const clean = String(relPath).replace(/^\.\//, '');
    const diskPath = path.join(ROOT_DIR, 'www', clean);
    if (!fs.existsSync(diskPath)) {
      warnings.push(`Missing sprite file for ${owner}: ${relPath}`);
    }
  };

  for (const l of db.query('SELECT layer_id, sprite_path, emissive_path FROM world_environment_layers;')) {
    checkSprite(l.sprite_path, `layer ${l.layer_id}`);
    checkSprite(l.emissive_path, `layer ${l.layer_id} (glow)`);
  }
  for (const a of db.query('SELECT actor_id, sprite_path, emissive_path, sprite_pool FROM world_environment_actors;')) {
    checkSprite(a.sprite_path, `actor ${a.actor_id}`);
    checkSprite(a.emissive_path, `actor ${a.actor_id} (glow)`);
    for (const entry of safeJsonParse(a.sprite_pool, [])) {
      if (entry && entry.sprite_path) {
        checkSprite(entry.sprite_path, `actor ${a.actor_id} (pool)`);
      }
    }
  }

  const checkTxt = (groupId, owner) => {
    if (!groupId) return;
    if (!narrativeGroups.has(groupId)) {
      warnings.push(`Missing narrative [${groupId}] referenced by ${owner}`);
    }
  };
  for (const e of db.query('SELECT encounter_id, hook_text_group_id FROM encounters;')) {
    checkTxt(e.hook_text_group_id, `encounter ${e.encounter_id}`);
  }
  for (const s of db.query('SELECT state_id, narrative_text_group_id, passive_text_group_id FROM encounter_states;')) {
    checkTxt(s.narrative_text_group_id, `state ${s.state_id}`);
    checkTxt(s.passive_text_group_id, `state ${s.state_id} (passive)`);
  }
  for (const t of db.query('SELECT transition_id, outcome_text_group_id FROM encounter_transitions;')) {
    checkTxt(t.outcome_text_group_id, `transition ${t.transition_id}`);
  }

  return warnings;
}

function printSummary(db, crud) {
  const narrativeGroups = loadAllNarrativeGroupIds();
  const integrityOk = db.checkIntegrity();
  const fkViolations = db.checkForeignKeys();

  console.log('=== MYTHOLOHIYA DB DIGEST ===');
  console.log(
    `Health: integrity=${integrityOk ? 'OK' : 'FAIL'} | foreign_keys=${db.getForeignKeysPragma()} | fk_violations=${fkViolations.length} | narrative_groups=${narrativeGroups.size}`
  );

  const staticCounts = STATIC_CATALOG_TABLES.map((t) => {
    const row = db.queryOne(`SELECT COUNT(*) AS c FROM ${t};`);
    return `${t}=${row ? row.c : 0}`;
  });
  console.log(`Static Tables (${STATIC_CATALOG_TABLES.length}): ${staticCounts.join(', ')}`);

  const runtimeNonZero = RUNTIME_TABLES.map((t) => {
    const row = db.queryOne(`SELECT COUNT(*) AS c FROM ${t};`);
    return { t, c: row ? row.c : 0 };
  }).filter((x) => x.c > 0);
  console.log(
    `Runtime Tables (${RUNTIME_TABLES.length}): ${
      runtimeNonZero.length > 0
        ? runtimeNonZero.map((x) => `${x.t}=${x.c}`).join(', ')
        : 'all clean (0 rows)'
    }`
  );

  const nextIdTables = [
    'world_environments',
    'factions',
    'story_arcs',
    'creatures',
    'items',
    'character_backgrounds',
    'talents',
    'shrine_boons',
    'survival_conditions',
    'encounters',
    'faction_rivalries',
  ];
  const nextIds = nextIdTables.map((t) => `${crud.generateNextPrimaryKey(t)}`);
  console.log(`Next Auto-IDs: ${nextIds.join(', ')}`);

  const envs = db.query('SELECT environment_key, display_name, weather_key, ambient_tags FROM world_environments ORDER BY environment_key;');
  if (envs.length > 0) {
    const envSummary = envs.map((e) => {
      const lCount = db.queryOne('SELECT COUNT(*) AS c FROM world_environment_layers WHERE environment_key = ?;', [e.environment_key]).c;
      const aCount = db.queryOne('SELECT COUNT(*) AS c FROM world_environment_actors WHERE environment_key = ?;', [e.environment_key]).c;
      return `${e.environment_key} "${e.display_name}" (${resolveGroundModelFromTags(e.ambient_tags)}, ${lCount}L/${aCount}A)`;
    });
    console.log(`Environments: ${envSummary.join(' | ')}`);
  }

  const factions = db.query('SELECT faction_id, display_name, group_category FROM factions ORDER BY faction_id;');
  const stances = db.query('SELECT stance_code FROM faction_rivalry_stance_types ORDER BY stance_code;');
  console.log(
    `Factions (${factions.length}): ${
      factions.length > 0
        ? factions.map((f) => `${f.faction_id}="${f.display_name}"[${f.group_category}]`).join(', ')
        : 'none'
    } | Stances: ${stances.map((s) => s.stance_code).join(', ') || 'none'}`
  );

  const worldTags = collectWorldTags(db);
  console.log(`World Tags (${worldTags.length}): ${worldTags.join(', ')}`);

  const warnings = checkBrokenAssetsAndNarratives(db, narrativeGroups);
  if (warnings.length > 0) {
    console.log(`Warnings (${warnings.length}):`);
    warnings.slice(0, 12).forEach((w) => console.log(`  ! ${w}`));
    if (warnings.length > 12) {
      console.log(`  ...and ${warnings.length - 12} more`);
    }
  } else {
    console.log('Warnings: 0 (all sprite paths and referenced narrative groups verified)');
  }
}

function printEnvDigest(db, crud, envKeyArg) {
  if (!envKeyArg) {
    const envs = db.query('SELECT * FROM world_environments ORDER BY environment_key;');
    console.log(`=== ENVIRONMENTS (${envs.length}) ===`);
    for (const e of envs) {
      const gm = resolveGroundModelFromTags(e.ambient_tags);
      const nextL = crud.generateNextPrimaryKey('world_environment_layers', { environment_key: e.environment_key });
      const nextA = crud.generateNextPrimaryKey('world_environment_actors', { environment_key: e.environment_key });
      console.log(
        `${e.environment_key}: "${e.display_name}" | ground=${gm} | weather=${e.weather_key || 'ANY'} | nextLayer=${nextL} | nextActor=${nextA}`
      );
    }
    return;
  }

  const envKey = String(envKeyArg).trim().toUpperCase();
  const envRow = db.queryOne('SELECT * FROM world_environments WHERE environment_key = ?;', [envKey]);
  if (!envRow) {
    console.error(`Environment "${envKey}" not found.`);
    process.exitCode = 1;
    return;
  }

  const spriteDefaults = loadSpriteDefaults();
  const gm = resolveGroundModelFromTags(envRow.ambient_tags);
  const rawLayers = db.query(
    'SELECT * FROM world_environment_layers WHERE environment_key = ? ORDER BY z_depth DESC, sort_order ASC, layer_id ASC;',
    [envKey]
  );
  const rawActors = db.query(
    'SELECT * FROM world_environment_actors WHERE environment_key = ? ORDER BY z_depth DESC, sort_order ASC, actor_id ASC;',
    [envKey]
  );

  // Resolve world coordinates across all enabled layers so parent-child transforms and shelter boxes are exact
  const resolvedLayers = ClockAndWeatherSys.filterLayers(rawLayers, {
    timeOfDayKey: 'SUNSET',
    timeTags: ['TWILIGHT', 'LIGHT', 'DARK', 'DAY', 'NIGHT'],
    weatherKey: envRow.weather_key || 'CLEAR_SKY',
    weatherTags: [],
    activeWorldTagSet: new Set(),
  });
  // Compute shelter zones against all enabled layers (ignoring time/tag filters so all structure canopies appear)
  const allEnabledResolved = ClockAndWeatherSys.filterLayers(
    rawLayers.map((l) => ({
      ...l,
      allowed_times_of_day: null,
      allowed_weathers: null,
      required_world_tags: null,
      forbidden_world_tags: null,
    })),
    { timeOfDayKey: 'NOON', weatherKey: 'CLEAR_SKY', activeWorldTagSet: new Set() }
  );
  const shelterZones = ClockAndWeatherSys.computeShelterZones(allEnabledResolved, spriteDefaults);

  const nextL = crud.generateNextPrimaryKey('world_environment_layers', { environment_key: envKey });
  const nextA = crud.generateNextPrimaryKey('world_environment_actors', { environment_key: envKey });

  console.log(`=== ENVIRONMENT ${envKey}: "${envRow.display_name}" ===`);
  console.log(
    `Ground: ${gm} (roadbed y=0.00, sidewalk y=0.20 at z>=0.38 on COBBLESTONE_STREET) | Weather: ${envRow.weather_key || 'ANY'} | Next IDs: ${nextL}, ${nextA}`
  );
  console.log(`Ambient Tags: ${envRow.ambient_tags || '[]'} | Visible@Sunset: ${resolvedLayers.length}/${rawLayers.length} layers`);

  console.log(`Layers (${rawLayers.length}):`);
  for (const l of rawLayers) {
    const sp = path.basename(String(l.sprite_path || ''));
    const parentNote = l.parent_layer_id ? ` parent=${l.parent_layer_id}` : '';
    const glowNote = l.emissive_path && Number(l.glow_enabled) === 1 ? ' +glow' : '';
    const statusNote = Number(l.is_enabled) === 1 ? '' : ' [DISABLED]';
    console.log(
      `  ${l.layer_id} [${l.depth_plane} z=${Number(l.z_depth).toFixed(2)}] "${l.display_name}" x=${Number(l.x_offset).toFixed(2)} y=${Number(l.y_offset).toFixed(2)} sc=${Number(l.scale).toFixed(2)} (${sp}${glowNote}${parentNote})${statusNote}`
    );
  }

  console.log(`3D Rain Shelter Canopies (${shelterZones.length}):`);
  if (shelterZones.length === 0) {
    console.log('  (none)');
  } else {
    for (const sz of shelterZones) {
      console.log(
        `  ${sz.layerId} "${sz.layerName}": X[${sz.worldXMin.toFixed(2)} .. ${sz.worldXMax.toFixed(2)}] Z[${sz.zNormFront.toFixed(2)} .. ${sz.zNormBack.toFixed(2)}] Y[${sz.worldYFloor.toFixed(2)} .. ${sz.worldYCeiling.toFixed(2)}]`
      );
    }
  }

  console.log(`Actors (${rawActors.length}):`);
  if (rawActors.length === 0) {
    console.log('  (none)');
  } else {
    for (const a of rawActors) {
      const sp = a.spawner_mode === 'POOL'
        ? `POOL(${safeJsonParse(a.sprite_pool, []).length} sprites, max=${a.max_concurrent})`
        : path.basename(String(a.sprite_path || ''));
      const isSheltered = shelterZones.some(
        (sz) =>
          a.x_offset >= sz.worldXMin &&
          a.x_offset <= sz.worldXMax &&
          a.z_depth >= sz.zNormFront &&
          a.z_depth <= sz.zNormBack &&
          a.y_offset >= sz.worldYFloor &&
          a.y_offset <= sz.worldYCeiling
      );
      const shelterFlag =
        a.actor_category.startsWith('STATIONARY')
          ? isSheltered
            ? ' [IN_SHELTER]'
            : ' [EXPOSED]'
          : '';
      console.log(
        `  ${a.actor_id} [${a.actor_category} ${a.depth_plane} z=${Number(a.z_depth).toFixed(2)}] "${a.display_name}" x=${Number(a.x_offset).toFixed(2)} y=${Number(a.y_offset).toFixed(2)} rain=${a.rain_behavior} tier>=${a.min_crowd_tier} (${sp})${shelterFlag}`
      );
    }
  }
}

function printArcDigest(db, arcIdArg) {
  const graphSvc = new StoryGraphService(db);
  if (!arcIdArg) {
    const arcs = graphSvc.listStoryArcs();
    console.log(`=== STORY ARCS (${arcs.length}) ===`);
    for (const a of arcs) {
      const encs = graphSvc.listEncounters(a.arc_id);
      console.log(
        `${a.arc_id}: "${a.internal_name}" | loop=${a.main_loop_id} | env=${a.environment_key} | encounters=${encs.length} | status=${a.schema_status}`
      );
    }
    const unassigned = graphSvc.listEncounters('__UNASSIGNED__');
    if (unassigned.length > 0) {
      console.log(`Unassigned Encounters: ${unassigned.map((e) => e.encounter_id).join(', ')}`);
    }
    return;
  }

  const arcId = String(arcIdArg).trim().toUpperCase();
  const arcRow = db.queryOne('SELECT * FROM story_arcs WHERE arc_id = ?;', [arcId]);
  if (!arcRow) {
    console.error(`Story arc "${arcId}" not found.`);
    process.exitCode = 1;
    return;
  }

  const overview = graphSvc.buildArcOverviewGraph(arcId);
  console.log(
    `=== STORY ARC ${arcId}: "${arcRow.internal_name}" (env=${arcRow.environment_key}, loop=${arcRow.main_loop_id}) ===`
  );
  console.log(`Encounters (${overview.nodes.length}):`);
  for (const n of overview.nodes) {
    console.log(
      `  ${n.id} "${n.subtitle}" | states=${n.stateCount} trans=${n.transitionCount} | req=[${n.requiredTags.join(',')}] forb=[${n.forbiddenTags.join(',')}] -> grants=[${n.grantedTags.join(',')}]`
    );
  }
  console.log(`Tag Dependency Edges (${overview.edges.length}):`);
  for (const e of overview.edges) {
    console.log(`  ${e.from} --(${e.kind}: ${e.tags.join(', ')})--> ${e.to}`);
  }
}

function printEncounterDigest(db, encIdArg) {
  if (!encIdArg) {
    const encs = db.query('SELECT encounter_id, arc_id, location_label, environment_key, state_id, schema_status FROM encounters ORDER BY encounter_id;');
    console.log(`=== ENCOUNTERS (${encs.length}) ===`);
    for (const e of encs) {
      console.log(
        `${e.encounter_id} [arc=${e.arc_id || 'NONE'} env=${e.environment_key || e.environment}] "${e.location_label}" entry=${e.state_id || 'NULL'} (${e.schema_status})`
      );
    }
    return;
  }

  const encId = String(encIdArg).trim().toUpperCase();
  const enc = db.queryOne('SELECT * FROM encounters WHERE encounter_id = ?;', [encId]);
  if (!enc) {
    console.error(`Encounter "${encId}" not found.`);
    process.exitCode = 1;
    return;
  }

  const narrativeGroups = loadAllNarrativeGroupIds();
  const states = db.query('SELECT * FROM encounter_states WHERE encounter_id = ? ORDER BY state_id;', [encId]);
  const stateIds = states.map((s) => s.state_id);
  const transitions =
    stateIds.length > 0
      ? db.query(
          `SELECT * FROM encounter_transitions WHERE source_state_id IN (${stateIds.map(() => '?').join(',')}) ORDER BY source_state_id, sort_order, transition_id;`,
          stateIds
        )
      : [];

  console.log(
    `=== ENCOUNTER ${encId}: "${enc.location_label}" (arc=${enc.arc_id || 'NONE'}, env=${enc.environment_key || enc.environment}, creature=${enc.creature_id || 'NONE'}) ===`
  );
  console.log(
    `Entry: ${enc.state_id || 'NULL'} | Hook: ${enc.hook_text_group_id} (${narrativeGroups.has(enc.hook_text_group_id) ? 'OK' : 'MISSING TXT'}) | Weight: ${enc.base_weight}`
  );
  console.log(`Req Tags: ${enc.required_world_tags} | Forb Tags: ${enc.forbidden_world_tags}`);
  console.log(`States (${states.length}):`);
  for (const s of states) {
    const txtOk = narrativeGroups.has(s.narrative_text_group_id) ? 'OK' : 'MISSING TXT';
    const exitNote = s.exit_resolution_status ? ` exit=${s.exit_resolution_status}` : '';
    const timeoutNote = s.on_timeout_state_id ? ` timeout->${s.on_timeout_state_id}(${s.pressure_seconds}s)` : '';
    console.log(
      `  ${s.state_id} [${s.state_type}${exitNote}${timeoutNote}] txt=${s.narrative_text_group_id}(${txtOk})`
    );
  }
  console.log(`Transitions (${transitions.length}):`);
  for (const t of transitions) {
    const label = t.choice_text ? `"${t.choice_text}"` : `(${t.trigger_mode})`;
    const failPart = t.on_fail_target_state_id ? ` | fail->${t.on_fail_target_state_id}` : '';
    console.log(
      `  ${t.transition_id}: ${t.source_state_id} --[${t.trigger_mode} ${label}]--> ${t.on_success_target_state_id || 'END'}${failPart}`
    );
  }
}

function printCatalogDigest(db, tableArg) {
  const targetTables = tableArg
    ? [String(tableArg).trim().toLowerCase()]
    : [
        'factions',
        'creatures',
        'items',
        'character_backgrounds',
        'talents',
        'shrine_boons',
        'survival_conditions',
        'story_arcs',
        'encounters',
      ];

  for (const table of targetTables) {
    const schema = TABLE_SCHEMAS[table];
    if (!schema) {
      console.error(`Unknown table "${table}".`);
      process.exitCode = 1;
      continue;
    }
    const pkCols = schema.primaryKeys;
    const rows = db.query(`SELECT * FROM ${table} ORDER BY ${pkCols.join(', ')};`);
    console.log(`=== ${table.toUpperCase()} (${rows.length}) ===`);
    for (const r of rows) {
      const pkLabel = pkCols.map((k) => r[k]).join(':');
      const dispCol = schema.displayNameColumn;
      const disp = dispCol && r[dispCol] ? `"${r[dispCol]}"` : r.location_label ? `"${r.location_label}"` : '';
      const extra = [];
      if (r.group_category) extra.push(`cat=${r.group_category}`);
      if (r.creature_archetype) extra.push(`arch=${r.creature_archetype} threat=${r.base_threat_rating}`);
      if (r.item_category) extra.push(`cat=${r.item_category} val=${r.base_value}`);
      if (r.environment_key) extra.push(`env=${r.environment_key}`);
      if (r.schema_status) extra.push(r.schema_status);
      console.log(`  ${pkLabel} ${disp} ${extra.length ? `[${extra.join(' | ')}]` : ''}`.trimEnd());
    }
  }
}

async function main() {
  if (!fs.existsSync(DB_PATH)) {
    console.error(`Database file not found at ${DB_PATH}`);
    process.exit(1);
  }
  const rawBytes = new Uint8Array(fs.readFileSync(DB_PATH));
  const db = new DatabaseConnection({ seedDbUrl: null });
  await db.init(rawBytes);
  const crud = new ContentCrudService(db);

  try {
    const [subcmd = 'summary', arg1] = process.argv.slice(2);
    switch (subcmd.toLowerCase()) {
      case 'summary':
        printSummary(db, crud);
        break;
      case 'env':
      case 'environment':
        printEnvDigest(db, crud, arg1);
        break;
      case 'arc':
        printArcDigest(db, arg1);
        break;
      case 'enc':
      case 'encounter':
        printEncounterDigest(db, arg1);
        break;
      case 'catalog':
        printCatalogDigest(db, arg1);
        break;
      default:
        console.error(`Unknown subcommand "${subcmd}". Expected: summary | env | arc | enc | catalog`);
        process.exitCode = 1;
    }
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error('[inspect_digest] Fatal error:', err.message);
  process.exit(1);
});
