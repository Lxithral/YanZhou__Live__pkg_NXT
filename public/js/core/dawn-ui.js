/**
 * DawnUI Tactile Micro-Interaction Engine
 * Adapted from DawnUI (https://github.com/csuyincs-creator/dawnui, PolyForm Noncommercial 1.0.0)
 * for Yanzhou High School non-commercial campus live broadcast packaging.
 *
 * Exports:
 *  - rollValue(el, text, opts)      : Slot-machine rolling tabular digits (set-09)
 *  - attachVernierSliders(root)     : Pull-away perpendicular deceleration precision sliders (set-07·01)
 *  - attachNumberScrubs(root)       : Click-to-type / drag-to-scrub numeric inputs with ruler (set-07·02)
 *  - createResetDotManager(root)    : Dirty-indicator dot morphing into smooth rewind button (set-07·28)
 *  - enhanceGuardedButton(btn, opt) : 3D flip-up aircraft guard cover for Emergency Clear (set-07·30)
 */

const REDUCED_MOTION = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function roundStep(value, step, min) {
  const s = Number(step) || 1;
  const base = Number.isFinite(min) ? min : 0;
  const decimals = (String(s).split('.')[1] || '').length;
  const snapped = Math.round((value - base) / s) * s + base;
  return Number(snapped.toFixed(decimals));
}

function dispatchInputEvents(input, includeChange = false) {
  input.dispatchEvent(new Event('input', { bubbles: true }));
  if (includeChange) input.dispatchEvent(new Event('change', { bubbles: true }));
}

/* ══════════════════════ 1. Rolling Tabular Digits (set-09) ══════════════════════ */

function animateSlot(slot, nextChar, dir) {
  const prev = slot.lastElementChild;
  if (prev && prev.textContent === nextChar) return;
  if (!prev || REDUCED_MOTION()) {
    slot.innerHTML = '';
    const span = document.createElement('span');
    span.textContent = nextChar;
    slot.append(span);
    return;
  }
  const incoming = document.createElement('span');
  incoming.textContent = nextChar;
  slot.append(incoming);
  // 清理多余堆积节点（高频连续变动时只留最新两个）
  while (slot.children.length > 2) slot.firstElementChild.remove();
  const timing = { duration: 280, easing: 'cubic-bezier(.3, .7, .3, 1)' };
  try {
    prev.animate(
      [{ transform: 'translateY(0)', opacity: 1 }, { transform: `translateY(${-dir * 100}%)`, opacity: 0 }],
      timing,
    ).onfinish = () => { if (prev.parentNode === slot && slot.children.length > 1) prev.remove(); };
    incoming.animate(
      [{ transform: `translateY(${dir * 100}%)`, opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }],
      timing,
    );
  } catch {
    prev.remove();
  }
}

/**
 * 将任意含数字的文本渲染为 DawnUI 纵向滚动数字槽。
 * 保持 el.textContent 精确等于传入的 text（不引入额外空格），兼容所有读取 textContent 的逻辑与测试。
 */
export function rollValue(el, nextText, { direction } = {}) {
  if (!el) return;
  const text = String(nextText ?? '');
  const prevText = el.dataset.dawnRollVal;
  if (prevText === text) return;
  el.dataset.dawnRollVal = text;

  // 首帧或降级模式直接渲染结构，不做入场闪烁
  const isFirst = prevText === undefined;
  const prevNum = parseFloat((prevText || '').replace(/[^\d.-]/g, ''));
  const nextNum = parseFloat(text.replace(/[^\d.-]/g, ''));
  const dir = direction ?? (Number.isFinite(prevNum) && Number.isFinite(nextNum) && nextNum !== prevNum
    ? (nextNum > prevNum ? 1 : -1)
    : 1);

  let inner = el.querySelector(':scope > .d9-roll-inner');
  if (REDUCED_MOTION() || isFirst || !inner || inner.children.length !== text.length) {
    el.classList.add('d9-roll');
    inner = document.createElement('span');
    inner.className = 'd9-roll-inner';
    const frag = document.createDocumentFragment();
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (/\d/.test(ch)) {
        const slot = document.createElement('span');
        slot.className = 'd9-roll-slot';
        const span = document.createElement('span');
        span.textContent = ch;
        slot.append(span);
        frag.append(slot);
      } else {
        const sep = document.createElement('span');
        sep.className = 'd9-roll-sep';
        sep.textContent = ch;
        frag.append(sep);
      }
    }
    inner.append(frag);
    el.replaceChildren(inner);
    return;
  }

  // 逐位精准滚动：仅变动的数字槽位滚动，符号与未变数字纹丝不动
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const node = inner.children[i];
    if (/\d/.test(ch) && node.classList.contains('d9-roll-slot')) {
      animateSlot(node, ch, dir);
    } else if (node.textContent !== ch) {
      node.textContent = ch;
    }
  }
}

