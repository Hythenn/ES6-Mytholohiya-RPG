/**
 * Top-Level Application & Game State Manager
 * Layer: core/ (zero upward dependencies, zero DOM access)
 *
 * Manages top-level states and enforces allowed transitions:
 *   BOOT       -> MAIN_MENU
 *   MAIN_MENU  -> RUN_ACTIVE | DEV_TOOLS
 *   RUN_ACTIVE -> PAUSED | COMBAT | RUN_ENDED | DEV_TOOLS
 *   PAUSED     -> RUN_ACTIVE | MAIN_MENU
 *   COMBAT     -> RUN_ACTIVE | RUN_ENDED
 *   RUN_ENDED  -> MAIN_MENU | RUN_ACTIVE
 *   DEV_TOOLS  -> MAIN_MENU | RUN_ACTIVE
 */

export const GAME_STATES = Object.freeze({
  BOOT: 'BOOT',
  MAIN_MENU: 'MAIN_MENU',
  RUN_ACTIVE: 'RUN_ACTIVE',
  PAUSED: 'PAUSED',
  COMBAT: 'COMBAT',
  RUN_ENDED: 'RUN_ENDED',
  DEV_TOOLS: 'DEV_TOOLS',
});

export const ALLOWED_TRANSITIONS = Object.freeze({
  [GAME_STATES.BOOT]: Object.freeze([GAME_STATES.MAIN_MENU]),
  [GAME_STATES.MAIN_MENU]: Object.freeze([GAME_STATES.RUN_ACTIVE, GAME_STATES.DEV_TOOLS]),
  [GAME_STATES.RUN_ACTIVE]: Object.freeze([
    GAME_STATES.PAUSED,
    GAME_STATES.COMBAT,
    GAME_STATES.RUN_ENDED,
    GAME_STATES.DEV_TOOLS,
  ]),
  [GAME_STATES.PAUSED]: Object.freeze([GAME_STATES.RUN_ACTIVE, GAME_STATES.MAIN_MENU]),
  [GAME_STATES.COMBAT]: Object.freeze([GAME_STATES.RUN_ACTIVE, GAME_STATES.RUN_ENDED]),
  [GAME_STATES.RUN_ENDED]: Object.freeze([GAME_STATES.MAIN_MENU, GAME_STATES.RUN_ACTIVE]),
  [GAME_STATES.DEV_TOOLS]: Object.freeze([GAME_STATES.MAIN_MENU, GAME_STATES.RUN_ACTIVE]),
});

export class StateManager {
  /**
   * @param {import('./EventBus.js').EventBus} [eventBus]
   * @param {string} [initialState=GAME_STATES.BOOT]
   */
  constructor(eventBus = null, initialState = GAME_STATES.BOOT) {
    if (!ALLOWED_TRANSITIONS[initialState]) {
      throw new Error(`Invalid initial state "${initialState}".`);
    }
    this._eventBus = eventBus;
    this._currentState = initialState;
    this._previousState = null;
    this._history = [
      {
        from: null,
        to: initialState,
        timestamp: new Date().toISOString(),
        context: {},
      },
    ];
  }

  /**
   * @returns {string}
   */
  getState() {
    return this._currentState;
  }

  /**
   * @returns {string|null}
   */
  getPreviousState() {
    return this._previousState;
  }

  /**
   * @returns {readonly string[]}
   */
  getAllowedTransitions() {
    return ALLOWED_TRANSITIONS[this._currentState] || [];
  }

  /**
   * @param {string} nextState
   * @returns {boolean}
   */
  canTransition(nextState) {
    const allowed = ALLOWED_TRANSITIONS[this._currentState];
    return Boolean(allowed && allowed.includes(nextState));
  }

  /**
   * Transition to nextState if allowed by the state machine.
   * Emits 'app:state_transition' and 'state:changed' on EventBus.
   * @param {string} nextState
   * @param {Record<string, any>} [context={}]
   * @returns {{ from: string, to: string, timestamp: string, context: Record<string, any> }}
   */
  transition(nextState, context = {}) {
    if (!ALLOWED_TRANSITIONS[nextState]) {
      const errMsg = `Unknown target state "${nextState}".`;
      this._emit('state:invalid_transition', { from: this._currentState, to: nextState, reason: errMsg });
      throw new Error(errMsg);
    }

    if (!this.canTransition(nextState)) {
      const allowed = this.getAllowedTransitions().join(', ');
      const errMsg = `Invalid state transition: ${this._currentState} -> ${nextState}. Allowed: [${allowed}].`;
      this._emit('state:invalid_transition', { from: this._currentState, to: nextState, reason: errMsg });
      throw new Error(errMsg);
    }

    const from = this._currentState;
    this._previousState = from;
    this._currentState = nextState;

    const record = {
      from,
      to: nextState,
      timestamp: new Date().toISOString(),
      context: { ...context },
    };
    this._history.push(record);

    this._emit('app:state_transition', record);
    this._emit('state:changed', record);
    return record;
  }

  /**
   * @returns {Array<{ from: string|null, to: string, timestamp: string, context: Record<string, any> }>}
   */
  getHistory() {
    return [...this._history];
  }

  _emit(eventName, payload) {
    if (this._eventBus) {
      this._eventBus.emit(eventName, payload);
    }
  }
}

export default StateManager;
