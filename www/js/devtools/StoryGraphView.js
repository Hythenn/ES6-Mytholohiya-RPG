/**
 * Story Arc Graph Viewer & Interactive Path Simulator UI
 * Layer: devtools/ (UI component; DOM/SVG calls allowed here)
 *
 * Clean, intuitive interactive graph using floating, hoverable, clickable,
 * and draggable circular nodes displaying strictly the numeric portion
 * aligned with each encounter/state identifier (e.g. ENC_001 -> 001,
 * ENC_001_S01_ENTRY -> 01).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const NODE_RADIUS = 28;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Extract strictly the numeric identifier aligned with an encounter or state ID.
 * Examples:
 *   ENC_001           -> "001"
 *   00000042          -> "00000042"
 *   ENC_001_S01_ENTRY -> "01"
 *   ENC_001_S99_EXIT  -> "99"
 * @param {string} id
 * @param {'encounter'|'state'} kind
 * @returns {string}
 */
export function extractNodeNumber(id, kind) {
  const str = String(id || '').trim();
  if (/^\d+$/.test(str)) {
    return str;
  }
  if (kind === 'state') {
    const stateMatch = /_S(\d+)/i.exec(str);
    if (stateMatch) {
      return stateMatch[1];
    }
  }
  const encMatch = /ENC_(\d+)/i.exec(str);
  if (encMatch) {
    return encMatch[1];
  }
  const anyDigits = str.match(/\d+/g);
  return anyDigits ? anyDigits[anyDigits.length - 1] : '0';
}

export class StoryGraphView {
  /**
   * @param {Object} deps
   * @param {HTMLElement} deps.container
   * @param {import('./StoryGraphService.js').StoryGraphService} deps.graphService
   * @param {Function} [deps.onJumpToRecord]
   */
  constructor({ container, graphService, onJumpToRecord = null }) {
    if (!container) throw new Error('StoryGraphView requires a container HTMLElement.');
    if (!graphService) throw new Error('StoryGraphView requires StoryGraphService.');

    this._container = container;
    this._service = graphService;
    this._onJumpToRecord = onJumpToRecord;

    this._mode = 'ARC_OVERVIEW'; // 'ARC_OVERVIEW' | 'ENCOUNTER_STATES'
    this._selectedArcId = '__ALL__';
    this._selectedEncounterId = null;
    this._selectedItem = null; // { kind: 'node'|'edge', data }
    this._zoom = 1.0;

    // Simulation state
    this._simEnabled = false;
    this._simActiveTags = new Set();
    this._simCompletedEncounters = new Set();
    this._simCurrentStateId = null;
    this._simVisitedStates = [];

    this._currentGraph = null;

    // Persistent dragged positions & floating physics state
    /** @type {Map<string, { x: number, y: number, phase: number, ampX: number, ampY: number }>} */
    this._nodePositions = new Map();
    this._renderedNodes = new Map(); // id -> { g, cx, cy }
    this._renderedEdges = []; // { edge, pathEl, labelEl, pairIndex }
    this._draggingNodeId = null;
    this._dragStartClient = null;
    this._dragMoved = false;
    this._rafId = null;
    this._svgEl = null;
  }

  mount() {
    this._renderShell();
    this.refresh();
    this._startFloatLoop();
  }

  destroy() {
    this._stopFloatLoop();
    this._container.innerHTML = '';
  }

  refresh() {
    this._populateSelectors();
    this._rebuildGraph();
    this._renderSimulationBar();
    this._renderSvgGraph();
    this._renderInspector();
  }