/* ══════════════════════ 2. Vernier Precision Slider (07·01) ══════════════════════ */

const VERNIER_RATES = [1, 0.5, 0.25, 0.1];
const VERNIER_LABELS = ['1×', '0.5×', '0.25×', '0.1×'];
const vernierZone = (dy) => (dy < 26 ? 0 : dy < 62 ? 1 : dy < 104 ? 2 : 3);

let sharedVernierHud = null;

function getVernierHud() {
  if (sharedVernierHud && sharedVernierHud.isConnected) return sharedVernierHud;
  const hud = document.createElement('div');
  hud.className = 'vernier-hud';
  hud.setAttribute('aria-hidden', 'true');
  hud.innerHTML = `
    <div class="vernier-hud-top">
      <span class="vernier-hud-val">0</span>
      <span class="vernier-hud-rates">${VERNIER_LABELS.map((l) => `<i>${l}</i>`).join('')}</span>
    </div>
    <div class="vernier-hud-ruler"><div class="vernier-hud-ticks"></div></div>
    <span class="vernier-hud-hint">上下拉离轨道进入游标精调</span>
  `;
  document.body.append(hud);
  sharedVernierHud = hud;
  return hud;
}

/**
 * 为容器内所有 input.range-input 挂载 DawnUI 游标精调：
 * - 正常沿轨道拖动：1× 原生直觉手感；
 * - 按住拖动时垂直拉离轨道：平滑切入 0.5× → 0.25× → 0.1× 游标减速并弹出迷你卡尺浮标。
 */
export function attachVernierSliders(root = document) {
  let active = null;

  function onPointerMove(event) {
    if (!active || event.pointerId !== active.pointerId) return;
    const { input, rect, min, max, step, unit } = active;
    const dy = Math.abs(event.clientY - (rect.top + rect.height / 2));
    const zone = vernierZone(dy);
    const dx = event.clientX - active.lastX;
    active.lastX = event.clientX;

    if (zone > 0) active.engaged = true;
    if (!active.engaged) return;

    event.preventDefault();
    const span = Math.max(1, max - min);
    const width = Math.max(40, rect.width);
    const unitsPerPx = span / width;
    active.raw = clamp(active.raw + dx * unitsPerPx * VERNIER_RATES[zone], min, max);
    const snapped = clamp(roundStep(active.raw, step, min), min, max);

    if (String(snapped) !== String(input.value)) {
      input.value = String(snapped);
      dispatchInputEvents(input, false);
    }

    input.classList.toggle('is-vernier-fine', zone > 0);
    const hud = getVernierHud();
    const ratio = (snapped - min) / span;
    const cx = clamp(rect.left + ratio * rect.width, 72, window.innerWidth - 72);
    const cy = Math.max(76, rect.top);
    hud.style.left = `${cx}px`;
    hud.style.top = `${cy}px`;
    hud.querySelector('.vernier-hud-val').textContent = `${snapped}${unit}`;
    const rateNodes = hud.querySelectorAll('.vernier-hud-rates i');
    rateNodes.forEach((node, idx) => node.classList.toggle('is-on', idx === zone));
    hud.querySelector('.vernier-hud-ticks').style.backgroundPosition = `${-active.raw * 3}px 0`;
    hud.classList.add('is-open');
  }

  function endDrag(event) {
    if (!active) return;
    if (event && event.type !== 'blur' && event.pointerId !== active.pointerId) return;
    const { input, engaged } = active;
    active = null;
    input.classList.remove('is-vernier-fine');
    if (sharedVernierHud) sharedVernierHud.classList.remove('is-open');
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
    window.removeEventListener('blur', endDrag);
    if (engaged) dispatchInputEvents(input, true);
  }

  root.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (active) endDrag();
    const input = event.target instanceof HTMLElement ? event.target.closest('input.range-input[type="range"]') : null;
    if (!input || input.disabled) return;
    const rect = input.getBoundingClientRect();
    if (rect.width < 20) return;
    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const step = Number(input.step) || 1;
    const unitEl = input.closest('.slider-line, .field, .dock-param-row')?.querySelector('.number-unit span, .dock-unit');
    const unit = unitEl?.textContent?.trim() || '';

    active = {
      input,
      pointerId: event.pointerId,
      rect,
      min,
      max,
      step,
      unit,
      raw: Number(input.value || min),
      lastX: event.clientX,
      engaged: false,
    };
    // 若点击在轨道空白处，先等浏览器原生把滑块跳到位后再同步 raw
    requestAnimationFrame(() => {
      if (active && active.input === input && !active.engaged) {
        active.raw = Number(input.value || min);
      }
    });
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    window.addEventListener('blur', endDrag);
  });
}

