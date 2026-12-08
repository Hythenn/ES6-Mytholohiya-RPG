/**
 * Declarative Batch Content Pack Importer & Validator
 *
 * Imports environments, structure layers, actors (with automatic role/asset preset
 * expansion), factions, creatures, items, backgrounds, boons, conditions, story arcs,
 * encounters (with nested states/transitions, automatic hidden PK allocation, and
 * "$SYMBOL" cross-references), and narrative .txt blocks in a single validated
 * transaction.
 *
 * Usage:
 *   node scripts/apply_content_pack.mjs <path/to/pack.json> [--dry-run]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { STATIC_CATALOG_TABLES } from '../www/js/core/Constants.js';
import { DEPTH_PLANE_BANDS, TABLE_SCHEMAS, SchemaValidator } from '../www/js/core/SchemaValidator.js';
import { DatabaseConnection } from '../www/js/data/DatabaseConnection.js';
import { parseNarrativeTxt } from '../www/js/data/NarrativeTextManager.js';
import { ContentCrudService } from '../www/js/devtools/ContentCrudService.js';
import {
  ACTOR_ROLE_PRESETS,
  GROUND_MODEL_TAG_MAP,
  applyActorPresetToRow,
  resolveActorAssetPreset,
} from '../www/js/engine/ClockAndWeatherSys.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT_DIR, 'db', 'mytholohiya.sqlite');
const MANIFEST_PATH = path.join(ROOT_DIR, 'www', 'assets', 'db_manifest.json');
const SPRITES_DIR = path.join(ROOT_DIR, 'www', 'assets', 'sprites');
const SPRITE_DEFAULTS_PATH = path.join(SPRITES_DIR, 'sprite_defaults.json');
const NARRATIVES_DIR = path.join(ROOT_DIR, 'www', 'data', 'narratives');

function loadJsonIfExists(filePath, fallback = {}) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function replaceSymbolsDeep(value, symbolMap) {
  if (typeof value === 'string') {
    if (value.startsWith('$') && symbolMap.has(value)) {
      return symbolMap.get(value);
    }
    let out = value;
    for (const [sym, resolved] of symbolMap.entries()) {
      if (out.includes(sym)) {
        out = out.split(sym).join(resolved);
      }
    }
    return out;
  }
  if (Array.isArray(value)) {
    return value.map((v) => replaceSymbolsDeep(v, symbolMap));
  }
  if (value && typeof value === 'object') {
    const res = {};
    for (const [k, v] of Object.entries(value)) {
      res[replaceSymbolsDeep(k, symbolMap)] = replaceSymbolsDeep(v, symbolMap);
    }
    return res;
  }
  return value;
}

function sanitizeStateSuffix(rawSuffix, fallback = 'NODE') {
  const cleaned = String(rawSuffix || fallback)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
  return cleaned || fallback;
}

function autoDetectEmissivePath(spritePath) {
  if (!spritePath) return null;
  const base = path.basename(String(spritePath));
  if (base.startsWith('glow_')) return null;
  const glowName = `glow_${base}`;
  if (fs.existsSync(path.join(SPRITES_DIR, glowName))) {
    return `./assets/sprites/${glowName}`;
  }
  return null;
}

function formatNarrativeSectionBody(entry) {
  if (typeof entry === 'string') {
    return entry.trim();
  }
  const variants = Array.isArray(entry)
    ? entry
    : entry && Array.isArray(entry.variants)
      ? entry.variants
      : [entry];

  const blocks = [];
  for (const v of variants) {
    if (typeof v === 'string') {
      blocks.push(v.trim());
    } else if (v && typeof v === 'object') {
      const lines = [];
      if (v.when) lines.push(`@when ${v.when}`);
      if (v.priority !== undefined && v.priority !== null) lines.push(`@priority ${v.priority}`);
      if (v.weight !== undefined && v.weight !== null) lines.push(`@weight ${v.weight}`);
      if (v.chance !== undefined && v.chance !== null) lines.push(`@chance ${v.chance}`);
      lines.push(String(v.text || '').trim());
      blocks.push(lines.join('\n'));
    }
  }
  return blocks.filter(Boolean).join('\n---\n');
}

/**
 * Merge new [TXT_*] blocks into an existing .txt narrative file string
 * while preserving header comments and untouched [TXT_*] blocks.
 */
