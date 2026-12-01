/**
 * Story Arc Graph Builder & Path-Blocking Simulator
 * Layer: devtools/ (depends only on core/ and data/; zero DOM calls)
 *
 * Reads story_arcs, encounters, encounter_states, and encounter_transitions
 * from SQLite and produces:
 * 1. Arc Overview Graph (Encounters + tag unlock/block edges + dependency layout).
 * 2. Encounter State Machine Graph (States + success/fail/timeout transitions + reachability).
 * 3. Path Simulation evaluation (which encounters/states are opened vs. blocked when choices/tags are taken).
 */

function safeParseJson(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') {
    return fallback;
  }
  if (typeof raw !== 'string') {
    return raw;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * Recursively extract world tags granted or removed by a payload JSON object.
 * Supports common payload conventions:
 *   grant_tags, add_tags, world_tags, set_world_tags, tags (string[] or { tag_key }[]),
 *   and remove_tags / clear_tags.
 * @param {any} rawPayload
 * @returns {{ granted: string[], removed: string[] }}
 */
export function extractTagsFromPayload(rawPayload) {
  const payload = safeParseJson(rawPayload, null);
  const granted = new Set();
  const removed = new Set();

  if (!payload || typeof payload !== 'object') {
    return { granted: [], removed: [] };
  }

  const collect = (arr, targetSet) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (typeof item === 'string' && item.trim()) {
        targetSet.add(item.trim().toUpperCase());
      } else if (item && typeof item === 'object') {
        const key = item.tag_key || item.tag || item.key || item.id;
        if (typeof key === 'string' && key.trim()) {
          targetSet.add(key.trim().toUpperCase());
        }
      }
    }
  };

  collect(payload.grant_tags, granted);
  collect(payload.add_tags, granted);
  collect(payload.world_tags, granted);
  collect(payload.set_world_tags, granted);
  collect(payload.tags, granted);
  if (typeof payload.granted_tag === 'string' && payload.granted_tag.trim()) {
    granted.add(payload.granted_tag.trim().toUpperCase());
  }

  collect(payload.remove_tags, removed);
  collect(payload.clear_tags, removed);

  return {
    granted: Array.from(granted),
    removed: Array.from(removed),
  };
}