  _renderShell() {
    this._container.innerHTML = `
      <div class="sg-root">
        <div class="sg-toolbar">
          <div class="sg-toolbar-group">
            <button type="button" id="sg-mode-arc" class="sg-mode-btn active">Arc Overview</button>
            <button type="button" id="sg-mode-enc" class="sg-mode-btn">State Machine</button>
            <label class="devtools-field-inline">
              <span>Arc:</span>
              <select id="sg-arc-select"></select>
            </label>
            <label class="devtools-field-inline" id="sg-enc-select-wrap">
              <span>Encounter:</span>
              <select id="sg-enc-select"></select>
            </label>
          </div>
          <div class="sg-toolbar-group">
            <label class="sg-sim-toggle">
              <input type="checkbox" id="sg-sim-checkbox" />
              <span>Simulate Path</span>
            </label>
            <button type="button" id="sg-sim-reset">Reset Sim</button>
            <button type="button" id="sg-layout-reset">Reset Layout</button>
            <button type="button" id="sg-zoom-out">-</button>
            <span id="sg-zoom-label" class="sg-zoom-label">100%</span>
            <button type="button" id="sg-zoom-in">+</button>
          </div>
        </div>

        <div id="sg-sim-bar" class="sg-sim-bar" hidden></div>
        <div id="sg-warnings" class="sg-warnings" hidden></div>

        <div class="sg-workspace">
          <div class="sg-canvas-wrap">
            <div class="sg-legend">
              <span class="sg-legend-item"><i class="sg-dot sg-dot-unlock"></i>Unlocks / Success</span>
              <span class="sg-legend-item"><i class="sg-dot sg-dot-block"></i>Blocks / Fail</span>
              <span class="sg-legend-item"><i class="sg-dot sg-dot-timeout"></i>Timeout</span>
              <span class="sg-legend-item"><i class="sg-dot sg-dot-warn"></i>Locked / Unreachable</span>
              <span class="sg-legend-hint">Drag circles to arrange | Hover to preview | Double-click encounter to open states</span>
            </div>
            <div id="sg-canvas-scroll" class="sg-canvas-scroll"></div>
            <div id="sg-tooltip" class="sg-tooltip" hidden></div>
          </div>

          <aside id="sg-inspector" class="sg-inspector"></aside>
        </div>
      </div>
    `;

    this._container.querySelector('#sg-mode-arc').addEventListener('click', () => {
      this._mode = 'ARC_OVERVIEW';
      this._selectedItem = null;
      this.refresh();
    });

    this._container.querySelector('#sg-mode-enc').addEventListener('click', () => {
      this._mode = 'ENCOUNTER_STATES';
      this._selectedItem = null;
      this._resetStateSim();
      this.refresh();
    });

    this._container.querySelector('#sg-arc-select').addEventListener('change', (e) => {
      this._selectedArcId = e.target.value;
      this._selectedItem = null;
      this.refresh();
    });

    this._container.querySelector('#sg-enc-select').addEventListener('change', (e) => {
      this._selectedEncounterId = e.target.value || null;
      this._selectedItem = null;
      this._resetStateSim();
      this.refresh();
    });

    this._container.querySelector('#sg-sim-checkbox').addEventListener('change', (e) => {
      this._simEnabled = e.target.checked;
      if (this._simEnabled && this._mode === 'ENCOUNTER_STATES') {
        this._resetStateSim();
      }
      this._renderSimulationBar();
      this._renderSvgGraph();
      this._renderInspector();
    });

    this._container.querySelector('#sg-sim-reset').addEventListener('click', () => {
      this._simActiveTags.clear();
      this._simCompletedEncounters.clear();
      this._resetStateSim();
      this._renderSimulationBar();
      this._renderSvgGraph();
      this._renderInspector();
    });

    this._container.querySelector('#sg-layout-reset').addEventListener('click', () => {
      this._nodePositions.clear();
      this._renderSvgGraph();
    });

    this._container.querySelector('#sg-zoom-in').addEventListener('click', () => {
      this._zoom = Math.min(1.8, Math.round((this._zoom + 0.15) * 100) / 100);
      this._applyZoomLabel();
      this._renderSvgGraph();
    });

    this._container.querySelector('#sg-zoom-out').addEventListener('click', () => {
      this._zoom = Math.max(0.45, Math.round((this._zoom - 0.15) * 100) / 100);
      this._applyZoomLabel();
      this._renderSvgGraph();
    });
  }

  _applyZoomLabel() {
    const el = this._container.querySelector('#sg-zoom-label');
    if (el) el.textContent = `${Math.round(this._zoom * 100)}%`;
  }

