/**
 * Core ID Validator & Formatter
 * Layer: core/ (zero upward dependencies, zero DOM access)
 *
 * Enforces project ID naming conventions:
 * 1. Alphanumeric/code IDs use opaque UPPER_SNAKE_CASE ([A-Z0-9_]+) with no display names embedded.
 * 2. Pure-numeric or AutoNumber IDs are formatted to 8 characters (00000001..99999999).
 */

import {
  CODE_ID_REGEX,
  NUMERIC_ID_LENGTH,
  NUMERIC_ID_MIN,
  NUMERIC_ID_MAX,
  formatNumericId,
} from './Constants.js';

/**
 * Domain-specific opaque ID patterns (alphanumeric code IDs or 8-digit numeric IDs).
 */
export const DOMAIN_ID_PATTERNS = Object.freeze({
  NUMERIC_8: /^(?!00000000$)\d{8}$/,
  FACTION: /^(?:FACTION_\d{2,}|(?!00000000$)\d{8})$/,
  RIVALRY: /^(?:RIV_\d{2,}|(?!00000000$)\d{8})$/,
  RIVALRY_STANCE: /^[A-Z][A-Z0-9_]*$/,
  STORY_ARC: /^(?:ARC_\d{2,}|(?!00000000$)\d{8})$/,
  ENCOUNTER: /^(?:ENC_\d{3,}|(?!00000000$)\d{8})$/,
  ENCOUNTER_STATE: /^(?:ENC_\d{3,}_S\d{2,}_[A-Z0-9_]+|(?!00000000$)\d{8})$/,
  ENCOUNTER_TRANSITION: /^(?:ENC_\d{3,}_S\d{2,}_[A-Z0-9_]+_T\d{2,}|(?!00000000$)\d{8})$/,
  ITEM: /^(?:ITM_\d{3,}|(?!00000000$)\d{8})$/,
  CREATURE: /^(?:CRT_\d{3,}|(?!00000000$)\d{8})$/,
  BACKGROUND: /^(?:BG_\d{2,}|(?!00000000$)\d{8})$/,
  TALENT: /^(?:TLT_\d{2,}|(?!00000000$)\d{8})$/,
  SHRINE_BOON: /^(?:BOON_\d{2,}|(?!00000000$)\d{8})$/,
  SURVIVAL_CONDITION: /^(?:COND_\d{2,}|(?!00000000$)\d{8})$/,
  WORLD_ENVIRONMENT: /^(?:ENV_\d{2,}|(?!00000000$)\d{8})$/,
  WORLD_ENVIRONMENT_LAYER: /^(?:ENV_\d{2,}_L\d{2,}(?:_[A-Z0-9_]+)?|(?!00000000$)\d{8})$/,
  WORLD_ENVIRONMENT_ACTOR: /^(?:ENV_\d{2,}_A\d{2,}(?:_[A-Z0-9_]+)?|(?!00000000$)\d{8})$/,
  WORLD_TIME_CYCLE: /^[A-Z][A-Z0-9_]*$/,
  WORLD_WEATHER: /^[A-Z][A-Z0-9_]*$/,
  WORLD_TAG: /^TAG_[A-Z0-9_]+$/,
  RUN: /^(?:RUN_[A-Z0-9_]+|(?!00000000$)\d{8})$/,
  PROFILE: /^(?:PROF_[A-Z0-9_]+|(?!00000000$)\d{8})$/,
  INVENTORY_INSTANCE: /^(?:INST_[A-Z0-9_]+|(?!00000000$)\d{8})$/,
});

const ENUM_KEY_DOMAINS = new Set([
  'WORLD_TIME_CYCLE',
  'WORLD_WEATHER',
  'RIVALRY_STANCE',
]);

export class IdValidator {
  /**
   * Format a pure-numeric or AutoNumber ID to 8 characters (00000001..99999999).
   * @param {number|string} value
   * @returns {string}
   */
  static formatNumeric(value) {
    return formatNumericId(value);
  }

  /**
   * Check whether a value is strictly a valid 8-character numeric ID (00000001..99999999).
   * @param {any} value
   * @returns {boolean}
   */
  static isNumeric8(value) {
    return typeof value === 'string' && DOMAIN_ID_PATTERNS.NUMERIC_8.test(value);
  }

