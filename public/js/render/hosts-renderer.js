import { createModuleLayer } from '../core/module-layer.js';
const STYLE_ID = 'yanzhou-hosts-renderer-style';
let ribbonSequence = 0;

const CSS = `
.hosts-solo .module-body { width: 100%; display: flex; justify-content: center; align-items: flex-start; }
.hosts-solo .solo-name { position: relative; display: flex; align-items: center; width: max-content; max-width: 1760px; height: 106px; padding: 0 68px 12px 92px; box-sizing: border-box; transition: padding 220ms cubic-bezier(.22, 1, .36, 1); }
.hosts-solo .solo-name[hidden] { display: none; }
.hosts-solo .solo-ribbon { position: absolute; left: 8px; top: 24px; width: calc(100% - 8px); height: 76px; overflow: visible; filter: drop-shadow(0 3px 5px #21000680); }
.hosts-solo .solo-logo { position: absolute; left: 18px; top: 8px; display: block; width: auto; height: 68px; filter: drop-shadow(0 2px 2px #30070e80); z-index: 2; }

/* 单人/多人通用成员队列容器 */
.hosts-solo .solo-roster { position: relative; z-index: 1; display: inline-flex; align-items: center; gap: 0; }
.hosts-solo .solo-member { position: relative; display: inline-flex; align-items: center; justify-content: center; padding: 0; transition: opacity 260ms cubic-bezier(.22, 1, .36, 1), transform 260ms cubic-bezier(.22, 1, .36, 1), filter 260ms ease; }
.hosts-solo .solo-copy { position: relative; display: grid; grid-template-rows: 24px 70px; justify-items: center; align-items: center; }
.hosts-solo .solo-meta { display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 500; line-height: 1; letter-spacing: 1px; text-shadow: 0 1px 2px #30070e; white-space: nowrap; }
.hosts-solo .solo-class { display: inline-flex; align-items: center; gap: 8px; font: inherit; color: #d1bc94; }
.hosts-solo .solo-class:empty { display: none; }
.hosts-solo .solo-name-text { font-family: 'KaiTi', 'STKaiti', 'Kaiti SC', serif; font-size: 48px; font-weight: 400; line-height: 1; letter-spacing: 12px; padding-left: 12px; color: #f3dba0; text-shadow: 0 1px 0 #be8b43, 0 2px 2px #30070e; white-space: nowrap; transition: color 240ms ease, text-shadow 240ms ease; }

/* 一体贯通·朱红烫金联名长卷（2–4 人自适应字距与鎏金菱形隔断） */
.hosts-solo .solo-name.is-count-2 { padding: 0 58px 12px 96px; }
.hosts-solo .solo-name.is-count-2 .solo-name-text { font-size: 44px; letter-spacing: 10px; padding-left: 10px; }
.hosts-solo .solo-name.is-count-3 { padding: 0 48px 12px 90px; }
.hosts-solo .solo-name.is-count-3 .solo-name-text { font-size: 40px; letter-spacing: 7px; padding-left: 7px; }
.hosts-solo .solo-name.is-count-4 { padding: 0 40px 12px 86px; }
.hosts-solo .solo-name.is-count-4 .solo-name-text { font-size: 35px; letter-spacing: 5px; padding-left: 5px; }
.hosts-solo .solo-name.is-count-4 .solo-meta { font-size: 11px; letter-spacing: .6px; }

/* 极细鎏金竖向菱形装饰隔断 */
.hosts-solo .solo-sep { position: relative; flex: none; display: inline-flex; flex-direction: column; align-items: center; justify-content: center; width: 32px; height: 54px; margin-top: 22px; pointer-events: none; }
.hosts-solo .solo-name.is-count-3 .solo-sep { width: 26px; }
.hosts-solo .solo-name.is-count-4 .solo-sep { width: 22px; }
.hosts-solo .solo-sep::before,
.hosts-solo .solo-sep::after { content: ''; width: 1px; height: 17px; }
.hosts-solo .solo-sep::before { background: linear-gradient(180deg, transparent 0%, rgba(243, 219, 160, .62) 100%); }
.hosts-solo .solo-sep::after { background: linear-gradient(180deg, rgba(243, 219, 160, .62) 0%, transparent 100%); }
.hosts-solo .solo-sep-gem { width: 5px; height: 5px; margin: 3px 0; transform: rotate(45deg); background: linear-gradient(135deg, #fff1c6 0%, #d4a65a 100%); box-shadow: 0 0 6px rgba(243, 219, 160, .5); }

/* 主讲聚焦微光层次（focusMode === 'spotlight'） */
.hosts-solo .solo-name.is-spotlight .solo-member { padding: 0 8px; }
.hosts-solo .solo-name.is-spotlight .solo-member.is-dimmed { opacity: .66; transform: scale(.975); }
.hosts-solo .solo-name.is-spotlight .solo-member.is-focused { opacity: 1; transform: translateY(-1px) scale(1.03); }
.hosts-solo .solo-name.is-spotlight .solo-member.is-focused::before { content: ''; position: absolute; inset: 22px -6px 2px; border-radius: 10px; background: radial-gradient(ellipse at 50% 58%, rgba(251, 232, 178, .22) 0%, rgba(232, 198, 127, .06) 54%, transparent 78%); pointer-events: none; }
.hosts-solo .solo-name.is-spotlight .solo-member.is-focused::after { content: ''; position: absolute; left: 50%; bottom: 4px; width: 32px; height: 2px; transform: translateX(-50%); border-radius: 99px; background: linear-gradient(90deg, transparent, #fcebb8 30%, #fff6d9 50%, #fcebb8 70%, transparent); box-shadow: 0 0 8px rgba(252, 235, 184, .75); pointer-events: none; }
.hosts-solo .solo-name.is-spotlight .solo-member.is-focused .solo-name-text { color: #fff4cf; text-shadow: 0 1px 0 #c99444, 0 2px 10px rgba(255, 232, 166, .42), 0 2px 3px #30070e; }
.hosts-solo .solo-name.is-spotlight .solo-member.is-focused .solo-class { color: #f6e0ae; }

.solo-dissolve { position: absolute; z-index: 60; pointer-events: none; transform-origin: top left; font-family: 'MiSans', sans-serif; line-height: 1; }
.solo-dissolve .solo-name { width: 100%; height: 100%; mask-image: linear-gradient(90deg, transparent 45%, #000 55%); mask-size: 240% 100%; mask-position: 100% 0; mask-repeat: no-repeat; }
.solo-particle { position: absolute; border-radius: 50%; pointer-events: none; background: #e0b769; box-shadow: 0 0 4px #e0b76940; }
`;

function installStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const sheet = document.createElement('style');
  sheet.id = STYLE_ID;
  sheet.textContent = CSS;
  document.head.append(sheet);
}

function formatHostTitle(rawTitle) {
  return String(rawTitle ?? '').replace(/^(高[一二三]|初[一二三])\s*[（(]\s*([^）)]+)\s*[）)]\s*班$/u, '$1 · $2班');
}

/**
 * 解析当前应当在画面上出现的主持人列表：
 * 不再区分单人/多人固定模式，直接按 4 个槽位的勾选状态（!hidden && personId）动态返回 0–4 人；
 * 1 人时自动呈单人名牌，2–4 人时自动呈一体贯通朱红烫金联名长卷。
 * 返回数组元素：{ slotIndex, person }
 */
export function resolveVisibleHostSlots(hosts) {
  if (!hosts) return [];
  const people = hosts.people ?? String(hosts.names ?? '').split(/\r?\n/u).filter(Boolean).map((line, index) => {
    const [name, title = ''] = line.split(/[｜|]/u);
    return { id: String(index), name, title };
  });
  const slots = hosts.slots ?? [];
  const list = [];
  for (let i = 0; i < Math.min(4, slots.length); i += 1) {
    const slot = slots[i];
    if (!slot || slot.hidden || !slot.personId) continue;
    const person = people.find(({ id }) => id === slot.personId);
    if (person) list.push({ slotIndex: i, person });
  }
  return list;
}

