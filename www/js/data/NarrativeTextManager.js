/**
 * Dynamic Narrative .txt Manager
 * Layer: data/ (depends only on core/; zero DOM calls)
 *
 * Loads story texts from .txt files:
 *   - Encounter files: ./data/narratives/encounters/<ENCOUNTER_ID>.txt
 *   - Shared files   : ./data/narratives/atmosphere.txt, ./data/narratives/catalog.txt
 */

import { IdValidator } from '../core/IdValidator.js';

export const DEFAULT_NARRATIVES_BASE = './data/narratives';

const RE_SECTION_HEADER = /^\[([A-Za-z0-9_\-\s]+)\]$/;
const RE_DIRECTIVE = /^@([a-zA-Z_]+)\s+(.+)$/;

export function parseNarrativeTxt(rawText) {
  const groups = new Map();
  if (!rawText || typeof rawText !== 'string') {
    return groups;
  }

  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  let currentGroupId = null;
  let currentVariant = null;

  const flushVariant = () => {
    if (!currentGroupId || !currentVariant) return;
    const body = currentVariant.bodyLines.join('\n').trim();
    if (body.length > 0) {
      if (!groups.has(currentGroupId)) {
        groups.set(currentGroupId, []);
      }
      groups.get(currentGroupId).push({
        conditions: currentVariant.conditions,
        priority: currentVariant.priority,
        weight: currentVariant.weight,
        chance: currentVariant.chance,
        body,
      });
    }
    currentVariant = null;
  };

  const startVariant = () => {
    currentVariant = {
      conditions: [],
      priority: 0,
      weight: 1,
      chance: 100,
      bodyLines: [],
      inBody: false,
    };
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('#')) continue;

    const headerMatch = RE_SECTION_HEADER.exec(trimmed);
    if (headerMatch) {
      flushVariant();
      currentGroupId = IdValidator.normalize(headerMatch[1]);
      startVariant();
      continue;
    }

    if (!currentGroupId) continue;

    if (trimmed === '---') {
      flushVariant();
      startVariant();
      continue;
    }

    if (!currentVariant) startVariant();

    if (!currentVariant.inBody && trimmed.startsWith('@')) {
      const dirMatch = RE_DIRECTIVE.exec(trimmed);
      if (dirMatch) {
        const key = dirMatch[1].toLowerCase();
        const val = dirMatch[2].trim();
        if (key === 'when') {
          currentVariant.conditions.push(val);
        } else if (key === 'priority') {
          const p = Number(val);
          if (!Number.isNaN(p)) currentVariant.priority = p;
        } else if (key === 'weight') {
          const w = Number(val);
          if (!Number.isNaN(w) && w > 0) currentVariant.weight = w;
        } else if (key === 'chance') {
          const c = Number(val.replace(/%$/, '').trim());
          if (!Number.isNaN(c)) currentVariant.chance = Math.max(0, Math.min(100, c));
        }
        continue;
      }
    }

    if (!currentVariant.inBody && trimmed === '') continue;

    currentVariant.inBody = true;
    currentVariant.bodyLines.push(rawLine);
  }

  flushVariant();
  return groups;
}

function resolveContextValue(ctx, keyPath) {
  if (!ctx || !keyPath) return undefined;
  const k = keyPath.trim();

  if (k === 'weather' || k === 'current_weather') return ctx.weather ?? ctx.current_weather ?? '';
  if (k === 'previous_weather' || k === 'prev_weather') return ctx.previous_weather ?? ctx.prev_weather ?? '';
  if (k === 'time_of_day' || k === 'current_time_of_day') return ctx.time_of_day ?? ctx.current_time_of_day ?? '';
  if (k === 'previous_time_of_day' || k === 'prev_time_of_day') return ctx.previous_time_of_day ?? ctx.prev_time_of_day ?? '';
  if (k === 'environment' || k === 'current_environment_key') return ctx.environment ?? ctx.current_environment_key ?? '';

  if (k.startsWith('var.') || k.startsWith('vars.')) {
    const sub = k.replace(/^vars?\./, '');
    const bag = ctx.vars || ctx.local_vars || {};
    return bag[sub];
  }

  if (k.includes('.')) {
    return k.split('.').reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), ctx);
  }

  return ctx[k];
}

