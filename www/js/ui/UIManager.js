/**
 * Player-Facing Title Screen & Menu UI Manager
 * Layer: ui/ (manages the cinematic 3s fade-in, 2.5D title backdrop,
 * <Click to Continue> attract prompt, 0.5s menu reveal, and diegetic sub-panels)
 */

import {
  TITLE_DEFAULT_TIME_KEY,
  TITLE_DEFAULT_WEATHER_KEY,
} from '../engine/ClockAndWeatherSys.js';

const INTRO_FADE_MS = 3000;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class UIManager {
  /**
   * @param {Object} deps
   * @param {HTMLElement} deps.appRootEl
   * @param {HTMLElement} deps.stageEl
   * @param {import('./AtmosphereRenderer.js').AtmosphereRenderer} deps.atmosphereRenderer
   * @param {import('../engine/ClockAndWeatherSys.js').ClockAndWeatherSys} deps.clockAndWeatherSys
   * @param {import('./AudioSynth.js').AudioSynth} deps.audioSynth
   */
  constructor({
    appRootEl,
    stageEl,
    atmosphereRenderer,
    clockAndWeatherSys,
    audioSynth,
    onGraphicsChanged = null,
  }) {
    this._appRootEl = appRootEl;
    this._stageEl = stageEl;
    this._atmosphereRenderer = atmosphereRenderer;
    this._clockAndWeatherSys = clockAndWeatherSys;
    this._audioSynth = audioSynth;
    this._onGraphicsChanged = typeof onGraphicsChanged === 'function' ? onGraphicsChanged : null;
    this._atmosphereRenderer?.setLightningCallback?.((strength) => {
      this._audioSynth?.triggerThunderClap(strength);
    });

    this._hasCompletedBootIntro = false;
    this._phase = 'IDLE'; // 'INTRO_FADE' | 'ATTRACT_READY' | 'MENU_OPEN' | 'QUIT_SCREEN'
    this._activePanel = null; // null | 'NEW_GAME' | 'LOAD_GAME' | 'OPTIONS' | 'QUIT_CONFIRM'
    this._optionsCategory = 'AUDIO'; // 'AUDIO' | 'GRAPHICS'
    this._sandboxPreviewSnapshot = null;
    this._introTimerId = null;
    this._keyHandler = null;
  }

  /**
   * Switch shell chrome between full-screen Title Screen mode and Active Run mode.
   * @param {boolean} isTitleMode
   */
  setTitleMode(isTitleMode) {
    if (!this._appRootEl) return;
    this._appRootEl.classList.toggle('is-title-mode', Boolean(isTitleMode));
    if (!isTitleMode) {
      this._cleanupTitleListeners();
      this._audioSynth?.stopTitleAmbience();
    }
  }

  /**
   * Render the full-viewport HD-2D Title Screen & Main Menu.
   * @param {Object} params
   * @param {Array<Object>} params.savedRuns - Ordered rows from character_runs (newest first)
   * @param {string|null} [params.defaultEnvironmentKey=null] - Fallback environment_key when no runs exist
   * @param {(characterName: string) => Promise<void>} params.onStartNewGame
   * @param {(runId: string) => Promise<void>} params.onLoadRun
   */
  renderTitleScreen({
    savedRuns = [],
    defaultEnvironmentKey = null,
    onStartNewGame,
    onLoadRun,
  }) {
    this._cleanupTitleListeners();
    this.setTitleMode(true);
    this._activePanel = null;

    const playColdIntro = !this._hasCompletedBootIntro;
    const hasSavedRuns = savedRuns.length > 0;
    const latestRun = hasSavedRuns ? savedRuns[0] : null;

    this._stageEl.innerHTML = `
      <div class="title-screen ${playColdIntro ? 'is-attract-clickable' : ''}" id="title-screen-root">
        <div class="title-scenery-backdrop" id="title-scenery-backdrop" aria-hidden="true"></div>
        <div class="title-atmosphere-vignette" aria-hidden="true"></div>

        <div class="title-ui-layer">
          <header class="title-brand">
            <div class="title-emblem-row">
              <img src="./assets/favicon.svg" alt="" class="title-lantern-mark" width="36" height="36" />
              <h1 class="title-wordmark">Mytholohiya</h1>
            </div>
            <div class="title-rule" aria-hidden="true"></div>
          </header>

          <div class="title-main-zone">
            <nav class="title-menu-nav" id="title-menu-nav" aria-label="Main Menu">
              <button type="button" class="title-menu-btn" data-menu-action="continue" ${hasSavedRuns ? '' : 'disabled'}>Continue</button>
              <button type="button" class="title-menu-btn" data-menu-action="new-game">New Game</button>
              <button type="button" class="title-menu-btn" data-menu-action="load-game">Load Game</button>
              <button type="button" class="title-menu-btn" data-menu-action="options">Options</button>
              <button type="button" class="title-menu-btn" data-menu-action="credits" disabled>Credits</button>
              <button type="button" class="title-menu-btn" data-menu-action="quit">Quit Game</button>
            </nav>

            <section class="title-subpanel" id="title-subpanel" hidden aria-live="polite"></section>
          </div>

          <div class="title-continue-bar">
            <p class="title-continue-prompt" id="title-continue-prompt">&lt;Click to Continue&gt;</p>
          </div>
        </div>

        <div class="title-fade-curtain" id="title-fade-curtain" aria-hidden="true"></div>
      </div>
    `;

    const rootEl = this._stageEl.querySelector('#title-screen-root');
    const backdropEl = this._stageEl.querySelector('#title-scenery-backdrop');
    const menuNavEl = this._stageEl.querySelector('#title-menu-nav');
    const subpanelEl = this._stageEl.querySelector('#title-subpanel');
    const promptEl = this._stageEl.querySelector('#title-continue-prompt');
    const curtainEl = this._stageEl.querySelector('#title-fade-curtain');

    const titleSnapshot =
      this._sandboxPreviewSnapshot ||
      this._resolveTitleAtmosphere(defaultEnvironmentKey);

    // Mount the 2.5D Three.js scenery backdrop behind the title UI
    if (backdropEl && this._atmosphereRenderer) {
      this._atmosphereRenderer.mount(backdropEl);
      this._atmosphereRenderer.applySnapshot(titleSnapshot, { immediate: true });
    }

    // Start procedural Title Screen soundscape tuned to active weather state
    this._audioSynth?.startTitleAmbience(titleSnapshot);

    const revealMenu = () => {
      if (this._phase === 'MENU_OPEN') return;
      this._clearIntroTimer();
      this._phase = 'MENU_OPEN';
      this._hasCompletedBootIntro = true;

      rootEl.classList.remove('is-attract-clickable');
      curtainEl.classList.add('is-revealed');
      promptEl.classList.remove('is-visible');
      promptEl.classList.add('is-hidden');

      // 0.5-second CSS fade-in on .title-menu-nav
      menuNavEl.classList.add('is-visible');
      this._audioSynth?.playUiCue('select');
    };

    const enterAttractReady = (skipCurtain = false) => {
      if (this._phase !== 'INTRO_FADE') return;
      this._clearIntroTimer();
      this._phase = 'ATTRACT_READY';
      if (skipCurtain) {
        curtainEl.classList.add('is-instant');
        curtainEl.classList.add('is-revealed');
      }
      promptEl.classList.add('is-visible');
    };

    if (playColdIntro) {
      this._phase = 'INTRO_FADE';
      // Trigger the 3-second fade from dark void (#0e0f12) on the next paint frame
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (curtainEl && this._phase === 'INTRO_FADE') {
            curtainEl.classList.add('is-revealed');
          }
        });
      });

      this._introTimerId = setTimeout(() => {
        enterAttractReady(false);
      }, INTRO_FADE_MS);
    } else {
      // Returning to Main Menu from an active session: skip the 3s cold-boot curtain
      curtainEl.classList.add('is-instant', 'is-revealed');
      this._phase = 'MENU_OPEN';
      requestAnimationFrame(() => {
        menuNavEl.classList.add('is-visible');
      });
    }

    // Attract screen click handler (skip 3s fade if clicked early; reveal menu on <Click to Continue>)
    rootEl.addEventListener('click', (e) => {
      if (e.target.closest('#devtools-subtle-trigger')) return;
      if (this._phase === 'INTRO_FADE') {
        enterAttractReady(true);
      } else if (this._phase === 'ATTRACT_READY') {
        revealMenu();
      }
    });

    // Keyboard support (Enter / Space for <Click to Continue>, Escape to close sub-panel)
    this._keyHandler = (e) => {
      if (this._phase === 'INTRO_FADE' && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        enterAttractReady(true);
      } else if (this._phase === 'ATTRACT_READY' && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        revealMenu();
      } else if (this._phase === 'MENU_OPEN' && e.key === 'Escape' && this._activePanel) {
        e.preventDefault();
        this._closeSubpanel(menuNavEl, subpanelEl);
        this._audioSynth?.playUiCue('back');
      }
    };
    window.addEventListener('keydown', this._keyHandler);

    // Wake back up if the browser blocked window.close() on Quit Game and user clicks the dark screen
    curtainEl.addEventListener('click', () => {
      if (this._phase !== 'QUIT_SCREEN') return;
      curtainEl.classList.remove('is-quit-screen', 'is-instant');
      this._hasCompletedBootIntro = false;
      this.renderTitleScreen({
        savedRuns,
        defaultEnvironmentKey,
        onStartNewGame,
        onLoadRun,
      });
    });

    // Bind the 6 Main Menu buttons
    const menuButtons = menuNavEl.querySelectorAll('.title-menu-btn');
    menuButtons.forEach((btn) => {
      btn.addEventListener('mouseenter', () => {
        if (!btn.disabled && this._phase === 'MENU_OPEN') {
          this._audioSynth?.playUiCue('hover');
        }
      });

      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (btn.disabled || this._phase !== 'MENU_OPEN') return;

        const action = btn.getAttribute('data-menu-action');
        if (action === 'continue') {
          if (!latestRun) return;
          this._audioSynth?.playUiCue('select');
          await onLoadRun(latestRun.run_id);
          return;
        }

        if (action === 'new-game') {
          this._toggleSubpanel('NEW_GAME', menuNavEl, subpanelEl, () =>
            this._renderNewGamePanel(subpanelEl, menuNavEl, onStartNewGame)
          );
        } else if (action === 'load-game') {
          this._toggleSubpanel('LOAD_GAME', menuNavEl, subpanelEl, () =>
            this._renderLoadGamePanel(subpanelEl, menuNavEl, savedRuns, onLoadRun)
          );
        } else if (action === 'options') {
          this._toggleSubpanel('OPTIONS', menuNavEl, subpanelEl, () =>
            this._renderOptionsPanel(subpanelEl, menuNavEl)
          );
        } else if (action === 'quit') {
          this._toggleSubpanel('QUIT_CONFIRM', menuNavEl, subpanelEl, () =>
            this._renderQuitPanel(subpanelEl, menuNavEl, curtainEl)
          );
        }
      });
    });
  }

  /**
   * Title Screen always uses SUNSET + PARTLY_CLOUDY on normal boot (saved runs never overwrite it).
   */
  _resolveTitleAtmosphere(defaultEnvironmentKey) {
    return this._clockAndWeatherSys.resolveAtmosphere(null, {
      environmentKey: defaultEnvironmentKey || null,
      timeOfDayKey: TITLE_DEFAULT_TIME_KEY,
      weatherKey: TITLE_DEFAULT_WEATHER_KEY,
      spriteDefaults: this._atmosphereRenderer?.getSpriteDefaults?.() || null,
    });
  }

  /**
   * Apply a temporary live sandbox atmosphere/lighting preview from Dev Tools onto the Title Screen.
   */
  applySandboxPreview(snapshot) {
    if (!snapshot) return;
    this._sandboxPreviewSnapshot = snapshot;
    const rootEl = this._stageEl?.querySelector('#title-screen-root');
    if (rootEl) {
      this._atmosphereRenderer?.applySnapshot(snapshot);
      this._audioSynth?.setWeatherState(snapshot);
    }
  }

  /**
   * Clear any temporary Dev Tools sandbox preview and restore SUNSET + PARTLY_CLOUDY defaults.
   */
  clearSandboxPreview(defaultEnvironmentKey = null) {
    this._sandboxPreviewSnapshot = null;
    const rootEl = this._stageEl?.querySelector('#title-screen-root');
    if (rootEl) {
      const snapshot = this._resolveTitleAtmosphere(defaultEnvironmentKey);
      this._atmosphereRenderer?.applySnapshot(snapshot);
      this._audioSynth?.setWeatherState(snapshot);
    }
  }

  /**
   * Trigger a test lightning flash on the Title Screen backdrop.
   */
  triggerSandboxLightning(strength = 0.92) {
    const rootEl = this._stageEl?.querySelector('#title-screen-root');
    if (rootEl && this._atmosphereRenderer) {
      this._atmosphereRenderer.triggerLightningFlash(strength);
    }
  }

  /**
   * Live-update the Title Screen's 2.5D backdrop and Continue button state on remote DB sync
   * without interrupting an active 3s cold-boot fade or open sub-panel.
   */
  syncTitleData({ savedRuns = [], defaultEnvironmentKey = null }) {
    const rootEl = this._stageEl?.querySelector('#title-screen-root');
    if (!rootEl) return false;

    const continueBtn = rootEl.querySelector('[data-menu-action="continue"]');
    if (continueBtn) {
      continueBtn.disabled = savedRuns.length === 0;
    }

    if (this._atmosphereRenderer && !this._sandboxPreviewSnapshot) {
      const snapshot = this._resolveTitleAtmosphere(defaultEnvironmentKey);
      this._atmosphereRenderer.applySnapshot(snapshot);
      this._audioSynth?.setWeatherState(snapshot);
    }
    return true;
  }

  _toggleSubpanel(panelName, menuNavEl, subpanelEl, renderFn) {
    if (this._activePanel === panelName) {
      this._closeSubpanel(menuNavEl, subpanelEl);
      this._audioSynth?.playUiCue('back');
      return;
    }
    this._activePanel = panelName;
    this._audioSynth?.playUiCue('select');

    const actionMap = {
      NEW_GAME: 'new-game',
      LOAD_GAME: 'load-game',
      OPTIONS: 'options',
      QUIT_CONFIRM: 'quit',
    };
    menuNavEl.querySelectorAll('.title-menu-btn').forEach((b) => {
      b.classList.toggle('is-active', b.getAttribute('data-menu-action') === actionMap[panelName]);
    });

    subpanelEl.hidden = false;
    renderFn();
  }

  _closeSubpanel(menuNavEl, subpanelEl) {
    this._activePanel = null;
    if (subpanelEl) {
      subpanelEl.hidden = true;
      subpanelEl.innerHTML = '';
    }
    if (menuNavEl) {
      menuNavEl.querySelectorAll('.title-menu-btn').forEach((b) => b.classList.remove('is-active'));
    }
  }

  _renderNewGamePanel(subpanelEl, menuNavEl, onStartNewGame) {
    subpanelEl.innerHTML = `
      <div class="title-subpanel-header">
        <h2 class="title-subpanel-title">New Game</h2>
      </div>
      <div class="title-field">
        <label class="title-field-label" for="title-new-char-name">
          <span>Character Name</span>
        </label>
        <input
          type="text"
          id="title-new-char-name"
          class="title-input"
          maxlength="32"
          value=""
          autocomplete="off"
        />
      </div>
      <p class="title-error-msg" id="title-new-error" hidden></p>
      <div class="title-subpanel-actions">
        <button type="button" class="title-action-btn" id="title-new-cancel">Back</button>
        <button type="button" class="title-action-btn is-primary" id="title-new-confirm">Begin</button>
      </div>
    `;

    const inputEl = subpanelEl.querySelector('#title-new-char-name');
    const errorEl = subpanelEl.querySelector('#title-new-error');
    const cancelBtn = subpanelEl.querySelector('#title-new-cancel');
    const confirmBtn = subpanelEl.querySelector('#title-new-confirm');

    requestAnimationFrame(() => inputEl?.focus());

    const submit = async () => {
      const name = inputEl.value.trim();
      if (!name) {
        errorEl.textContent = 'Enter a character name to begin.';
        errorEl.hidden = false;
        return;
      }
      errorEl.hidden = true;
      try {
        this._audioSynth?.playUiCue('select');
        await onStartNewGame(name);
      } catch (err) {
        errorEl.textContent = err?.message || String(err);
        errorEl.hidden = false;
      }
    };

    confirmBtn.addEventListener('click', submit);
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      }
    });
    cancelBtn.addEventListener('click', () => {
      this._closeSubpanel(menuNavEl, subpanelEl);
      this._audioSynth?.playUiCue('back');
    });
  }

  _renderLoadGamePanel(subpanelEl, menuNavEl, savedRuns, onLoadRun) {
    const slotsHtml = savedRuns.length
      ? `<div class="title-save-list">
          ${savedRuns
            .map(
              (r) => `
              <button type="button" class="title-save-slot" data-load-run="${escapeHtml(r.run_id)}">
                <span class="title-save-name">${escapeHtml(r.character_name)}</span>
                <span class="title-save-meta">Turn ${r.encounter_count} | HP ${r.hp_current}/${r.hp_max} | ${escapeHtml(r.time_of_day_key)} · ${escapeHtml(r.weather_key)}</span>
              </button>
            `
            )
            .join('')}
        </div>`
      : `<p class="title-empty-note">No saved journeys recorded yet.</p>`;

    subpanelEl.innerHTML = `
      <div class="title-subpanel-header">
        <h2 class="title-subpanel-title">Load Game</h2>
      </div>
      ${slotsHtml}
      <p class="title-error-msg" id="title-load-error" hidden></p>
      <div class="title-subpanel-actions">
        <button type="button" class="title-action-btn" id="title-load-back">Back</button>
      </div>
    `;

    const errorEl = subpanelEl.querySelector('#title-load-error');
    subpanelEl.querySelectorAll('[data-load-run]').forEach((slotBtn) => {
      slotBtn.addEventListener('mouseenter', () => this._audioSynth?.playUiCue('hover'));
      slotBtn.addEventListener('click', async () => {
        const runId = slotBtn.getAttribute('data-load-run');
        try {
          this._audioSynth?.playUiCue('select');
          await onLoadRun(runId);
        } catch (err) {
          errorEl.textContent = err?.message || String(err);
          errorEl.hidden = false;
        }
      });
    });

    subpanelEl.querySelector('#title-load-back').addEventListener('click', () => {
      this._closeSubpanel(menuNavEl, subpanelEl);
      this._audioSynth?.playUiCue('back');
    });
  }

  refreshOpenOptionsIfActive() {
    if (this._activePanel !== 'OPTIONS' || !this._stageEl) return;
    const subpanelEl = this._stageEl.querySelector('#title-subpanel');
    const menuNavEl = this._stageEl.querySelector('#title-menu-nav');
    if (subpanelEl && !subpanelEl.hidden && menuNavEl) {
      this._renderOptionsPanel(subpanelEl, menuNavEl);
    }
  }

  _renderOptionsPanel(subpanelEl, menuNavEl) {
    const activeCat = this._optionsCategory === 'GRAPHICS' ? 'GRAPHICS' : 'AUDIO';
    const currentAudio = this._audioSynth
      ? this._audioSynth.getSettings()
      : { music: 70, sfx: 80, ambience: 75 };
    const currentGraphics = this._atmosphereRenderer?.getGraphicsSettings?.() || {
      shadowQuality: 'HIGH',
      antiAliasing: true,
      lightingEffects: 'MEDIUM',
      depthOfField: true,
      atmosphericFog: 'MEDIUM',
      surfaceReflections: true,
    };

    const renderSegRow = (label, settingKey, choices, currentValue) => `
      <div class="title-field title-field-compact">
        <span class="title-field-label">
          <span>${escapeHtml(label)}</span>
        </span>
        <div class="title-seg-group" role="group" aria-label="${escapeHtml(label)}">
          ${choices
            .map(
              ([val, text]) => `
                <button
                  type="button"
                  class="title-seg-btn ${String(currentValue) === String(val) ? 'is-active' : ''}"
                  data-gfx-key="${escapeHtml(settingKey)}"
                  data-gfx-val="${escapeHtml(String(val))}"
                >${escapeHtml(text)}</button>
              `
            )
            .join('')}
        </div>
      </div>
    `;

    const bodyHtml =
      activeCat === 'AUDIO'
        ? `
          <div class="title-options-body">
            <div class="title-field">
              <label class="title-field-label" for="opt-slider-music">
                <span>Music</span>
                <span class="title-field-value" id="opt-val-music">${currentAudio.music}%</span>
              </label>
              <input type="range" id="opt-slider-music" class="title-slider" min="0" max="100" step="1" value="${currentAudio.music}" />
            </div>

            <div class="title-field">
              <label class="title-field-label" for="opt-slider-sfx">
                <span>SFX</span>
                <span class="title-field-value" id="opt-val-sfx">${currentAudio.sfx}%</span>
              </label>
              <input type="range" id="opt-slider-sfx" class="title-slider" min="0" max="100" step="1" value="${currentAudio.sfx}" />
            </div>

            <div class="title-field">
              <label class="title-field-label" for="opt-slider-ambience">
                <span>Ambience</span>
                <span class="title-field-value" id="opt-val-ambience">${currentAudio.ambience}%</span>
              </label>
              <input type="range" id="opt-slider-ambience" class="title-slider" min="0" max="100" step="1" value="${currentAudio.ambience}" />
            </div>
          </div>
        `
        : `
          <div class="title-options-body title-options-graphics-list">
            ${renderSegRow(
              'Shadow Quality',
              'shadowQuality',
              [
                ['LOW', 'Low'],
                ['MEDIUM', 'Medium'],
                ['HIGH', 'High'],
              ],
              currentGraphics.shadowQuality
            )}
            ${renderSegRow(
              'Anti-Aliasing',
              'antiAliasing',
              [
                ['false', 'Off'],
                ['true', 'On'],
              ],
              String(Boolean(currentGraphics.antiAliasing))
            )}
            ${renderSegRow(
              'Bloom & Lighting Effects',
              'lightingEffects',
              [
                ['OFF', 'Off'],
                ['LOW', 'Low'],
                ['MEDIUM', 'Medium'],
                ['HIGH', 'High'],
              ],
              currentGraphics.lightingEffects
            )}
            ${renderSegRow(
              'Depth of Field Blur',
              'depthOfField',
              [
                ['false', 'Off'],
                ['true', 'On'],
              ],
              String(Boolean(currentGraphics.depthOfField))
            )}
            ${renderSegRow(
              'Atmospheric Fog',
              'atmosphericFog',
              [
                ['LOW', 'Low'],
                ['MEDIUM', 'Medium'],
                ['HIGH', 'High'],
              ],
              currentGraphics.atmosphericFog
            )}
            ${renderSegRow(
              'Surface Reflections',
              'surfaceReflections',
              [
                ['false', 'Off'],
                ['true', 'On'],
              ],
              String(Boolean(currentGraphics.surfaceReflections))
            )}
          </div>
        `;

    subpanelEl.innerHTML = `
      <div class="title-subpanel-header">
        <h2 class="title-subpanel-title">Options</h2>
      </div>

      <div class="title-opt-tabs" role="tablist" aria-label="Options Categories">
        <button
          type="button"
          role="tab"
          aria-selected="${activeCat === 'AUDIO'}"
          class="title-opt-tab ${activeCat === 'AUDIO' ? 'is-active' : ''}"
          data-opt-cat="AUDIO"
        >Audio</button>
        <button
          type="button"
          role="tab"
          aria-selected="${activeCat === 'GRAPHICS'}"
          class="title-opt-tab ${activeCat === 'GRAPHICS' ? 'is-active' : ''}"
          data-opt-cat="GRAPHICS"
        >Graphics</button>
      </div>

      ${bodyHtml}

      <div class="title-subpanel-actions">
        ${
          activeCat === 'GRAPHICS'
            ? `<button type="button" class="title-action-btn" id="title-opt-reset-gfx">Defaults</button>`
            : ''
        }
        <button type="button" class="title-action-btn" id="title-opt-close">Back</button>
      </div>
    `;

    subpanelEl.querySelectorAll('[data-opt-cat]').forEach((tabBtn) => {
      tabBtn.addEventListener('mouseenter', () => this._audioSynth?.playUiCue('hover'));
      tabBtn.addEventListener('click', () => {
        const nextCat = tabBtn.getAttribute('data-opt-cat');
        if (nextCat && nextCat !== this._optionsCategory) {
          this._optionsCategory = nextCat;
          this._audioSynth?.playUiCue('select');
          this._renderOptionsPanel(subpanelEl, menuNavEl);
        }
      });
    });

    if (activeCat === 'AUDIO') {
      const bindSlider = (channel) => {
        const slider = subpanelEl.querySelector(`#opt-slider-${channel}`);
        const labelVal = subpanelEl.querySelector(`#opt-val-${channel}`);
        if (!slider || !labelVal) return;

        slider.addEventListener('input', () => {
          const val = Number(slider.value);
          labelVal.textContent = `${val}%`;
          this._audioSynth?.updateSettings({ [channel]: val });
        });

        if (channel === 'sfx') {
          slider.addEventListener('change', () => {
            this._audioSynth?.playUiCue('select');
          });
        }
      };

      bindSlider('music');
      bindSlider('sfx');
      bindSlider('ambience');
    } else {
      subpanelEl.querySelectorAll('[data-gfx-key]').forEach((segBtn) => {
        segBtn.addEventListener('mouseenter', () => {
          if (!segBtn.classList.contains('is-active')) {
            this._audioSynth?.playUiCue('hover');
          }
        });
        segBtn.addEventListener('click', () => {
          const key = segBtn.getAttribute('data-gfx-key');
          const rawVal = segBtn.getAttribute('data-gfx-val');
          if (!key) return;
          const parsedVal =
            rawVal === 'true' ? true : rawVal === 'false' ? false : rawVal;
          const updated = this._atmosphereRenderer?.updateGraphicsSettings?.({
            [key]: parsedVal,
          });
          this._audioSynth?.playUiCue('select');
          if (updated) {
            this._onGraphicsChanged?.(updated);
          }
          this._renderOptionsPanel(subpanelEl, menuNavEl);
        });
      });

      subpanelEl.querySelector('#title-opt-reset-gfx')?.addEventListener('click', () => {
        const updated = this._atmosphereRenderer?.resetGraphicsSettings?.();
        this._audioSynth?.playUiCue('select');
        if (updated) {
          this._onGraphicsChanged?.(updated);
        }
        this._renderOptionsPanel(subpanelEl, menuNavEl);
      });
    }

    subpanelEl.querySelector('#title-opt-close').addEventListener('click', () => {
      this._closeSubpanel(menuNavEl, subpanelEl);
      this._audioSynth?.playUiCue('back');
    });
  }

  _renderQuitPanel(subpanelEl, menuNavEl, curtainEl) {
    subpanelEl.innerHTML = `
      <div class="title-subpanel-header">
        <h2 class="title-subpanel-title">Quit Game</h2>
      </div>
      <p class="title-confirm-copy">Are you sure you want to exit Mytholohiya?</p>
      <div class="title-subpanel-actions">
        <button type="button" class="title-action-btn" id="title-quit-cancel">Cancel</button>
        <button type="button" class="title-action-btn is-danger" id="title-quit-confirm">Quit Game</button>
      </div>
    `;

    subpanelEl.querySelector('#title-quit-cancel').addEventListener('click', () => {
      this._closeSubpanel(menuNavEl, subpanelEl);
      this._audioSynth?.playUiCue('back');
    });

    subpanelEl.querySelector('#title-quit-confirm').addEventListener('click', () => {
      this._audioSynth?.playUiCue('back');
      this._audioSynth?.stopTitleAmbience();
      this._closeSubpanel(menuNavEl, subpanelEl);
      this._phase = 'QUIT_SCREEN';

      curtainEl.classList.remove('is-revealed', 'is-instant');
      curtainEl.classList.add('is-quit-screen');

      setTimeout(() => {
        try {
          window.close();
        } catch {
          // Browser blocked closing a non-script-opened tab; curtain remains dark
        }
      }, 400);
    });
  }

  _clearIntroTimer() {
    if (this._introTimerId !== null) {
      clearTimeout(this._introTimerId);
      this._introTimerId = null;
    }
  }

  _cleanupTitleListeners() {
    this._clearIntroTimer();
    if (this._keyHandler && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this._keyHandler);
      this._keyHandler = null;
    }
  }
}

export default UIManager;
