(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const state = {
    ready: false,
    renderTimer: null,
    renderSeq: 0,
    dirty: false,
    titleEdited: false,
    diagrams: [],
    activeIndex: 0,
    zoom: 1,
    zoomMode: 'fit',
    dark: false,
  };

  const $ = (id) => document.getElementById(id);

  /* ------------------------------------------------------------------ */
  /* helpers                                                             */
  /* ------------------------------------------------------------------ */

  function escapeXml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  let colorProbeCtx = null;

  function srgbColorToRgb(value) {
    const match = /^color\(\s*srgb\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)(?:\s*\/\s*([-\d.]+))?\s*\)$/i.exec(
      value
    );
    if (!match) return value;
    const toByte = (n) => Math.round(Math.min(1, Math.max(0, Number(n))) * 255);
    const r = toByte(match[1]);
    const g = toByte(match[2]);
    const b = toByte(match[3]);
    if (match[4] !== undefined) {
      const a = Math.max(0, Math.min(1, Number(match[4])));
      return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + a + ')';
    }
    return 'rgb(' + r + ', ' + g + ', ' + b + ')';
  }

  /// Convert any computed CSS color to a legacy-compatible rgb()/rgba() value so
  /// exported SVGs keep their colors in viewers that lack CSS Color 4 support.
  function normalizeCssColor(value) {
    let v = String(value || '').trim();
    if (
      !v ||
      v === 'none' ||
      v === 'transparent' ||
      v === 'currentColor' ||
      /^(url|var)\(/i.test(v)
    ) {
      return v;
    }
    v = srgbColorToRgb(v);
    try {
      if (!colorProbeCtx) colorProbeCtx = document.createElement('canvas').getContext('2d');
      const sentinel = '#010203';
      colorProbeCtx.fillStyle = sentinel;
      colorProbeCtx.fillStyle = v;
      const out = colorProbeCtx.fillStyle;
      if (out && out !== sentinel) return srgbColorToRgb(out);
      const sentinel2 = '#040506';
      colorProbeCtx.fillStyle = sentinel2;
      colorProbeCtx.fillStyle = v;
      const out2 = colorProbeCtx.fillStyle;
      if (out2 && out2 !== sentinel2) return srgbColorToRgb(out2);
    } catch (e) {
      /* ignore */
    }
    return v;
  }

  function slugify(input) {
    return String(input || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80)
      .replace(/-+$/g, '') || 'untitled';
  }

  function getTitle() {
    const el = $('docTitle');
    const title = el ? el.value.trim().replace(/\s+/g, ' ') : '';
    return title || 'Untitled diagram';
  }

  function getSavedFilename() {
    const el = $('filename');
    return el ? el.value.trim() : '';
  }

  function showToast(message, type) {
    const wrap = $('toasts');
    if (!wrap) return;
    const toast = document.createElement('div');
    toast.className = 'toast ' + (type || 'info');
    const text = document.createElement('span');
    text.textContent = message;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Dismiss');
    close.textContent = '×';
    close.addEventListener('click', () => toast.remove());
    toast.append(text, close);
    wrap.appendChild(toast);
    setTimeout(() => {
      toast.classList.add('leaving');
      setTimeout(() => toast.remove(), 220);
    }, 3800);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  /* ------------------------------------------------------------------ */
  /* mermaid block extraction                                            */
  /* ------------------------------------------------------------------ */

  const MERMAID_START = /^(?:flowchart|graph|sequenceDiagram|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|quadrantChart|requirementDiagram|gitGraph|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment|mindmap|timeline|zenuml|sankey-beta|xychart-beta|xychart|block-beta|packet-beta|kanban|architecture-beta|radar-beta|treemap-beta|venn-beta|wardley-beta|cynefin-beta|usecase-beta|ishikawa|railroad(?:-ebnf|-abnf|-peg)?|json-beta|yaml-beta|info|agentflow|eventmodeling|treeview|swimlane)\b/;

  function firstMermaidLine(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    let i = 0;
    if (lines[0] && lines[0].trim() === '---') {
      for (let j = 1; j < lines.length; j++) {
        const t = lines[j].trim();
        if (t === '---' || t === '...') {
          i = j + 1;
          break;
        }
      }
    }
    for (; i < lines.length; i++) {
      const t = lines[i].trim();
      if (!t || t.startsWith('%%')) continue;
      return t;
    }
    return '';
  }

  function looksLikeMermaid(text) {
    return MERMAID_START.test(firstMermaidLine(text));
  }

  function getFenceInfo(line) {
    const match = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!match) return null;
    const marker = match[1];
    const info = match[2].trim();
    if (marker[0] === '`' && info.includes('`')) return null;
    return { char: marker[0], length: marker.length, info };
  }

  function extractMermaidBlocks(markdown) {
    const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
      const open = getFenceInfo(lines[i]);
      if (!open) {
        i++;
        continue;
      }
      i++;
      const content = [];
      while (i < lines.length) {
        const close = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(lines[i]);
        if (close && close[1][0] === open.char && close[1].length >= open.length) {
          i++;
          break;
        }
        content.push(lines[i]);
        i++;
      }
      const langToken = (open.info.split(/\s+/)[0] || '')
        .replace(/^\{+|\}+$/g, '')
        .replace(/^\./, '')
        .toLowerCase();
      if (langToken === 'mermaid') {
        const source = content.join('\n').trim();
        if (source) blocks.push(source);
      }
    }
    if (!blocks.length) {
      const trimmed = String(markdown || '').trim();
      if (trimmed && looksLikeMermaid(trimmed)) blocks.push(trimmed);
    }
    return blocks;
  }

  const TYPE_LABELS = {
    flowchart: 'Flowchart',
    'flowchart-v2': 'Flowchart',
    'flowchart-elk': 'Flowchart',
    graph: 'Flowchart',
    sequence: 'Sequence diagram',
    sequencediagram: 'Sequence diagram',
    class: 'Class diagram',
    classdiagram: 'Class diagram',
    'classdiagram-v2': 'Class diagram',
    state: 'State diagram',
    statediagram: 'State diagram',
    'statediagram-v2': 'State diagram',
    er: 'ER diagram',
    erdiagram: 'ER diagram',
    gantt: 'Gantt chart',
    pie: 'Pie chart',
    journey: 'User journey',
    gitgraph: 'Git graph',
    mindmap: 'Mindmap',
    timeline: 'Timeline',
    quadrantchart: 'Quadrant chart',
    requirement: 'Requirement diagram',
    requirementdiagram: 'Requirement diagram',
    c4: 'C4 diagram',
    sankey: 'Sankey diagram',
    'sankey-beta': 'Sankey diagram',
    xychart: 'XY chart',
    'xychart-beta': 'XY chart',
    block: 'Block diagram',
    'block-beta': 'Block diagram',
    packet: 'Packet diagram',
    'packet-beta': 'Packet diagram',
    architecture: 'Architecture diagram',
    'architecture-beta': 'Architecture diagram',
    radar: 'Radar chart',
    'radar-beta': 'Radar chart',
    treemap: 'Treemap',
    'treemap-beta': 'Treemap',
    kanban: 'Kanban',
    venn: 'Venn diagram',
    'venn-beta': 'Venn diagram',
    ishikawa: 'Ishikawa diagram',
    wardley: 'Wardley map',
    'wardley-beta': 'Wardley map',
    cynefin: 'Cynefin',
    'cynefin-beta': 'Cynefin',
    usecase: 'Use case diagram',
    'usecase-beta': 'Use case diagram',
    zenuml: 'ZenUML',
    railroad: 'Railroad diagram',
    'railroad-ebnf': 'Railroad diagram',
    'railroad-abnf': 'Railroad diagram',
    'railroad-peg': 'Railroad diagram',
    json: 'JSON diagram',
    'json-beta': 'JSON diagram',
    yaml: 'YAML diagram',
    'yaml-beta': 'YAML diagram',
    info: 'Info diagram',
    agentflow: 'Agent flow',
    eventmodeling: 'Event modeling',
    treeview: 'Tree view',
    swimlane: 'Swimlane diagram',
  };

  function friendlyDiagramType(raw) {
    const key = String(raw || '').trim().toLowerCase();
    if (!key) return 'Diagram';
    if (TYPE_LABELS[key]) return TYPE_LABELS[key];
    const cleaned = key.replace(/-v\d+$/, '').replace(/-beta$/, '');
    if (TYPE_LABELS[cleaned]) return TYPE_LABELS[cleaned];
    return cleaned.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  /* ------------------------------------------------------------------ */
  /* theme                                                               */
  /* ------------------------------------------------------------------ */

  function applyTheme(dark, persist) {
    document.documentElement.classList.toggle('dark', !!dark);
    state.dark = !!dark;
    if (persist) {
      try {
        localStorage.setItem('mermaid.theme.dark', JSON.stringify(!!dark));
      } catch (e) {
        /* storage may be blocked */
      }
    }
    const btn = $('themeBtn');
    if (btn) {
      btn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
      btn.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
    }
    if (persist && state.ready) {
      initMermaid();
      render(true);
    }
  }

  function initTheme() {
    let dark = null;
    try {
      dark = JSON.parse(localStorage.getItem('mermaid.theme.dark'));
    } catch (e) {
      dark = null;
    }
    if (dark === null || dark === undefined) {
      dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    applyTheme(!!dark, false);
  }

  /* ------------------------------------------------------------------ */
  /* mermaid rendering                                                   */
  /* ------------------------------------------------------------------ */

  function showEmpty(show) {
    const el = $('previewEmpty');
    if (el) el.hidden = !show;
  }

  function showPreviewError(message) {
    const el = $('previewError');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
  }

  function hidePreviewError() {
    const el = $('previewError');
    if (el) el.hidden = true;
  }

  function formatMermaidError(err) {
    let msg = '';
    if (err && typeof err === 'object') {
      msg = err.message || err.str || String(err);
    } else {
      msg = String(err || 'Unknown error');
    }
    msg = msg.trim() || 'Unknown error';
    return msg;
  }

  function initMermaid() {
    if (!window.mermaid || typeof window.mermaid.render !== 'function') {
      showPreviewError('The Mermaid library failed to load.');
      return;
    }
    try {
      if (typeof window.mermaid.initialize === 'function') {
        window.mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: state.dark ? 'dark' : 'default',
          fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
        });
      }
      state.ready = true;
    } catch (err) {
      console.error(err);
      showPreviewError('Could not initialize the Mermaid renderer.');
    }
  }

  function naturalSvgDimensions(svgEl, diagram) {
    let vb = (svgEl.getAttribute('viewBox') || '')
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    const hasVb = vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0;
    let width = Number(diagram && diagram.width) || 0;
    let height = Number(diagram && diagram.height) || 0;
    if (!width || !height) {
      if (hasVb) {
        width = vb[2];
        height = vb[3];
      } else {
        width = parseFloat(svgEl.getAttribute('width')) || 640;
        height = parseFloat(svgEl.getAttribute('height')) || 400;
      }
    }
    if (!hasVb) vb = [0, 0, width, height];
    return { width, height, viewBox: vb };
  }

  function normalizeRenderedSvg(svgEl, diagram) {
    const dims = naturalSvgDimensions(svgEl, diagram);
    const style = (svgEl.getAttribute('style') || '').replace(/max-width\s*:[^;]+;?/gi, '').trim();
    if (style) {
      svgEl.setAttribute('style', style + '; max-width: none;');
    } else {
      svgEl.setAttribute('style', 'max-width: none;');
    }
    svgEl.setAttribute('width', String(dims.width));
    svgEl.setAttribute('height', String(dims.height));
    svgEl.setAttribute('viewBox', dims.viewBox.join(' '));
    svgEl.dataset.naturalWidth = String(dims.width);
    svgEl.dataset.naturalHeight = String(dims.height);
  }

  function applyZoom() {
    const svg = document.querySelector('#diagramStage .diagram-sheet svg');
    updateZoomLabel();
    if (!svg) return;
    const w = parseFloat(svg.dataset.naturalWidth);
    const h = parseFloat(svg.dataset.naturalHeight);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;
    svg.style.maxWidth = 'none';
    svg.style.width = w * state.zoom + 'px';
    svg.style.height = h * state.zoom + 'px';
  }

  function updateZoomLabel() {
    const el = $('zoomLabel');
    if (el) el.textContent = Math.round((state.zoom || 1) * 100) + '%';
  }

  function fitToViewport() {
    const viewport = $('diagramViewport');
    const svg = document.querySelector('#diagramStage .diagram-sheet svg');
    if (!viewport || !svg) {
      updateZoomLabel();
      return;
    }
    const w = parseFloat(svg.dataset.naturalWidth);
    const h = parseFloat(svg.dataset.naturalHeight);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;
    // Viewport padding (24px each side) + sheet padding (18px) and border (1px).
    const availW = viewport.clientWidth - 48 - 38;
    const availH = viewport.clientHeight - 48 - 38;
    let zoom = 1;
    if (availW > 0 && availH > 0) {
      zoom = Math.min(availW / w, availH / h);
    }
    if (!Number.isFinite(zoom) || zoom <= 0) zoom = 1;
    zoom = Math.max(0.05, Math.min(zoom, 1.25));
    state.zoom = zoom;
    applyZoom();
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
  }

  function renderSelector() {
    const select = $('diagramSelect');
    if (!select) return;
    select.innerHTML = '';
    if (!state.diagrams.length) {
      const opt = document.createElement('option');
      opt.value = '0';
      opt.textContent = 'No diagrams';
      select.appendChild(opt);
      select.disabled = true;
      return;
    }
    state.diagrams.forEach((diagram, index) => {
      const opt = document.createElement('option');
      opt.value = String(index);
      const label = diagram.error ? 'Error' : friendlyDiagramType(diagram.type);
      opt.textContent = 'Diagram ' + (index + 1) + ' · ' + label;
      select.appendChild(opt);
    });
    select.disabled = state.diagrams.length <= 1;
    select.value = String(state.activeIndex);
  }

  function displayActive(fit) {
    const stage = $('diagramStage');
    const viewport = $('diagramViewport');
    if (!stage) return;
    const diagram = state.diagrams[state.activeIndex];
    if (!diagram) {
      stage.replaceChildren();
      updateZoomLabel();
      return;
    }
    if (diagram.error) {
      stage.replaceChildren();
      showPreviewError('Could not render diagram:\n\n' + diagram.error);
      updateZoomLabel();
      return;
    }
    hidePreviewError();
    const prevLeft = viewport ? viewport.scrollLeft : 0;
    const prevTop = viewport ? viewport.scrollTop : 0;
    const sheet = document.createElement('div');
    sheet.className = 'diagram-sheet';
    sheet.innerHTML = diagram.svg;
    const svg = sheet.querySelector('svg');
    if (!svg) {
      stage.replaceChildren();
      showPreviewError('Could not render diagram:\n\nThe Mermaid renderer returned no SVG.');
      return;
    }
    normalizeRenderedSvg(svg, diagram);
    if (typeof diagram.bindFunctions === 'function') {
      try {
        diagram.bindFunctions(sheet);
      } catch (err) {
        console.warn('Mermaid bindFunctions failed', err);
      }
    }
    stage.replaceChildren(sheet);
    if (fit || state.zoomMode === 'fit') {
      state.zoomMode = 'fit';
      fitToViewport();
    } else {
      applyZoom();
      if (viewport) {
        viewport.scrollLeft = prevLeft;
        viewport.scrollTop = prevTop;
      }
    }
  }

  function updateStats(markdown, diagrams) {
    const text = markdown || '';
    const lines = text.length ? text.split('\n').length : 0;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    const count = diagrams || 0;
    const set = (id, value) => {
      const el = $(id);
      if (el) el.textContent = value;
    };
    set('statLines', lines + (lines === 1 ? ' line' : ' lines'));
    set('statWords', words + (words === 1 ? ' word' : ' words'));
    set('statDiagrams', count + (count === 1 ? ' diagram' : ' diagrams'));
  }

  function scheduleRender() {
    if (state.renderTimer) clearTimeout(state.renderTimer);
    state.renderTimer = setTimeout(() => {
      state.renderTimer = null;
      render(false);
    }, 260);
  }

  function removeStrayMermaidError(id) {
    ['d' + id, id].forEach((nodeId) => {
      const el = document.getElementById(nodeId);
      if (el && el.parentNode === document.body) el.remove();
    });
    document
      .querySelectorAll('body > div[id^="d' + id + '"]')
      .forEach((el) => el.remove());
  }

  async function render(fit) {
    const editor = $('editor');
    if (!editor || !state.ready) return;
    const markdown = editor.value;
    const seq = ++state.renderSeq;
    const blocks = extractMermaidBlocks(markdown);
    updateStats(markdown, blocks.length);

    if (!blocks.length) {
      state.diagrams = [];
      state.activeIndex = 0;
      renderSelector();
      const stage = $('diagramStage');
      if (stage) stage.replaceChildren();
      hidePreviewError();
      showEmpty(true);
      updateZoomLabel();
      return;
    }

    showEmpty(false);
    const active = Math.min(Math.max(state.activeIndex, 0), blocks.length - 1);
    const results = [];

    for (let i = 0; i < blocks.length; i++) {
      const id = 'mmd-' + seq + '-' + i;
      try {
        const result = await window.mermaid.render(id, blocks[i]);
        if (seq !== state.renderSeq) return;
        results.push({
          source: blocks[i],
          svg: result.svg,
          width: Number(result.width) || 0,
          height: Number(result.height) || 0,
          type: result.diagramType || '',
          error: null,
          bindFunctions: typeof result.bindFunctions === 'function' ? result.bindFunctions : null,
        });
      } catch (err) {
        if (seq !== state.renderSeq) return;
        removeStrayMermaidError(id);
        results.push({
          source: blocks[i],
          svg: '',
          width: 0,
          height: 0,
          type: '',
          error: formatMermaidError(err),
          bindFunctions: null,
        });
      }
    }

    if (seq !== state.renderSeq) return;
    state.diagrams = results;
    state.activeIndex = active;
    renderSelector();
    displayActive(fit);
  }

  /* ------------------------------------------------------------------ */
  /* dirty state & active document                                       */
  /* ------------------------------------------------------------------ */

  function setDirty(dirty) {
    state.dirty = !!dirty;
    updateBadge();
  }

  function updateBadge() {
    const badge = $('dirtyBadge');
    if (!badge) return;
    const saved = getSavedFilename();
    if (state.dirty) {
      badge.textContent = 'Unsaved changes';
      badge.className = 'dirty-badge dirty';
    } else if (saved) {
      badge.textContent = 'Saved';
      badge.className = 'dirty-badge saved';
    } else {
      badge.textContent = 'Draft';
      badge.className = 'dirty-badge draft';
    }
  }

  function updateActiveDoc() {
    const current = getSavedFilename();
    document.querySelectorAll('#documentsList .file-item').forEach((el) => {
      el.classList.toggle('active', !!current && el.dataset.name === current);
    });
  }

  function onEditorLoaded() {
    const editor = $('editor');
    if (!editor) return;
    state.dirty = false;
    state.titleEdited = false;
    state.activeIndex = 0;
    state.zoomMode = 'fit';
    updateBadge();
    updateActiveDoc();
    render(true);
    if (window.innerWidth <= 960) document.body.classList.remove('sidebar-open');
  }

  /* ------------------------------------------------------------------ */
  /* saving: keep the markdown H1 in sync with the title field           */
  /* ------------------------------------------------------------------ */

  function extractH1(markdown) {
    const lines = markdown.split('\n');
    let start = 0;
    if (lines[0] && lines[0].trim() === '---') {
      for (let i = 1; i < lines.length; i++) {
        const t = lines[i].trim();
        if (t === '---' || t === '...') {
          start = i + 1;
          break;
        }
      }
    }
    let inFence = false;
    for (let i = start; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (/^(```|~~~)/.test(trimmed)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const heading = lines[i].match(/^\s{0,3}#\s+(.*?)\s*#*\s*$/);
      if (heading) {
        const cleaned = heading[1].replace(/[*_`~]/g, '').replace(/\s+/g, ' ').trim();
        if (cleaned) return cleaned;
      }
    }
    return '';
  }

  function syncTitleToMarkdown(markdown, title) {
    const lines = markdown.split('\n');
    let start = 0;
    // Skip YAML frontmatter, if present.
    if (lines[0] && lines[0].trim() === '---') {
      for (let i = 1; i < lines.length; i++) {
        const t = lines[i].trim();
        if (t === '---' || t === '...') {
          start = i + 1;
          break;
        }
      }
    }
    let inFence = false;
    for (let i = start; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (/^(```|~~~)/.test(trimmed)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const heading = lines[i].match(/^\s{0,3}#\s+(.*?)\s*#*\s*$/);
      if (heading) {
        if (heading[1] === title) return markdown;
        lines[i] = '# ' + title;
        return lines.join('\n');
      }
    }
    const before = lines.slice(0, start);
    const rest = lines.slice(start);
    if (start > 0) {
      return before.concat(['', '# ' + title, '', ...rest]).join('\n');
    }
    return ('# ' + title + '\n\n' + markdown).replace(/\s+$/, '') + '\n';
  }

  /* ------------------------------------------------------------------ */
  /* SVG / PNG / source export builders                                  */
  /* ------------------------------------------------------------------ */

  const SVG_ATTR_CSS_PROPS = {
    fill: 'fill',
    stroke: 'stroke',
    'stroke-width': 'stroke-width',
    'stroke-dasharray': 'stroke-dasharray',
    'stroke-dashoffset': 'stroke-dashoffset',
    'stroke-opacity': 'stroke-opacity',
    'stroke-linecap': 'stroke-linecap',
    'stroke-linejoin': 'stroke-linejoin',
    'stroke-miterlimit': 'stroke-miterlimit',
    'fill-opacity': 'fill-opacity',
    'fill-rule': 'fill-rule',
    'clip-rule': 'clip-rule',
    opacity: 'opacity',
    color: 'color',
    'font-family': 'font-family',
    'font-size': 'font-size',
    'font-weight': 'font-weight',
    'font-style': 'font-style',
    filter: 'filter',
    'stop-color': 'stop-color',
    'stop-opacity': 'stop-opacity',
    'flood-color': 'flood-color',
    'flood-opacity': 'flood-opacity',
    'lighting-color': 'lighting-color',
    'text-decoration-color': 'text-decoration-color',
    'marker-start': 'marker-start',
    'marker-mid': 'marker-mid',
    'marker-end': 'marker-end',
  };

  const COLOR_CSS_PROPS = new Set([
    'fill',
    'stroke',
    'color',
    'stop-color',
    'flood-color',
    'lighting-color',
    'text-decoration-color',
  ]);

  /// Bake Mermaid v13's CSS custom properties (and CSS Color 4 relative colors)
  /// into plain presentation attributes. External SVG viewers do not resolve
  /// `var(--_nt)` / `color(from ...)` in presentation attributes, which made
  /// dark-theme labels fall back to black.
  function bakeComputedStyles(root) {
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText =
      'position:fixed;left:-100000px;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;';
    host.appendChild(root);
    document.body.appendChild(host);
    try {
      const elements = [root, ...root.querySelectorAll('*')];
      for (const el of elements) {
        const cs = getComputedStyle(el);
        for (const attr of Array.from(el.attributes)) {
          if (!/var\(/i.test(attr.value)) continue;
          const cssProp = SVG_ATTR_CSS_PROPS[attr.name.toLowerCase()];
          if (!cssProp) continue;
          let resolved = cs.getPropertyValue(cssProp);
          if (!resolved || !resolved.trim()) continue;
          resolved = resolved.trim();
          if (COLOR_CSS_PROPS.has(cssProp)) resolved = normalizeCssColor(resolved);
          el.setAttribute(attr.name, resolved);
        }
        if (el.style && el.style.length) {
          const names = [];
          for (let i = 0; i < el.style.length; i++) names.push(el.style[i]);
          for (const name of names) {
            if (name.startsWith('--')) continue;
            const value = el.style.getPropertyValue(name);
            if (!/var\(|color\(/i.test(value)) continue;
            let resolved = cs.getPropertyValue(name).trim();
            if (!resolved) continue;
            if (COLOR_CSS_PROPS.has(name) || /color$/i.test(name)) {
              resolved = normalizeCssColor(resolved);
            }
            el.style.setProperty(name, resolved, el.style.getPropertyPriority(name));
          }
        }
      }

      // Drop the now-unused custom property declarations (and any disabled
      // max-width rules) so the export has no modern CSS dependencies left.
      const hasVarStyleSheet = Array.from(root.querySelectorAll('style')).some((style) =>
        /var\(/i.test(style.textContent || '')
      );
      if (!hasVarStyleSheet) {
        for (const el of elements) {
          if (!el.style || !el.style.length) continue;
          const customProps = [];
          for (let i = 0; i < el.style.length; i++) {
            const name = el.style[i];
            if (name.startsWith('--')) customProps.push(name);
          }
          for (const prop of customProps) el.style.removeProperty(prop);
          if (el === root) el.style.removeProperty('max-width');
          if (!el.style.length) el.removeAttribute('style');
        }
      }
    } finally {
      host.remove();
    }
  }

  function parseDiagramSvg(diagram) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(diagram.svg, 'image/svg+xml');
    const parsed = doc.documentElement;
    if (!parsed || parsed.nodeName.toLowerCase() !== 'svg') {
      throw new Error('Invalid rendered SVG');
    }
    const dims = naturalSvgDimensions(parsed, diagram);
    const style = (parsed.getAttribute('style') || '').replace(/max-width\s*:[^;]+;?/gi, '').trim();
    if (style) parsed.setAttribute('style', style);
    else parsed.removeAttribute('style');
    parsed.setAttribute('width', String(dims.width));
    parsed.setAttribute('height', String(dims.height));
    parsed.setAttribute('viewBox', dims.viewBox.join(' '));
    parsed.setAttribute('xmlns', SVG_NS);

    const root = document.importNode(parsed, true);
    bakeComputedStyles(root);
    return { root, width: dims.width, height: dims.height };
  }

  function buildStandaloneSvg(diagramList, title) {
    if (!diagramList || !diagramList.length) throw new Error('Nothing to export yet');
    const pad = 28;
    const gap = 24;
    const prepared = diagramList.map((diagram) => parseDiagramSvg(diagram));
    const maxW = Math.max(...prepared.map((p) => p.width));
    const totalH =
      prepared.reduce((sum, p) => sum + p.height, 0) + gap * (prepared.length - 1);
    const width = Math.ceil(maxW + pad * 2);
    const height = Math.ceil(totalH + pad * 2);

    const dark = document.documentElement.classList.contains('dark');
    const previewStyle = getComputedStyle($('previewCanvas'));
    const previewBg = previewStyle.backgroundColor;
    const bg =
      previewBg && previewBg !== 'rgba(0, 0, 0, 0)' && previewBg !== 'transparent'
        ? previewBg
        : dark
          ? '#101013'
          : '#fbfaf7';

    const outer = document.createElementNS(SVG_NS, 'svg');
    outer.setAttribute('xmlns', SVG_NS);
    outer.setAttribute('width', String(width));
    outer.setAttribute('height', String(height));
    outer.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    outer.setAttribute('role', 'img');

    const titleEl = document.createElementNS(SVG_NS, 'title');
    titleEl.textContent = title || 'Mermaid diagram';
    outer.appendChild(titleEl);

    const bgRect = document.createElementNS(SVG_NS, 'rect');
    bgRect.setAttribute('x', '0');
    bgRect.setAttribute('y', '0');
    bgRect.setAttribute('width', String(width));
    bgRect.setAttribute('height', String(height));
    bgRect.setAttribute('fill', bg);
    outer.appendChild(bgRect);

    let cursorY = pad;
    prepared.forEach((p) => {
      const child = document.importNode(p.root, true);
      child.setAttribute('x', String(pad + (maxW - p.width) / 2));
      child.setAttribute('y', String(cursorY));
      child.setAttribute('width', String(p.width));
      child.setAttribute('height', String(p.height));
      outer.appendChild(child);
      cursorY += p.height + gap;
    });

    return {
      svg: new XMLSerializer().serializeToString(outer),
      width,
      height,
    };
  }

  async function exportSvg(mode) {
    try {
      const rendered = state.diagrams.filter((d) => d && !d.error);
      if (!state.diagrams.length) throw new Error('Nothing to export yet');
      if (!rendered.length) throw new Error('Fix the diagram errors before exporting');
      let targets;
      let label;
      let title;
      if (mode === 'all') {
        targets = rendered;
        label = getTitle() + ' all diagrams';
        title = getTitle() + ' — all diagrams';
      } else {
        const active = state.diagrams[state.activeIndex];
        if (!active || active.error) throw new Error('The current diagram has an error');
        targets = [active];
        label =
          state.diagrams.length > 1
            ? getTitle() + ' diagram ' + (state.activeIndex + 1)
            : getTitle();
        title = getTitle();
      }
      const out = buildStandaloneSvg(targets, title);
      const res = await fetch('/api/exports/svg?title=' + encodeURIComponent(label), {
        method: 'POST',
        headers: { 'Content-Type': 'image/svg+xml; charset=utf-8' },
        body: out.svg,
      });
      if (!res.ok) throw new Error('Server responded ' + res.status);
      const data = await res.json();
      const a = document.createElement('a');
      a.href = data.url;
      a.download = data.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (window.htmx) window.htmx.trigger(document.body, 'exports-changed');
      const skipped = state.diagrams.length - rendered.length;
      const note =
        mode === 'all' && skipped
          ? ' (' +
            skipped +
            ' broken diagram' +
            (skipped === 1 ? '' : 's') +
            ' skipped)'
          : '';
      showToast('Exported ' + data.filename + note, 'success');
    } catch (err) {
      showToast(
        'SVG export failed: ' + (err && err.message ? err.message : String(err)),
        'error'
      );
    }
  }

  async function svgToPngBlob(svgString, width, height) {
    let scale = 2;
    const maxDim = 12000;
    if (width * scale > maxDim || height * scale > maxDim) {
      scale = Math.max(1, Math.min(maxDim / width, maxDim / height));
    }
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.decoding = 'sync';
      await new Promise((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('could not rasterize SVG'));
        img.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, width, height);
      return await new Promise((resolve, reject) => {
        canvas.toBlob(
          (out) => (out ? resolve(out) : reject(new Error('could not encode PNG'))),
          'image/png'
        );
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function exportPng() {
    try {
      const active = state.diagrams[state.activeIndex];
      if (!active || active.error) throw new Error('The current diagram has an error');
      const out = buildStandaloneSvg([active], getTitle());
      const blob = await svgToPngBlob(out.svg, out.width, out.height);
      const multi = state.diagrams.length > 1;
      const name =
        slugify(getTitle()) +
        (multi ? '-diagram-' + (state.activeIndex + 1) : '') +
        '.png';
      downloadBlob(blob, name);
      showToast('PNG downloaded', 'success');
    } catch (err) {
      showToast(
        'PNG export failed: ' + (err && err.message ? err.message : String(err)),
        'error'
      );
    }
  }

  function exportMermaid() {
    const active = state.diagrams[state.activeIndex];
    if (!active) {
      showToast('Nothing to export yet', 'error');
      return;
    }
    const multi = state.diagrams.length > 1;
    const name =
      slugify(getTitle()) +
      (multi ? '-diagram-' + (state.activeIndex + 1) : '') +
      '.mmd';
    downloadBlob(
      new Blob([active.source + '\n'], { type: 'text/plain;charset=utf-8' }),
      name
    );
    showToast('Mermaid source downloaded', 'success');
  }

  function exportMarkdown() {
    const editor = $('editor');
    if (!editor) return;
    const saved = getSavedFilename();
    const filename =
      saved && /\.md$/i.test(saved) ? saved : slugify(getTitle()) + '.md';
    downloadBlob(
      new Blob([editor.value], { type: 'text/markdown;charset=utf-8' }),
      filename
    );
    showToast('Markdown downloaded', 'success');
  }

  /* ------------------------------------------------------------------ */
  /* UI wiring                                                           */
  /* ------------------------------------------------------------------ */

  function zoomBy(factor) {
    state.zoomMode = 'manual';
    state.zoom = Math.max(0.05, Math.min(8, (state.zoom || 1) * factor));
    applyZoom();
  }

  async function downloadStoredExport(href, link) {
    try {
      const res = await fetch(href, { cache: 'no-store' });
      if (res.status === 404 || res.status === 410) {
        if (window.htmx) window.htmx.trigger(document.body, 'exports-changed');
        showToast('That export is no longer on disk. The list has been refreshed.', 'error');
        return;
      }
      if (!res.ok) throw new Error('Server responded ' + res.status);
      const blob = await res.blob();
      const item = link.closest('.file-item');
      const name =
        (item && item.dataset.export) ||
        decodeURIComponent(href.split('/').pop() || 'diagram.svg');
      downloadBlob(blob, name);
    } catch (err) {
      showToast(
        'Download failed: ' + (err && err.message ? err.message : String(err)),
        'error'
      );
    }
  }

  function initUI() {
    // Theme toggle
    const themeBtn = $('themeBtn');
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        const next = !document.documentElement.classList.contains('dark');
        applyTheme(next, true);
      });
    }

    // Sidebar export downloads: verify on disk and recover from stale lists
    // instead of navigating the browser to a raw 404 page.
    document.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
      }
      const link = e.target.closest('#exportsList a[href]');
      if (!link) return;
      const href = link.getAttribute('href');
      if (!href || !href.startsWith('/api/exports/')) return;
      e.preventDefault();
      downloadStoredExport(href, link);
    });

    // Mobile sidebar
    const sidebarToggle = $('sidebarToggle');
    const backdrop = $('sidebarBackdrop');
    if (sidebarToggle) {
      sidebarToggle.addEventListener('click', () => document.body.classList.toggle('sidebar-open'));
    }
    if (backdrop) {
      backdrop.addEventListener('click', () => document.body.classList.remove('sidebar-open'));
    }

    // Diagram picker
    const diagramSelect = $('diagramSelect');
    if (diagramSelect) {
      diagramSelect.addEventListener('change', () => {
        const index = parseInt(diagramSelect.value, 10) || 0;
        if (index < 0 || index >= state.diagrams.length) return;
        state.activeIndex = index;
        state.zoomMode = 'fit';
        displayActive(true);
      });
    }

    // Export dropdown
    const exportBtn = $('exportBtn');
    const exportMenu = $('exportMenu');
    const setMenuOpen = (open) => {
      if (!exportMenu || !exportBtn) return;
      exportMenu.hidden = !open;
      exportBtn.setAttribute('aria-expanded', String(open));
    };
    if (exportBtn && exportMenu) {
      exportBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        setMenuOpen(exportMenu.hidden);
      });
      exportMenu.addEventListener('click', (e) => {
        const item = e.target.closest('[data-export]');
        if (!item) return;
        setMenuOpen(false);
        const mode = item.getAttribute('data-export');
        if (mode === 'svg-current') exportSvg('current');
        else if (mode === 'svg-all') exportSvg('all');
        else if (mode === 'png') exportPng();
        else if (mode === 'mmd') exportMermaid();
        else if (mode === 'markdown') exportMarkdown();
      });
      document.addEventListener('click', (e) => {
        if (!exportMenu.hidden && !e.target.closest('.menu-wrap')) setMenuOpen(false);
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') setMenuOpen(false);
      });
    }

    // Zoom controls
    const fitBtn = $('fitBtn');
    const zoomInBtn = $('zoomInBtn');
    const zoomOutBtn = $('zoomOutBtn');
    if (fitBtn) {
      fitBtn.addEventListener('click', () => {
        state.zoomMode = 'fit';
        fitToViewport();
      });
    }
    if (zoomInBtn) zoomInBtn.addEventListener('click', () => zoomBy(1.2));
    if (zoomOutBtn) zoomOutBtn.addEventListener('click', () => zoomBy(1 / 1.2));

    const viewport = $('diagramViewport');
    if (viewport) {
      viewport.addEventListener(
        'wheel',
        (e) => {
          if (!(e.ctrlKey || e.metaKey)) return;
          e.preventDefault();
          zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1);
        },
        { passive: false }
      );
    }

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        resizeTimer = null;
        if (state.ready && state.zoomMode === 'fit' && state.diagrams.length) {
          fitToViewport();
        }
      }, 220);
    });

    // Splitter drag
    const splitter = $('splitter');
    const workspace = $('workspace');
    const editorPane = $('editorPane');
    if (splitter && workspace && editorPane) {
      try {
        const savedWidth = localStorage.getItem('mermaid.editorWidth');
        if (savedWidth) document.documentElement.style.setProperty('--editor-width', savedWidth);
      } catch (e) {
        /* ignore */
      }
      let dragging = false;
      const onMove = (e) => {
        if (!dragging) return;
        const sidebar = $('sidebar');
        const sidebarWidth =
          sidebar && window.innerWidth > 960 ? sidebar.getBoundingClientRect().width : 0;
        const wsRect = workspace.getBoundingClientRect();
        const available = wsRect.width - sidebarWidth;
        if (available <= 0) return;
        let pct = ((e.clientX - wsRect.left - sidebarWidth) / available) * 100;
        pct = Math.max(22, Math.min(72, pct));
        document.documentElement.style.setProperty('--editor-width', pct.toFixed(2) + '%');
      };
      const endDrag = (e) => {
        if (!dragging) return;
        dragging = false;
        splitter.classList.remove('dragging');
        try {
          splitter.releasePointerCapture(e.pointerId);
        } catch (err) {
          /* ignore */
        }
        const val = document.documentElement.style.getPropertyValue('--editor-width');
        if (val) {
          try {
            localStorage.setItem('mermaid.editorWidth', val);
          } catch (err) {
            /* ignore */
          }
        }
      };
      splitter.addEventListener('pointerdown', (e) => {
        dragging = true;
        splitter.classList.add('dragging');
        try {
          splitter.setPointerCapture(e.pointerId);
        } catch (err) {
          /* ignore */
        }
        e.preventDefault();
      });
      splitter.addEventListener('pointermove', onMove);
      splitter.addEventListener('pointerup', endDrag);
      splitter.addEventListener('pointercancel', endDrag);
    }

    // Editor input events (delegated so htmx swaps keep working)
    document.addEventListener('input', (e) => {
      const target = e.target;
      if (!target) return;
      if (target.id === 'editor') {
        setDirty(true);
        if (!state.titleEdited) {
          const h1 = extractH1(target.value);
          const titleEl = $('docTitle');
          if (h1 && titleEl && titleEl.value !== h1) titleEl.value = h1;
        }
        scheduleRender();
      } else if (target.id === 'docTitle') {
        state.titleEdited = true;
        setDirty(true);
      }
    });

    // Tab inserts two spaces in the editor
    document.addEventListener('keydown', (e) => {
      const target = e.target;
      if (
        target &&
        target.id === 'editor' &&
        e.key === 'Tab' &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault();
        const start = target.selectionStart;
        const end = target.selectionEnd;
        target.setRangeText('  ', start, end, 'end');
        target.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });

    // Keyboard shortcuts: save, import
    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = (e.key || '').toLowerCase();
      if (key === 's') {
        e.preventDefault();
        const saveBtn = $('saveBtn');
        if (saveBtn) saveBtn.click();
      } else if (key === 'o') {
        e.preventDefault();
        const input = $('importInput');
        if (input) input.click();
      }
    });

    // Toast + saved events from HX-Trigger headers
    document.body.addEventListener('toast', (e) => {
      const d = e.detail || {};
      showToast(d.message || 'Done', d.type || 'info');
    });
    document.body.addEventListener('saved', (e) => {
      const d = e.detail || {};
      const filename = d.filename || (d.value && d.value.filename);
      if (filename) {
        const hidden = $('filename');
        if (hidden) hidden.value = filename;
      }
      state.dirty = false;
      state.titleEdited = false;
      updateBadge();
      updateActiveDoc();
      if (window.htmx) window.htmx.trigger(document.body, 'documents-changed');
    });

    // Sync title -> markdown H1 before the save request goes out
    document.body.addEventListener('htmx:configRequest', (e) => {
      const elt = e.detail && e.detail.elt;
      if (!elt || elt.id !== 'saveBtn') return;
      const titleEl = $('docTitle');
      const editor = $('editor');
      if (!titleEl || !editor || !e.detail.parameters) return;
      const title = titleEl.value.trim().replace(/\s+/g, ' ') || 'Untitled diagram';
      titleEl.value = title;
      let nextMarkdown = editor.value;
      // Raw Mermaid documents have no markdown heading to rewrite.
      const rawMermaid = looksLikeMermaid(nextMarkdown);
      if (!rawMermaid && (state.titleEdited || !extractH1(nextMarkdown))) {
        nextMarkdown = syncTitleToMarkdown(nextMarkdown, title);
        if (nextMarkdown !== editor.value) {
          editor.value = nextMarkdown;
          render(false);
        }
      }
      e.detail.parameters.title = title;
      e.detail.parameters.markdown = nextMarkdown;
    });

    // htmx lifecycle
    const onAfterSwap = (e) => {
      const target = (e.detail && e.detail.target) || e.target;
      const el = e.target;
      const inEditor = (node) =>
        node && (node.id === 'editorPane' || (node.closest && node.closest('#editorPane')));
      if (inEditor(target) || inEditor(el)) onEditorLoaded();
      const t = target && target.id ? target : el;
      if (t && t.id === 'documentsList') updateActiveDoc();
    };
    document.body.addEventListener('htmx:afterSwap', onAfterSwap);

    // Reset the file input so the same file can be imported again
    document.body.addEventListener('htmx:afterRequest', (e) => {
      const elt = e.detail && e.detail.elt;
      if (!elt) return;
      const isImport =
        elt.id === 'importInput' || (elt.closest && elt.closest('#importForm'));
      if (isImport) {
        const input = $('importInput');
        if (input) input.value = '';
      }
    });

    document.body.addEventListener('htmx:responseError', (e) => {
      const xhr = e.detail && e.detail.xhr;
      showToast('Request failed' + (xhr && xhr.status ? ' (' + xhr.status + ')' : ''), 'error');
    });
    document.body.addEventListener('htmx:sendError', () => {
      showToast('Could not reach the server', 'error');
    });
  }

  /* ------------------------------------------------------------------ */
  /* boot                                                                */
  /* ------------------------------------------------------------------ */

  initTheme();
  initMermaid();
  initUI();
})();