/* ══════════════════════ 3. Number Scrub (07·02) ══════════════════════ */

let sharedScrubDelta = null;

function getScrubDelta() {
  if (sharedScrubDelta && sharedScrubDelta.isConnected) return sharedScrubDelta;
  const el = document.createElement('div');
  el.className = 'dawn-scrub-delta';
  el.setAttribute('aria-hidden', 'true');
  document.body.append(el);
  sharedScrubDelta = el;
  return el;
}

/**
 * 为所有 .number-unit 内的数字框挂载 DawnUI 拖拽调节：
 * - 单击正常聚焦键入；
 * - 按住水平滑动 > 4px 自动进入拖拽改值模式，框底显现滑动刻度尺 + 顶部 Δ 浮标（Shift = 精细 0.25×）。
 */
export function attachNumberScrubs(root = document) {
  let drag = null;

  function ensureRuler(box) {
    let ruler = box.querySelector('.dawn-scrub-ruler');
    if (!ruler) {
      ruler = document.createElement('span');
      ruler.className = 'dawn-scrub-ruler';
      ruler.setAttribute('aria-hidden', 'true');
      box.append(ruler);
    }
    return ruler;
  }

  for (const box of root.querySelectorAll('.number-unit, .dock-num-wrap')) {
    box.classList.add('is-scrub-ready');
  }

  function onMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    if (!drag.moved) {
      if (Math.abs(dx) < 4) return;
      drag.moved = true;
      drag.box.classList.add('is-scrubbing');
      drag.input.blur();
      drag.ruler = ensureRuler(drag.box);
      document.body.style.cursor = 'ew-resize';
    }
    event.preventDefault();
    const span = drag.max - drag.min;
    const basePxPerStep = span > 600 ? 1.2 : span > 150 ? 2 : 3.5;
    const fineFactor = event.shiftKey ? 0.25 : 1;
    const deltaSteps = Math.round((dx / basePxPerStep) * fineFactor);
    const next = clamp(roundStep(drag.v0 + deltaSteps * drag.step, drag.step, drag.min), drag.min, drag.max);

    if (String(next) !== String(drag.input.value)) {
      drag.input.value = String(next);
      dispatchInputEvents(drag.input, false);
    }
    if (drag.ruler) {
      drag.ruler.style.backgroundPosition = `${dx}px 0`;
    }
    const diff = Number((next - drag.v0).toFixed(2));
    const badge = getScrubDelta();
    const rect = drag.box.getBoundingClientRect();
    badge.style.left = `${rect.left + rect.width / 2}px`;
    badge.style.top = `${rect.top}px`;
    badge.textContent = diff === 0 ? `${next}${drag.unit}` : `${diff > 0 ? '+' : '−'}${Math.abs(diff)}${drag.unit}`;
    badge.classList.add('is-open');
  }

  function onUp(event) {
    if (!drag) return;
    if (event && event.type !== 'blur' && event.pointerId !== drag.pointerId) return;
    const { box, input, moved } = drag;
    drag = null;
    box.classList.remove('is-scrubbing');
    document.body.style.cursor = '';
    if (sharedScrubDelta) sharedScrubDelta.classList.remove('is-open');
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    window.removeEventListener('blur', onUp);
    if (moved) {
      dispatchInputEvents(input, true);
      // 阻止拖拽抬起后的默认点击聚焦
      const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
      box.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => box.removeEventListener('click', swallow, { capture: true }), 80);
    }
  }

  root.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (drag) onUp();
    const box = event.target instanceof HTMLElement ? event.target.closest('.number-unit, .dock-num-wrap') : null;
    if (!box) return;
    const input = box.querySelector('input[type="number"]');
    if (!input || input.disabled || input.readOnly) return;
    // 若已经聚焦且用户正打算拖选文字，仅在点击单位区域或非聚焦状态下触发拖拽
    if (document.activeElement === input && event.target === input) return;

    const min = input.min !== '' ? Number(input.min) : -9999;
    const max = input.max !== '' ? Number(input.max) : 9999;
    const step = Number(input.step) || 1;
    const v0 = Number(input.value);
    if (!Number.isFinite(v0)) return;
    const unit = box.querySelector('span:not(.dawn-scrub-ruler)')?.textContent?.trim() || '';

    drag = {
      box,
      input,
      pointerId: event.pointerId,
      startX: event.clientX,
      min,
      max,
      step,
      v0,
      unit,
      moved: false,
      ruler: null,
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onUp);
  });
}

