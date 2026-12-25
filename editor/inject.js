/**
 * HTML 可视化编辑器 - 注入脚本 (v2)
 * 直接在网页上点选：改字、换图、改图表、平移、缩放、改字体/颜色、控件连线、增删元素、保存回文件。
 *
 * 设计原则：
 *   1. 编辑器 UI 全部包在 .wb-editor 容器内，高 z-index 固定定位，不污染原文档结构
 *   2. 用 outline 描边，不改元素盒模型，避免页面抖动
 *   3. 保存时序列化 documentElement，剔除编辑器自身节点后写回
 *   4. 所有操作进历史栈，支持撤销（Ctrl+Z）
 *   5. 修改以"重放脚本"写回文件，JS 动态渲染页面重开后仍所见即所得
 */
(function () {
  'use strict';

  if (window.__WB_EDITOR_LOADED__) return;
  window.__WB_EDITOR_LOADED__ = true;

  const CFG = window.__HTML_EDIT_CONFIG__ || {};
  const SAVE_URL = CFG.saveUrl || '/api/save';
  const FILE = CFG.file || '';

  // ---------- 状态 ----------
  const state = {
    enabled: false,
    selected: null,
    hovered: null,
    history: [],
    clipboard: null,
    chartEditors: new Map(),
    textOverrides: [],       // [{from,to}] 文字替换
    editingOriginal: null,
    styleOverrides: [],      // [{nodeId, path, props:{}}] 样式/位置/尺寸
    connections: [],         // [{id, from:{nodeId,path}, to:{nodeId,path}, color}]
    connectMode: false,
    connectPending: null,    // 连线起点引用
    nodeSeq: 1,
    drag: null,
  };

  // 再次编辑时，从文件里的重放脚本恢复已有修改
  if (window.__WB_REPLAY__) {
    const R = window.__WB_REPLAY__;
    if (Array.isArray(R.text)) state.textOverrides = R.text.slice();
    if (Array.isArray(R.styles)) state.styleOverrides = JSON.parse(JSON.stringify(R.styles));
    if (Array.isArray(R.conns)) state.connections = JSON.parse(JSON.stringify(R.conns));
  }

  // ---------- 小工具 ----------
  function h(tag, attrs, children) {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      if (k === 'class') el.className = attrs[k];
      else if (k === 'text') el.textContent = attrs[k];
      else if (k === 'html') el.innerHTML = attrs[k];
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), attrs[k]);
      else el.setAttribute(k, attrs[k]);
    }
    (children || []).forEach((c) => el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
    return el;
  }

  let toastTimer;
  function toast(msg) {
    document.querySelectorAll('.wb-toast').forEach((n) => n.remove());
    const t = h('div', { class: 'wb-toast', text: msg });
    document.body.appendChild(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), 2200);
  }

  function isEditorUI(el) {
    return el && (el.classList && el.classList.contains('wb-editor') ||
      el.closest('.wb-editor') ||
      el.id === 'wb-editor-style' || el.id === 'wb-editor-script');
  }

  // 给元素一个稳定 id，并记录 CSS 路径（用于 JS 重绘后重新定位）
  function ensureNodeId(el) {
    if (!el || el.nodeType !== 1) return null;
    let id = el.getAttribute('data-wb-node');
    if (!id) {
      id = 'wb-n' + (state.nodeSeq++);
      el.setAttribute('data-wb-node', id);
    }
    const m = /^wb-n(\d+)$/.exec(id);
    if (m) state.nodeSeq = Math.max(state.nodeSeq, Number(m[1]) + 1);
    return id;
  }

  function cssPath(el) {
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body) {
      let seg = cur.tagName.toLowerCase();
      if (cur.id) { seg += '#' + cur.id; parts.unshift(seg); break; }
      const parent = cur.parentElement;
      if (parent) {
        const sib = Array.from(parent.children).filter((x) => x.tagName === cur.tagName);
        if (sib.length > 1) seg += ':nth-of-type(' + (sib.indexOf(cur) + 1) + ')';
      }
      parts.unshift(seg);
      cur = parent;
    }
    return parts.join(' > ');
  }

  function nodeRef(el) {
    return { nodeId: ensureNodeId(el), path: cssPath(el) };
  }

  // ---------- 历史 ----------
  function snapshot() {
    const clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll('.wb-editor, #wb-editor-style, #wb-editor-script, #wb-editor-config, #wb-replay, #wb-text-overrides, #wb-conn-layer, [id^="workbuddy-browser-use-layer-"]').forEach((n) => n.remove());
    clone.querySelectorAll('script').forEach((n) => {
      const t = n.textContent || '';
      if (t.indexOf('__HTML_EDIT_CONFIG__') !== -1 || t.indexOf('__WB_REPLAY__') !== -1 || t.indexOf('__WB_TEXT_OVERRIDES__') !== -1) n.remove();
    });
    clone.querySelectorAll('[class*="wb-hover-outline"],[class*="wb-selected-outline"],[contenteditable]').forEach((n) => {
      n.classList.remove('wb-hover-outline', 'wb-selected-outline', 'wb-editing-text');
      if (n.hasAttribute('contenteditable')) n.removeAttribute('contenteditable');
    });
    state.history.push(clone.outerHTML);
    if (state.history.length > 50) state.history.shift();
  }

  function undo() {
    if (!state.history.length) return toast('没有可撤销的操作');
    const html = state.history.pop();
    hideSelectionBox();
    hideStylePanel();
    removeMenu();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    document.documentElement.innerHTML = doc.documentElement.innerHTML;
    mountEditorUI();
    bindEvents();
    state.enabled = true;
    document.body.classList.add('wb-editing');
    if (state.selected && document.contains(state.selected)) showSelectionBox(state.selected);
    drawConnections();
    toast('已撤销');
  }

  // ---------- 选中 / 悬停 ----------
  function clearHover() {
    if (state.hovered) state.hovered.classList.remove('wb-hover-outline');
    state.hovered = null;
  }
  function setHover(el) {
    if (state.connectMode) return;
    if (el === state.hovered) return;
    clearHover();
    if (el && el !== document.body && el !== document.documentElement && !isEditorUI(el)) {
      state.hovered = el;
      el.classList.add('wb-hover-outline');
    }
  }

  function clearSelection() {
    if (state.selected) {
      state.selected.classList.remove('wb-selected-outline');
      state.selected.removeAttribute('contenteditable');
      state.selected.classList.remove('wb-editing-text');
    }
    state.selected = null;
    hideSelectionBox();
    hideStylePanel();
    removeNodeBar();
  }

  function select(el) {
    if (!el || el === document.body || el === document.documentElement || isEditorUI(el)) return;
    clearSelection();
    state.selected = el;
    el.classList.add('wb-selected-outline');
    showSelectionBox(el);
    showNodeBar(el);
    showStylePanel(el);
  }

  function saveSelectionCleanup() {
    if (state.selected) {
      state.selected.classList.remove('wb-selected-outline', 'wb-editing-text');
      state.selected.removeAttribute('contenteditable');
    }
  }

  // ---------- 选中框（平移 + 缩放手柄） ----------
  let selBox = null;
  function hideSelectionBox() {
    if (selBox) { selBox.remove(); selBox = null; }
  }
  function showSelectionBox(el) {
    hideSelectionBox();
    const dirs = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    selBox = h('div', { class: 'wb-editor wb-selbox' });
    const moveHd = h('div', { class: 'wb-selbox-move', title: '拖动平移' });
    moveHd.addEventListener('mousedown', (e) => startMove(e));
    selBox.appendChild(moveHd);
    dirs.forEach((d) => {
      const hd = h('div', { class: 'wb-handle wb-h-' + d, 'data-dir': d });
      hd.addEventListener('mousedown', (e) => startResize(e, d));
      selBox.appendChild(hd);
    });
    document.body.appendChild(selBox);
    updateSelectionBox();
  }
  function updateSelectionBox() {
    if (!selBox || !state.selected) return;
    const r = state.selected.getBoundingClientRect();
    selBox.style.left = r.left + 'px';
    selBox.style.top = r.top + 'px';
    selBox.style.width = r.width + 'px';
    selBox.style.height = r.height + 'px';
  }

  function startResize(e, dir) {
    if (!state.enabled || !state.selected) return;
    e.preventDefault();
    e.stopPropagation();
    snapshot();
    const el = state.selected;
    const r = el.getBoundingClientRect();
    state.drag = {
      type: 'resize', dir, el,
      startX: e.clientX, startY: e.clientY,
      w: r.width, hgt: r.height,
      left: r.left, top: r.top,
      ratio: r.width / Math.max(r.height, 1),
      isImg: el.tagName === 'IMG' || getComputedStyle(el).backgroundImage !== 'none',
    };
  }

  function startMove(e) {
    if (!state.enabled || !state.selected) return;
    e.preventDefault();
    e.stopPropagation();
    const el = state.selected;
    // 立即进入拖动（手柄触发时无需阈值）
    snapshot();
    el.style.position = el.style.position || 'relative';
    state.drag = {
      type: 'move', el,
      startX: e.clientX, startY: e.clientY,
      left: parseFloat(el.style.left) || 0,
      top: parseFloat(el.style.top) || 0,
      moved: true,
    };
    document.body.classList.add('wb-dragging');
  }

  function onMouseDown(e) {
    if (!state.enabled || isEditorUI(e.target)) return;
    if (state.connectMode) return; // 连线模式由 click 处理
    const el = e.target.closest('body *');
    if (!el || !state.selected || el !== state.selected) return;
    if (el.hasAttribute('contenteditable')) return;
    // 拖元素本身平移：超过阈值才进入拖动，否则视为普通点击（不干扰双击改字）
    state.drag = {
      type: 'maybe-move', el,
      startX: e.clientX, startY: e.clientY,
      left: parseFloat(el.style.left) || 0,
      top: parseFloat(el.style.top) || 0,
      moved: false,
    };
  }

  function onMouseMove(e) {
    if (!state.drag) return;
    const d = state.drag;
    if (d.type === 'maybe-move' || d.type === 'move') {
      const dx = e.clientX - d.startX, dy = e.clientY - d.startY;
      if (d.type === 'maybe-move') {
        if (!d.moved && Math.abs(dx) + Math.abs(dy) > 4) {
          d.moved = true;
          snapshot();
          d.el.style.position = d.el.style.position || 'relative';
          document.body.classList.add('wb-dragging');
        }
      }
      if (d.moved) {
        d.el.style.left = d.left + dx + 'px';
        d.el.style.top = d.top + dy + 'px';
        updateSelectionBox();
        drawConnections();
      }
      return;
    }
    if (d.type === 'resize') {
      const dx = e.clientX - d.startX, dy = e.clientY - d.startY;
      let w = d.w, hgt = d.hgt;
      if (d.dir.indexOf('e') !== -1) w = Math.max(16, d.w + dx);
      if (d.dir.indexOf('s') !== -1) hgt = Math.max(16, d.hgt + dy);
      if (d.dir.indexOf('w') !== -1) w = Math.max(16, d.w - dx);
      if (d.dir.indexOf('n') !== -1) hgt = Math.max(16, d.hgt - dy);
      if (d.isImg && !e.shiftKey && d.dir.length === 2) {
        hgt = w / d.ratio;
      }
      d.el.style.width = Math.round(w) + 'px';
      d.el.style.height = Math.round(hgt) + 'px';
      updateSelectionBox();
      drawConnections();
    }
  }

  function onMouseUp() {
    const d = state.drag;
    if (!d) return;
    if (d.moved || d.type === 'resize') {
      const props = {};
      ['position', 'left', 'top', 'width', 'height'].forEach((p) => {
        if (d.el.style[p]) props[p] = d.el.style[p];
      });
      recordStyle(d.el, props);
      toast(d.type === 'resize' ? '已缩放' : '已平移');
      refreshNodeBar();
    }
    state.drag = null;
    document.body.classList.remove('wb-dragging');
  }

  function recordStyle(el, props) {
    const ref = nodeRef(el);
    if (!ref.nodeId) return;
    const existed = state.styleOverrides.find((s) => s.nodeId === ref.nodeId);
    if (existed) {
      existed.path = ref.path;
      Object.assign(existed.props, props);
    } else {
      state.styleOverrides.push({ nodeId: ref.nodeId, path: ref.path, props: Object.assign({}, props) });
    }
  }

  function applyInlineStyle(el, prop, value) {
    snapshot();
    el.style[prop] = value;
    const props = {};
    props[prop] = value;
    recordStyle(el, props);
  }

  // ---------- 选中浮动操作条 ----------
  let nodeBar;
  function removeNodeBar() { if (nodeBar) { nodeBar.remove(); nodeBar = null; } }
  function showNodeBar(el) {
    removeNodeBar();
    const rect = el.getBoundingClientRect();
    const tag = el.tagName.toLowerCase();
    const label = (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : '');
    const desc = (tag + (label ? label : '')).slice(0, 36);
    nodeBar = h('div', { class: 'wb-editor wb-nodebar' }, [
      h('span', { class: 'wb-tag', text: desc }),
      mkBtn('✎ 改字', editText),
      mkBtn('🖼 换图', replaceImage),
      mkBtn('📊 图表', editChart),
      mkBtn('🔗 设为连线起点', () => startConnectFrom(el)),
      mkBtn('⧉ 复制', copyNode),
      mkBtn('👁 只看这块', isolateNode),
      mkBtn('✕ 删除', deleteNode, 'wb-danger'),
    ]);
    document.body.appendChild(nodeBar);
    const nbRect = nodeBar.getBoundingClientRect();
    let left = rect.left + rect.width / 2 - nbRect.width / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - nbRect.width - 8));
    let top = rect.top - nbRect.height - 10;
    if (top < 56) top = rect.bottom + 10;
    nodeBar.style.left = left + 'px';
    nodeBar.style.top = top + 'px';
  }
  function mkBtn(label, fn, cls) {
    return h('button', { class: cls || '', text: label, onclick: (e) => { e.stopPropagation(); fn(); } });
  }
  function refreshNodeBar() {
    if (state.selected) showNodeBar(state.selected);
  }

  // ---------- 字体 / 样式属性面板 ----------
  let stylePanel = null;
  function hideStylePanel() { if (stylePanel) { stylePanel.remove(); stylePanel = null; } }
  function showStylePanel(el) {
    hideStylePanel();
    const cs = getComputedStyle(el);
    const px = (v) => parseInt(v, 10) || 0;
    const colorOf = (c) => {
      const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c || '');
      if (!m) return '#000000';
      return '#' + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('');
    };
    const sizeI = h('input', { type: 'number', min: '8', max: '200', value: String(px(cs.fontSize) || 16), title: '字号(px)' });
    const colorI = h('input', { type: 'color', value: colorOf(cs.color), title: '文字颜色' });
    const bgI = h('input', { type: 'color', value: colorOf(cs.backgroundColor === 'rgba(0, 0, 0, 0)' ? '#ffffff' : cs.backgroundColor), title: '背景颜色' });
    const boldBtn = h('button', { class: 'wb-sty-btn' + (px(cs.fontWeight) >= 600 || cs.fontWeight === 'bold' ? ' wb-active' : ''), text: 'B', title: '粗体' });
    const alignBtns = ['left', 'center', 'right'].map((a) =>
      h('button', { class: 'wb-sty-btn' + (cs.textAlign === a ? ' wb-active' : ''), text: ({ left: '≡左', center: '≡中', right: '≡右' })[a], 'data-align': a }));
    const fontSel = h('select', { title: '字体' });
    ['inherit', 'Microsoft YaHei', 'PingFang SC', 'SimHei', 'Arial', 'Georgia', 'Times New Roman'].forEach((f) => {
      const o = h('option', { value: f, text: f === 'inherit' ? '默认字体' : f });
      fontSel.appendChild(o);
    });
    fontSel.value = cs.fontFamily && cs.fontFamily.indexOf('YaHei') !== -1 ? 'Microsoft YaHei' : 'inherit';

    sizeI.addEventListener('change', () => applyInlineStyle(el, 'fontSize', sizeI.value + 'px'));
    colorI.addEventListener('input', () => applyInlineStyle(el, 'color', colorI.value));
    bgI.addEventListener('input', () => applyInlineStyle(el, 'backgroundColor', bgI.value));
    boldBtn.addEventListener('click', () => {
      const on = !boldBtn.classList.contains('wb-active');
      boldBtn.classList.toggle('wb-active', on);
      applyInlineStyle(el, 'fontWeight', on ? '700' : '400');
    });
    alignBtns.forEach((b) => b.addEventListener('click', () => {
      alignBtns.forEach((x) => x.classList.remove('wb-active'));
      b.classList.add('wb-active');
      applyInlineStyle(el, 'textAlign', b.getAttribute('data-align'));
    }));
    fontSel.addEventListener('change', () => applyInlineStyle(el, 'fontFamily', fontSel.value === 'inherit' ? '' : fontSel.value));

    stylePanel = h('div', { class: 'wb-editor wb-stylepanel' }, [
      h('span', { class: 'wb-sp-label', text: '字体样式' }),
      h('span', { class: 'wb-sp-i', text: '字号' }), sizeI,
      colorI, bgI, boldBtn,
      h('span', { class: 'wb-sp-sep' }),
      ...alignBtns,
      h('span', { class: 'wb-sp-sep' }),
      fontSel,
    ]);
    document.body.appendChild(stylePanel);
  }

  // ---------- 功能：改文字 ----------
  function editText() {
    const el = state.selected;
    if (!el) return;
    snapshot();
    state.editingOriginal = el.textContent;
    el.setAttribute('contenteditable', 'true');
    el.classList.add('wb-editing-text');
    el.focus();
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    toast('直接输入即可改字，改完点空白处');
  }

  function finishTextEdit() {
    if (!state.selected) return;
    const el = state.selected;
    if (el.hasAttribute('contenteditable')) {
      el.removeAttribute('contenteditable');
      el.classList.remove('wb-editing-text');
      if (!el.getAttribute('class')) el.removeAttribute('class');
      const now = el.textContent;
      const before = state.editingOriginal;
      if (before !== null && now !== before) recordTextOverride(before, now);
      state.editingOriginal = null;
      refreshNodeBar();
      updateSelectionBox();
    }
  }

  function recordTextOverride(from, to) {
    from = (from || '').trim();
    to = (to || '').trim();
    if (!from || !to || from === to) return;
    const chain = state.textOverrides.find((o) => o.to === from);
    if (chain) chain.to = to;
    const existed = state.textOverrides.findIndex((o) => o.from === from);
    if (existed >= 0) state.textOverrides[existed].to = to;
    else state.textOverrides.push({ from, to });
  }

  // ---------- 功能：换图片 ----------
  function replaceImage() {
    const el = state.selected;
    if (!el) return;
    const isImg = el.tagName === 'IMG';
    const target = isImg ? el : el.querySelector('img');
    if (!target) {
      openImageModal((src) => {
        snapshot();
        el.style.backgroundImage = `url("${src}")`;
        el.style.backgroundSize = 'cover';
        el.style.backgroundPosition = 'center';
        recordStyle(el, { backgroundImage: `url("${src}")`, backgroundSize: 'cover', backgroundPosition: 'center' });
        toast('背景图已替换');
      }, true);
      return;
    }
    openImageModal((src) => {
      snapshot();
      target.src = src;
      toast('图片已替换');
    });
  }

  function openImageModal(done, isBg) {
    const mask = h('div', { class: 'wb-editor wb-modal-mask' });
    const input = h('input', { type: 'text', placeholder: '粘贴图片网址，或选择本地图片' });
    const fileInput = h('input', { type: 'file', accept: 'image/*', style: 'display:none' });
    const modal = h('div', { class: 'wb-modal' }, [
      h('h3', { text: isBg ? '替换背景图' : '替换图片' }),
      input,
      h('div', { class: 'wb-hint', text: '支持 http(s) 链接；也可从本地选图（内嵌为 base64）' }),
      h('label', { text: '或从本地选择' }),
      fileInput,
      h('div', { class: 'wb-actions' }, [
        mkBtn('取消', () => mask.remove()),
        mkBtn('确定', () => {
          const v = input.value.trim();
          if (!v) return toast('请输入图片地址或选择文件');
          done(v);
          mask.remove();
        }, 'wb-primary'),
      ]),
    ]);
    fileInput.addEventListener('change', () => {
      const f = fileInput.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => { input.value = reader.result; };
      reader.readAsDataURL(f);
    });
    mask.appendChild(modal);
    mask.addEventListener('click', (e) => { if (e.target === mask) mask.remove(); });
    document.body.appendChild(mask);
    input.focus();
  }

  // ---------- 功能：改图表数据 ----------
  function editChart() {
    const el = state.selected;
    if (!el) return;
    const bars = Array.from(el.querySelectorAll('[data-wb-bar]'));
    if (!bars.length) return toast('请先给图表柱子加 data-wb-bar 属性（见帮助）');
    snapshot();
    function colOf(bar) { return bar.closest('.bar-col') || bar.parentElement || bar; }
    function findText(bar, attr) {
      const col = colOf(bar);
      return bar.querySelector('[' + attr + ']') || col.querySelector('[' + attr + ']');
    }
    const rows = bars.map((b, i) => {
      const labEl = findText(b, 'data-wb-bar-label');
      return {
        label: b.getAttribute('data-wb-label') || (labEl ? labEl.textContent : '') || ('第' + (i + 1) + '项'),
        value: b.getAttribute('data-wb-value') || '',
      };
    });
    openChartModal(rows, (newRows) => {
      const max = Math.max.apply(null, newRows.map((r) => Number(r.value) || 0)) || 1;
      newRows.forEach((r, i) => {
        if (!bars[i]) return;
        bars[i].setAttribute('data-wb-label', r.label);
        bars[i].setAttribute('data-wb-value', r.value);
        if (bars[i].hasAttribute('data-wb-bar-height')) {
          bars[i].style.height = Math.max(2, (Number(r.value) / max) * 100) + '%';
        }
        const lab = findText(bars[i], 'data-wb-bar-label');
        if (lab) { if (lab.textContent.trim() !== r.label) recordTextOverride(lab.textContent, r.label); lab.textContent = r.label; }
        const val = findText(bars[i], 'data-wb-bar-value');
        if (val) { if (val.textContent.trim() !== r.value) recordTextOverride(val.textContent, r.value); val.textContent = r.value; }
      });
      toast('图表数据已更新');
    });
  }

  function openChartModal(rows, done) {
    const table = h('table', { class: 'wb-chart-table' });
    table.appendChild(h('tr', {}, [h('th', { text: '名称' }), h('th', { text: '数值' }), h('th', { text: '' })]));
    function addRow(r) {
      const nameI = h('input', { type: 'text', value: r.label });
      const valI = h('input', { type: 'text', value: r.value });
      const tr = h('tr', {}, [h('td', {}, [nameI]), h('td', {}, [valI]), h('td', { class: 'wb-del', text: '✕', onclick: () => tr.remove() })]);
      table.appendChild(tr);
    }
    rows.forEach(addRow);
    const mask = h('div', { class: 'wb-editor wb-modal-mask' });
    const modal = h('div', { class: 'wb-modal' }, [
      h('h3', { text: '编辑图表数据' }), table,
      h('div', { class: 'wb-actions' }, [
        mkBtn('+ 加一项', () => addRow({ label: '新项', value: '0' })),
        mkBtn('取消', () => mask.remove()),
        mkBtn('应用', () => {
          const newRows = Array.from(table.querySelectorAll('tr')).slice(1).map((tr) => {
            const ins = tr.querySelectorAll('input');
            return { label: ins[0].value, value: ins[1].value };
          });
          done(newRows);
          mask.remove();
        }, 'wb-primary'),
      ]),
    ]);
    mask.appendChild(modal);
    mask.addEventListener('click', (e) => { if (e.target === mask) mask.remove(); });
    document.body.appendChild(mask);
  }

  // ---------- 功能：复制 / 粘贴 / 删除 / 只看 ----------
  function copyNode() {
    const el = state.selected;
    if (!el) return;
    state.clipboard = el.outerHTML;
    toast('已复制，按 Ctrl+V 粘贴');
  }
  function pasteNode(parent) {
    if (!state.clipboard) return toast('剪贴板为空，请先复制');
    snapshot();
    const wrapper = document.createElement('div');
    wrapper.innerHTML = state.clipboard;
    const node = wrapper.firstElementChild;
    if (node) (parent || state.selected || document.body).appendChild(node);
    toast('已粘贴');
  }
  function deleteNode() {
    const el = state.selected;
    if (!el) return;
    snapshot();
    // 删除与该元素相关的连线
    const id = el.getAttribute('data-wb-node');
    if (id) state.connections = state.connections.filter((c) => c.from.nodeId !== id && c.to.nodeId !== id);
    const parent = el.parentNode;
    el.remove();
    clearSelection();
    drawConnections();
    if (parent) select(parent);
    toast('已删除（Ctrl+Z 可撤销）');
  }
  function isolateNode() {
    const el = state.selected;
    if (!el) return;
    snapshot();
    let node = el;
    while (node && node !== document.body) {
      Array.from(node.parentNode.children).forEach((sib) => {
        if (sib !== node && !isEditorUI(sib)) {
          sib.dataset.wbHidden = sib.style.display;
          sib.style.display = 'none';
        }
      });
      node = node.parentNode;
    }
    toast('已只显示这一块；点工具栏「重置视图」恢复');
  }
  function resetView() {
    document.querySelectorAll('[data-wb-hidden]').forEach((n) => {
      n.style.display = n.dataset.wbHidden || '';
      delete n.dataset.wbHidden;
    });
    toast('视图已恢复');
  }

  // ---------- 功能：控件连线 ----------
  function toggleConnectMode() {
    state.connectMode = !state.connectMode;
    state.connectPending = null;
    document.body.classList.toggle('wb-connect-mode', state.connectMode);
    const btn = document.querySelector('.wb-toolbar [data-act="connect"]');
    if (btn) btn.classList.toggle('wb-on', state.connectMode);
    toast(state.connectMode ? '连线模式：依次点击起点和终点元素（Esc 退出）' : '已退出连线模式');
  }
  function startConnectFrom(el) {
    if (!state.connectMode) {
      state.connectMode = true;
      document.body.classList.add('wb-connect-mode');
      const btn = document.querySelector('.wb-toolbar [data-act="connect"]');
      if (btn) btn.classList.add('wb-on');
    }
    state.connectPending = nodeRef(el);
    el.classList.add('wb-connect-from');
    toast('已设起点，再点另一个元素作为终点');
  }
  function onConnectClick(el) {
    if (!state.connectPending) {
      state.connectPending = nodeRef(el);
      el.classList.add('wb-connect-from');
      toast('已设起点，再点终点元素');
      return;
    }
    const from = state.connectPending;
    document.querySelectorAll('.wb-connect-from').forEach((n) => n.classList.remove('wb-connect-from'));
    const to = nodeRef(el);
    if (from.nodeId === to.nodeId) { state.connectPending = null; return toast('起点终点不能是同一元素'); }
    snapshot();
    state.connections.push({ id: 'ln' + Date.now(), from, to, color: '#ff4d4f' });
    state.connectPending = null;
    state.connectMode = false;
    document.body.classList.remove('wb-connect-mode');
    const btn = document.querySelector('.wb-toolbar [data-act="connect"]');
    if (btn) btn.classList.remove('wb-on');
    drawConnections();
    toast('连线已创建');
  }

  function findByRef(ref) {
    if (!ref) return null;
    if (ref.nodeId) {
      const byId = document.querySelector('[data-wb-node="' + ref.nodeId + '"]');
      if (byId) return byId;
    }
    if (ref.path) { try { return document.querySelector(ref.path); } catch (e) {} }
    return null;
  }

  let connLayer = null;
  function ensureConnLayer() {
    if (connLayer && document.contains(connLayer)) return connLayer;
    connLayer = document.getElementById('wb-conn-layer');
    if (!connLayer) {
      connLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      connLayer.id = 'wb-conn-layer';
      connLayer.classList.add('wb-editor');
      document.body.appendChild(connLayer);
    }
    return connLayer;
  }
  function drawConnections() {
    const svg = ensureConnLayer();
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    state.connections.forEach((c) => {
      const a = findByRef(c.from), b = findByRef(c.to);
      if (!a || !b) return;
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      const x1 = ra.left + ra.width / 2, y1 = ra.top + ra.height / 2;
      const x2 = rb.left + rb.width / 2, y2 = rb.top + rb.height / 2;
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2 - Math.min(60, Math.abs(x2 - x1) / 4 + 20);
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', `M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', c.color || '#ff4d4f');
      path.setAttribute('stroke-width', '2.5');
      path.setAttribute('marker-end', 'url(#wb-arrow)');
      path.setAttribute('class', 'wb-conn-path');
      path.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!state.enabled) return;
        if (confirm('删除这条连线？')) {
          snapshot();
          state.connections = state.connections.filter((x) => x.id !== c.id);
          drawConnections();
          toast('连线已删除');
        }
      });
      svg.appendChild(path);
    });
    // 箭头 marker
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    defs.innerHTML = '<marker id="wb-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#ff4d4f"/></marker>';
    svg.appendChild(defs);
  }

  // ---------- 右键菜单 ----------
  function showContextMenu(e, el) {
    removeMenu();
    const menu = h('div', { class: 'wb-editor wb-menu' });
    const items = [
      ['✎', '直接改文字', editText],
      ['🖼', '替换图片', replaceImage],
      ['📊', '编辑图表数据', editChart],
      ['🔗', '设为连线起点', () => startConnectFrom(el)],
      ['⧉', '复制元素', copyNode],
      ['👁', '只显示这一块', isolateNode],
      ['sep'],
      ['↩', '撤销上一步', undo],
      ['✕', '删除元素', deleteNode, 'wb-danger'],
    ];
    items.forEach((it) => {
      if (it[0] === 'sep') { menu.appendChild(h('div', { class: 'wb-menu-sep' })); return; }
      menu.appendChild(h('div', {
        class: 'wb-menu-item ' + (it[3] || ''),
        onclick: (ev) => { ev.stopPropagation(); select(el); it[2](); removeMenu(); },
      }, [h('span', { class: 'wb-mi-icon', text: it[0] }), h('span', { text: it[1] })]));
    });
    menu.style.left = Math.min(e.clientX, window.innerWidth - 210) + 'px';
    menu.style.top = Math.min(e.clientY, window.innerHeight - 380) + 'px';
    document.body.appendChild(menu);
  }
  function removeMenu() { document.querySelectorAll('.wb-menu').forEach((n) => n.remove()); }

  // ---------- 重放脚本（保存后所见即所得） ----------
  function buildReplayScript() {
    const R = {
      text: state.textOverrides,
      styles: state.styleOverrides,
      conns: state.connections,
    };
    let json = JSON.stringify(R);
    json = json.replace(/<\/script/gi, '<\\/script');
    return [
      '(function(){',
      '  var R=' + json + ';',
      '  window.__WB_REPLAY__=R;',
      '  var busy=false;',
      '  function findEl(ref){',
      '    if(!ref) return null;',
      '    if(ref.nodeId){var a=document.querySelector(\'[data-wb-node="\'+ref.nodeId+\'"]\'); if(a) return a;}',
      '    if(ref.path){try{return document.querySelector(ref.path);}catch(e){}}',
      '    return null;',
      '  }',
      '  function applyText(){',
      '    if(!R.text||!R.text.length) return;',
      '    var nodes=document.querySelectorAll("*");',
      '    for(var i=0;i<nodes.length;i++){var el=nodes[i];',
      '      if(el.children.length) continue;',
      '      var t=(el.textContent||"").trim(); if(!t) continue;',
      '      for(var j=0;j<R.text.length;j++){',
      '        if(t===R.text[j].from||t===R.text[j].to){ if(t!==R.text[j].to) el.textContent=R.text[j].to; break; }',
      '      }',
      '    }',
      '  }',
      '  function applyStyles(){',
      '    if(!R.styles) return;',
      '    R.styles.forEach(function(s){var el=findEl(s); if(!el) return;',
      '      for(var k in s.props){ if(k==="backgroundImage"||s.props[k]) { try{el.style[k]=s.props[k];}catch(e){} } }',
      '    });',
      '  }',
      '  function drawConns(){',
      '    if(!R.conns||!R.conns.length) return;',
      '    var svg=document.getElementById("wb-conn-layer");',
      '    if(!svg){svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.id="wb-conn-layer";',
      '      svg.style.cssText="position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147483000;";document.body.appendChild(svg);}',
      '    while(svg.firstChild) svg.removeChild(svg.firstChild);',
      '    R.conns.forEach(function(c){var a=findEl(c.from),b=findEl(c.to); if(!a||!b) return;',
      '      var ra=a.getBoundingClientRect(),rb=b.getBoundingClientRect();',
      '      var x1=ra.left+ra.width/2,y1=ra.top+ra.height/2,x2=rb.left+rb.width/2,y2=rb.top+rb.height/2;',
      '      var mx=(x1+x2)/2,my=(y1+y2)/2-Math.min(60,Math.abs(x2-x1)/4+20);',
      '      var p=document.createElementNS("http://www.w3.org/2000/svg","path");',
      '      p.setAttribute("d","M "+x1+" "+y1+" Q "+mx+" "+my+" "+x2+" "+y2);',
      '      p.setAttribute("fill","none");p.setAttribute("stroke",c.color||"#ff4d4f");p.setAttribute("stroke-width","2.5");',
      '      svg.appendChild(p);',
      '    });',
      '  }',
      '  function run(){ if(busy) return; busy=true; try{applyText();applyStyles();drawConns();}catch(e){} setTimeout(function(){busy=false;},0); }',
      '  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",run); else run();',
      '  window.addEventListener("load",run);',
      '  window.addEventListener("resize",drawConns);',
      '  window.addEventListener("scroll",drawConns,true);',
      '  setInterval(drawConns,1200);',
      '  try{var mo=new MutationObserver(function(){run();}); mo.observe(document.documentElement,{childList:true,subtree:true});}catch(e){}',
      '})();',
    ].join('\n');
  }

  // ---------- 保存 ----------
  function save() {
    saveSelectionCleanup();
    clearHover();
    removeMenu();
    removeNodeBar();
    hideSelectionBox();
    hideStylePanel();
    const clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll('.wb-editor, #wb-editor-style, #wb-editor-script, #wb-editor-config, #wb-replay, #wb-text-overrides, #wb-conn-layer, [id^="workbuddy-browser-use-layer-"]').forEach((n) => n.remove());
    clone.querySelectorAll('script').forEach((n) => {
      const t = n.textContent || '';
      if (t.indexOf('__HTML_EDIT_CONFIG__') !== -1 || t.indexOf('__WB_REPLAY__') !== -1 || t.indexOf('__WB_TEXT_OVERRIDES__') !== -1) n.remove();
    });
    clone.querySelectorAll('[contenteditable]').forEach((n) => n.removeAttribute('contenteditable'));
    clone.querySelectorAll('.wb-editing-text,.wb-hover-outline,.wb-selected-outline,.wb-connect-from').forEach((n) =>
      n.classList.remove('wb-editing-text', 'wb-hover-outline', 'wb-selected-outline', 'wb-connect-from'));
    clone.querySelectorAll('[class=""]').forEach((n) => n.removeAttribute('class'));
    // 注入统一重放脚本（文字 + 样式 + 连线）
    if (state.textOverrides.length || state.styleOverrides.length || state.connections.length) {
      const rp = clone.ownerDocument.createElement('script');
      rp.id = 'wb-replay';
      rp.textContent = buildReplayScript();
      const body = clone.querySelector('body');
      if (body) body.appendChild(rp);
    }
    const doctype = document.doctype ? '<!DOCTYPE html>\n' : '';
    const html = doctype + clone.outerHTML;
    fetch(SAVE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: FILE, html: html }),
    })
      .then((r) => r.json())
      .then((j) => { if (j.ok) toast('✓ 已保存到 ' + FILE); else toast('保存失败：' + (j.error || '未知错误')); })
      .catch((e) => toast('保存失败：' + e.message));
  }

  // ---------- 顶部工具栏 ----------
  function buildToolbar() {
    const bar = h('div', { class: 'wb-editor wb-toolbar' }, [
      h('span', { class: 'wb-file', text: FILE || '未命名' }),
      h('span', { class: 'wb-sep' }),
      mkBtn('✎', toggleEdit, 'wb-on'),
      mkBtn('↩ 撤销', undo),
      mkBtn('👁 重置视图', resetView),
      mkBtn('⧉ 粘贴', () => pasteNode(document.body)),
      (() => { const b = mkBtn('🔗 连线', toggleConnectMode); b.setAttribute('data-act', 'connect'); return b; })(),
      mkBtn('?', toggleHelp),
      mkBtn('💾 保存', save, 'wb-save'),
    ]);
    bar.querySelector('button').title = '进入/退出编辑模式';
    document.body.appendChild(bar);
    return bar;
  }

  let helpCard;
  function toggleHelp() {
    if (helpCard) { helpCard.remove(); helpCard = null; return; }
    helpCard = h('div', { class: 'wb-editor wb-help' }, [
      h('div', { class: 'wb-close', text: '✕', onclick: toggleHelp }),
      h('h4', { text: '网页可视化编辑' }),
      h('div', { html:
        '<span class="wb-k">双击</span> 文字 → 直接改字<br>' +
        '<span class="wb-k">单击</span> 元素 → 选中框 + 字体面板<br>' +
        '<span class="wb-k">拖动手柄</span> → 放大缩小（图片等比）<br>' +
        '<span class="wb-k">拖动元素</span> → 平移位置<br>' +
        '<span class="wb-k">🔗 连线</span> → 点起点再点终点<br>' +
        '<span class="wb-k">右键</span> → 换图/图表/连线/删除<br>' +
        '<span class="wb-k">Ctrl+Z</span> 撤销 / <span class="wb-k">Esc</span> 退出连线'
      }),
    ]);
    document.body.appendChild(helpCard);
  }

  // ---------- 事件绑定 ----------
  let eventsBound = false;
  function bindEvents() {
    if (eventsBound) return;
    eventsBound = true;
    document.addEventListener('mousemove', (e) => {
      if (!state.enabled) return;
      if (state.drag) { onMouseMove(e); return; }
      if (isEditorUI(e.target)) { clearHover(); return; }
      setHover(document.elementFromPoint(e.clientX, e.clientY));
    });
    document.addEventListener('click', (e) => {
      if (!state.enabled) return;
      if (isEditorUI(e.target)) return;
      if (state.drag && state.drag.moved) return;
      if (state.connectMode) {
        const el = e.target.closest('body *');
        if (el && !isEditorUI(el)) onConnectClick(el);
        return;
      }
      if (state.selected && state.selected.hasAttribute('contenteditable') && e.target !== state.selected) finishTextEdit();
      const el = e.target.closest('body *');
      if (el && !isEditorUI(el)) select(el);
    }, true);
    document.addEventListener('dblclick', (e) => {
      if (!state.enabled || state.connectMode || isEditorUI(e.target)) return;
      e.preventDefault();
      const el = e.target.closest('h1,h2,h3,h4,h5,h6,p,span,a,li,button,td,th,div');
      if (!el) return;
      select(el);
      editText();
    });
    document.addEventListener('contextmenu', (e) => {
      if (!state.enabled || isEditorUI(e.target)) return;
      e.preventDefault();
      const el = e.target.closest('body *');
      if (!el) return;
      select(el);
      showContextMenu(e, el);
    });
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.connectMode) { toggleConnectMode(); return; }
      if (!state.enabled) return;
      const editing = state.selected && state.selected.hasAttribute('contenteditable');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !editing) { e.preventDefault(); undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !editing) { copyNode(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && !editing) { pasteNode(document.body); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
      else if (e.key === 'Delete' && !editing && state.selected) { e.preventDefault(); deleteNode(); }
      else if (e.key === 'Escape') { clearSelection(); removeMenu(); }
    });
    window.addEventListener('scroll', () => { updateSelectionBox(); drawConnections(); }, true);
    window.addEventListener('resize', () => { updateSelectionBox(); drawConnections(); });
  }

  function toggleEdit() {
    state.enabled = !state.enabled;
    document.body.classList.toggle('wb-editing', state.enabled);
    const btn = document.querySelector('.wb-toolbar button[title]');
    if (btn) btn.classList.toggle('wb-on', state.enabled);
    if (!state.enabled) { clearHover(); clearSelection(); removeMenu(); hideStylePanel(); hideSelectionBox(); }
    toast(state.enabled ? '编辑模式已开启' : '已退出编辑模式');
  }

  // ---------- 挂载 ----------
  function mountEditorUI() {
    document.querySelectorAll('.wb-editor').forEach((n) => n.remove());
    buildToolbar();
    toggleHelp(); toggleHelp();
    ensureConnLayer();
    drawConnections();
  }

  function boot() {
    mountEditorUI();
    bindEvents();
    state.enabled = true;
    document.body.classList.add('wb-editing');
    const btn = document.querySelector('.wb-toolbar button[title]');
    if (btn) btn.classList.add('wb-on');
    toast('可视化编辑器已就绪 · 双击改字，拖动缩放平移，🔗 连线，改完点保存');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