function mergeNarrativeTxtContent(existingText, patchGroups) {
  const headerLines = [];
  const orderedBlocks = [];
  const blockMap = new Map();

  if (existingText && existingText.trim()) {
    const rawLines = existingText.replace(/\r\n/g, '\n').split('\n');
    let currentId = null;
    let currentLines = [];

    const flush = () => {
      if (currentId) {
        while (currentLines.length > 0 && currentLines[currentLines.length - 1].trim() === '') {
          currentLines.pop();
        }
        blockMap.set(currentId, currentLines.join('\n'));
        if (!orderedBlocks.includes(currentId)) orderedBlocks.push(currentId);
      }
    };

    for (const line of rawLines) {
      const m = line.trim().match(/^\[([A-Z0-9_]+)\]$/);
      if (m) {
        flush();
        currentId = m[1];
        currentLines = [];
      } else if (!currentId) {
        headerLines.push(line);
      } else {
        currentLines.push(line);
      }
    }
    flush();
  }

  for (const [rawGroupId, bodySpec] of Object.entries(patchGroups)) {
    const groupId = String(rawGroupId).trim().toUpperCase();
    const formatted = formatNarrativeSectionBody(bodySpec);
    if (!orderedBlocks.includes(groupId)) {
      orderedBlocks.push(groupId);
    }
    blockMap.set(groupId, formatted);
  }

  const outParts = [];
  const trimmedHeader = headerLines.join('\n').trim();
  if (trimmedHeader) {
    outParts.push(trimmedHeader);
  }
  for (const groupId of orderedBlocks) {
    outParts.push(`[${groupId}]\n${blockMap.get(groupId)}`);
  }
  return `${outParts.join('\n\n')}\n`;
}

function loadExistingNarrativeGroupSet() {
  const set = new Set();
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.txt')) {
        const parsed = parseNarrativeTxt(fs.readFileSync(fullPath, 'utf8'), entry.name);
        for (const k of parsed.keys()) set.add(k);
      }
    }
  };
  walk(NARRATIVES_DIR);
  return set;
}

class PackIdAllocator {
  constructor(crud) {
    this._crud = crud;
    this._reserved = new Map();
  }

  _getSet(bucket) {
    if (!this._reserved.has(bucket)) {
      this._reserved.set(bucket, new Set());
    }
    return this._reserved.get(bucket);
  }

  reserve(tableName, id) {
    if (id) {
      this._getSet(tableName).add(String(id).toUpperCase());
    }
  }

  allocate(tableName, draft = {}) {
    const reserved = this._getSet(tableName);

    if (tableName === 'world_environment_layers') {
      const envKey = String(draft.environment_key || 'ENV_01').trim().toUpperCase();
      const baseNext = this._crud.generateNextPrimaryKey(tableName, { environment_key: envKey });
      let idx = Number(baseNext.split('_L')[1] || 1);
      while (idx < 9999) {
        const cand = `${envKey}_L${String(idx).padStart(2, '0')}`;
        if (!reserved.has(cand)) {
          reserved.add(cand);
          return cand;
        }
        idx += 1;
      }
    }

    if (tableName === 'world_environment_actors') {
      const envKey = String(draft.environment_key || 'ENV_01').trim().toUpperCase();
      const baseNext = this._crud.generateNextPrimaryKey(tableName, { environment_key: envKey });
      let idx = Number(baseNext.split('_A')[1] || 1);
      while (idx < 9999) {
        const cand = `${envKey}_A${String(idx).padStart(2, '0')}`;
        if (!reserved.has(cand)) {
          reserved.add(cand);
          return cand;
        }
        idx += 1;
      }
    }

    const first = this._crud.generateNextPrimaryKey(tableName, draft);
    if (!first) {
      throw new Error(`Cannot auto-allocate primary key for table "${tableName}".`);
    }
    if (!reserved.has(first)) {
      reserved.add(first);
      return first;
    }

    const m = first.match(/^([A-Z_]+_)(\d+)$/);
    if (!m) {
      throw new Error(`Duplicate auto-ID pattern "${first}" for "${tableName}".`);
    }
    const [, prefix, numStr] = m;
    const pad = numStr.length;
    let num = Number(numStr) + 1;
    while (num < 99999) {
      const cand = `${prefix}${String(num).padStart(pad, '0')}`;
      if (!reserved.has(cand) && !this._crud.readOne(tableName, cand)) {
        reserved.add(cand);
        return cand;
      }
      num += 1;
    }
    throw new Error(`Exhausted primary key space for "${tableName}".`);
  }
}