/* ══════════════════════ 4. Reset Dot Manager (07·28) ══════════════════════ */

const RESET_ICON_SVG = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.8 4.2A4.2 4.2 0 1 1 2.2 7.5"/><path d="M1.4 1.6v3.2h3.2"/></svg>`;

function valuesEqual(a, b, kind) {
  if (kind === 'color') return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  if (kind === 'number') {
    const na = Number(a);
    const nb = Number(b);
    return Number.isFinite(na) && Number.isFinite(nb) && Math.abs(na - nb) < 1e-4;
  }
  return String(a ?? '') === String(b ?? '');
}

function animateNumericReset(input, targetVal, onDone) {
  const from = Number(input.value);
  const to = Number(targetVal);
  if (REDUCED_MOTION() || !Number.isFinite(from) || !Number.isFinite(to) || Math.abs(from - to) < 1e-4) {
    input.value = String(targetVal);
    dispatchInputEvents(input, true);
    onDone?.();
    return;
  }
  const step = Number(input.step || 1);
  const min = input.min !== '' ? Number(input.min) : -Infinity;
  const duration = 220;
  const start = performance.now();
  function frame(now) {
    const t = clamp((now - start) / duration, 0, 1);
    const eased = 1 - (1 - t) ** 3;
    const cur = roundStep(from + (to - from) * eased, step, Number.isFinite(min) ? min : 0);
    input.value = String(cur);
    dispatchInputEvents(input, false);
    if (t < 1) requestAnimationFrame(frame);
    else {
      input.value = String(targetVal);
      dispatchInputEvents(input, true);
      onDone?.();
    }
  }
  requestAnimationFrame(frame);
}

/**
 * 管理参数面板中的所有 DawnUI Reset Dot：
 * - register({ labelEl, controlEl, getValue, defaultValue, kind, onReset })
 * - refresh() 自动对比当前值与默认值，仅在偏离默认时显现小圆点（否则 hidden，零布局干扰）
 */
