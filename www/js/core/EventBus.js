/**
 * Core EventBus
 * Layer: core/ (zero upward dependencies, zero DOM access)
 *
 * Lightweight publish/subscribe bus for decoupled communication
 * between core, data, engine, devtools, and UI layers.
 */

export class EventBus {
  constructor() {
    /** @type {Map<string, Set<Function>>} */
    this._listeners = new Map();
  }

  /**
   * Subscribe a listener to an event name.
   * Returns an unsubscribe function for easy cleanup.
   * @param {string} eventName
   * @param {Function} handler
   * @returns {Function}
   */
  on(eventName, handler) {
    if (typeof eventName !== 'string' || !eventName.trim()) {
      throw new TypeError('EventBus.on requires a non-empty string eventName.');
    }
    if (typeof handler !== 'function') {
      throw new TypeError('EventBus.on requires a function handler.');
    }
    if (!this._listeners.has(eventName)) {
      this._listeners.set(eventName, new Set());
    }
    this._listeners.get(eventName).add(handler);
    return () => this.off(eventName, handler);
  }

  /**
   * Subscribe a listener that runs at most once.
   * @param {string} eventName
   * @param {Function} handler
   * @returns {Function}
   */
  once(eventName, handler) {
    if (typeof handler !== 'function') {
      throw new TypeError('EventBus.once requires a function handler.');
    }
    const wrapper = (payload) => {
      this.off(eventName, wrapper);
      handler(payload);
    };
    return this.on(eventName, wrapper);
  }

  /**
   * Unsubscribe a listener from an event name.
   * @param {string} eventName
   * @param {Function} handler
   */
  off(eventName, handler) {
    const handlers = this._listeners.get(eventName);
    if (!handlers) {
      return;
    }
    handlers.delete(handler);
    if (handlers.size === 0) {
      this._listeners.delete(eventName);
    }
  }

  /**
   * Emit an event synchronously to all registered listeners.
   * @param {string} eventName
   * @param {any} [payload]
   * @returns {number} Number of listeners invoked
   */
  emit(eventName, payload) {
    const handlers = this._listeners.get(eventName);
    if (!handlers || handlers.size === 0) {
      return 0;
    }
    const snapshot = Array.from(handlers);
    for (const handler of snapshot) {
      handler(payload);
    }
    return snapshot.length;
  }

  /**
   * Remove all listeners for a specific event, or all events when omitted.
   * @param {string} [eventName]
   */
  clear(eventName) {
    if (eventName === undefined) {
      this._listeners.clear();
      return;
    }
    this._listeners.delete(eventName);
  }

  /**
   * Return listener count for an event name.
   * @param {string} eventName
   * @returns {number}
   */
  listenerCount(eventName) {
    const handlers = this._listeners.get(eventName);
    return handlers ? handlers.size : 0;
  }
}

export default EventBus;