  _populateSelectors() {
    const arcBtn = this._container.querySelector('#sg-mode-arc');
    const encBtn = this._container.querySelector('#sg-mode-enc');
    arcBtn.classList.toggle('active', this._mode === 'ARC_OVERVIEW');
    encBtn.classList.toggle('active', this._mode === 'ENCOUNTER_STATES');

    const arcSelect = this._container.querySelector('#sg-arc-select');
    const arcs = this._service.listStoryArcs();
    const arcOptions = [
      `<option value="__ALL__" ${this._selectedArcId === '__ALL__' ? 'selected' : ''}>All Encounters</option>`,
      `<option value="__UNASSIGNED__" ${this._selectedArcId === '__UNASSIGNED__' ? 'selected' : ''}>Unassigned / Global</option>`,
      ...arcs.map(
        (a) =>
          `<option value="${escapeHtml(a.arc_id)}" ${this._selectedArcId === a.arc_id ? 'selected' : ''}>
            ${escapeHtml(a.arc_id)} (${escapeHtml(a.internal_name)})
          </option>`
      ),
    ];
    arcSelect.innerHTML = arcOptions.join('');

    const encSelectWrap = this._container.querySelector('#sg-enc-select-wrap');
    const encSelect = this._container.querySelector('#sg-enc-select');
    const encounters = this._service.listEncounters(this._selectedArcId);

    encSelectWrap.style.display = this._mode === 'ENCOUNTER_STATES' ? 'flex' : 'none';

    if (encounters.length === 0) {
      this._selectedEncounterId = null;
      encSelect.innerHTML = '<option value="">(no encounters)</option>';
    } else {
      const stillValid = encounters.some((e) => e.encounter_id === this._selectedEncounterId);
      if (!stillValid) {
        this._selectedEncounterId = encounters[0].encounter_id;
      }
      encSelect.innerHTML = encounters
        .map(
          (e) =>
            `<option value="${escapeHtml(e.encounter_id)}" ${e.encounter_id === this._selectedEncounterId ? 'selected' : ''}>
              ${escapeHtml(e.encounter_id)} (${escapeHtml(e.location_label)})
            </option>`
        )
        .join('');
    }
  }

  _rebuildGraph() {
    if (this._mode === 'ARC_OVERVIEW') {
      this._currentGraph = this._service.buildArcOverviewGraph(this._selectedArcId);
    } else if (this._selectedEncounterId) {
      this._currentGraph = this._service.buildEncounterStateGraph(this._selectedEncounterId);
      if (this._simEnabled && !this._simCurrentStateId && this._currentGraph.encounter) {
        this._resetStateSim();
      }
    } else {
      this._currentGraph = {
        mode: 'ENCOUNTER_STATES',
        nodes: [],
        edges: [],
        warnings: [],
        canvasWidth: 680,
        canvasHeight: 420,
      };
    }

    // Initialize floating anchor positions for any new nodes
    const graph = this._currentGraph;
    if (graph && graph.nodes.length > 0) {
      graph.nodes.forEach((node, idx) => {
        const key = `${this._mode}:${node.id}`;
        if (!this._nodePositions.has(key)) {
          const cx = node.x + (node.width || 160) * 0.45;
          const cy = node.y + (node.height || 90) * 0.55;
          this._nodePositions.set(key, {
            x: cx,
            y: cy,
            phase: idx * 1.15,
            ampX: 2.2 + (idx % 3) * 0.7,
            ampY: 3.2 + (idx % 2) * 1.1,
          });
        }
      });
    }

    const warnEl = this._container.querySelector('#sg-warnings');
    const warnings = this._currentGraph.warnings || [];
    if (warnings.length > 0) {
      warnEl.hidden = false;
      warnEl.innerHTML = `<strong>Graph Warnings (${warnings.length}):</strong> ${warnings.map(escapeHtml).join(' | ')}`;
    } else {
      warnEl.hidden = true;
      warnEl.innerHTML = '';
    }
  }

  _resetStateSim() {
    const enc = this._selectedEncounterId
      ? this._service.buildEncounterStateGraph(this._selectedEncounterId).encounter
      : null;
    this._simCurrentStateId = enc ? enc.root_state_id : null;
    this._simVisitedStates = this._simCurrentStateId ? [this._simCurrentStateId] : [];
  }