export function evaluateCondition(expr, ctx = {}) {
  const trimmed = String(expr || '').trim();
  if (!trimmed) return true;

  const worldTags = new Set(
    (ctx.world_tags || ctx.worldTags || []).map((t) => String(t).trim().toUpperCase())
  );
  const resolvedEncounters = new Set(
    (ctx.resolved_encounters || ctx.resolvedEncounters || []).map((e) => String(e).trim().toUpperCase())
  );

  if (/^!?tag:/i.test(trimmed)) {
    const negated = trimmed.startsWith('!');
    const tag = trimmed.replace(/^!?tag:/i, '').trim().toUpperCase();
    const has = worldTags.has(tag);
    return negated ? !has : has;
  }

  if (/^!?resolved:/i.test(trimmed)) {
    const negated = trimmed.startsWith('!');
    const enc = trimmed.replace(/^!?resolved:/i, '').trim().toUpperCase();
    const has = resolvedEncounters.has(enc);
    return negated ? !has : has;
  }

  const inMatch = /^([a-zA-Z0-9_.]+)\s+(not\s+in|in)\s+\[([^\]]*)\]$/i.exec(trimmed);
  if (inMatch) {
    const actual = String(resolveContextValue(ctx, inMatch[1]) ?? '').trim().toUpperCase();
    const isNotIn = inMatch[2].toLowerCase().includes('not');
    const items = inMatch[3]
      .split(',')
      .map((s) => s.trim().replace(/^['"]|['"]$/g, '').toUpperCase())
      .filter(Boolean);
    const found = items.includes(actual);
    return isNotIn ? !found : found;
  }

  const cmpMatch = /^([a-zA-Z0-9_.]+)\s*(>=|<=|!=|=|>|<)\s*(.+)$/.exec(trimmed);
  if (cmpMatch) {
    const leftVal = resolveContextValue(ctx, cmpMatch[1]);
    const op = cmpMatch[2];
    const rawRight = cmpMatch[3].trim().replace(/^['"]|['"]$/g, '');

    if (op === '>' || op === '<' || op === '>=' || op === '<=') {
      const lNum = Number(leftVal);
      const rNum = Number(rawRight);
      if (Number.isNaN(lNum) || Number.isNaN(rNum)) return false;
      if (op === '>') return lNum > rNum;
      if (op === '<') return lNum < rNum;
      if (op === '>=') return lNum >= rNum;
      if (op === '<=') return lNum <= rNum;
    }

    const leftNorm = String(leftVal ?? '').trim().toUpperCase();
    const rightNorm = rawRight.toUpperCase();
    if (op === '=') return leftNorm === rightNorm;
    if (op === '!=') return leftNorm !== rightNorm;
  }

  return Boolean(resolveContextValue(ctx, trimmed));
}

function expandChanceClauses(text, rng, rolls) {
  let result = text;
  let guard = 0;

  while (guard < 50) {
    guard += 1;
    const startIdx = result.indexOf('{{?');
    if (startIdx === -1) break;

    let depth = 0;
    let endIdx = -1;
    for (let i = startIdx; i < result.length - 1; i++) {
      if (result[i] === '{' && result[i + 1] === '{') {
        depth += 1;
        i += 1;
      } else if (result[i] === '}' && result[i + 1] === '}') {
        depth -= 1;
        i += 1;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }
    if (endIdx === -1) break;

    const inner = result.slice(startIdx + 3, endIdx - 1);
    const colonIdx = inner.indexOf(':');
    if (colonIdx === -1) break;

    const pctStr = inner.slice(0, colonIdx).replace(/%$/, '').trim();
    const body = inner.slice(colonIdx + 1);
    const pct = Number(pctStr);
    const roll = rng() * 100;
    const triggered = !Number.isNaN(pct) && roll < pct;

    rolls.push({
      type: 'inline_chance',
      chance: pct,
      roll: Math.round(roll * 10) / 10,
      triggered,
      preview: body.slice(0, 40),
    });

    const replacement = triggered ? body : '';
    result = result.slice(0, startIdx) + replacement + result.slice(endIdx + 1);
  }

  return result;
}

function expandChoicePools(text, rng, rolls) {
  let result = text;
  let guard = 0;
  const poolRegex = /\{([^{}]+\|[^{}]+)\}/;

  while (guard < 50) {
    guard += 1;
    const match = poolRegex.exec(result);
    if (!match) break;

    const options = match[1].split('|');
    const chosenIdx = Math.min(options.length - 1, Math.floor(rng() * options.length));
    const chosen = options[chosenIdx];
    rolls.push({
      type: 'inline_pool',
      optionsCount: options.length,
      chosen,
    });

    result = result.slice(0, match.index) + chosen + result.slice(match.index + match[0].length);
  }

  return result;
}

function tidyRenderedText(text) {
  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([.,!?;:])/g, '$1')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export class NarrativeTextManager {
  constructor(options = {}) {
    this._basePath = (options.basePath || DEFAULT_NARRATIVES_BASE).replace(/\/+$/, '');
    this._customFetchText = typeof options.fetchText === 'function' ? options.fetchText : null;
    this._rng = typeof options.rng === 'function' ? options.rng : () => Math.random();

    this._encounterCache = new Map();
    this._sharedGroups = new Map();
    this._sharedLoaded = false;
  }

  async loadSharedFiles(forceReload = false) {
    if (this._sharedLoaded && !forceReload) return;
    if (forceReload) this._sharedGroups.clear();
    for (const file of ['atmosphere.txt', 'catalog.txt']) {
      const raw = await this._loadTextFile(file);
      if (raw) this.registerSharedText(raw);
    }
    this._sharedLoaded = true;
  }

  registerSharedText(rawText) {
    const parsed = parseNarrativeTxt(rawText);
    for (const [groupId, variants] of parsed.entries()) {
      const existing = this._sharedGroups.get(groupId) || [];
      this._sharedGroups.set(groupId, [...existing, ...variants]);
    }
  }

  registerEncounterText(encounterId, rawText) {
    const encId = IdValidator.normalize(encounterId, { domain: 'ENCOUNTER' });
    this._encounterCache.set(encId, parseNarrativeTxt(rawText));
  }

  async loadEncounterFile(encounterId, forceReload = false) {
    const encId = IdValidator.normalize(encounterId, { domain: 'ENCOUNTER' });
    if (this._encounterCache.has(encId) && !forceReload) {
      return this._encounterCache.get(encId);
    }
    const raw = await this._loadTextFile(`encounters/${encId}.txt`);
    const parsed = raw ? parseNarrativeTxt(raw) : new Map();
    this._encounterCache.set(encId, parsed);
    return parsed;
  }

  clearCache() {
    this._encounterCache.clear();
    this._sharedGroups.clear();
    this._sharedLoaded = false;
  }

  async getEncounterText(encounterId, textGroupId, context = {}, options = {}) {
    await this.loadSharedFiles();
    const encMap = encounterId ? await this.loadEncounterFile(encounterId) : new Map();
    return this.resolveFromMaps(textGroupId, context, {
      primaryMap: encMap,
      rng: options.rng || this._rng,
    });
  }

  resolveFromMaps(textGroupId, context = {}, options = {}) {
    const groupId = IdValidator.normalize(textGroupId);
    const rng = options.rng || this._rng;
    const primaryMap = options.primaryMap || new Map();
    const visitedGroups = options.visitedGroups || new Set();
    const rolls = [];

    if (visitedGroups.has(groupId)) {
      return { text: '', found: false, groupId, variantIndex: -1, matchedCount: 0, priority: null, rolls };
    }

    const candidates = [
      ...(primaryMap.get(groupId) || []),
      ...(this._sharedGroups.get(groupId) || []),
    ];

    if (candidates.length === 0) {
      return { text: `[MISSING TEXT: ${groupId}]`, found: false, groupId, variantIndex: -1, matchedCount: 0, priority: null, rolls };
    }

    const eligible = [];
    candidates.forEach((variant, idx) => {
      if (!variant.conditions.every((c) => evaluateCondition(c, context))) return;
      if (variant.chance < 100) {
        const roll = rng() * 100;
        const passed = roll < variant.chance;
        rolls.push({ type: 'variant_chance', variantIndex: idx, chance: variant.chance, roll: Math.round(roll * 10) / 10, triggered: passed });
        if (!passed) return;
      }
      eligible.push({ variant, idx });
    });

    if (eligible.length === 0) {
      return { text: '', found: true, groupId, variantIndex: -1, matchedCount: 0, priority: null, rolls };
    }

    const topPriority = Math.max(...eligible.map((e) => e.variant.priority));
    const topTier = eligible.filter((e) => e.variant.priority === topPriority);

    const totalWeight = topTier.reduce((sum, e) => sum + e.variant.weight, 0);
    let cursor = rng() * totalWeight;
    let picked = topTier[0];
    for (const entry of topTier) {
      cursor -= entry.variant.weight;
      if (cursor <= 0) {
        picked = entry;
        break;
      }
    }

    const nextVisited = new Set(visitedGroups);
    nextVisited.add(groupId);

    let rendered = picked.variant.body;
    rendered = expandChanceClauses(rendered, rng, rolls);
    rendered = rendered.replace(/\{\{@([A-Za-z0-9_]+)\}\}/g, (_, refGroupId) => {
      const sub = this.resolveFromMaps(refGroupId, context, { primaryMap, rng, visitedGroups: nextVisited });
      rolls.push(...sub.rolls);
      return sub.found ? sub.text : '';
    });
    rendered = expandChoicePools(rendered, rng, rolls);
    rendered = rendered.replace(/\{\{([a-zA-Z0-9_.]+)\}\}/g, (_, varName) => {
      const val = resolveContextValue(context, varName);
      return val === undefined || val === null ? '' : String(val);
    });

    return {
      text: tidyRenderedText(rendered),
      found: true,
      groupId,
      variantIndex: picked.idx,
      matchedCount: eligible.length,
      priority: topPriority,
      rolls,
    };
  }

  async _loadTextFile(relativePath) {
    if (this._customFetchText) return await this._customFetchText(relativePath);

    if (typeof fetch === 'function' && !this._basePath.includes(':\\')) {
      try {
        const res = await fetch(`${this._basePath}/${relativePath}`, { cache: 'no-cache' });
        if (!res.ok) return null;
        return await res.text();
      } catch {
        return null;
      }
    }

    if (typeof process !== 'undefined' && process.versions?.node) {
      const fsMod = await import('node:fs');
      const pathMod = await import('node:path');
      const fs = fsMod.default || fsMod;
      const path = pathMod.default || pathMod;
      const fullPath = path.resolve(this._basePath, relativePath);
      return fs.existsSync(fullPath) ? fs.readFileSync(fullPath, 'utf8') : null;
    }

    return null;
  }
}

export default NarrativeTextManager;