export function createResetDotManager() {
  const entries = [];

  function register({ labelEl, controlEl, getValue, defaultValue, kind = 'number', onReset }) {
    if (!labelEl || !controlEl) return;
    let dot = labelEl.querySelector('.dawn-reset-dot');
    if (!dot) {
      dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'dawn-reset-dot';
      dot.hidden = true;
      dot.setAttribute('aria-label', `恢复${labelEl.textContent.trim()}默认值`);
      dot.innerHTML = RESET_ICON_SVG;
      labelEl.append(dot);
    }

    const entry = { labelEl, controlEl, getValue, defaultValue, kind, onReset, dot };
    dot.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const def = typeof entry.defaultValue === 'function' ? entry.defaultValue() : entry.defaultValue;
      if (entry.onReset) {
        entry.onReset(def);
      } else if (kind === 'number' && controlEl instanceof HTMLInputElement) {
        animateNumericReset(controlEl, def, () => refreshOne(entry));
      } else if (controlEl instanceof HTMLInputElement || controlEl instanceof HTMLSelectElement) {
        controlEl.value = String(def);
        dispatchInputEvents(controlEl, true);
      }
      refreshOne(entry);
    });
    entries.push(entry);
    return entry;
  }

  let hasRefreshedOnce = false;

  function refreshOne(entry, allowPop = false) {
    const def = typeof entry.defaultValue === 'function' ? entry.defaultValue() : entry.defaultValue;
    if (def === undefined || def === null) {
      entry.dot.hidden = true;
      entry.dot.classList.remove('is-pop');
      return;
    }
    const cur = entry.getValue ? entry.getValue() : entry.controlEl.value;
    const dirty = !valuesEqual(cur, def, entry.kind);
    const wasHidden = entry.dot.hidden;
    const nextHidden = !dirty;
    if (wasHidden !== nextHidden) {
      entry.dot.hidden = nextHidden;
      entry.dot.setAttribute('aria-label', dirty ? `恢复默认值（${def}）` : '恢复默认值');
    }
    if (allowPop && dirty && wasHidden && !REDUCED_MOTION() &&
        entry.dot.offsetParent !== null && !entry.dot.closest('details:not([open]), [hidden]')) {
      entry.dot.classList.remove('is-pop');
      void entry.dot.offsetWidth;
      entry.dot.classList.add('is-pop');
      clearTimeout(entry._popTimer);
      entry._popTimer = setTimeout(() => entry.dot.classList.remove('is-pop'), 280);
    } else if (!dirty) {
      entry.dot.classList.remove('is-pop');
    }
  }

  function refresh() {
    const allowPop = hasRefreshedOnce;
    for (const entry of entries) refreshOne(entry, allowPop);
    hasRefreshedOnce = true;
  }

  return { register, refresh };
}

/* ══════════════════════ 5. Guarded Switch (07·30) ══════════════════════ */

/**
 * 为危险按钮（应急清屏）装配 DawnUI 3D 透明机载保险盖 DOM 结构。
 * 保留按钮自身 ID、类名与事件监听；依赖 .is-confirming 类驱动掀盖与倒计时进度条。
 */
export function enhanceGuardedButton(button, { confirmMs = 2500 } = {}) {
  if (!button || button.classList.contains('dawn-guard-btn')) return button;
  button.classList.add('dawn-guard-btn');
  button.style.setProperty('--guard-ms', `${confirmMs}ms`);

  const hinge = document.createElement('span');
  hinge.className = 'dawn-guard-hinge';
  hinge.setAttribute('aria-hidden', 'true');

  const lid = document.createElement('span');
  lid.className = 'dawn-guard-lid';
  lid.setAttribute('aria-hidden', 'true');

  const bar = document.createElement('span');
  bar.className = 'dawn-guard-bar';
  bar.setAttribute('aria-hidden', 'true');

  button.append(hinge, lid, bar);
  return button;
}

/* ══════════════════════ 6. Copy Done Morph (05·26) ══════════════════════ */

const CHECK_SVG = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.4l3.1 3.1 6.5-6.6"/></svg>`;