function normalizeTagList(raw) {
  const parsed = safeParseJson(raw, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((item) => {
      if (typeof item === 'string') return item.trim().toUpperCase();
      if (item && typeof item === 'object') {
        return String(item.tag_key || item.tag || item.key || '').trim().toUpperCase();
      }
      return '';
    })
    .filter(Boolean);
}

export class StoryGraphService {
  /**
   * @param {import('../data/DatabaseConnection.js').DatabaseConnection} db
   */
  constructor(db) {
    if (!db) {
      throw new Error('StoryGraphService requires an initialized DatabaseConnection.');
    }
    this._db = db;
  }

  /**
   * List all story arcs for the selector dropdown.
   */
  listStoryArcs() {
    return this._db.query(`SELECT * FROM story_arcs ORDER BY arc_id ASC;`);
  }

  /**
   * List encounters optionally filtered by arc_id.
   * @param {string|null} [arcId=null]
   */
  listEncounters(arcId = null) {
    if (arcId && arcId !== '__ALL__') {
      if (arcId === '__UNASSIGNED__') {
        return this._db.query(`SELECT * FROM encounters WHERE arc_id IS NULL ORDER BY encounter_id ASC;`);
      }
      return this._db.query(`SELECT * FROM encounters WHERE arc_id = ? ORDER BY encounter_id ASC;`, [arcId]);
    }
    return this._db.query(`SELECT * FROM encounters ORDER BY encounter_id ASC;`);
  }

  /**
   * Compute all tags granted or removed anywhere inside an encounter's states and transitions.
   * @param {string} encounterId
   */
  getEncounterTagProfile(encounterId) {
    const states = this._db.query(
      `SELECT * FROM encounter_states WHERE encounter_id = ? ORDER BY state_id ASC;`,
      [encounterId]
    );
    const stateIds = states.map((s) => s.state_id);

    const granted = new Set();
    const removed = new Set();
    const exitStatuses = new Set();

    for (const st of states) {
      const p = extractTagsFromPayload(st.on_enter_payload);
      p.granted.forEach((t) => granted.add(t));
      p.removed.forEach((t) => removed.add(t));
      if (st.exit_resolution_status) {
        exitStatuses.add(st.exit_resolution_status);
      }
    }

    let transitions = [];
    if (stateIds.length > 0) {
      const placeholders = stateIds.map(() => '?').join(', ');
      transitions = this._db.query(
        `SELECT * FROM encounter_transitions WHERE source_state_id IN (${placeholders}) ORDER BY sort_order ASC, transition_id ASC;`,
        stateIds
      );
      for (const tr of transitions) {
        const s = extractTagsFromPayload(tr.on_success_payload);
        const f = extractTagsFromPayload(tr.on_fail_payload);
        s.granted.forEach((t) => granted.add(t));
        s.removed.forEach((t) => removed.add(t));
        f.granted.forEach((t) => granted.add(t));
        f.removed.forEach((t) => removed.add(t));
      }
    }

    return {
      stateCount: states.length,
      transitionCount: transitions.length,
      grantedTags: Array.from(granted),
      removedTags: Array.from(removed),
      exitStatuses: Array.from(exitStatuses),
    };
  }

  /**
   * Build the Arc Overview Graph:
   * Nodes = encounters (with tag profiles, required/forbidden tags, state counts).
   * Edges =
   *   - 'UNLOCKS' (source grants a tag required by target)
   *   - 'BLOCKS'  (source grants a tag forbidden by target)
   * @param {string} [arcId='__ALL__']
   */
  buildArcOverviewGraph(arcId = '__ALL__') {
    const encounters = this.listEncounters(arcId);
    const nodes = [];
    const edges = [];
    const profiles = new Map();

    for (const enc of encounters) {
      const profile = this.getEncounterTagProfile(enc.encounter_id);
      profiles.set(enc.encounter_id, profile);

      const requiredTags = normalizeTagList(enc.required_world_tags);
      const forbiddenTags = normalizeTagList(enc.forbidden_world_tags);
      const allowedPrior = safeParseJson(enc.allowed_prior_statuses, []);

      nodes.push({
        id: enc.encounter_id,
        kind: 'encounter',
        table: 'encounters',
        pk: { encounter_id: enc.encounter_id },
        label: enc.encounter_id,
        subtitle: enc.location_label || enc.environment || '',
        arcId: enc.arc_id,
        rootStateId: enc.root_state_id,
        minCount: enc.min_encounter_count ?? 0,
        maxCount: enc.max_encounter_count ?? null,
        requiredTags,
        forbiddenTags,
        allowedPriorStatuses: Array.isArray(allowedPrior) ? allowedPrior : [],
        grantedTags: profile.grantedTags,
        removedTags: profile.removedTags,
        exitStatuses: profile.exitStatuses,
        stateCount: profile.stateCount,
        transitionCount: profile.transitionCount,
        raw: enc,
      });
    }

    // Build UNLOCKS and BLOCKS edges between encounters based on world tags
    for (const src of nodes) {
      if (src.grantedTags.length === 0) continue;
      for (const dst of nodes) {
        if (src.id === dst.id) continue;

        const unlockedBy = src.grantedTags.filter((t) => dst.requiredTags.includes(t));
        if (unlockedBy.length > 0) {
          edges.push({
            id: `UNLOCKS:${src.id}->${dst.id}`,
            from: src.id,
            to: dst.id,
            kind: 'UNLOCKS',
            label: `grants ${unlockedBy.join(', ')}`,
            tags: unlockedBy,
          });
        }

        const blockedBy = src.grantedTags.filter((t) => dst.forbiddenTags.includes(t));
        if (blockedBy.length > 0) {
          edges.push({
            id: `BLOCKS:${src.id}->${dst.id}`,
            from: src.id,
            to: dst.id,
            kind: 'BLOCKS',
            label: `blocks via ${blockedBy.join(', ')}`,
            tags: blockedBy,
          });
        }
      }
    }

    // Layered left-to-right layout by minCount + unlock depth
    const depthMap = new Map();
    for (const n of nodes) {
      depthMap.set(n.id, 0);
    }
    for (let pass = 0; pass < nodes.length; pass++) {
      let changed = false;
      for (const e of edges) {
        if (e.kind !== 'UNLOCKS') continue;
        const dFrom = depthMap.get(e.from) ?? 0;
        const dTo = depthMap.get(e.to) ?? 0;
        if (dTo < dFrom + 1) {
          depthMap.set(e.to, Math.min(dFrom + 1, nodes.length));
          changed = true;
        }
      }
      if (!changed) break;
    }

    const columns = new Map();
    for (const n of nodes) {
      const colIdx = depthMap.get(n.id) ?? 0;
      if (!columns.has(colIdx)) columns.set(colIdx, []);
      columns.get(colIdx).push(n);
    }

    const colWidth = 300;
    const rowHeight = 150;
    const padX = 48;
    const padY = 48;
    const nodeWidth = 230;
    const nodeHeight = 104;

    let maxX = 640;
    let maxY = 380;

    for (const [colIdx, colNodes] of Array.from(columns.entries()).sort((a, b) => a[0] - b[0])) {
      colNodes.sort((a, b) => (a.minCount - b.minCount) || a.id.localeCompare(b.id));
      colNodes.forEach((node, rowIdx) => {
        node.x = padX + colIdx * colWidth;
        node.y = padY + rowIdx * rowHeight;
        node.width = nodeWidth;
        node.height = nodeHeight;
        maxX = Math.max(maxX, node.x + nodeWidth + padX);
        maxY = Math.max(maxY, node.y + nodeHeight + padY);
      });
    }

    return {
      mode: 'ARC_OVERVIEW',
      arcId,
      nodes,
      edges,
      canvasWidth: maxX,
      canvasHeight: maxY,
    };
  }

  /**
   * Build the Encounter State Machine Graph for one encounter:
   * Nodes = encounter_states (plus any dangling target state placeholders if broken).
   * Edges = encounter_transitions (SUCCESS, FAIL) and on_timeout_state_id (TIMEOUT).
   * @param {string} encounterId
   */
  buildEncounterStateGraph(encounterId) {
    const encounter = this._db.queryOne(
      `SELECT * FROM encounters WHERE encounter_id = ?;`,
      [encounterId]
    );
    if (!encounter) {
      return {
        mode: 'ENCOUNTER_STATES',
        encounterId,
        encounter: null,
        nodes: [],
        edges: [],
        warnings: [`Encounter "${encounterId}" not found.`],
        canvasWidth: 640,
        canvasHeight: 360,
      };
    }

    const states = this._db.query(
      `SELECT * FROM encounter_states WHERE encounter_id = ? ORDER BY state_id ASC;`,
      [encounterId]
    );
    const stateMap = new Map();
    const nodes = [];
    const edges = [];
    const warnings = [];

    for (const st of states) {
      const enterTags = extractTagsFromPayload(st.on_enter_payload);
      const node = {
        id: st.state_id,
        kind: 'state',
        table: 'encounter_states',
        pk: { state_id: st.state_id },
        label: st.state_id,
        stateType: st.state_type,
        isRoot: st.state_id === encounter.root_state_id,
        exitResolutionStatus: st.exit_resolution_status || null,
        pressureSeconds: st.pressure_seconds ?? null,
        grantedTags: enterTags.granted,
        removedTags: enterTags.removed,
        reachable: false,
        raw: st,
      };
      stateMap.set(st.state_id, node);
      nodes.push(node);
    }

    // Timeout edges
    for (const st of states) {
      if (st.on_timeout_state_id) {
        if (!stateMap.has(st.on_timeout_state_id)) {
          warnings.push(`State "${st.state_id}" timeout targets missing state "${st.on_timeout_state_id}".`);
        } else {
          edges.push({
            id: `TIMEOUT:${st.state_id}->${st.on_timeout_state_id}`,
            from: st.state_id,
            to: st.on_timeout_state_id,
            kind: 'TIMEOUT',
            label: st.pressure_seconds ? `timeout (${st.pressure_seconds}s)` : 'timeout',
            grantedTags: [],
            removedTags: [],
          });
        }
      }
    }

    // Transition edges
    const stateIds = states.map((s) => s.state_id);
    if (stateIds.length > 0) {
      const placeholders = stateIds.map(() => '?').join(', ');
      const transitions = this._db.query(
        `SELECT * FROM encounter_transitions WHERE source_state_id IN (${placeholders}) ORDER BY sort_order ASC, transition_id ASC;`,
        stateIds
      );

      for (const tr of transitions) {
        const shortChoice = tr.choice_text
          ? tr.choice_text.length > 32
            ? `${tr.choice_text.slice(0, 29)}...`
            : tr.choice_text
          : tr.trigger_mode;

        const worldTagConds = safeParseJson(tr.world_tag_conditions, null);
        const itemConds = safeParseJson(tr.item_conditions, null);
        const skillCheck = safeParseJson(tr.skill_check, null);

        if (tr.on_success_target_state_id) {
          if (!stateMap.has(tr.on_success_target_state_id)) {
            warnings.push(`Transition "${tr.transition_id}" success targets missing state "${tr.on_success_target_state_id}".`);
          } else {
            const tags = extractTagsFromPayload(tr.on_success_payload);
            edges.push({
              id: `SUCCESS:${tr.transition_id}`,
              transitionId: tr.transition_id,
              table: 'encounter_transitions',
              pk: { transition_id: tr.transition_id },
              from: tr.source_state_id,
              to: tr.on_success_target_state_id,
              kind: 'SUCCESS',
              label: shortChoice,
              choiceText: tr.choice_text || '',
              triggerMode: tr.trigger_mode,
              skillCheck,
              worldTagConditions: worldTagConds,
              itemConditions: itemConds,
              grantedTags: tags.granted,
              removedTags: tags.removed,
              raw: tr,
            });
          }
        }

        if (tr.on_fail_target_state_id) {
          if (!stateMap.has(tr.on_fail_target_state_id)) {
            warnings.push(`Transition "${tr.transition_id}" fail targets missing state "${tr.on_fail_target_state_id}".`);
          } else {
            const tags = extractTagsFromPayload(tr.on_fail_payload);
            edges.push({
              id: `FAIL:${tr.transition_id}`,
              transitionId: tr.transition_id,
              table: 'encounter_transitions',
              pk: { transition_id: tr.transition_id },
              from: tr.source_state_id,
              to: tr.on_fail_target_state_id,
              kind: 'FAIL',
              label: `FAIL: ${shortChoice}`,
              choiceText: tr.choice_text || '',
              triggerMode: tr.trigger_mode,
              skillCheck,
              worldTagConditions: worldTagConds,
              itemConditions: itemConds,
              grantedTags: tags.granted,
              removedTags: tags.removed,
              raw: tr,
            });
          }
        }
      }
    }

    // BFS reachability & column layout starting from root_state_id
    const depthMap = new Map();
    const queue = [];
    if (stateMap.has(encounter.root_state_id)) {
      depthMap.set(encounter.root_state_id, 0);
      stateMap.get(encounter.root_state_id).reachable = true;
      queue.push(encounter.root_state_id);
    } else if (nodes.length > 0) {
      warnings.push(`Root state "${encounter.root_state_id}" does not exist in encounter_states.`);
    }

    while (queue.length > 0) {
      const cur = queue.shift();
      const curDepth = depthMap.get(cur) ?? 0;
      for (const e of edges) {
        if (e.from !== cur) continue;
        if (!depthMap.has(e.to)) {
          depthMap.set(e.to, curDepth + 1);
          const targetNode = stateMap.get(e.to);
          if (targetNode) targetNode.reachable = true;
          queue.push(e.to);
        }
      }
    }

    const maxReachDepth = Math.max(0, ...Array.from(depthMap.values()));
    const columns = new Map();
    for (const n of nodes) {
      const colIdx = depthMap.has(n.id) ? depthMap.get(n.id) : maxReachDepth + 1;
      if (!n.reachable) {
        warnings.push(`State "${n.id}" is unreachable from root state "${encounter.root_state_id}".`);
      }
      if (!columns.has(colIdx)) columns.set(colIdx, []);
      columns.get(colIdx).push(n);
    }

    const colWidth = 310;
    const rowHeight = 140;
    const padX = 48;
    const padY = 48;
    const nodeWidth = 235;
    const nodeHeight = 92;

    let maxX = 640;
    let maxY = 360;

    for (const [colIdx, colNodes] of Array.from(columns.entries()).sort((a, b) => a[0] - b[0])) {
      colNodes.forEach((node, rowIdx) => {
        node.x = padX + colIdx * colWidth;
        node.y = padY + rowIdx * rowHeight;
        node.width = nodeWidth;
        node.height = nodeHeight;
        maxX = Math.max(maxX, node.x + nodeWidth + padX);
        maxY = Math.max(maxY, node.y + nodeHeight + padY);
      });
    }

    return {
      mode: 'ENCOUNTER_STATES',
      encounterId,
      encounter,
      nodes,
      edges,
      warnings,
      canvasWidth: maxX,
      canvasHeight: maxY,
    };
  }

  /**
   * Evaluate which encounters in an arc graph are AVAILABLE, COMPLETED, LOCKED (missing required tags),
   * or BLOCKED (forbidden tag active) given a simulated set of world tags and completed encounter IDs.
   * @param {Object} arcGraph
   * @param {{ activeTags?: string[], completedEncounters?: string[] }} simState
   */
  evaluateArcSimulation(arcGraph, simState = {}) {
    const activeTags = new Set((simState.activeTags || []).map((t) => String(t).toUpperCase()));
    const completed = new Set(simState.completedEncounters || []);
    const statuses = {};

    for (const node of arcGraph.nodes) {
      const blockingTags = node.forbiddenTags.filter((t) => activeTags.has(t));
      const missingTags = node.requiredTags.filter((t) => !activeTags.has(t));

      if (completed.has(node.id)) {
        statuses[node.id] = {
          status: 'COMPLETED',
          reason: 'Simulated as completed',
          blockingTags,
          missingTags,
        };
      } else if (blockingTags.length > 0) {
        statuses[node.id] = {
          status: 'BLOCKED',
          reason: `Blocked by forbidden tag(s): ${blockingTags.join(', ')}`,
          blockingTags,
          missingTags,
        };
      } else if (missingTags.length > 0) {
        statuses[node.id] = {
          status: 'LOCKED',
          reason: `Requires tag(s): ${missingTags.join(', ')}`,
          blockingTags,
          missingTags,
        };
      } else {
        statuses[node.id] = {
          status: 'AVAILABLE',
          reason: 'All tag prerequisites satisfied',
          blockingTags: [],
          missingTags: [],
        };
      }
    }

    return statuses;
  }

  /**
   * Evaluate state reachability from the current simulated state in an Encounter State Machine.
   * Shows which states are VISITED, CURRENT, REACHABLE next, or BYPASSED (no longer reachable forward).
   * @param {Object} stateGraph
   * @param {{ currentStateId?: string, visitedStates?: string[] }} simState
   */
  evaluateStateSimulation(stateGraph, simState = {}) {
    const currentId = simState.currentStateId || stateGraph.encounter?.root_state_id || null;
    const visited = new Set(simState.visitedStates || (currentId ? [currentId] : []));

    // Forward BFS from currentId to find still-reachable states
    const forwardReachable = new Set();
    if (currentId) {
      const queue = [currentId];
      forwardReachable.add(currentId);
      while (queue.length > 0) {
        const cur = queue.shift();
        for (const e of stateGraph.edges) {
          if (e.from === cur && !forwardReachable.has(e.to)) {
            forwardReachable.add(e.to);
            queue.push(e.to);
          }
        }
      }
    }

    const statuses = {};
    for (const node of stateGraph.nodes) {
      if (node.id === currentId) {
        statuses[node.id] = { status: 'CURRENT', reason: 'Current simulated state' };
      } else if (visited.has(node.id)) {
        statuses[node.id] = { status: 'VISITED', reason: 'Already visited on this path' };
      } else if (forwardReachable.has(node.id)) {
        statuses[node.id] = { status: 'REACHABLE', reason: 'Reachable from current state' };
      } else {
        statuses[node.id] = { status: 'BYPASSED', reason: 'Blocked or bypassed by chosen path' };
      }
    }

    return statuses;
  }
}

export default StoryGraphService;