  _renderSimulationBar() {
    const bar = this._container.querySelector('#sg-sim-bar');
    if (!this._simEnabled) {
      bar.hidden = true;
      return;
    }

    bar.hidden = false;
    const tagChips = Array.from(this._simActiveTags)
      .map(
        (tag) =>
          `<span class="sg-tag-chip">${escapeHtml(tag)} <button type="button" data-remove-tag="${escapeHtml(tag)}">x</button></span>`
      )
      .join('');

    let summaryText = '';
    if (this._mode === 'ARC_OVERVIEW' && this._currentGraph) {
      const evalMap = this._service.evaluateArcSimulation(this._currentGraph, {
        activeTags: Array.from(this._simActiveTags),
        completedEncounters: Array.from(this._simCompletedEncounters),
      });
      const vals = Object.values(evalMap);
      const avail = vals.filter((v) => v.status === 'AVAILABLE').length;
      const locked = vals.filter((v) => v.status === 'LOCKED').length;
      const blocked = vals.filter((v) => v.status === 'BLOCKED').length;
      const done = vals.filter((v) => v.status === 'COMPLETED').length;
      summaryText = `Available: ${avail} | Completed: ${done} | Locked: ${locked} | Blocked: ${blocked} (Click a circle to simulate completing it)`;
    } else if (this._mode === 'ENCOUNTER_STATES') {
      summaryText = `Current State: ${this._simCurrentStateId || 'NONE'} | Visited: ${this._simVisitedStates.length} (Click an outgoing edge to step)`;
    }

    bar.innerHTML = `
      <div class="sg-sim-row">
        <strong>Path Simulator:</strong>
        <span>${escapeHtml(summaryText)}</span>
      </div>
      <div class="sg-sim-row">
        <span>Active Simulated Tags:</span>
        <div class="sg-tag-list">${tagChips || '<span class="sg-muted">(none)</span>'}</div>
        <form id="sg-add-tag-form" class="sg-add-tag-form">
          <input type="text" id="sg-add-tag-input" placeholder="TAG_EXAMPLE" />
          <button type="submit">+ Tag</button>
        </form>
      </div>
    `;

    bar.querySelectorAll('button[data-remove-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._simActiveTags.delete(btn.getAttribute('data-remove-tag'));
        this._renderSimulationBar();
        this._renderSvgGraph();
        this._renderInspector();
      });
    });

    bar.querySelector('#sg-add-tag-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = bar.querySelector('#sg-add-tag-input');
      const raw = input.value.trim().replace(/[\s-]+/g, '_').toUpperCase();
      if (raw) {
        this._simActiveTags.add(raw);
        input.value = '';
        this._renderSimulationBar();
        this._renderSvgGraph();
        this._renderInspector();
      }
    });
  }

  _getSvgPoint(clientX, clientY) {
    if (!this._svgEl) return { x: 0, y: 0 };
    const pt = this._svgEl.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = this._svgEl.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const svgPt = pt.matrixTransform(ctm.inverse());
    return { x: svgPt.x, y: svgPt.y };
  }

  _showTooltip(node, simInfo, clientX, clientY) {
    const tip = this._container.querySelector('#sg-tooltip');
    const wrap = this._container.querySelector('.sg-canvas-wrap');
    if (!tip || !wrap) return;

    const rect = wrap.getBoundingClientRect();
    const lines = [
      `<strong>${escapeHtml(node.id)}</strong>`,
      node.kind === 'encounter'
        ? escapeHtml(node.subtitle || 'Encounter')
        : escapeHtml(`${node.isRoot ? 'ROOT | ' : ''}${node.stateType}`),
    ];
    if (simInfo) {
      lines.push(`<span class="sg-tip-status">[${escapeHtml(simInfo.status)}] ${escapeHtml(simInfo.reason)}</span>`);
    }

    tip.innerHTML = lines.join('<br/>');
    tip.hidden = false;
    tip.style.left = `${Math.max(8, clientX - rect.left + 14)}px`;
    tip.style.top = `${Math.max(8, clientY - rect.top - 12)}px`;
  }

  _hideTooltip() {
    const tip = this._container.querySelector('#sg-tooltip');
    if (tip) tip.hidden = true;
  }

  _renderSvgGraph() {
    const scrollEl = this._container.querySelector('#sg-canvas-scroll');
    const graph = this._currentGraph;
    this._renderedNodes.clear();
    this._renderedEdges = [];
    this._svgEl = null;

    if (!graph || graph.nodes.length === 0) {
      scrollEl.innerHTML = `
        <div class="sg-empty">
          No ${this._mode === 'ARC_OVERVIEW' ? 'encounters' : 'encounter states'} found for the current selection.
          Add records in the <strong>Tables &amp; Logs</strong> tab to visualize the graph.
        </div>
      `;
      return;
    }

    const simMap = this._simEnabled
      ? this._mode === 'ARC_OVERVIEW'
        ? this._service.evaluateArcSimulation(graph, {
            activeTags: Array.from(this._simActiveTags),
            completedEncounters: Array.from(this._simCompletedEncounters),
          })
        : this._service.evaluateStateSimulation(graph, {
            currentStateId: this._simCurrentStateId,
            visitedStates: this._simVisitedStates,
          })
      : {};

    let maxX = Math.max(760, graph.canvasWidth);
    let maxY = Math.max(460, graph.canvasHeight);
    for (const node of graph.nodes) {
      const pos = this._nodePositions.get(`${this._mode}:${node.id}`);
      if (pos) {
        maxX = Math.max(maxX, pos.x + NODE_RADIUS * 3);
        maxY = Math.max(maxY, pos.y + NODE_RADIUS * 3);
      }
    }

    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', String(Math.ceil(maxX * this._zoom)));
    svg.setAttribute('height', String(Math.ceil(maxY * this._zoom)));
    svg.setAttribute('viewBox', `0 0 ${maxX} ${maxY}`);
    svg.classList.add('sg-svg');
    this._svgEl = svg;

    svg.innerHTML = `
      <defs>
        <marker id="arrow-unlock" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#4caf50"></path>
        </marker>
        <marker id="arrow-block" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#e5534b"></path>
        </marker>
        <marker id="arrow-timeout" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#9c7cf4"></path>
        </marker>
      </defs>
    `;

    const edgeLayer = document.createElementNS(SVG_NS, 'g');
    const nodeLayer = document.createElementNS(SVG_NS, 'g');
    svg.appendChild(edgeLayer);
    svg.appendChild(nodeLayer);

    // Prepare edges
    const pairCounter = new Map();
    for (const edge of graph.edges) {
      const pairKey = `${edge.from}->${edge.to}`;
      const pairIndex = pairCounter.get(pairKey) || 0;
      pairCounter.set(pairKey, pairIndex + 1);

      const g = document.createElementNS(SVG_NS, 'g');
      g.classList.add('sg-edge', `sg-edge-${edge.kind.toLowerCase()}`);

      const isSelected = this._selectedItem?.kind === 'edge' && this._selectedItem.data.id === edge.id;
      if (isSelected) g.classList.add('sg-selected');

      const isSimStepable =
        this._simEnabled &&
        this._mode === 'ENCOUNTER_STATES' &&
        edge.from === this._simCurrentStateId;
      if (isSimStepable) g.classList.add('sg-edge-stepable');

      const pathEl = document.createElementNS(SVG_NS, 'path');
      pathEl.setAttribute('fill', 'none');
      pathEl.setAttribute(
        'marker-end',
        edge.kind === 'BLOCKS' || edge.kind === 'FAIL'
          ? 'url(#arrow-block)'
          : edge.kind === 'TIMEOUT'
            ? 'url(#arrow-timeout)'
            : 'url(#arrow-unlock)'
      );
      g.appendChild(pathEl);

      const labelEl = document.createElementNS(SVG_NS, 'text');
      labelEl.setAttribute('text-anchor', 'middle');
      labelEl.classList.add('sg-edge-label');
      labelEl.textContent = edge.label;
      g.appendChild(labelEl);

      g.addEventListener('click', (e) => {
        e.stopPropagation();
        this._selectedItem = { kind: 'edge', data: edge };
        if (isSimStepable) {
          this._takeSimulatedTransition(edge);
        } else {
          this._renderSvgGraph();
          this._renderInspector();
        }
      });

      edgeLayer.appendChild(g);
      this._renderedEdges.push({ edge, pathEl, labelEl, pairIndex });
    }

    // Prepare circular numbered nodes
    for (const node of graph.nodes) {
      const pos = this._nodePositions.get(`${this._mode}:${node.id}`) || { x: 100, y: 100, phase: 0, ampX: 2, ampY: 3 };
      const g = document.createElementNS(SVG_NS, 'g');
      g.classList.add('sg-node', 'sg-circle-node');
      g.setAttribute('transform', `translate(${pos.x}, ${pos.y})`);

      const simInfo = simMap[node.id];
      if (simInfo) {
        g.classList.add(`sg-sim-${simInfo.status.toLowerCase()}`);
      } else if (node.kind === 'state' && !node.reachable) {
        g.classList.add('sg-node-unreachable');
      }

      if (this._selectedItem?.kind === 'node' && this._selectedItem.data.id === node.id) {
        g.classList.add('sg-selected');
      }

      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('r', String(NODE_RADIUS));
      circle.setAttribute('cx', '0');
      circle.setAttribute('cy', '0');
      circle.classList.add('sg-node-circle');
      g.appendChild(circle);

      // Strictly only the number aligned with the encounter/state identifier
      const numText = document.createElementNS(SVG_NS, 'text');
      numText.setAttribute('x', '0');
      numText.setAttribute('y', '0');
      numText.setAttribute('text-anchor', 'middle');
      numText.setAttribute('dominant-baseline', 'central');
      numText.classList.add('sg-node-number');
      numText.textContent = extractNodeNumber(node.id, node.kind);
      g.appendChild(numText);

      // Hover tooltip
      g.addEventListener('pointerenter', (e) => {
        if (!this._draggingNodeId) {
          this._showTooltip(node, simInfo, e.clientX, e.clientY);
        }
      });
      g.addEventListener('pointermove', (e) => {
        if (!this._draggingNodeId) {
          this._showTooltip(node, simInfo, e.clientX, e.clientY);
        }
      });
      g.addEventListener('pointerleave', () => {
        this._hideTooltip();
      });

      // Drag start
      g.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        this._draggingNodeId = node.id;
        this._dragStartClient = { x: e.clientX, y: e.clientY };
        this._dragMoved = false;
        g.classList.add('sg-dragging');
        this._hideTooltip();
        try {
          g.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture unsupported
        }
      });

      g.addEventListener('pointerup', (e) => {
        if (this._draggingNodeId !== node.id) return;
        g.classList.remove('sg-dragging');
        const wasDrag = this._dragMoved;
        this._draggingNodeId = null;
        this._dragStartClient = null;
        this._dragMoved = false;

        if (!wasDrag) {
          this._selectedItem = { kind: 'node', data: node };
          if (this._simEnabled && this._mode === 'ARC_OVERVIEW' && node.kind === 'encounter') {
            this._toggleSimulatedEncounter(node);
          } else {
            this._renderSvgGraph();
            this._renderInspector();
          }
        }
      });

      g.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (node.kind === 'encounter') {
          this._drillIntoEncounter(node.id);
        }
      });

      nodeLayer.appendChild(g);
      this._renderedNodes.set(node.id, { g, cx: pos.x, cy: pos.y });
    }

    // Drag move handler on SVG canvas
    svg.addEventListener('pointermove', (e) => {
      if (!this._draggingNodeId) return;
      if (this._dragStartClient) {
        const dx = e.clientX - this._dragStartClient.x;
        const dy = e.clientY - this._dragStartClient.y;
        if (Math.hypot(dx, dy) > 4) {
          this._dragMoved = true;
        }
      }
      const pt = this._getSvgPoint(e.clientX, e.clientY);
      const key = `${this._mode}:${this._draggingNodeId}`;
      const pos = this._nodePositions.get(key);
      if (pos) {
        pos.x = Math.max(NODE_RADIUS + 8, pt.x);
        pos.y = Math.max(NODE_RADIUS + 8, pt.y);
      }
    });

    svg.addEventListener('pointercancel', () => {
      this._draggingNodeId = null;
      this._dragMoved = false;
    });

    scrollEl.innerHTML = '';
    scrollEl.appendChild(svg);
    this._updatePositionsFrame(performance.now());
  }

  _startFloatLoop() {
    this._stopFloatLoop();
    const tick = (now) => {
      this._updatePositionsFrame(now);
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  _stopFloatLoop() {
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  _updatePositionsFrame(nowMs) {
    if (!this._svgEl || this._renderedNodes.size === 0) {
      return;
    }

    const t = nowMs * 0.0014;

    // 1. Update floating circular node transforms
    for (const [nodeId, entry] of this._renderedNodes.entries()) {
      const pos = this._nodePositions.get(`${this._mode}:${nodeId}`);
      if (!pos) continue;

      const isDragged = this._draggingNodeId === nodeId;
      const fx = isDragged ? 0 : Math.cos(t * 0.9 + pos.phase) * pos.ampX;
      const fy = isDragged ? 0 : Math.sin(t * 1.15 + pos.phase) * pos.ampY;

      entry.cx = pos.x + fx;
      entry.cy = pos.y + fy;
      entry.g.setAttribute('transform', `translate(${entry.cx.toFixed(2)}, ${entry.cy.toFixed(2)})`);
    }

    // 2. Update all connected edges to meet circle perimeters cleanly
    for (const item of this._renderedEdges) {
      const src = this._renderedNodes.get(item.edge.from);
      const dst = this._renderedNodes.get(item.edge.to);
      if (!src || !dst) continue;

      if (item.edge.from === item.edge.to) {
        const cx = src.cx;
        const topY = src.cy - NODE_RADIUS;
        const d = `M ${cx - 14} ${topY + 3} C ${cx - 42} ${topY - 48}, ${cx + 42} ${topY - 48}, ${cx + 14} ${topY + 3}`;
        item.pathEl.setAttribute('d', d);
        item.labelEl.setAttribute('x', String(cx));
        item.labelEl.setAttribute('y', String(topY - 36));
        continue;
      }

      const dx = dst.cx - src.cx;
      const dy = dst.cy - src.cy;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;

      // Perpendicular offset for parallel edges
      const curveOffset = item.pairIndex === 0 ? 0 : (item.pairIndex % 2 === 1 ? 1 : -1) * 28 * Math.ceil(item.pairIndex / 2);
      const px = -uy;
      const py = ux;

      const startX = src.cx + ux * (NODE_RADIUS + 2);
      const startY = src.cy + uy * (NODE_RADIUS + 2);
      const endX = dst.cx - ux * (NODE_RADIUS + 5);
      const endY = dst.cy - uy * (NODE_RADIUS + 5);

      const midX = (startX + endX) / 2 + px * curveOffset;
      const midY = (startY + endY) / 2 + py * curveOffset;

      const d = `M ${startX.toFixed(1)} ${startY.toFixed(1)} Q ${midX.toFixed(1)} ${midY.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}`;
      item.pathEl.setAttribute('d', d);
      item.labelEl.setAttribute('x', String(midX.toFixed(1)));
      item.labelEl.setAttribute('y', String((midY - 6).toFixed(1)));
    }
  }

  _toggleSimulatedEncounter(node) {
    if (this._simCompletedEncounters.has(node.id)) {
      this._simCompletedEncounters.delete(node.id);
      for (const t of node.grantedTags) {
        this._simActiveTags.delete(t);
      }
    } else {
      this._simCompletedEncounters.add(node.id);
      for (const t of node.grantedTags) {
        this._simActiveTags.add(t);
      }
      for (const t of node.removedTags) {
        this._simActiveTags.delete(t);
      }
    }
    this._renderSimulationBar();
    this._renderSvgGraph();
    this._renderInspector();
  }

  _takeSimulatedTransition(edge) {
    this._simCurrentStateId = edge.to;
    if (!this._simVisitedStates.includes(edge.to)) {
      this._simVisitedStates.push(edge.to);
    }
    for (const t of edge.grantedTags || []) {
      this._simActiveTags.add(t);
    }
    for (const t of edge.removedTags || []) {
      this._simActiveTags.delete(t);
    }
    const targetNode = this._currentGraph?.nodes?.find((n) => n.id === edge.to);
    if (targetNode) {
      for (const t of targetNode.grantedTags || []) {
        this._simActiveTags.add(t);
      }
      for (const t of targetNode.removedTags || []) {
        this._simActiveTags.delete(t);
      }
    }
    this._renderSimulationBar();
    this._renderSvgGraph();
    this._renderInspector();
  }

  _drillIntoEncounter(encounterId) {
    this._selectedEncounterId = encounterId;
    this._mode = 'ENCOUNTER_STATES';
    this._selectedItem = null;
    this._resetStateSim();
    this.refresh();
  }

  _renderInspector() {
    const panel = this._container.querySelector('#sg-inspector');
    if (!this._selectedItem) {
      panel.innerHTML = `
        <h3>Inspector</h3>
        <p class="sg-muted">Hover or click any numbered circle to inspect its encounter/state details, progression, and blocked paths. Drag circles freely to rearrange. Double-click an encounter circle to open its state machine.</p>
      `;
      return;
    }

    const { kind, data } = this._selectedItem;

    if (kind === 'node' && data.kind === 'encounter') {
      const blocks = this._currentGraph.edges.filter((e) => e.from === data.id && e.kind === 'BLOCKS');
      const unlocks = this._currentGraph.edges.filter((e) => e.from === data.id && e.kind === 'UNLOCKS');
      const blockedBy = this._currentGraph.edges.filter((e) => e.to === data.id && e.kind === 'BLOCKS');

      panel.innerHTML = `
        <h3>Encounter: ${escapeHtml(data.id)}</h3>
        <div class="sg-insp-actions">
          <button type="button" id="sg-insp-open-sm">Open State Machine</button>
          ${this._onJumpToRecord ? `<button type="button" id="sg-insp-edit">Edit in Tables Tab</button>` : ''}
        </div>
        <dl class="sg-dl">
          <dt>Arc</dt><dd>${escapeHtml(data.arcId || 'Unassigned')}</dd>
          <dt>Location</dt><dd>${escapeHtml(data.subtitle || '-')}</dd>
          <dt>Root State</dt><dd>${escapeHtml(data.rootStateId)}</dd>
          <dt>States / Transitions</dt><dd>${data.stateCount} / ${data.transitionCount}</dd>
          <dt>Required Tags</dt><dd>${escapeHtml(data.requiredTags.join(', ') || 'None')}</dd>
          <dt>Forbidden Tags</dt><dd>${escapeHtml(data.forbiddenTags.join(', ') || 'None')}</dd>
          <dt>Grants Tags</dt><dd>${escapeHtml(data.grantedTags.join(', ') || 'None')}</dd>
          <dt>Unlocks Next</dt><dd>${unlocks.map((e) => `${escapeHtml(e.to)} (${escapeHtml(e.tags.join(', '))})`).join('<br/>') || 'None'}</dd>
          <dt>Blocks If Chosen</dt><dd>${blocks.map((e) => `${escapeHtml(e.to)} (${escapeHtml(e.tags.join(', '))})`).join('<br/>') || 'None'}</dd>
          <dt>Blocked By</dt><dd>${blockedBy.map((e) => `${escapeHtml(e.from)} (${escapeHtml(e.tags.join(', '))})`).join('<br/>') || 'None'}</dd>
        </dl>
      `;

      panel.querySelector('#sg-insp-open-sm').addEventListener('click', () => this._drillIntoEncounter(data.id));
      const editBtn = panel.querySelector('#sg-insp-edit');
      if (editBtn) {
        editBtn.addEventListener('click', () => this._onJumpToRecord(data.table, data.pk));
      }
      return;
    }

    if (kind === 'node' && data.kind === 'state') {
      const outgoing = this._currentGraph.edges.filter((e) => e.from === data.id);
      const outButtons = outgoing
        .map(
          (e, i) =>
            `<button type="button" data-step-edge="${i}" class="sg-step-btn">${escapeHtml(e.kind)}: ${escapeHtml(e.label)} -> ${escapeHtml(e.to)}</button>`
        )
        .join('');

      panel.innerHTML = `
        <h3>State: ${escapeHtml(data.id)}</h3>
        <div class="sg-insp-actions">
          ${this._onJumpToRecord ? `<button type="button" id="sg-insp-edit">Edit in Tables Tab</button>` : ''}
        </div>
        <dl class="sg-dl">
          <dt>Type</dt><dd>${escapeHtml(data.stateType)} ${data.isRoot ? '(ROOT)' : ''}</dd>
          <dt>Reachable</dt><dd>${data.reachable ? 'Yes' : 'NO (Unreachable)'}</dd>
          <dt>Exit Status</dt><dd>${escapeHtml(data.exitResolutionStatus || '-')}</dd>
          <dt>Pressure Timer</dt><dd>${data.pressureSeconds !== null ? `${data.pressureSeconds}s` : '-'}</dd>
          <dt>On-Enter Tags</dt><dd>${escapeHtml(data.grantedTags.join(', ') || 'None')}</dd>
          <dt>Outgoing (${outgoing.length})</dt><dd>${outgoing.map((e) => `${escapeHtml(e.kind)} -> ${escapeHtml(e.to)}`).join('<br/>') || 'Terminal / Exit'}</dd>
        </dl>
        ${this._simEnabled && data.id === this._simCurrentStateId && outgoing.length ? `<div class="sg-step-list"><strong>Simulate Next Step:</strong>${outButtons}</div>` : ''}
      `;

      const editBtn = panel.querySelector('#sg-insp-edit');
      if (editBtn) {
        editBtn.addEventListener('click', () => this._onJumpToRecord(data.table, data.pk));
      }
      panel.querySelectorAll('button[data-step-edge]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const edge = outgoing[Number(btn.getAttribute('data-step-edge'))];
          if (edge) this._takeSimulatedTransition(edge);
        });
      });
      return;
    }

    if (kind === 'edge') {
      panel.innerHTML = `
        <h3>Edge: ${escapeHtml(data.kind)}</h3>
        <div class="sg-insp-actions">
          ${this._onJumpToRecord && data.table ? `<button type="button" id="sg-insp-edit">Edit Transition in Tables Tab</button>` : ''}
        </div>
        <dl class="sg-dl">
          <dt>From</dt><dd>${escapeHtml(data.from)}</dd>
          <dt>To</dt><dd>${escapeHtml(data.to)}</dd>
          <dt>Label</dt><dd>${escapeHtml(data.label)}</dd>
          ${data.choiceText ? `<dt>Choice Text</dt><dd>${escapeHtml(data.choiceText)}</dd>` : ''}
          ${data.tags ? `<dt>Tags</dt><dd>${escapeHtml(data.tags.join(', '))}</dd>` : ''}
          ${data.grantedTags?.length ? `<dt>Grants Tags</dt><dd>${escapeHtml(data.grantedTags.join(', '))}</dd>` : ''}
          ${data.removedTags?.length ? `<dt>Removes Tags</dt><dd>${escapeHtml(data.removedTags.join(', '))}</dd>` : ''}
          ${data.skillCheck ? `<dt>Skill Check</dt><dd>${escapeHtml(JSON.stringify(data.skillCheck))}</dd>` : ''}
          ${data.worldTagConditions ? `<dt>Tag Conditions</dt><dd>${escapeHtml(JSON.stringify(data.worldTagConditions))}</dd>` : ''}
        </dl>
      `;

      const editBtn = panel.querySelector('#sg-insp-edit');
      if (editBtn) {
        editBtn.addEventListener('click', () => this._onJumpToRecord(data.table, data.pk));
      }
    }
  }
}

export default StoryGraphView;