export function flashCopyDone(button, doneText = '已复制') {
  if (!button) return;
  if (!button.dataset.dawnOrigText) {
    button.dataset.dawnOrigText = button.textContent;
  }
  clearTimeout(button._copyDoneTimer);
  button.classList.add('is-copy-done');
  button.innerHTML = `<span class="dawn-copy-check" aria-hidden="true">${CHECK_SVG}</span><span>${doneText}</span>`;
  button._copyDoneTimer = setTimeout(() => {
    button.classList.remove('is-copy-done');
    button.textContent = button.dataset.dawnOrigText || '';
    delete button.dataset.dawnOrigText;
  }, 1500);
}

/* ══════════════════════ 7. 9-Segment Live Channel Meter (Health App) ══════════════════════ */

export function updateSegmentMeter(container, items) {
  if (!container || !Array.isArray(items)) return;
  if (container.children.length !== items.length) {
    container.replaceChildren(...items.map((item) => {
      const bar = document.createElement('i');
      return bar;
    }));
  }
  items.forEach((item, idx) => {
    const bar = container.children[idx];
    if (!bar) return;
    bar.classList.toggle('is-live', Boolean(item.live));
    bar.classList.toggle('is-selected', Boolean(item.selected));
  });
}

/* ══════════════════════ 8. Universal ⌘K Command Palette (07·07 & Workspace) ══════════════════════ */

export function createCommandPalette({ triggerBtn, getItems, placeholder = '搜索图层、节目、歌曲或快捷指令…' }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'dawn-cmd-dialog';
  dialog.setAttribute('aria-label', '快捷指令面板');
  dialog.innerHTML = `
    <div class="dawn-cmd-head">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
      <input type="text" class="dawn-cmd-input" placeholder="${placeholder}" autocomplete="off" spellcheck="false" aria-label="输入搜索指令">
      <button type="button" class="dawn-cmd-esc" aria-label="关闭指令面板">ESC</button>
    </div>
    <div class="dawn-cmd-list" role="listbox"></div>
    <div class="dawn-cmd-foot">
      <span>↑ ↓ 选择 · Enter 执行 · Esc 关闭</span>
      <span>DawnUI ⌘K</span>
    </div>
  `;
  document.body.append(dialog);

  const input = dialog.querySelector('.dawn-cmd-input');
  const listEl = dialog.querySelector('.dawn-cmd-list');
  const escBtn = dialog.querySelector('.dawn-cmd-esc');

  let filtered = [];
  let selectedIndex = 0;

  function renderList() {
    const q = input.value.trim().toLowerCase();
    const all = (getItems?.() || []).filter(Boolean);
    filtered = q
      ? all.filter((item) => {
          const hay = `${item.title || ''} ${item.hint || ''} ${item.group || ''} ${item.keywords || ''}`.toLowerCase();
          return hay.includes(q);
        })
      : all;
    selectedIndex = Math.min(selectedIndex, Math.max(0, filtered.length - 1));

    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'dawn-cmd-empty';
      empty.textContent = `未找到匹配「${input.value.trim()}」的指令`;
      listEl.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    let lastGroup = '';
    filtered.forEach((item, idx) => {
      if (item.group && item.group !== lastGroup) {
        lastGroup = item.group;
        const g = document.createElement('div');
        g.className = 'dawn-cmd-group';
        g.textContent = item.group;
        frag.append(g);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `dawn-cmd-item${idx === selectedIndex ? ' is-selected' : ''}`;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(idx === selectedIndex));
      btn.dataset.cmdIdx = String(idx);

      const dot = document.createElement('span');
      dot.className = `dawn-cmd-dot${item.tone === 'live' ? ' is-live' : item.tone === 'dawn' ? ' is-dawn' : ''}`;
      const title = document.createElement('span');
      title.className = 'dawn-cmd-title';
      title.textContent = item.title;
      btn.append(dot, title);
      if (item.hint) {
        const hint = document.createElement('span');
        hint.className = 'dawn-cmd-hint';
        hint.textContent = item.hint;
        btn.append(hint);
      }
      if (item.kbd) {
        const kbd = document.createElement('span');
        kbd.className = 'dawn-cmd-kbd';
        kbd.textContent = item.kbd;
        btn.append(kbd);
      }
      btn.addEventListener('pointerenter', () => {
        if (selectedIndex === idx) return;
        selectedIndex = idx;
        syncSelection();
      });
      btn.addEventListener('click', () => execute(idx));
      frag.append(btn);
    });
    listEl.replaceChildren(frag);
  }

  function syncSelection() {
    for (const el of listEl.querySelectorAll('.dawn-cmd-item')) {
      const active = Number(el.dataset.cmdIdx) === selectedIndex;
      el.classList.toggle('is-selected', active);
      el.setAttribute('aria-selected', String(active));
      if (active) el.scrollIntoView({ block: 'nearest' });
    }
  }

  function execute(idx) {
    const item = filtered[idx];
    if (!item) return;
    close();
    item.run?.();
  }

  function open() {
    if (dialog.open) return;
    input.value = '';
    selectedIndex = 0;
    renderList();
    dialog.showModal();
    input.focus();
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  input.addEventListener('input', () => {
    selectedIndex = 0;
    renderList();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filtered.length) {
        selectedIndex = (selectedIndex + 1) % filtered.length;
        syncSelection();
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filtered.length) {
        selectedIndex = (selectedIndex - 1 + filtered.length) % filtered.length;
        syncSelection();
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      execute(selectedIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  });
  escBtn.addEventListener('click', close);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  if (triggerBtn) triggerBtn.addEventListener('click', open);

  window.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (dialog.open) close();
      else open();
    }
  });

  return { open, close, dialog };
}