  /**
   * Check whether a value is strictly a valid UPPER_SNAKE_CASE alphanumeric/code ID.
   * Rejects spaces, hyphens, lowercase characters, punctuation, or empty strings.
   * @param {any} value
   * @returns {boolean}
   */
  static isValidCodeId(value) {
    if (typeof value !== 'string' || !value) {
      return false;
    }
    if (value.startsWith('_') || value.endsWith('_') || value.includes('__')) {
      return false;
    }
    return CODE_ID_REGEX.test(value);
  }

  /**
   * Normalize a raw ID:
   * - Pure numeric values (number or digits-only string) -> 8-char zero-padded string (00000001..99999999).
   * - Alphanumeric strings -> trimmed UPPER_SNAKE_CASE.
   * Throws if invalid characters remain.
   * @param {string|number|null|undefined} value
   * @param {{ allowNull?: boolean, domain?: keyof typeof DOMAIN_ID_PATTERNS }} [options]
   * @returns {string|null}
   */
  static normalize(value, options = {}) {
    const { allowNull = false, domain = null } = options;

    if (value === null || value === undefined || String(value).trim() === '') {
      if (allowNull) {
        return null;
      }
      throw new Error('ID cannot be null or empty.');
    }

    const raw = String(value).trim();
    let normalized;

    if (/^\d+$/.test(raw)) {
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < NUMERIC_ID_MIN || parsed > NUMERIC_ID_MAX) {
        throw new RangeError(
          `Numeric ID "${raw}" must be between ${NUMERIC_ID_MIN} and ${NUMERIC_ID_MAX} (${NUMERIC_ID_LENGTH} digits).`
        );
      }
      normalized = formatNumericId(parsed);
    } else {
      normalized = raw.replace(/[\s-]+/g, '_').toUpperCase();
      if (!IdValidator.isValidCodeId(normalized)) {
        throw new Error(`Invalid alphanumeric ID "${value}": must be opaque UPPER_SNAKE_CASE ([A-Z0-9_]+).`);
      }
    }

    if (domain) {
      IdValidator.assertDomain(normalized, domain);
    }

    return normalized;
  }

  /**
   * Strictly validate an already-formatted ID without silently mutating it.
   * Also optionally checks that a displayName is not embedded inside the ID.
   * @param {string} id
   * @param {{ domain?: keyof typeof DOMAIN_ID_PATTERNS, displayName?: string }} [options]
   * @returns {boolean}
   */
  static validate(id, options = {}) {
    const { domain = null, displayName = null } = options;

    if (typeof id !== 'string' || !id) {
      throw new Error('ID must be a non-empty string.');
    }

    if (/^\d+$/.test(id)) {
      if (!IdValidator.isNumeric8(id)) {
        throw new Error(
          `Numeric ID "${id}" must be zero-padded to ${NUMERIC_ID_LENGTH} characters (00000001..99999999).`
        );
      }
    } else if (!IdValidator.isValidCodeId(id)) {
      throw new Error(`ID "${id}" must be strict UPPER_SNAKE_CASE ([A-Z0-9_]+).`);
    }

    if (domain) {
      IdValidator.assertDomain(id, domain);
    }

    if (displayName && typeof displayName === 'string' && !ENUM_KEY_DOMAINS.has(domain)) {
      const slug = displayName
        .trim()
        .replace(/[^A-Za-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .toUpperCase();
      if (slug.length >= 4 && id.includes(slug)) {
        throw new Error(
          `ID "${id}" appears to embed display name "${displayName}". Use opaque IDs (e.g., FACTION_01, ENC_001).`
        );
      }
    }

    return true;
  }

  /**
   * Assert that an ID conforms to a registered domain pattern.
   * @param {string} id
   * @param {keyof typeof DOMAIN_ID_PATTERNS} domain
   */
  static assertDomain(id, domain) {
    const pattern = DOMAIN_ID_PATTERNS[domain];
    if (!pattern) {
      throw new Error(`Unknown ID domain "${domain}".`);
    }
    if (!pattern.test(id)) {
      throw new Error(`ID "${id}" does not match ${domain} pattern (${pattern}).`);
    }
  }
}

export default IdValidator;