function upsertNormalizedRow(db, tableName, normalized) {
  const schema = TABLE_SCHEMAS[tableName];
  const colNames = schema.columns.map((c) => c.name);
  const placeholders = colNames.map(() => '?').join(', ');
  const pkCols = schema.primaryKeys;
  const nonPkCols = colNames.filter((c) => !pkCols.includes(c));
  const params = colNames.map((c) => normalized[c]);

  const conflictClause =
    nonPkCols.length > 0
      ? `DO UPDATE SET ${nonPkCols.map((c) => `${c} = excluded.${c}`).join(', ')}`
      : 'DO NOTHING';

  db.run(
    `INSERT INTO ${tableName} (${colNames.join(', ')})
     VALUES (${placeholders})
     ON CONFLICT (${pkCols.join(', ')}) ${conflictClause};`,
    params
  );
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const positional = args.filter((a) => !a.startsWith('--'));
  if (positional.length === 0) {
    console.error('Usage: node scripts/apply_content_pack.mjs <path/to/pack.json> [--dry-run]');
    process.exit(1);
  }

  const packPath = path.resolve(process.cwd(), positional[0]);
  if (!fs.existsSync(packPath)) {
    console.error(`Content pack file not found: ${packPath}`);
    process.exit(1);
  }

  const rawPack = JSON.parse(fs.readFileSync(packPath, 'utf8'));
  const packName = rawPack.pack_name || path.basename(packPath, path.extname(packPath));
  const spriteDefaults = loadJsonIfExists(SPRITE_DEFAULTS_PATH, {});

  const rawDbBytes = new Uint8Array(fs.readFileSync(DB_PATH));
  const db = new DatabaseConnection({ seedDbUrl: null });
  await db.init(rawDbBytes);
  const crud = new ContentCrudService(db);
  const allocator = new PackIdAllocator(crud);
  const symbolMap = new Map();
  const narrativesPatch = {};

  const addNarrativeEntry = (relFile, groupId, body) => {
    if (!relFile || !groupId || body === undefined || body === null) return;
    if (!narrativesPatch[relFile]) narrativesPatch[relFile] = {};
    narrativesPatch[relFile][groupId] = body;
  };

  try {
    const stagedByTable = new Map(STATIC_CATALOG_TABLES.map((t) => [t, []]));

    const registerRefAndPk = (tableName, rawObj) => {
      const obj = { ...rawObj };
      const ref = typeof obj.ref === 'string' && obj.ref.startsWith('$') ? obj.ref.trim() : null;
      delete obj.ref;

      const schema = TABLE_SCHEMAS[tableName];
      if (schema && schema.primaryKeys.length === 1) {
        const pkCol = schema.primaryKeys[0];
        const currentPk = obj[pkCol];
        if (!currentPk || String(currentPk).trim() === '' || String(currentPk).startsWith('$')) {
          const symFromPk =
            typeof currentPk === 'string' && currentPk.startsWith('$') ? currentPk.trim() : null;
          const allocated = allocator.allocate(tableName, obj);
          obj[pkCol] = allocated;
          if (symFromPk) symbolMap.set(symFromPk, allocated);
        } else {
          obj[pkCol] = String(currentPk).trim().toUpperCase();
          allocator.reserve(tableName, obj[pkCol]);
        }
        if (ref) {
          symbolMap.set(ref, obj[pkCol]);
        }
      }
      return obj;
    };

    // 1. Pre-allocate top-level non-nested tables first so "$SYMBOL" refs resolve everywhere
    const simpleTopTables = [
      'world_time_cycles',
      'world_weathers',
      'factions',
      'faction_rivalry_stance_types',
      'creatures',
      'items',
      'character_backgrounds',
      'talents',
      'shrine_boons',
      'survival_conditions',
    ];
    for (const table of simpleTopTables) {
      if (!Array.isArray(rawPack[table])) continue;
      for (const rawEntry of rawPack[table]) {
        const entry = registerRefAndPk(table, rawEntry);
        if (entry.narrative_text !== undefined) {
          const schema = TABLE_SCHEMAS[table];
          const pkVal = entry[schema.primaryKeys[0]];
          const txtCol = table === 'creatures' ? 'lore_text_group_id' : 'description_text_group_id';
          if (!entry[txtCol]) entry[txtCol] = `TXT_${pkVal}`;
          addNarrativeEntry('catalog.txt', entry[txtCol], entry.narrative_text);
          delete entry.narrative_text;
        }
        stagedByTable.get(table).push(entry);
      }
    }

    // 2. Process world_environments (including ground_model shorthand + nested layers & actors)
    const rawEnvs = Array.isArray(rawPack.world_environments) ? rawPack.world_environments : [];
    const extraLayers = Array.isArray(rawPack.world_environment_layers)
      ? [...rawPack.world_environment_layers]
      : [];
    const extraActors = Array.isArray(rawPack.world_environment_actors)
      ? [...rawPack.world_environment_actors]
      : [];

    for (const rawEnv of rawEnvs) {
      const nestedLayers = Array.isArray(rawEnv.layers) ? rawEnv.layers : [];
      const nestedActors = Array.isArray(rawEnv.actors) ? rawEnv.actors : [];
      const envCopy = { ...rawEnv };
      delete envCopy.layers;
      delete envCopy.actors;

      if (envCopy.ground_model) {
        const gmKey = String(envCopy.ground_model).trim().toUpperCase();
        delete envCopy.ground_model;
        const existingTags = Array.isArray(envCopy.ambient_tags)
          ? [...envCopy.ambient_tags]
          : typeof envCopy.ambient_tags === 'string' && envCopy.ambient_tags.trim()
            ? JSON.parse(envCopy.ambient_tags)
            : [];
        const filtered = existingTags.filter((t) => !String(t).startsWith('GROUND_'));
        if (GROUND_MODEL_TAG_MAP[gmKey]) {
          filtered.unshift(GROUND_MODEL_TAG_MAP[gmKey]);
        }
        envCopy.ambient_tags = filtered;
      }

      const envObj = registerRefAndPk('world_environments', envCopy);
      if (envObj.narrative_text !== undefined) {
        if (!envObj.description_text_group_id) {
          envObj.description_text_group_id = `TXT_${envObj.environment_key}`;
        }
        addNarrativeEntry('atmosphere.txt', envObj.description_text_group_id, envObj.narrative_text);
        delete envObj.narrative_text;
      }
      stagedByTable.get('world_environments').push(envObj);

      for (const l of nestedLayers) {
        extraLayers.push({ ...l, environment_key: envObj.environment_key });
      }
      for (const a of nestedActors) {
        extraActors.push({ ...a, environment_key: envObj.environment_key });
      }
    }

    // Process layers (resolving default z_depth from depth_plane and auto-detecting glow_ masks)
    for (const rawLayer of extraLayers) {
      const resolvedEnv = replaceSymbolsDeep(rawLayer.environment_key, symbolMap);
      const layerCopy = { ...rawLayer, environment_key: resolvedEnv };
      const layerObj = registerRefAndPk('world_environment_layers', layerCopy);

      const plane = String(layerObj.depth_plane || 'STRUCTURES').trim().toUpperCase();
      layerObj.depth_plane = plane;
      if (layerObj.z_depth === undefined || layerObj.z_depth === null) {
        layerObj.z_depth = DEPTH_PLANE_BANDS[plane] ? DEPTH_PLANE_BANDS[plane].defaultZ : 0.47;
      }
      if (layerObj.emissive_path === undefined && layerObj.sprite_path) {
        const autoGlow = autoDetectEmissivePath(layerObj.sprite_path);
        if (autoGlow) {
          layerObj.emissive_path = autoGlow;
          if (layerObj.glow_enabled === undefined) layerObj.glow_enabled = 1;
          if (layerObj.light_color === undefined) layerObj.light_color = '#d99b43';
          if (layerObj.light_intensity === undefined) layerObj.light_intensity = 0.85;
        }
      }
      stagedByTable.get('world_environment_layers').push(layerObj);
    }

    // Process actors (expanding role preset or sprite-asset preset before applying explicit overrides)
    for (const rawActor of extraActors) {
      const resolvedEnv = replaceSymbolsDeep(rawActor.environment_key, symbolMap);
      const explicitOverrides = { ...rawActor, environment_key: resolvedEnv };
      const presetKey = explicitOverrides.preset ? String(explicitOverrides.preset).trim().toUpperCase() : null;
      delete explicitOverrides.preset;

      const baseRow = { environment_key: resolvedEnv };
      if (explicitOverrides.sprite_path) {
        baseRow.sprite_path = explicitOverrides.sprite_path;
      }

      const presetObj = presetKey
        ? ACTOR_ROLE_PRESETS[presetKey]
        : baseRow.sprite_path
          ? resolveActorAssetPreset(baseRow.sprite_path, spriteDefaults)
          : null;

      if (presetObj) {
        const autoGlow = autoDetectEmissivePath(baseRow.sprite_path);
        applyActorPresetToRow(baseRow, presetObj, {
          preservePlacement: false,
          preserveSpawnerMode: Boolean(explicitOverrides.spawner_mode),
          hasGlow: Boolean(autoGlow),
          glowPath: autoGlow,
        });
        if (!explicitOverrides.display_name && presetObj.defaultName) {
          baseRow.display_name = presetObj.defaultName;
        }
      }

      const mergedActor = { ...baseRow, ...explicitOverrides };
      const actorObj = registerRefAndPk('world_environment_actors', mergedActor);
      stagedByTable.get('world_environment_actors').push(actorObj);
    }

    // 3. Process story_arcs
    if (Array.isArray(rawPack.story_arcs)) {
      for (const rawArc of rawPack.story_arcs) {
        const arcCopy = replaceSymbolsDeep({ ...rawArc }, symbolMap);
        const arcObj = registerRefAndPk('story_arcs', arcCopy);
        if (!arcObj.description_text_group_id) {
          arcObj.description_text_group_id = `TXT_${arcObj.arc_id}`;
        }
        if (arcObj.narrative_text !== undefined) {
          addNarrativeEntry('catalog.txt', arcObj.description_text_group_id, arcObj.narrative_text);
          delete arcObj.narrative_text;
        }
        stagedByTable.get('story_arcs').push(arcObj);
      }
    }

    // 4. Process encounters (with nested states & transitions + local "$S01" state symbols)
    const rawEncounters = Array.isArray(rawPack.encounters) ? rawPack.encounters : [];
    const extraStates = Array.isArray(rawPack.encounter_states) ? [...rawPack.encounter_states] : [];
    const extraTransitions = Array.isArray(rawPack.encounter_transitions)
      ? [...rawPack.encounter_transitions]
      : [];

    for (const rawEnc of rawEncounters) {
      const nestedStates = Array.isArray(rawEnc.states) ? rawEnc.states : [];
      const nestedEncTransitions = Array.isArray(rawEnc.transitions) ? rawEnc.transitions : [];
      const encCopy = { ...rawEnc };
      delete encCopy.states;
      delete encCopy.transitions;

      const encObj = registerRefAndPk('encounters', encCopy);
      const encId = encObj.encounter_id;
      const encTxtFile = `encounters/${encId}.txt`;

      if (!encObj.hook_text_group_id) {
        encObj.hook_text_group_id = `TXT_${encId}_HOOK`;
      }
      if (encObj.hook_text !== undefined) {
        addNarrativeEntry(encTxtFile, encObj.hook_text_group_id, encObj.hook_text);
        delete encObj.hook_text;
      }

      const localStateSymbols = new Map();
      const createdStatesForEnc = [];
      const pendingTransForEnc = [...nestedEncTransitions];

      nestedStates.forEach((rawSt, idx) => {
        const stTransitions = Array.isArray(rawSt.transitions) ? rawSt.transitions : [];
        const stCopy = { ...rawSt, encounter_id: encId };
        delete stCopy.transitions;

        const stRef = typeof stCopy.ref === 'string' && stCopy.ref.startsWith('$') ? stCopy.ref.trim() : null;
        delete stCopy.ref;
        const suffix = sanitizeStateSuffix(
          stCopy.key || (stRef ? stRef.slice(1) : idx === 0 ? 'ENTRY' : stCopy.state_type === 'EXIT' ? 'EXIT' : 'NODE')
        );
        delete stCopy.key;

        if (!stCopy.state_id || String(stCopy.state_id).startsWith('$')) {
          const symFromId =
            typeof stCopy.state_id === 'string' && stCopy.state_id.startsWith('$')
              ? stCopy.state_id.trim()
              : null;
          const numStr = String(idx + 1).padStart(2, '0');
          const cleanSuffix = suffix.replace(/^S\d+_?/, '') || 'NODE';
          stCopy.state_id = `${encId}_S${numStr}_${cleanSuffix}`;
          if (symFromId) localStateSymbols.set(symFromId, stCopy.state_id);
        } else {
          stCopy.state_id = String(stCopy.state_id).trim().toUpperCase();
        }

        if (stRef) {
          localStateSymbols.set(stRef, stCopy.state_id);
        }
        // Also support automatic "$S01", "$S02" positional shorthands inside this encounter
        localStateSymbols.set(`$S${String(idx + 1).padStart(2, '0')}`, stCopy.state_id);

        if (!stCopy.narrative_text_group_id) {
          stCopy.narrative_text_group_id = `TXT_${stCopy.state_id}`;
        }
        if (stCopy.narrative_text !== undefined) {
          addNarrativeEntry(encTxtFile, stCopy.narrative_text_group_id, stCopy.narrative_text);
          delete stCopy.narrative_text;
        }
        if (stCopy.passive_text !== undefined) {
          if (!stCopy.passive_text_group_id) {
            stCopy.passive_text_group_id = `TXT_${stCopy.state_id}_PASSIVE`;
          }
          addNarrativeEntry(encTxtFile, stCopy.passive_text_group_id, stCopy.passive_text);
          delete stCopy.passive_text;
        }

        createdStatesForEnc.push(stCopy);
        stTransitions.forEach((tr, tIdx) => {
          pendingTransForEnc.push({
            sort_order: tr.sort_order ?? tIdx + 1,
            ...tr,
            source_state_id: stCopy.state_id,
          });
        });
      });

      // Resolve local state symbols inside encounter entry state_id, states, and transitions
      if (encObj.state_id && localStateSymbols.has(encObj.state_id)) {
        encObj.state_id = localStateSymbols.get(encObj.state_id);
      } else if (!encObj.state_id && createdStatesForEnc.length > 0) {
        encObj.state_id = createdStatesForEnc[0].state_id;
      }

      for (const st of createdStatesForEnc) {
        const resolvedSt = replaceSymbolsDeep(st, localStateSymbols);
        stagedByTable.get('encounter_states').push(resolvedSt);
      }

      const perSourceCount = new Map();
      for (const rawTr of pendingTransForEnc) {
        const resolvedTr = replaceSymbolsDeep({ ...rawTr }, localStateSymbols);
        const srcId = String(resolvedTr.source_state_id || '').trim().toUpperCase();
        resolvedTr.source_state_id = srcId;
        if (!resolvedTr.trigger_mode) resolvedTr.trigger_mode = 'PLAYER_CHOICE';
        if (!resolvedTr.complexity) resolvedTr.complexity = 'SIMPLE';

        const nextIdx = (perSourceCount.get(srcId) || 0) + 1;
        perSourceCount.set(srcId, nextIdx);
        if (!resolvedTr.transition_id) {
          resolvedTr.transition_id = `${srcId}_T${String(nextIdx).padStart(2, '0')}`;
        }
        if (resolvedTr.outcome_text !== undefined) {
          if (!resolvedTr.outcome_text_group_id) {
            resolvedTr.outcome_text_group_id = `TXT_${resolvedTr.transition_id}_OUTCOME`;
          }
          addNarrativeEntry(encTxtFile, resolvedTr.outcome_text_group_id, resolvedTr.outcome_text);
          delete resolvedTr.outcome_text;
        }
        stagedByTable.get('encounter_transitions').push(resolvedTr);
      }

      stagedByTable.get('encounters').push(encObj);
    }

    for (const st of extraStates) {
      stagedByTable.get('encounter_states').push(st);
    }
    for (const tr of extraTransitions) {
      stagedByTable.get('encounter_transitions').push(tr);
    }

    // 5. Process faction_rivalries & faction_rivalry_stances
    if (Array.isArray(rawPack.faction_rivalries)) {
      for (const rawRiv of rawPack.faction_rivalries) {
        const nestedStances = Array.isArray(rawRiv.stances) ? rawRiv.stances : [];
        const rivCopy = { ...rawRiv };
        delete rivCopy.stances;
        const rivObj = registerRefAndPk('faction_rivalries', rivCopy);
        stagedByTable.get('faction_rivalries').push(rivObj);
        for (const sc of nestedStances) {
          const code = typeof sc === 'string' ? sc : sc.stance_code;
          stagedByTable.get('faction_rivalry_stances').push({
            rivalry_id: rivObj.rivalry_id,
            stance_code: code,
          });
        }
      }
    }
    if (Array.isArray(rawPack.faction_rivalry_stances)) {
      for (const s of rawPack.faction_rivalry_stances) {
        stagedByTable.get('faction_rivalry_stances').push(s);
      }
    }

    // 6. Merge explicit top-level narratives object
    if (rawPack.narratives && typeof rawPack.narratives === 'object') {
      const resolvedNarratives = replaceSymbolsDeep(rawPack.narratives, symbolMap);
      for (const [relFile, groups] of Object.entries(resolvedNarratives)) {
        if (!groups || typeof groups !== 'object') continue;
        for (const [gId, body] of Object.entries(groups)) {
          addNarrativeEntry(relFile, gId, body);
        }
      }
    }

    // 7. Prepare and validate all narrative .txt file merges first
    const existingNarrativeGroups = loadExistingNarrativeGroupSet();
    const preparedNarrativeFiles = [];
    let addedNarrativeGroupCount = 0;

    for (const [relFile, groupMap] of Object.entries(narrativesPatch)) {
      const cleanRel = relFile.replace(/^\/+/, '').replace(/\\/g, '/');
      const targetPath = path.join(NARRATIVES_DIR, cleanRel);
      const existingContent = fs.existsSync(targetPath)
        ? fs.readFileSync(targetPath, 'utf8')
        : '';
      const mergedContent = mergeNarrativeTxtContent(existingContent, groupMap);
      const parsed = parseNarrativeTxt(mergedContent, cleanRel);
      for (const gId of Object.keys(groupMap)) {
        const normId = String(gId).trim().toUpperCase();
        if (!parsed.has(normId)) {
          throw new Error(`Narrative group [${normId}] failed to parse in ${cleanRel}.`);
        }
        existingNarrativeGroups.add(normId);
        addedNarrativeGroupCount += 1;
      }
      preparedNarrativeFiles.push({ relFile: cleanRel, targetPath, mergedContent });
    }

    // 8. Execute validated SQLite upserts inside a deferred-FK transaction
    const countsByTable = {};
    db.run('BEGIN TRANSACTION;');
    db.run('PRAGMA defer_foreign_keys = ON;');
    try {
      for (const tableName of STATIC_CATALOG_TABLES) {
        const rows = stagedByTable.get(tableName) || [];
        if (rows.length === 0) continue;

        countsByTable[tableName] = 0;
        for (const rawRow of rows) {
          const symbolResolved = replaceSymbolsDeep(rawRow, symbolMap);
          // Validate schema types, enums, ID domains, and JSON columns; defer FKs until COMMIT
          const normalized = crud.validateAndNormalize(tableName, symbolResolved, {
            deferForeignKeys: true,
          });
          upsertNormalizedRow(db, tableName, normalized);
          countsByTable[tableName] += 1;
        }
      }
      db.run('COMMIT;');
    } catch (txErr) {
      db.run('ROLLBACK;');
      throw txErr;
    }

    // 9. Rebuild indexes and verify full SQLite integrity + strict FK graph
    db.run('REINDEX;');
    if (!db.checkIntegrity()) {
      throw new Error('SQLite PRAGMA integrity_check failed after applying pack.');
    }
    const fkViolations = db.checkForeignKeys();
    if (fkViolations.length > 0) {
      throw new Error(
        `SQLite PRAGMA foreign_key_check reported ${fkViolations.length} violation(s): ${JSON.stringify(fkViolations.slice(0, 5))}`
      );
    }

    // Verify all newly staged encounter/state narrative text group IDs exist
    const missingTxt = [];
    for (const enc of stagedByTable.get('encounters')) {
      const resolved = replaceSymbolsDeep(enc, symbolMap);
      if (resolved.hook_text_group_id && !existingNarrativeGroups.has(resolved.hook_text_group_id)) {
        missingTxt.push(`${resolved.encounter_id}.hook -> [${resolved.hook_text_group_id}]`);
      }
    }
    for (const st of stagedByTable.get('encounter_states')) {
      const resolved = replaceSymbolsDeep(st, symbolMap);
      if (
        resolved.narrative_text_group_id &&
        !existingNarrativeGroups.has(resolved.narrative_text_group_id)
      ) {
        missingTxt.push(`${resolved.state_id} -> [${resolved.narrative_text_group_id}]`);
      }
    }
    if (missingTxt.length > 0) {
      throw new Error(
        `Pack references undefined narrative text group(s): ${missingTxt.join(', ')}. Include inline "hook_text"/"narrative_text" or a "narratives" block.`
      );
    }

    // 10. Commit files to disk unless --dry-run
    let nextManifestVersion = null;
    if (!dryRun) {
      for (const nf of preparedNarrativeFiles) {
        fs.mkdirSync(path.dirname(nf.targetPath), { recursive: true });
        fs.writeFileSync(nf.targetPath, nf.mergedContent, 'utf8');
      }

      const outBytes = Buffer.from(db.exportBinary());
      const tmpDbPath = `${DB_PATH}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpDbPath, outBytes);
      fs.renameSync(tmpDbPath, DB_PATH);

      const curManifest = loadJsonIfExists(MANIFEST_PATH, { version: 1 });
      nextManifestVersion = Math.max(1, Number(curManifest.version || 1)) + 1;
      const updatedManifest = {
        version: nextManifestVersion,
        updatedAt: new Date().toISOString(),
        lastPack: packName,
      };
      fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(updatedManifest, null, 2)}\n`, 'utf8');
    }

    const resolvedSymbolsObj = Object.fromEntries(symbolMap.entries());
    console.log(
      JSON.stringify(
        {
          ok: true,
          dryRun,
          pack: packName,
          allocatedSymbols: resolvedSymbolsObj,
          upserted: countsByTable,
          narrativeFiles: preparedNarrativeFiles.map((f) => f.relFile),
          narrativeGroupsValidated: addedNarrativeGroupCount,
          manifestVersion: nextManifestVersion,
        },
        null,
        2
      )
    );
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error('[apply_content_pack] Error:', err.message);
  process.exit(1);
});