/* ══════════════════════ 9. Elastic Sliding Pill Segmented Tracker (04·05 / 07·27) ══════════════════════ */

/**
 * 为任意分段按钮组自动装配 DawnUI 弹性滑动指示胶囊，自动监听选中态变更与容器尺寸变化。
 * 当容器隐藏（offsetWidth === 0 或在闭合 <details> 内）时自动跳过过渡，避免冻结无意义的动画。
 */
export function attachSlidingSegmented(container, {
  itemSelector = 'button',
  isActive = (el) => el.classList.contains('active') || el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-selected') === 'true',
} = {}) {
  if (!container || container.classList.contains('dawn-seg-ready')) return { sync() {} };
  container.classList.add('dawn-seg-ready');
  const pill = document.createElement('span');
  pill.className = 'dawn-seg-pill is-no-anim';
  pill.setAttribute('aria-hidden', 'true');
  container.prepend(pill);

  let initialized = false;
  let rafId = 0;
  let lastActive = null;
  let lastW = -1;
  let lastX = -1;

  function sync(immediate = false) {
    if (!container.offsetWidth || container.closest('[hidden], details:not([open])')) return;
    const items = [...container.querySelectorAll(itemSelector)].filter((el) => el.parentElement === container);
    const active = items.find(isActive);
    if (!active || !active.offsetWidth) {
      pill.classList.remove('is-ready');
      lastActive = null;
      lastW = -1;
      lastX = -1;
      return;
    }
    const w = active.offsetWidth;
    const x = active.offsetLeft;
    if (initialized && active === lastActive && w === lastW && x === lastX) return;
    lastActive = active;
    lastW = w;
    lastX = x;
    const skip = immediate || !initialized || REDUCED_MOTION();
    if (skip) pill.classList.add('is-no-anim');
    else pill.classList.remove('is-no-anim');
    pill.style.width = `${w}px`;
    pill.style.transform = `translate3d(${x}px, 0, 0)`;
    pill.classList.add('is-ready');
    if (skip) {
      void pill.offsetWidth;
      pill.classList.remove('is-no-anim');
      initialized = true;
    }
  }

  function scheduleSync(immediate = false) {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      sync(immediate);
    });
  }

  const mo = new MutationObserver(() => scheduleSync(false));
  mo.observe(container, {
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'aria-pressed', 'aria-selected'],
    childList: true,
  });
  const ro = new ResizeObserver(() => scheduleSync(true));
  ro.observe(container);

  scheduleSync(true);
  return { sync, destroy() { mo.disconnect(); ro.disconnect(); pill.remove(); } };
}


