/**
 * Controlled Game Loop & Session Run Lifecycle Engine
 * Layer: engine/ (depends only on core/ and data/; zero DOM calls)
 *
 * Implements start, stop, pause, resume, and tickStep with overlap protection.
 * Adapts behavior to active StateManager state (MAIN_MENU vs RUN_ACTIVE vs COMBAT)
 * and persists character_runs and child runtime tables cleanly to SQLite.
 */

import { GAME_STATES } from '../core/StateManager.js';
import { IdValidator } from '../core/IdValidator.js';
import {
  RARE_SNOWY_CHANCE,
  HIGH_ALTITUDE_INDICATORS,
} from '../data/world_configs.js';

function safeJsonParse(raw, fallback) {
  if (raw === null || raw === undefined) {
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

function generateRunId() {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randPart = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0');
  return `RUN_${datePart}_${randPart}`;
}

function deriveReputationTier(standing) {
  if (standing >= 50) return 'ALLIED';
  if (standing >= 20) return 'FRIENDLY';
  if (standing <= -50) return 'HOSTILE';
  if (standing <= -20) return 'UNFRIENDLY';
  return 'NEUTRAL';
}

export class GameLoop {
  /**
   * @param {Object} deps
   * @param {import('../data/DatabaseConnection.js').DatabaseConnection} deps.db
   * @param {import('../core/StateManager.js').StateManager} deps.stateManager
   * @param {import('../core/EventBus.js').EventBus} deps.eventBus
   * @param {number} [deps.tickIntervalMs=1500]
   */
  constructor({ db, stateManager, eventBus, tickIntervalMs = 1500 }) {
    if (!db) throw new Error('GameLoop requires DatabaseConnection.');
    if (!stateManager) throw new Error('GameLoop requires StateManager.');
    if (!eventBus) throw new Error('GameLoop requires EventBus.');

    this._db = db;
    this._stateManager = stateManager;
    this._eventBus = eventBus;
    this._tickIntervalMs = tickIntervalMs;

    this._timerId = null;
    this._running = false;
    this._isTicking = false;
    this._tickCount = 0;
    this._activeRunId = null;
    this._previousWeather = null;
    this._previousTimeOfDay = null;
    this._instanceCounter = 0;
  }

  /**
   * @returns {boolean}
   */
  isRunning() {
    return this._running;
  }

  /**
   * @returns {string|null}
   */
  getActiveRunId() {
    return this._activeRunId;
  }

  /**
   * Start the controlled periodic tick loop (uses non-overlapping setTimeout scheduling).
   */
  start() {
    if (this._running) {
      return;
    }
    this._running = true;
    this._eventBus.emit('gameloop:started', {
      state: this._stateManager.getState(),
      intervalMs: this._tickIntervalMs,
    });
    this._scheduleNextTick();
  }

  /**
   * Stop the periodic tick loop cleanly.
   */
  stop() {
    if (this._timerId !== null) {
      clearTimeout(this._timerId);
      this._timerId = null;
    }
    if (this._running) {
      this._running = false;
      this._eventBus.emit('gameloop:stopped', {
        state: this._stateManager.getState(),
        tickCount: this._tickCount,
      });
    }
  }

  /**
   * Pause an active run (RUN_ACTIVE -> PAUSED) and suspend auto-ticks.
   */
  pause() {
    if (this._stateManager.getState() === GAME_STATES.RUN_ACTIVE) {
      this._stateManager.transition(GAME_STATES.PAUSED, { runId: this._activeRunId });
    }
    this.stop();
  }

  /**
   * Resume a paused run (PAUSED -> RUN_ACTIVE).
   * @param {{ autoStart?: boolean }} [options]
   */
  resume(options = {}) {
    if (this._stateManager.getState() === GAME_STATES.PAUSED) {
      this._stateManager.transition(GAME_STATES.RUN_ACTIVE, { runId: this._activeRunId });
    }
    if (options.autoStart) {
      this.start();
    }
  }

  /**
   * Enter COMBAT from RUN_ACTIVE.
   */
  enterCombat(context = {}) {
    this._stateManager.transition(GAME_STATES.COMBAT, { runId: this._activeRunId, ...context });
    if (this._activeRunId) {
      this._eventBus.emit('run:step', {
        runId: this._activeRunId,
        message: 'Entered COMBAT state.',
        ...context,
      });
    }
  }

  /**
   * Return to RUN_ACTIVE from COMBAT.
   */
  exitCombat(context = {}) {
    this._stateManager.transition(GAME_STATES.RUN_ACTIVE, { runId: this._activeRunId, ...context });
    if (this._activeRunId) {
      this._eventBus.emit('run:step', {
        runId: this._activeRunId,
        message: 'Exited COMBAT back to RUN_ACTIVE.',
        ...context,
      });
    }
  }

  /**
   * Start a new session run, initialize character_runs and child runtime tables in SQLite,
   * transition to RUN_ACTIVE, and open the Session Run .txt log via EventBus.
   * @param {Object} [options]
   * @param {string} [options.runId]
   * @param {string} [options.characterName='Wanderer']
   * @param {string} [options.backgroundId]
   * @param {string} [options.difficulty='NORMAL']
   * @param {string|null} [options.profileId=null]
   * @returns {Promise<Record<string, any>>}
   */
  async startRun(options = {}) {
    const runId = IdValidator.normalize(options.runId || generateRunId(), { domain: 'RUN' });
    const characterName = (options.characterName || 'Wanderer').trim();
    const difficulty = String(options.difficulty || 'NORMAL').trim().toUpperCase();
    const profileId = options.profileId
      ? IdValidator.normalize(options.profileId, { domain: 'PROFILE' })
      : null;

    // Resolve starting catalog references
    const bgRow = options.backgroundId
      ? this._db.queryOne(`SELECT * FROM character_backgrounds WHERE background_id = ?;`, [
          IdValidator.normalize(options.backgroundId, { domain: 'BACKGROUND' }),
        ])
      : this._db.queryOne(`SELECT * FROM character_backgrounds ORDER BY background_id ASC LIMIT 1;`);

    if (!bgRow) {
      throw new Error('Cannot start run: no character_backgrounds found in SQLite. Seed catalog first.');
    }

    const timeRow = this._db.queryOne(`SELECT * FROM world_time_cycles ORDER BY sort_order ASC LIMIT 1;`);
    if (!timeRow) {
      throw new Error('Cannot start run: no world_time_cycles found in SQLite.');
    }

    const weatherRow = this._db.queryOne(`SELECT * FROM world_weathers ORDER BY weather_key ASC LIMIT 1;`);
    if (!weatherRow) {
      throw new Error('Cannot start run: no world_weathers found in SQLite.');
    }

    const envRow = this._db.queryOne(`SELECT * FROM world_environments ORDER BY environment_key ASC LIMIT 1;`);
    const firstEncounter = this._db.queryOne(`SELECT * FROM encounters ORDER BY encounter_id ASC LIMIT 1;`);
    const firstState = firstEncounter
      ? this._db.queryOne(
          `SELECT * FROM encounter_states
           WHERE encounter_id = ?
           ORDER BY CASE WHEN state_id = ? THEN 0 ELSE 1 END, state_id ASC
           LIMIT 1;`,
          [firstEncounter.encounter_id, firstEncounter.state_id || '']
        )
      : null;

    const activeEncounterId = firstEncounter && firstState ? firstEncounter.encounter_id : null;
    const activeStateId = firstEncounter && firstState ? firstState.state_id : null;

    const stats = safeJsonParse(bgRow.base_stats, {});
    const startingItems = safeJsonParse(bgRow.starting_items, []);
    const startingTags = safeJsonParse(bgRow.starting_tags, []);
    const factions = this._db.query(`SELECT * FROM factions ORDER BY faction_id ASC;`);

    this._db.transaction(() => {
      // 1. Insert character_runs
      this._db.run(
        `INSERT INTO character_runs
          (run_id, character_name, background_id, difficulty, roll_penalty, encounter_count,
           time_of_day_key, time_accumulator, weather_key, weather_accumulator,
           weather_threshold, encounter_id, state_id, active_local_vars,
           hp_current, hp_max, remnants, spirit_threat,
           stat_str, stat_dex, stat_con, stat_int, stat_wis, stat_cha,
           environment_key, profile_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          runId,
          characterName,
          bgRow.background_id,
          difficulty,
          0,
          0,
          timeRow.time_of_day_key,
          0,
          weatherRow.weather_key,
          0,
          options.weatherThreshold ?? 40,
          activeEncounterId,
          activeStateId,
          '{}',
          bgRow.base_hp,
          bgRow.base_hp,
          bgRow.base_coins ?? 0,
          0,
          stats.str ?? 10,
          stats.dex ?? 10,
          stats.con ?? 10,
          stats.int ?? 10,
          stats.wis ?? 10,
          stats.cha ?? 10,
          envRow ? envRow.environment_key : null,
          profileId,
        ]
      );

      // 2. Initialize run_faction_reputations
      const nowIso = new Date().toISOString();
      for (const fac of factions) {
        const standing = fac.default_standing ?? 0;
        this._db.run(
          `INSERT INTO run_faction_reputations
            (run_id, faction_id, current_standing, reputation_tier, updated_at, marked_enemy_by_rivalry)
           VALUES (?, ?, ?, ?, ?, ?);`,
          [runId, fac.faction_id, standing, deriveReputationTier(standing), nowIso, 0]
        );
      }

      // 3. Initialize run_inventory from background starting_items (if item exists in items catalog)
      for (const rawItemId of startingItems) {
        const itemId = IdValidator.normalize(rawItemId, { domain: 'ITEM' });
        const exists = this._db.queryOne(`SELECT 1 AS ok FROM items WHERE item_id = ?;`, [itemId]);
        if (!exists) continue;
        const instanceId = this._allocateNextInstanceId();
        this._db.run(
          `INSERT INTO run_inventory
            (instance_id, run_id, item_id, quantity, is_equipped, item_flags)
           VALUES (?, ?, ?, ?, ?, ?);`,
          [instanceId, runId, itemId, 1, 0, 0]
        );
      }

      // 4. Initialize run_world_tags from background starting_tags
      for (const rawTag of startingTags) {
        const tagKey = IdValidator.normalize(rawTag, { domain: 'WORLD_TAG' });
        this._db.run(
          `INSERT INTO run_world_tags
            (run_id, tag_key, is_permanent, remaining_encounters, max_ttl, refresh_policy, encounter_id)
           VALUES (?, ?, ?, ?, ?, ?, ?);`,
          [runId, tagKey, 1, null, null, 'PERMANENT', null]
        );
      }

      // 5. Initialize run_encounter_history for initial encounter if present
      if (activeEncounterId) {
        this._db.run(
          `INSERT INTO run_encounter_history
            (run_id, encounter_id, resolution_status, times_entered, last_encounter_count, weight_multiplier_override)
           VALUES (?, ?, ?, ?, ?, ?);`,
          [runId, activeEncounterId, 'ACTIVE', 1, 0, 1.0]
        );
      }
    });

    this._activeRunId = runId;
    this._previousWeather = weatherRow.weather_key;
    this._previousTimeOfDay = timeRow.time_of_day_key;
    this._tickCount = 0;

    // Transition to RUN_ACTIVE if not already in RUN_ACTIVE
    if (this._stateManager.getState() !== GAME_STATES.RUN_ACTIVE) {
      this._stateManager.transition(GAME_STATES.RUN_ACTIVE, { runId });
    }

    const snapshot = this.getActiveRunSnapshot();
    this._eventBus.emit('run:started', {
      runId,
      characterName,
      backgroundId: bgRow.background_id,
      timeOfDay: timeRow.time_of_day_key,
      weather: weatherRow.weather_key,
      factionsInitialized: snapshot.reputations.length,
      itemsInitialized: snapshot.inventory.length,
      tagsInitialized: snapshot.worldTags.length,
    });

    await this._db.save();
    return snapshot;
  }

  /**
   * Load an existing run from character_runs into active play.
   * @param {string} runId
   * @returns {Promise<Record<string, any>>}
   */
  async loadRun(runId) {
    const normalizedRunId = IdValidator.normalize(runId, { domain: 'RUN' });
    const row = this._db.queryOne(`SELECT * FROM character_runs WHERE run_id = ?;`, [normalizedRunId]);
    if (!row) {
      throw new Error(`Run "${normalizedRunId}" not found in character_runs.`);
    }
    this._activeRunId = normalizedRunId;
    if (this._stateManager.getState() !== GAME_STATES.RUN_ACTIVE) {
      this._stateManager.transition(GAME_STATES.RUN_ACTIVE, { runId: normalizedRunId, resumed: true });
    }
    const snapshot = this.getActiveRunSnapshot();
    this._eventBus.emit('run:started', {
      runId: normalizedRunId,
      resumed: true,
      characterName: row.character_name,
      encounterCount: row.encounter_count,
    });
    return snapshot;
  }

  /**
   * Execute one controlled game loop tick, guarded against overlap.
   * @param {Object} [stepInput]
   * @param {number} [stepInput.timeCost=1]
   * @param {number} [stepInput.weatherCost=1]
   * @param {number} [stepInput.hpDelta=0]
   * @param {number} [stepInput.spiritThreatDelta=0]
   * @returns {Promise<Record<string, any>>}
   */
  async tickStep(stepInput = {}) {
    if (this._isTicking) {
      return { skipped: true, reason: 'OVERLAP_GUARD', state: this._stateManager.getState() };
    }

    this._isTicking = true;
    try {
      const state = this._stateManager.getState();

      // Non-active states do not advance turn/world ticks
      if (state !== GAME_STATES.RUN_ACTIVE && state !== GAME_STATES.COMBAT) {
        return { skipped: true, reason: `STATE_${state}`, state, tickCount: this._tickCount };
      }

      if (!this._activeRunId) {
        return { skipped: true, reason: 'NO_ACTIVE_RUN', state, tickCount: this._tickCount };
      }

      this._tickCount += 1;
      const run = this._db.queryOne(`SELECT * FROM character_runs WHERE run_id = ?;`, [this._activeRunId]);
      if (!run) {
        return { skipped: true, reason: 'RUN_MISSING', state };
      }

      if (state === GAME_STATES.COMBAT) {
        return await this._tickCombat(run, stepInput);
      }

      return await this._tickRunActive(run, stepInput);
    } finally {
      this._isTicking = false;
    }
  }

  /**
   * End the current session run, persist final state to SQLite, and transition to RUN_ENDED.
   * @param {string} [reason='COMPLETED']
   */
  async endRun(reason = 'COMPLETED') {
    this.stop();
    const runId = this._activeRunId;
    if (runId) {
      this._eventBus.emit('run:ended', { runId, reason, tickCount: this._tickCount });
    }
    if (this._stateManager.canTransition(GAME_STATES.RUN_ENDED)) {
      this._stateManager.transition(GAME_STATES.RUN_ENDED, { runId, reason });
    }
    await this._db.save();
  }

  /**
   * Reset active run pointer and return to MAIN_MENU.
   */
  async resetRun() {
    this.stop();
    const runId = this._activeRunId;
    if (runId) {
      this._eventBus.emit('run:reset', { runId, reason: 'RESET' });
    }
    this._activeRunId = null;
    this._tickCount = 0;

    if (this._stateManager.getState() === GAME_STATES.RUN_ACTIVE) {
      this._stateManager.transition(GAME_STATES.PAUSED, { reason: 'RESET' });
    }
    if (this._stateManager.canTransition(GAME_STATES.MAIN_MENU)) {
      this._stateManager.transition(GAME_STATES.MAIN_MENU, { reason: 'RESET' });
    }
    await this._db.save();
  }

  /**
   * Read the active character_runs row and all associated child runtime rows.
   * @returns {Record<string, any>|null}
   */
  getActiveRunSnapshot() {
    if (!this._activeRunId) {
      return null;
    }
    const run = this._db.queryOne(`SELECT * FROM character_runs WHERE run_id = ?;`, [this._activeRunId]);
    if (!run) {
      return null;
    }
    return {
      run,
      reputations: this._db.query(
        `SELECT * FROM run_faction_reputations WHERE run_id = ? ORDER BY faction_id ASC;`,
        [this._activeRunId]
      ),
      inventory: this._db.query(
        `SELECT * FROM run_inventory WHERE run_id = ? ORDER BY instance_id ASC;`,
        [this._activeRunId]
      ),
      conditions: this._db.query(
        `SELECT * FROM run_conditions WHERE run_id = ? ORDER BY condition_id ASC;`,
        [this._activeRunId]
      ),
      worldTags: this._db.query(
        `SELECT * FROM run_world_tags WHERE run_id = ? ORDER BY tag_key ASC;`,
        [this._activeRunId]
      ),
      encounterHistory: this._db.query(
        `SELECT * FROM run_encounter_history WHERE run_id = ? ORDER BY encounter_id ASC;`,
        [this._activeRunId]
      ),
      talents: this._db.query(
        `SELECT * FROM run_talents WHERE run_id = ? ORDER BY talent_id ASC;`,
        [this._activeRunId]
      ),
    };
  }

  /**
   * Build a dynamic storytelling context object from the active run snapshot
   * for NarrativeTextManager (includes weather, previous_weather, time_of_day,
   * previous_time_of_day, world_tags, resolved_encounters, and local vars).
   * @returns {Record<string, any>|null}
   */
  getNarrativeContext() {
    const snap = this.getActiveRunSnapshot();
    if (!snap) return null;
    const { run, worldTags, encounterHistory } = snap;
    const curWeather = run.weather_key ?? run.current_weather ?? '';
    const curTime = run.time_of_day_key ?? run.current_time_of_day ?? '';
    const curEnv = run.environment_key ?? run.current_environment_key ?? '';
    return {
      run_id: run.run_id,
      character_name: run.character_name,
      background_id: run.background_id,
      difficulty: run.difficulty,
      encounter_count: run.encounter_count,
      weather: curWeather,
      current_weather: curWeather,
      previous_weather: this._previousWeather || curWeather,
      time_of_day: curTime,
      current_time_of_day: curTime,
      previous_time_of_day: this._previousTimeOfDay || curTime,
      environment: curEnv,
      current_environment_key: curEnv,
      hp_current: run.hp_current,
      hp_max: run.hp_max,
      spirit_threat: run.spirit_threat,
      world_tags: worldTags.map((t) => t.tag_key),
      resolved_encounters: encounterHistory
        .filter((h) => h.resolution_status === 'RESOLVED')
        .map((h) => h.encounter_id),
      vars: safeJsonParse(run.active_local_vars, {}),
    };
  }

  // ---------------------------------------------------------------------------
  // Internal Tick Handlers
  // ---------------------------------------------------------------------------
  async _tickRunActive(run, stepInput) {
    const timeCost = Number(stepInput.timeCost ?? 1);
    const weatherCost = Number(stepInput.weatherCost ?? 1);
    const hpDelta = Number(stepInput.hpDelta ?? 0);
    const spiritThreatDelta = Number(stepInput.spiritThreatDelta ?? 0);

    const nextEncounterCount = run.encounter_count + 1;
    let nextTimeAccum = run.time_accumulator + timeCost;
    let nextTimeOfDay = run.time_of_day_key;
    let clockChanged = false;

    // Advance time of day every 2 time points
    if (nextTimeAccum >= 2) {
      const timeCycles = this._db.query(`SELECT * FROM world_time_cycles ORDER BY sort_order ASC;`);
      if (timeCycles.length > 1) {
        this._previousTimeOfDay = run.time_of_day_key ?? run.current_time_of_day;
        const cur = timeCycles.find((t) => t.time_of_day_key === nextTimeOfDay);
        const targetByNext = cur && cur.next_time_of_day_key
          ? timeCycles.find((t) => t.time_of_day_key === cur.next_time_of_day_key)
          : null;
        if (targetByNext) {
          nextTimeOfDay = targetByNext.time_of_day_key;
        } else {
          const curIdx = timeCycles.findIndex((t) => t.time_of_day_key === nextTimeOfDay);
          nextTimeOfDay = timeCycles[(curIdx + 1) % timeCycles.length].time_of_day_key;
        }
        nextTimeAccum = 0;
        clockChanged = true;
      }
    }

    let nextWeatherAccum = run.weather_accumulator + weatherCost;
    let nextWeather = run.weather_key;
    let weatherChanged = false;

    if (nextWeatherAccum >= run.weather_threshold) {
      const weathers = this._db.query(`SELECT * FROM world_weathers ORDER BY weather_key ASC;`);
      if (weathers.length > 1) {
        this._previousWeather = run.weather_key ?? run.current_weather;
        const rng = typeof stepInput.rng === 'function' ? stepInput.rng : Math.random;
        nextWeather = this._pickNextWeather(weathers, nextWeather, run.environment_key, rng);
        nextWeatherAccum = 0;
        weatherChanged = true;
      }
    }

    const nextHp = Math.max(0, Math.min(run.hp_max, run.hp_current + hpDelta));
    const nextSpiritThreat = Math.max(0, run.spirit_threat + spiritThreatDelta);
    const expiredTags = [];
    const expiredConditions = [];

    this._db.transaction(() => {
      // Update character_runs
      this._db.run(
        `UPDATE character_runs
         SET encounter_count = ?,
             time_of_day_key = ?,
             time_accumulator = ?,
             weather_key = ?,
             weather_accumulator = ?,
             hp_current = ?,
             spirit_threat = ?
         WHERE run_id = ?;`,
        [
          nextEncounterCount,
          nextTimeOfDay,
          nextTimeAccum,
          nextWeather,
          nextWeatherAccum,
          nextHp,
          nextSpiritThreat,
          run.run_id,
        ]
      );

      // Tick non-permanent world tags TTL
      const tempTags = this._db.query(
        `SELECT * FROM run_world_tags WHERE run_id = ? AND is_permanent = 0 AND remaining_encounters IS NOT NULL;`,
        [run.run_id]
      );
      for (const tag of tempTags) {
        const rem = tag.remaining_encounters - 1;
        if (rem <= 0) {
          this._db.run(`DELETE FROM run_world_tags WHERE run_id = ? AND tag_key = ?;`, [run.run_id, tag.tag_key]);
          expiredTags.push(tag.tag_key);
        } else {
          this._db.run(
            `UPDATE run_world_tags SET remaining_encounters = ? WHERE run_id = ? AND tag_key = ?;`,
            [rem, run.run_id, tag.tag_key]
          );
        }
      }

      // Tick active survival conditions TTL
      const conds = this._db.query(
        `SELECT * FROM run_conditions WHERE run_id = ? AND remaining_ttl IS NOT NULL;`,
        [run.run_id]
      );
      for (const cond of conds) {
        const rem = cond.remaining_ttl - 1;
        if (rem <= 0) {
          this._db.run(
            `DELETE FROM run_conditions WHERE run_id = ? AND condition_id = ? AND body_part = ?;`,
            [run.run_id, cond.condition_id, cond.body_part]
          );
          expiredConditions.push(cond.condition_id);
        } else {
          this._db.run(
            `UPDATE run_conditions SET remaining_ttl = ? WHERE run_id = ? AND condition_id = ? AND body_part = ?;`,
            [rem, run.run_id, cond.condition_id, cond.body_part]
          );
        }
      }

      // Update encounter history counter if an active encounter exists
      if (run.encounter_id) {
        this._db.run(
          `UPDATE run_encounter_history
           SET last_encounter_count = ?
           WHERE run_id = ? AND encounter_id = ?;`,
          [nextEncounterCount, run.run_id, run.encounter_id]
        );
      }
    });

    this._eventBus.emit('run:step', {
      runId: run.run_id,
      tickCount: this._tickCount,
      encounterCount: nextEncounterCount,
      stateId: run.state_id,
      message: `Turn ${nextEncounterCount} stepped (HP ${nextHp}/${run.hp_max}).`,
    });

    if (clockChanged || weatherChanged) {
      this._eventBus.emit('run:clock_weather', {
        runId: run.run_id,
        timeOfDay: nextTimeOfDay,
        weather: nextWeather,
        message: `Clock=${nextTimeOfDay}, Weather=${nextWeather}`,
      });
    }

    if (expiredTags.length > 0) {
      this._eventBus.emit('run:tag_change', {
        runId: run.run_id,
        expiredTags,
        message: `Expired tags: ${expiredTags.join(', ')}`,
      });
    }

    if (hpDelta !== 0 || spiritThreatDelta !== 0 || expiredConditions.length > 0) {
      this._eventBus.emit('run:effect', {
        runId: run.run_id,
        hpDelta,
        spiritThreatDelta,
        expiredConditions,
        message: `Effects resolved (hpDelta=${hpDelta}, spiritThreatDelta=${spiritThreatDelta}).`,
      });
    }

    await this._db.save();

    if (nextHp <= 0) {
      await this.endRun('DEFEATED');
    }

    const result = {
      skipped: false,
      state: this._stateManager.getState(),
      tickCount: this._tickCount,
      encounterCount: nextEncounterCount,
      timeOfDay: nextTimeOfDay,
      weather: nextWeather,
      hpCurrent: nextHp,
    };
    this._eventBus.emit('gameloop:tick', result);
    return result;
  }

  async _tickCombat(run, stepInput) {
    const hpDelta = Number(stepInput.hpDelta ?? -1);
    const nextHp = Math.max(0, Math.min(run.hp_max, run.hp_current + hpDelta));

    this._db.run(`UPDATE character_runs SET hp_current = ? WHERE run_id = ?;`, [nextHp, run.run_id]);
    this._eventBus.emit('run:effect', {
      runId: run.run_id,
      combatTick: true,
      hpDelta,
      hpCurrent: nextHp,
      message: `Combat round tick (hpDelta=${hpDelta}, HP=${nextHp}/${run.hp_max}).`,
    });

    await this._db.save();

    if (nextHp <= 0) {
      await this.endRun('DEFEATED_IN_COMBAT');
    }

    const result = {
      skipped: false,
      state: this._stateManager.getState(),
      tickCount: this._tickCount,
      combat: true,
      hpCurrent: nextHp,
    };
    this._eventBus.emit('gameloop:tick', result);
    return result;
  }

  _allocateNextInstanceId() {
    const row = this._db.queryOne(
      `SELECT COALESCE(MAX(CAST(instance_id AS INTEGER)), 0) AS max_id
       FROM run_inventory
       WHERE instance_id GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]';`
    );
    const dbMax = row ? Number(row.max_id) : 0;
    this._instanceCounter = Math.max(this._instanceCounter, dbMax) + 1;
    return IdValidator.formatNumeric(this._instanceCounter);
  }

  /**
   * Check whether an environment_key represents a high-altitude location
   * (via ambient_tags or display_name/environment_key keywords).
   * @param {string|null} environmentKey
   * @returns {boolean}
   */
  _isHighAltitudeLocation(environmentKey) {
    if (!environmentKey) return false;
    const envRow = this._db.queryOne(
      `SELECT environment_key, display_name, ambient_tags FROM world_environments WHERE environment_key = ?;`,
      [environmentKey]
    );
    if (!envRow) return false;

    const tags = safeJsonParse(envRow.ambient_tags, []);
    const tagSet = new Set(
      (Array.isArray(tags) ? tags : []).map((t) => String(t).trim().toUpperCase())
    );
    for (const indicator of HIGH_ALTITUDE_INDICATORS) {
      if (tagSet.has(indicator)) return true;
    }

    const haystack = `${envRow.environment_key || ''} ${envRow.display_name || ''}`.toUpperCase();
    return HIGH_ALTITUDE_INDICATORS.some((indicator) => haystack.includes(indicator));
  }

  /**
   * Select the next weather from world_weathers using base_weight,
   * with an ultra-rare 0.0002 chance for SNOWY only in high-altitude locations.
   * @param {Array<Record<string, any>>} weathers
   * @param {string} currentWeatherKey
   * @param {string|null} environmentKey
   * @param {Function} rng
   * @returns {string}
   */
  _pickNextWeather(weathers, currentWeatherKey, environmentKey, rng = Math.random) {
    const snowyRow = weathers.find((w) => w.weather_key === 'SNOWY');
    if (snowyRow && this._isHighAltitudeLocation(environmentKey) && rng() < RARE_SNOWY_CHANCE) {
      return 'SNOWY';
    }

    const weightedPool = weathers.filter(
      (w) => w.weather_key !== 'SNOWY' && Number(w.base_weight || 0) > 0
    );
    if (weightedPool.length === 0) {
      const curIdx = weathers.findIndex((w) => w.weather_key === currentWeatherKey);
      return weathers[(curIdx + 1) % weathers.length].weather_key;
    }

    // Prefer transitioning to a different weather when multiple exist
    const candidates = weightedPool.length > 1
      ? weightedPool.filter((w) => w.weather_key !== currentWeatherKey)
      : weightedPool;

    const totalWeight = candidates.reduce((sum, w) => sum + Number(w.base_weight || 1), 0);
    let cursor = rng() * totalWeight;
    for (const w of candidates) {
      cursor -= Number(w.base_weight || 1);
      if (cursor <= 0) {
        return w.weather_key;
      }
    }
    return candidates[candidates.length - 1].weather_key;
  }

  _scheduleNextTick() {
    if (!this._running) {
      return;
    }
    this._timerId = setTimeout(async () => {
      if (!this._running) return;
      try {
        await this.tickStep();
      } catch (err) {
        this._eventBus.emit('gameloop:error', { message: err.message });
      }
      if (this._running) {
        this._scheduleNextTick();
      }
    }, this._tickIntervalMs);
  }
}

export default GameLoop;