export function createHostsRenderer(container) {
  installStyles();
  const ribbonId = `yanzhou-host-ribbon-${++ribbonSequence}`;
  const layer = createModuleLayer(container, {
    className: 'hosts-solo',
    bodyHTML: `<div class="solo-name" hidden>
      <svg class="solo-ribbon" viewBox="0 0 560 80" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="${ribbonId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#bd3229"/><stop offset=".18" stop-color="#97201f"/>
          <stop offset=".55" stop-color="#772B2C"/><stop offset="1" stop-color="#490c14"/>
        </linearGradient></defs>
        <path class="solo-ribbon-fill" d="M18 1.5H542L558.5 18V62L542 78.5H1.5Z" fill="url(#${ribbonId})" stroke="#e8c67f" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
        <path class="solo-ribbon-inset" d="M22 4H540L555 18V62L540 76H6" fill="none" stroke="#f5dfa5" stroke-opacity=".26" stroke-width=".7" vector-effect="non-scaling-stroke"/>
      </svg>
      <img class="solo-logo" src="/assets/mark-emblem.png" alt="" width="238" height="254">
      <div class="solo-roster"></div>
    </div>`,
  });
  const plate = layer.body.querySelector('.solo-name');
  const roster = plate.querySelector('.solo-roster');
  const ribbon = plate.querySelector('.solo-ribbon');
  const ribbonFill = plate.querySelector('.solo-ribbon-fill');
  const ribbonInset = plate.querySelector('.solo-ribbon-inset');
  let lastRibbonWidth = 0;
  let lastRibbonKey = '';
  let module;
  let lastSignature = '';
  let lastVisible = false;
  let effect;
  let nameAnimation;
  const stage = layer.element.parentElement;

  function limits() {
    return { minX: 48, maxX: 780, minY: 54, maxY: Math.max(54, Math.floor(1026 - 100 * (module?.scale ?? 1))) };
  }

  function clearEffect() {
    if (!effect) return;
    for (const animation of effect.getAnimations({ subtree: true })) animation.cancel();
    effect.remove();
    effect = null;
  }

  function dissolve(copyPlate) {
    clearEffect();
    if (!stage || !plate.offsetWidth || !plate.offsetHeight) return;
    const rect = plate.getBoundingClientRect();
    const base = stage.getBoundingClientRect();
    if (!base.width || !base.height || !stage.offsetWidth || !stage.offsetHeight) return;
    const zoomX = base.width / stage.offsetWidth;
    const zoomY = base.height / stage.offsetHeight;
    const width = plate.offsetWidth;
    const height = plate.offsetHeight;
    const group = document.createElement('div');
    group.className = 'hosts-solo solo-dissolve';
    group.setAttribute('aria-hidden', 'true');
    group.style.cssText = `left:${(rect.left - base.left) / zoomX}px;top:${(rect.top - base.top) / zoomY}px;width:${width}px;height:${height}px;transform:scale(${rect.width / zoomX / width},${rect.height / zoomY / height});opacity:${module.opacity / 100}`;
    stage.append(group);
    effect = group;
    const sweep = Math.min(620, Math.max(300, module.animation?.duration ?? 600));
    if (copyPlate) {
      const copy = plate.cloneNode(true);
      copy.style.visibility = '';
      const gradient = copy.querySelector('linearGradient');
      gradient.id += '-dissolve';
      copy.querySelector('.solo-ribbon-fill').setAttribute('fill', `url(#${gradient.id})`);
      group.append(copy);
      copy.animate([
        { maskPosition: '100% 0', opacity: 1 },
        { maskPosition: '0% 0', opacity: 0 },
      ], { duration: sweep, easing: 'linear', fill: 'forwards' });
    }

    const total = Math.min(180, Math.max(95, Math.round(width * 0.24)));
    const frag = document.createDocumentFragment();
    const pendingDots = [];
    for (let i = 0; i < total; i += 1) {
      const dot = document.createElement('span');
      dot.className = 'solo-particle';
      const progress = (i + Math.random()) / total;
      const size = 1 + Math.random() * 2.8;
      const cy = Math.random() * height;
      const dx = 32 + Math.random() * 100;
      const dy = -12 - Math.random() * 48;
      const duration = 460 + Math.random() * 300;
      dot.style.cssText = `left:${progress * width}px;top:${cy}px;width:${size}px;height:${size}px;background:${i % 7 === 0 ? '#fbf0d6' : i % 3 === 0 ? '#b88a46' : '#e0b769'};opacity:0`;
      frag.append(dot);
      pendingDots.push({ dot, progress, dx, dy, duration });
    }
    group.append(frag);
    for (const { dot, progress, dx, dy, duration } of pendingDots) {
      dot.animate([
        { transform: 'translate(0, 0) scale(.5)', opacity: 0 },
        { transform: `translate(${dx * .12}px, ${dy * .1}px) scale(1)`, opacity: .85, offset: .16 },
        { transform: `translate(${dx * .62}px, ${dy * .55}px) scale(.7)`, opacity: .45, offset: .65 },
        { transform: `translate(${dx}px, ${dy}px) scale(.15)`, opacity: 0 },
      ], { duration, delay: progress * sweep * .85, easing: 'cubic-bezier(.2,.65,.35,1)', fill: 'both' });
    }
    group.animate([{ opacity: module.opacity / 100 }, { opacity: 0 }], {
      duration: sweep + 760, easing: 'cubic-bezier(.7,0,1,1)',
    }).onfinish = () => { if (effect === group) clearEffect(); };
  }

  function renderRosterDom(entries, spotlightSlotIndex) {
    const frag = document.createDocumentFragment();
    entries.forEach(({ slotIndex, person }, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.className = 'solo-sep';
        sep.setAttribute('aria-hidden', 'true');
        const gem = document.createElement('i');
        gem.className = 'solo-sep-gem';
        sep.append(gem);
        frag.append(sep);
      }
      const member = document.createElement('span');
      member.className = 'solo-member';
      member.dataset.hostSlot = String(slotIndex);
      if (spotlightSlotIndex !== null) {
        member.classList.add(slotIndex === spotlightSlotIndex ? 'is-focused' : 'is-dimmed');
      }
      const copy = document.createElement('span');
      copy.className = 'solo-copy';
      const meta = document.createElement('span');
      meta.className = 'solo-meta';
      const cls = document.createElement('small');
      cls.className = 'solo-class';
      cls.textContent = formatHostTitle(person.title);
      meta.append(cls);
      const nameEl = document.createElement('strong');
      nameEl.className = 'solo-name-text';
      nameEl.textContent = person.name;
      copy.append(meta, nameEl);
      member.append(copy);
      frag.append(member);
    });
    roster.replaceChildren(frag);
  }

  return {
    element: layer.element,
    body: layer.body,
    getBounds: () => layer.getBounds(),
    getPositionLimits: limits,
    dispose() {
      clearEffect();
      nameAnimation?.cancel();
    },
    update(hosts, { constrain = true } = {}) {
      module = hosts;
      const bounds = limits();
      const x = constrain ? Math.min(bounds.maxX, Math.max(bounds.minX, hosts.x)) : hosts.x;
      const y = constrain ? Math.min(bounds.maxY, Math.max(bounds.minY, hosts.y)) : hosts.y;
      const visibleEntries = resolveVisibleHostSlots(hosts);
      const shown = visibleEntries.length > 0;
      const visibleNow = Boolean(hosts.visible) && shown;

      const isMulti = visibleEntries.length > 1;
      const activeIdx = Math.min(3, Math.max(0, Math.trunc(Number(hosts.activeSlot) || 0)));
      const useSpotlight = isMulti && hosts.focusMode === 'spotlight';
      const spotlightSlotIndex = useSpotlight
        ? (visibleEntries.some((e) => e.slotIndex === activeIdx) ? activeIdx : visibleEntries[0].slotIndex)
        : null;

      // 名单变化触发金粉微粒过渡；仅在多人主讲聚焦切换焦点时走丝滑微光过渡（不整体消散重绘）
      const rosterKey = visibleEntries.map((e) => `${e.slotIndex}:${e.person.id}:${e.person.name}:${e.person.title}`).join('|');
      const rosterChanged = Boolean(lastVisible && visibleNow && lastSignature && rosterKey !== lastSignature && !hosts.immediate);
      const leaving = lastVisible && !visibleNow && !hosts.immediate;
      const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (hosts.immediate || reducedMotion || (!lastVisible && visibleNow)) clearEffect();
      if ((rosterChanged || leaving) && !reducedMotion) dissolve(leaving);
      if (hosts.immediate || leaving || rosterChanged) nameAnimation?.cancel();

      plate.hidden = !shown;
      plate.style.visibility = visibleNow ? '' : 'hidden';
      plate.classList.toggle('is-multi', isMulti);
      plate.classList.toggle('is-spotlight', useSpotlight);
      for (const n of [2, 3, 4]) plate.classList.toggle(`is-count-${n}`, visibleEntries.length === n);

      if (shown) {
        if (rosterKey !== lastSignature || !roster.children.length) {
          renderRosterDom(visibleEntries, spotlightSlotIndex);
          if (rosterChanged && !reducedMotion) {
            nameAnimation?.cancel();
            nameAnimation = plate.animate(
              [{ opacity: 0.25, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
              { duration: 260, easing: 'ease-out' },
            );
          }
        } else {
          // 仅主讲聚焦变更时，原地平滑切换 .is-focused / .is-dimmed，保留 CSS 过渡
          for (const el of roster.querySelectorAll('.solo-member')) {
            const idx = Number(el.dataset.hostSlot);
            el.classList.toggle('is-focused', spotlightSlotIndex !== null && idx === spotlightSlotIndex);
            el.classList.toggle('is-dimmed', spotlightSlotIndex !== null && idx !== spotlightSlotIndex);
          }
        }
      } else {
        roster.replaceChildren();
      }

      lastSignature = rosterKey;
      lastVisible = visibleNow;

      layer.update({ ...hosts, visible: visibleNow, x, y });
      const scale = hosts.scale || 1;
      const symmetricWidth = Math.max(360, 1920 - 2 * x) / scale;
      layer.body.style.width = `${symmetricWidth}px`;
      const ribbonKey = `${rosterKey}|${useSpotlight}`;
      if (shown && (ribbonKey !== lastRibbonKey || lastRibbonWidth === 0)) {
        const ribbonWidth = plate.offsetWidth - 8;
        if (ribbonWidth > 0) {
          if (ribbonWidth !== lastRibbonWidth) {
            ribbon.setAttribute('viewBox', `0 0 ${ribbonWidth} 80`);
            ribbonFill.setAttribute('d', `M18 1.5H${ribbonWidth - 18}L${ribbonWidth - 1.5} 18V62L${ribbonWidth - 18} 78.5H1.5Z`);
            ribbonInset.setAttribute('d', `M22 4H${ribbonWidth - 20}L${ribbonWidth - 5} 18V62L${ribbonWidth - 20} 76H6`);
            lastRibbonWidth = ribbonWidth;
          }
          lastRibbonKey = ribbonKey;
        }
      }
      layer.element.setAttribute(
        'aria-label',
        shown
          ? visibleEntries.map(({ person }) => [person.name, person.title].filter(Boolean).join(' · ')).join(' / ')
          : '人物信息条',
      );
    },
  };
}
