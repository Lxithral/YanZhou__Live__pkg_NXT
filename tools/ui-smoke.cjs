const assert = require('node:assert/strict');
const path = require('node:path');
const { runBrowserTask, waitFor } = require('./browser-fixture.cjs');

runBrowserTask('ui-smoke', async ({ base, page, state, patch, command, modules, output }) => {
  let checks = 0;
  const check = (name, value) => { assert.ok(value, name); checks += 1; console.log(`PASS ${name}`); };
  const saved = (predicate, label) => waitFor(async () => { const current = await state(); return predicate(current) && current; }, label);
  const control = await page('control.html');
  const overlay = await page('overlay.html', { transparent: true });
  // 直接打开/刷新不做进场等待：首次打开本来就从空白开始，内容随加载出现即可。
  // 只有从另一个页面切过来（带 sessionStorage 里的方向）才隐藏内容等首帧数据。
  check('first load shows content immediately without the arrival hold', await control.evaluate(`!document.documentElement.dataset.pageEnter && !document.documentElement.dataset.pageEnterActive && getComputedStyle(document.querySelector('.app-shell')).opacity === '1'`));
  check('header restores left-aligned emblem + page-nav pill layout without command trigger', await control.evaluate(`(() => {
    const brand = document.querySelector('.brand-mark')?.getBoundingClientRect();
    const nav = document.querySelector('.app-header .page-nav')?.getBoundingClientRect();
    return !document.querySelector('.brand-name') && !document.getElementById('cmdTrigger') && Boolean(brand && nav) && nav.left > brand.right && nav.left < 160;
  })()`));
  check('nine module tabs', await control.evaluate(`document.querySelectorAll('[data-module-button]').length === 9`));
  for (const id of modules) {
    await control.click(`[data-module-button="${id}"]`);
    check(`${id} tab opens its settings`, await control.evaluate(`[...document.querySelectorAll('[data-module-panel]')].filter(p => !p.hidden).map(p => p.dataset.modulePanel).join(',') === ${JSON.stringify(id)}`));
  }

  await control.click('[data-module-button="logo"]');
  await control.fill('#logoTitle', '烟洲校园艺术节');
  await saved((value) => value.settings.modules.logo.title === '烟洲校园艺术节' && value.savedRevision === value.revision, 'logo title saved');
  await overlay.wait(`document.getElementById('overlay-canvas').textContent.includes('烟洲校园艺术节')`, 'logo reaches output');
  check('logo edit reaches disk and output', true);
  await control.fill('#logoVariant', 'rhythm', 'change');
  await saved((value) => value.settings.modules.logo.variant === 'rhythm', 'rhythm logo');
  await control.fill('#logoVariant', 'school', 'change');
  await saved((value) => value.settings.modules.logo.variant === 'school', 'school logo');
  check('both logo variants can be selected', true);

  await control.click('[data-module-button="hosts"]');
  await control.fill('#hostsEnter', 'slide-right', 'change');
  await saved((value) => value.settings.modules.hosts.animation.enter === 'slide-right', 'hosts animation');
  check('current animation controls save', true);
  await patch('hosts', { slotCount: 2, activeSlot: 0 });
  await command('hosts:manage', { action: 'slot', index: 3, patch: { hidden: true } });
  await control.wait(`document.querySelector('.stage-slot[data-slot="0"]')?.dataset.state === 'live'`, 'initial host slot');
  await control.click('.stage-slot[data-slot="3"]');
  await saved((value) => {
    const hosts = value.settings.modules.hosts;
    return hosts.activeSlot === 3 && hosts.slotCount === 4 && !hosts.slots[3].hidden;
  }, 'fourth host enabled and selected');
  await overlay.wait(`document.querySelector('.solo-name-text')?.textContent === '许清和'`, 'selected host output');
  check('selecting a previously disabled host slot produces output', true);
  await control.click('.stage-slot[data-slot="1"]');
  await overlay.wait(`document.querySelector('.solo-name-text')?.textContent === '陈星河'`, 'second host output');
  check('host switch reaches output', true);

  await control.click('[data-module-button="program"]');
  await control.click('.stage-quick-cell[data-record-id="demo-program-3"]');
  await saved((value) => value.settings.modules.program.selectedId === 'demo-program-3', 'program switch');
  check('program quick switch saves the selected record', true);
  await control.click('#programAutoHideAfterTear');
  await saved((value) => value.settings.modules.program.autoHideAfterTear, 'ticket auto hide');
  await control.click('#programTear');
  await saved((value) => value.stage.ticket.tornAt !== null, 'ticket torn');
  await saved((value) => !value.settings.modules.program.visible, 'ticket automatically hides');
  check('tearing the ticket automatically hides the program', true);
  await control.click('#moduleVisible');
  await saved((value) => value.settings.modules.program.visible, 'program restored');

  await control.click('[data-module-button="countdown"]');
  await control.fill('#countdownLabel', '距离演出');
  await saved((value) => value.settings.modules.countdown.label === '距离演出', 'countdown label');
  await overlay.wait(`document.querySelector('.countdown-label')?.textContent === '距离演出' && document.querySelector('[data-part="seconds"]')?.textContent !== '--'`, 'countdown output');
  check('countdown label and timer render', true);

  await control.click('[data-module-button="eventMark"]');
  check('activity mark has editable label and title', await control.evaluate(`['eventMarkLabel', 'eventMarkTitle'].every((id) => document.getElementById(id) instanceof HTMLInputElement)`));
  await control.fill('#eventMarkLabel', '烟洲中学·艺术节');
  await control.fill('#eventMarkTitle', '第十届校园歌手大赛');
  await saved((value) => value.settings.modules.eventMark.label === '烟洲中学·艺术节'
    && value.settings.modules.eventMark.title === '第十届校园歌手大赛'
    && value.savedRevision === value.revision, 'activity mark text saved');
  await overlay.wait(`document.querySelector('.event-mark-label')?.textContent === '烟洲中学·艺术节' && document.querySelector('.event-mark-title')?.textContent === '第十届校园歌手大赛'`, 'activity mark text output');
  check('activity mark text edits reach disk and output', true);
  check('activity mark keeps the original emblem artwork', await overlay.evaluate(`(() => { const image = document.querySelector('.event-mark-emblem'); return image instanceof HTMLImageElement && image.complete && image.naturalWidth === 238 && image.naturalHeight === 254; })()`));
  check('module cards no longer show position, size or animation details', await control.evaluate(`document.querySelectorAll('[data-module-summary], [data-module-detail], [data-module-map], .module-map, .module-foot').length === 0`));
  const fittedTitle = await overlay.evaluate(`(() => { const title = document.querySelector('.event-mark-title'); return title ? parseFloat(getComputedStyle(title).fontSize) : 0; })()`);
  check('activity mark title never exceeds the base size', fittedTitle > 0 && fittedTitle <= 46);

  const lyrics = await page('lyrics.html');
  check('lyrics desk loads three-column workspace with timeline, manual list, and queue', await lyrics.evaluate(`document.getElementById('current-song').textContent === '青春的回响' && document.querySelectorAll('#timeline-list > li').length === 8 && document.querySelectorAll('#manual-list > li').length === 8 && document.querySelectorAll('#queue-list > li').length > 0`));
  // B 列手动切句按钮 + 底部导播条切句双链路校验
  const before = (await state()).settings.modules.lyrics.manual.current;
  await lyrics.fill('#output-source', 'manual', 'change');
  await lyrics.wait(`document.querySelector('#live-deck .deck-btn.is-primary')?.textContent.includes('下一句')`, 'deck switches to manual stepping');
  await lyrics.click('#next');
  await saved((value) => value.settings.modules.lyrics.manual.current !== before, 'manual column next button');
  await overlay.wait(`document.querySelector('.lyrics-main')?.textContent.includes('在烟洲遇见每一束光')`, 'manual lyric output');
  check('restored manual cueing column steps lyrics and reaches output', true);
  // A 列节拍救场速率胶囊与 C 列全部曲库切换校验
  await lyrics.click('[data-quick-rate="1.04"]');
  await saved((value) => Math.abs(value.settings.modules.lyrics.transport.rate - 1.04) < 0.005, 'quick rate 1.04x saved');
  await lyrics.click('[data-quick-rate="1"]');
  await saved((value) => Math.abs(value.settings.modules.lyrics.transport.rate - 1) < 0.005, 'quick rate restored to 1.00x');
  await lyrics.click('#queue-tab-songs');
  check('tempo rescue rate pills and song catalog queue tab work', await lyrics.evaluate(`document.querySelector('#queue-tab-songs').classList.contains('active') && document.querySelectorAll('#queue-list .queue-item').length >= 1`));
  await lyrics.click('#queue-tab-program');

  await lyrics.click('#open-import');
  await lyrics.fill('#lrc-input', '[00:00.00]新的舞台\n[00:06.00]新的回响');
  await lyrics.click('#parse');
  await lyrics.fill('#song-title', '界面检查导入曲');
  await lyrics.wait(`!document.getElementById('load').disabled`, 'parsed import ready');
  await lyrics.click('#load');
  await lyrics.wait(`!document.getElementById('import-dialog').open && document.getElementById('current-song').textContent === '界面检查导入曲'`, 'import saved and loaded');
  check('LRC import saves to the temporary library and loads', true);
  await lyrics.click('[data-push="timeline"]');
  await overlay.wait(`document.querySelector('.lyrics-main')?.textContent.includes('新的舞台')`, 'imported lyric output');
  check('imported lyrics can be pushed', true);
  // DawnUI 黑曜石 Hero 提词舞台检查（且已移除快捷指令按钮）
  await lyrics.wait(`document.getElementById('hero-live-line')?.textContent?.includes('新的舞台')`, 'lyric hero live line synced');
  check('lyrics obsidian stage hero syncs live line and removes command trigger', await lyrics.evaluate(`!document.getElementById('cmdTrigger') && Boolean(document.querySelector('.queue-tabs.dawn-seg-ready .dawn-seg-pill'))`));

  await control.click('[data-module-button="logo"]');
  const position = (await state()).settings.modules.logo;
  await control.evaluate(`document.getElementById('previewStage').focus()`);
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await saved((value) => value.settings.modules.logo.x === position.x + 1, 'preview keyboard nudge');
  check('preview arrow key moves the selected module by one pixel', true);
  // DawnUI Reset Dot：位置偏离默认值时自动显现，点击后平滑回弹回默认 X (112)
  await control.wait(`(() => { const dot = document.getElementById('logoX')?.closest('.field')?.querySelector('.dawn-reset-dot'); return dot && !dot.hidden; })()`, 'reset dot appears on modified logo X');
  await control.click(`[data-module-panel="logo"] .field:has(#logoX) .dawn-reset-dot`);
  await saved((value) => value.settings.modules.logo.x === 112, 'reset dot rewinds logo X to default');
  check('DawnUI reset dot rewinds modified field back to default', true);
  // DawnUI 日夜变形开关与滚轮数字检查
  await control.theme('light');
  check('DawnUI day/night switch reflects light mode and liveCount uses rolling digits', await control.evaluate(`!document.querySelector('.dawn-theme-ctl .dn')?.classList.contains('night') && document.getElementById('liveCount')?.classList.contains('d9-roll')`));
  await control.theme('dark');
  check('DawnUI day/night switch transitions cleanly into night mode', await control.evaluate(`document.querySelector('.dawn-theme-ctl .dn')?.classList.contains('night')`));
  // DawnUI 9 段通道计量条与浮层提示条位置（位于导播条上方不遮挡按钮）检查
  check('control sidebar renders 9-segment live channel meter and toast clears live deck', await control.evaluate(`(() => {
    const segs = document.querySelectorAll('#sidebarSegMeter > i').length === 9 && document.querySelectorAll('#sidebarSegMeter > i.is-selected').length === 1;
    const toastBottom = parseFloat(getComputedStyle(document.getElementById('toast')).bottom);
    const deckHeight = document.getElementById('liveDeck').getBoundingClientRect().height;
    return segs && toastBottom > deckHeight;
  })()`));
  const visible = (await state()).settings.modules.logo.visible;
  await control.click('#moduleVisible');
  await saved((value) => value.settings.modules.logo.visible !== visible, 'module hidden');
  await control.click('#moduleVisible');
  await saved((value) => value.settings.modules.logo.visible === visible, 'module shown');
  check('visibility toggle saves both states', true);
  await control.screenshot(path.join(output, 'ui-final.png'));

  // 公告条单行右进左出滚动检查 & 评分卡一二三等奖展示模式检查
  await patch('ticker', { visible: true, scrollMode: 'scroll', label: '现场通知', text: '欢迎收看烟洲中学第四届歌手大赛直播' });
  await overlay.wait(`document.querySelectorAll('.ticker-board .ticker-copy').length === 1 && document.querySelector('.ticker-board .ticker-viewport')?.classList.contains('is-scrolling')`, 'ticker single-copy scroll');
  check('ticker renders single copy right-to-left scroll', true);

  await command('scoreboard:manage', {
    action: 'awards-add-items',
    items: [{ name: '高二（1）班', meta: '' }, { name: '高二（16）班', meta: '' }],
    tierId: 'tier-first',
  });
  await command('scoreboard:manage', {
    action: 'awards-add-items',
    items: [{ name: '高一（8）班', meta: '《大眠》' }],
    tierId: 'tier-second',
  });
  await command('scoreboard:manage', { action: 'awards-set-meta', activeTierId: '', viewMode: 'awards', visible: true });
  await overlay.wait(`!document.querySelector('.scoreboard-board .sb-awards').hidden && document.querySelector('.scoreboard-board .sb-awards').textContent.includes('高二（1）班') && document.querySelector('.scoreboard-board .sb-awards').textContent.includes('高一（8）班') && !document.querySelector('.scoreboard-board .sb-awards').textContent.includes('三等奖')`, 'awards overview rendered without empty tiers');
  await command('scoreboard:manage', { action: 'awards-set-meta', activeTierId: 'tier-first', viewMode: 'awards', visible: true });
  await overlay.wait(`document.querySelector('.scoreboard-board .sb-awards').classList.contains('is-spotlight') && document.querySelector('.scoreboard-board .sb-spotlight-title')?.textContent === '一等奖'`, 'awards spotlight rendered');
  check('scoreboard independent awards mode hides empty tiers and renders spotlight', true);

  // 评分卡宽屏双栏大看板 + 点击卡片一键快选归类检查
  await control.click('[data-module-button="scoreboard"]');
  await control.click('#scoreboardTabs [data-sb-tab="awards"]');
  await command('scoreboard:manage', { action: 'awards-add-items', items: [{ name: '高一（3）班', meta: '' }], tierId: null });
  await control.wait(`document.querySelectorAll('.aw-pool-zone .aw-chip').length > 0`, 'pool chip visible');
  await control.click('#awardsExpandBtn');
  await control.wait(`document.getElementById('awardsWorkbench')?.open && document.querySelectorAll('#awardsWorkbench .aw-tier-box').length >= 3`, 'awards workbench opened');
  await control.screenshot(path.join(output, 'awards-workbench.png'));
  await control.click('#awardsWorkbench .aw-pool-zone .aw-chip');
  await control.wait(`!document.getElementById('awardsQuickMenu').hidden && document.querySelectorAll('#awardsQuickMenu .aw-qm-item').length >= 3`, 'awards quick menu opened');
  await control.click('#awardsQuickMenu .aw-qm-item:nth-child(3)');
  await saved((value) => value.settings.modules.scoreboard.awards.tiers[2].items.some((i) => i.name === '高一（3）班'), 'quick menu assigned class to third tier');
  await control.click('#awardsWorkbenchClose');
  await control.wait(`!document.getElementById('awardsWorkbench')?.open`, 'awards workbench closed');
  check('awards widescreen workbench and click-to-assign quick menu work', true);

  // 倒计时 PGM 与 OBS 输出端同步校验
  const futureDate = new Date(Date.now() + 90_000);
  const pad2 = (n) => String(n).padStart(2, '0');
  const futureStr = `${futureDate.getFullYear()}-${pad2(futureDate.getMonth() + 1)}-${pad2(futureDate.getDate())}T${pad2(futureDate.getHours())}:${pad2(futureDate.getMinutes())}:${pad2(futureDate.getSeconds())}`;
  await patch('countdown', { visible: true, target: futureStr });
  await overlay.wait(`document.querySelector('.countdown-board [data-part="minutes"]')?.textContent === '01'`, 'overlay countdown updated to 01:xx');
  await control.wait(`document.querySelector('#previewCanvas .countdown-board [data-part="minutes"]')?.textContent === '01'`, 'PGM countdown updated to 01:xx');
  const [pgmCd, obsCd] = await Promise.all([
    control.evaluate(`document.querySelector('#previewCanvas .countdown-board [data-part="minutes"]')?.textContent + ':' + document.querySelector('#previewCanvas .countdown-board [data-part="seconds"]')?.textContent`),
    overlay.evaluate(`document.querySelector('.countdown-board [data-part="minutes"]')?.textContent + ':' + document.querySelector('.countdown-board [data-part="seconds"]')?.textContent`),
  ]);
  const toSec = (t) => { const [m, s] = t.split(':').map(Number); return m * 60 + s; };
  check(`countdown stays synchronized between PGM (${pgmCd}) and OBS (${obsCd})`, Math.abs(toSec(pgmCd) - toSec(obsCd)) <= 1);

  // 左栏 2 自定义场景空位与三合一切换面板（节目流 / 状态 / 便签）检查
  check('sidebar rack renders two custom empty scene slots', await control.evaluate(`document.querySelectorAll('#sceneGrid .scene-btn').length === 2 && document.querySelectorAll('#sceneGrid .scene-btn.is-empty').length === 2`));
  await patch('program', { visible: true });
  await patch('hosts', { visible: false });
  await control.wait(`document.querySelector('[data-module-visibility="program"]')?.getAttribute('aria-pressed') === 'true' && document.querySelector('[data-module-visibility="hosts"]')?.getAttribute('aria-pressed') === 'false'`, 'control synced before slot save');
  await control.click('#sceneGrid [data-scene-slot="slot-1"]');
  await control.wait(`!document.querySelector('#sceneGrid [data-scene-slot="slot-1"]').classList.contains('is-empty')`, 'slot 1 saved current scene');
  await patch('program', { visible: false });
  await patch('hosts', { visible: true });
  await control.wait(`document.querySelector('[data-module-visibility="program"]')?.getAttribute('aria-pressed') === 'false' && document.querySelector('[data-module-visibility="hosts"]')?.getAttribute('aria-pressed') === 'true'`, 'control synced before slot recall');
  await control.click('#sceneGrid [data-scene-slot="slot-1"]');
  await saved((value) => value.settings.modules.program.visible === true && value.settings.modules.hosts.visible === false, 'slot 1 recalled saved scene');
  await control.click('#sceneManageToggle');
  await control.wait(`!document.getElementById('sceneManagePanel').hidden`, 'scene manage panel opened');
  await control.click('#sceneManagePanel .scene-clear-btn');
  await control.wait(`document.querySelector('#sceneGrid [data-scene-slot="slot-1"]').classList.contains('is-empty')`, 'slot 1 cleared back to empty');
  check('custom scene slots save, recall, and clear cleanly', true);

  await control.click('#rackTabStatus');
  await control.wait(`!document.getElementById('rackPaneStatus').hidden && document.getElementById('rackPaneRundown').hidden && Boolean(document.getElementById('telCountdown')?.textContent.trim())`, 'rack status tab active');
  await control.click('#rackTabNotes');
  await control.evaluate(`(() => { const el = document.getElementById('rackNotesInput'); el.value = '第3个节目后校领导致辞'; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  check('sidebar rack tabs and director notes persist', await control.evaluate(`!document.getElementById('rackPaneNotes').hidden && localStorage.getItem('yanzhou:director-notes-v1') === '第3个节目后校领导致辞'`));
  await control.click('#rackNotesClear');
  await control.click('#rackTabRundown');
  check('sidebar rack rundown lists programs', await control.evaluate(`!document.getElementById('rackPaneRundown').hidden && document.querySelectorAll('#rackRundownList .rundown-item').length > 0`));

  // 底部导播条显隐热键开关（无倒计时、仅控制 1–9 显隐、点击激活/再点或 Esc 退出）与全站 01–09 顺序校验
  const expectedOrder = 'logo,eventMark,hosts,program,lyrics,speech,countdown,ticker,scoreboard';
  check('sidebar and live deck share sequential 01–09 layer order', await control.evaluate(`(() => {
    const sideIds = [...document.querySelectorAll('[data-module-button]')].map(b => b.dataset.moduleButton).join(',');
    const sideCh = [...document.querySelectorAll('.module-ch')].map(el => el.textContent.trim()).join(',');
    const deckIds = [...document.querySelectorAll('#liveDeck .deck-tally')].map(b => b.dataset.deckModule).join(',');
    const deckKeys = [...document.querySelectorAll('#liveDeck .deck-tally .deck-key')].map(k => k.textContent.trim()).join(',');
    return sideIds === ${JSON.stringify(expectedOrder)} && sideCh === '01,02,03,04,05,06,07,08,09' && deckIds === ${JSON.stringify(expectedOrder)} && deckKeys === '1,2,3,4,5,6,7,8,9';
  })()`));
  check('live deck has nine tally buttons', await control.evaluate(`document.querySelectorAll('#liveDeck .deck-tally').length === 9`));
  // 底部导播条「关 | 歌词 | 主持」三态互斥字幕胶囊校验（确保歌词与主持语音字幕不同时出现）
  await control.click('#liveDeck [data-cap-mode="lyrics"]');
  await saved((value) => value.settings.modules.lyrics.visible === true && value.settings.modules.speech.visible === false, 'deck exclusive caption -> lyrics only');
  await control.click('#liveDeck [data-cap-mode="speech"]');
  await saved((value) => value.settings.modules.lyrics.visible === false && value.settings.modules.speech.visible === true, 'deck exclusive caption -> speech only');
  await control.click('#liveDeck [data-cap-mode="off"]');
  await saved((value) => value.settings.modules.lyrics.visible === false && value.settings.modules.speech.visible === false, 'deck exclusive caption -> both off');
  await control.click('#liveDeck [data-cap-mode="lyrics"]');
  await saved((value) => value.settings.modules.lyrics.visible === true && value.settings.modules.speech.visible === false, 'deck exclusive caption restored to lyrics');
  check('live deck exclusive caption switch toggles lyrics/speech/off without overlap', await control.evaluate(`document.querySelector('#liveDeck .deck-caption-switch')?.dataset.capState === 'lyrics' && Boolean(document.querySelector('.background-switch.dawn-seg-ready .dawn-seg-pill'))`));
  check('live deck hotkey pad has no timer or non-visibility keycaps', await control.evaluate(`!document.querySelector('#liveDeck .deck-hotkey-bar, #liveDeck .deck-hotkey-badge, #liveDeck .deck-hotkey-charge') && document.querySelectorAll('#liveDeck .deck-key').length === 9`));
  const cdBefore = (await state()).settings.modules.countdown.visible;
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '7', code: 'Digit7', text: '7' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '7', code: 'Digit7' });
  await new Promise((r) => setTimeout(r, 200));
  check('unarmed deck hotkey 7 is ignored', (await state()).settings.modules.countdown.visible === cdBefore);
  await control.send('Page.bringToFront');
  await control.click('.deck-hotkey-pad');
  await control.wait(`document.querySelector('.live-deck').classList.contains('is-hotkeys-active')`, 'deck hotkeys armed');
  const emBefore = (await state()).settings.modules.eventMark.visible;
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '2', code: 'Digit2', text: '2' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '2', code: 'Digit2' });
  await saved((value) => value.settings.modules.eventMark.visible === !emBefore, 'armed deck hotkey 2 toggles eventMark');
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '2', code: 'Digit2', text: '2' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '2', code: 'Digit2' });
  await saved((value) => value.settings.modules.eventMark.visible === emBefore, 'eventMark restored via hotkey 2');
  check('renumbered hotkey 2 controls 02 eventMark cleanly', true);
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '7', code: 'Digit7', text: '7' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '7', code: 'Digit7' });
  await saved((value) => value.settings.modules.countdown.visible === !cdBefore, 'armed deck hotkey toggles countdown');
  const hostBefore = (await state()).settings.modules.hosts.activeSlot;
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'h', code: 'KeyH', text: 'h' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'h', code: 'KeyH' });
  await new Promise((r) => setTimeout(r, 150));
  check('non-visibility key H is ignored while deck hotkeys are active', (await state()).settings.modules.hosts.activeSlot === hostBefore);
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '7', code: 'Digit7', text: '7' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '7', code: 'Digit7' });
  await saved((value) => value.settings.modules.countdown.visible === cdBefore, 'countdown restored via hotkey');
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await control.wait(`!document.querySelector('.live-deck').classList.contains('is-hotkeys-active')`, 'escape disarms deck hotkeys');
  check('deck click-to-toggle visibility hotkey lifecycle works', true);

  // 左栏图层卡片「定时上屏」小按钮：仅 7 图层（排除 Logo 与活动角标）、单击默认 10s / 续期、长按向右拖选时长或常驻
  check('sidebar excludes logo & eventMark timers and removes top duration button', await control.evaluate(`!document.getElementById('timedDurationBtn') && !document.querySelector('[data-module-timer="logo"]') && !document.querySelector('[data-module-timer="eventMark"]') && document.querySelectorAll('.module-timer').length === 7`));
  await patch('ticker', { visible: false });
  await control.wait(`!document.querySelector('[data-module-visibility="ticker"]').closest('.module-card').classList.contains('is-live')`, 'ticker initially hidden');
  await control.click('[data-module-timer="ticker"]');
  await saved((value) => value.settings.modules.ticker.visible === true, 'timed button shows ticker');
  await control.wait(`document.querySelector('[data-module-timer="ticker"]').closest('.module-card').classList.contains('is-timed') && /^(9|10)s$/.test(document.querySelector('[data-module-timer="ticker"] .module-timer-label').textContent)`, 'ticker defaults to 10s');
  // 长按并向右拖动至 30s 档位松手
  await control.evaluate(`(() => {
    const btn = document.querySelector('[data-module-timer="ticker"]');
    const rect = btn.getBoundingClientRect();
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 91, pointerType: 'mouse', button: 0, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
  })()`);
  await control.wait(`!document.querySelector('.timer-scrub-rail').hidden`, 'scrub rail opens on hold');
  await control.evaluate(`(() => {
    const stop = document.querySelector('[data-scrub-stop="30"]');
    const r = stop.getBoundingClientRect();
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 91, pointerType: 'mouse', clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 91, pointerType: 'mouse', clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  })()`);
  await control.wait(`document.querySelector('[data-module-timer="ticker"]').closest('.module-card').classList.contains('is-timed') && /^(29|30)s$/.test(document.querySelector('[data-module-timer="ticker"] .module-timer-label').textContent)`, 'drag scrub selects 30s');
  check('press-and-drag magnetic scrub rail selects 30s duration', true);
  // 定时中单击续期（保持 30s）
  await control.click('[data-module-timer="ticker"]');
  check('clicking timed button renews active 30s duration', await control.evaluate(`/^(29|30)s$/.test(document.querySelector('[data-module-timer="ticker"] .module-timer-label').textContent)`));
  // 长按拖动到「常驻」松手
  await control.evaluate(`(() => {
    const btn = document.querySelector('[data-module-timer="ticker"]');
    const rect = btn.getBoundingClientRect();
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 92, pointerType: 'mouse', button: 0, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
  })()`);
  await control.wait(`!document.querySelector('.timer-scrub-rail').hidden`, 'scrub rail reopens for pin');
  await control.evaluate(`(() => {
    const stop = document.querySelector('[data-scrub-stop="pin"]');
    const r = stop.getBoundingClientRect();
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 92, pointerType: 'mouse', clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 92, pointerType: 'mouse', clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  })()`);
  await control.wait(`!document.querySelector('[data-module-timer="ticker"]').closest('.module-card').classList.contains('is-timed')`, 'drag to pin clears countdown');
  check('dragging scrub rail to pin keeps layer on-air without countdown', (await state()).settings.modules.ticker.visible === true);
  await control.click('[data-module-visibility="ticker"]');
  await saved((value) => value.settings.modules.ticker.visible === false, 'ticker hidden after pinned test');

  // 右上角开关收起 / 展开底部导播条
  await control.click('#deckToggle');
  await control.wait(`document.getElementById('liveDeck').hidden && document.getElementById('deckToggle').getAttribute('aria-pressed') === 'false'`, 'deck hidden');
  check('header switch hides the live deck', await control.evaluate(`document.getElementById('liveDeck').getBoundingClientRect().height === 0`));
  await control.click('#deckToggle');
  await control.wait(`!document.getElementById('liveDeck').hidden && document.getElementById('deckToggle').getAttribute('aria-pressed') === 'true'`, 'deck shown');
  check('the same switch brings the live deck back', true);

  // 顶部导航切换过渡（主控台 ↔ 歌词台）
  const leave = await control.evaluate(`(() => {
    const toMs = (value) => value.split(',').map((part) => {
      const text = part.trim();
      return text.endsWith('ms') ? parseFloat(text) : parseFloat(text) * 1000;
    });
    const nav = document.querySelector('.page-nav');
    const link = [...nav.querySelectorAll('a')].find((a) => new URL(a.href).pathname === '/lyrics.html');
    link.click();
    const shellStyle = getComputedStyle(document.querySelector('.app-shell'));
    return {
      stayed: location.pathname === '/control.html',
      dir: document.documentElement.dataset.pageLeave || '',
      animation: shellStyle.animationName,
      shellMs: toMs(shellStyle.animationDuration)[0],
      pillMs: toMs(getComputedStyle(nav.querySelector('.page-nav-pill')).transitionDuration)[0],
      variableMs: toMs(getComputedStyle(document.documentElement).getPropertyValue('--page-leave').trim())[0],
    };
  })()`);
  check('page switch plays a directional leave animation before navigating', leave.stayed && leave.dir === 'forward' && leave.animation === 'page-slide-out-left');
  check('page switch drives shell and nav pill from one shared timing', leave.shellMs === leave.pillMs && leave.shellMs === leave.variableMs);
  await control.wait(`location.pathname === '/lyrics.html' && !!document.querySelector('.lyric-workspace') && document.querySelectorAll('#live-deck .deck-tally').length === 9`, 'navigated to lyrics');
  // 首帧数据到达前，内容区和导播条都必须不可见：用户只看到顶栏，而不是空骨架。
  check('arriving page hides the shell and deck until its first frame of data lands', await control.evaluate(`(() => {
    const rules = [...document.styleSheets].flatMap((sheet) => {
      try { return [...sheet.cssRules]; } catch { return []; }
    });
    const hides = (fragment) => rules.some((item) => item.selectorText?.includes(fragment) && item.style?.opacity === '0');
    return hides('[data-page-enter] :is(') && hides('[data-page-enter] .live-deck');
  })()`));
  // 进场动画结束（animationend 或超时兜底）后必须把状态清干净，页面回到常态。
  await control.wait(`!document.documentElement.dataset.pageEnter && !document.documentElement.dataset.pageEnterActive && !document.documentElement.dataset.pageLeave`, 'enter state cleared');
  check('arriving page is not left in a stale transition state', await control.evaluate(`getComputedStyle(document.querySelector('.lyric-workspace')).opacity === '1'`));
  await control.click('.page-nav a[href="/control.html"]');
  await control.wait(`location.pathname === '/control.html' && !!document.querySelector('.app-shell') && !document.querySelector('#liveDeck .deck-btn.is-danger')?.disabled && document.querySelectorAll('#liveDeck .deck-tally').length === 9`, 'navigated back to control');
  // 进场动画的结束时机在测试里无法可靠捕捉，这里只验证它一定会被清理干净、页面回到常态。
  await control.wait(`!document.documentElement.dataset.pageLeave && !document.documentElement.dataset.pageEnter && !document.documentElement.dataset.pageEnterActive`, 'transition state cleared');
  check('control and lyrics page transition works cleanly', await control.evaluate(`(() => {
    const style = getComputedStyle(document.querySelector('.app-shell'));
    return style.opacity === '1' && (style.transform === 'none' || style.transform === 'matrix(1, 0, 0, 1, 0, 0)');
  })()`));

  const beforeClear = (await state()).settings.modules;
  check('emergency clear button uses DawnUI guarded switch cover', await control.evaluate(`Boolean(document.querySelector('#liveDeck .deck-btn.is-danger.dawn-guard-btn .dawn-guard-lid'))`));
  await control.click('#liveDeck .deck-btn.is-danger');
  check('emergency clear lifts guard cover first instead of firing on a single click', await control.evaluate(`document.querySelector('#liveDeck .deck-btn.is-danger').classList.contains('is-confirming')`) && (await state()).settings.modules.hosts.visible === beforeClear.hosts.visible);
  await control.click('#liveDeck .deck-btn.is-danger');
  await saved((value) => ['hosts', 'program', 'lyrics', 'speech', 'ticker', 'scoreboard'].every((id) => !value.settings.modules[id].visible), 'emergency clear');
  const cleared = (await state()).settings.modules;
  check('emergency clear removes temporary modules, closes guard, and preserves corner marks', await control.evaluate(`!document.querySelector('#liveDeck .deck-btn.is-danger').classList.contains('is-confirming')`) && ['logo', 'eventMark', 'countdown'].every((id) => cleared[id].visible === beforeClear[id].visible));

  // OBS 停靠面板（/dock.html）双标签、3×3 大键、窄/宽停靠零溢出与截图校验
  check('control header has copy OBS dock URL button', await control.evaluate(`Boolean(document.getElementById('copyDockUrl'))`));
  const dock = await page('dock.html', { width: 340, height: 840 });
  await dock.wait(`document.getElementById('dockConnection')?.classList.contains('connected') && document.querySelectorAll('#dockLayerGrid .dock-layer-key').length === 9`, 'dock connected with nine layer keys');
  check('OBS dock 3x3 layer grid uses sequential 01–09 order, 9-seg meter, and DawnUI guarded clear', await dock.evaluate(`(() => {
    const ids = [...document.querySelectorAll('#dockLayerGrid .dock-layer-key')].map(b => b.dataset.dockLayer).join(',');
    const chs = [...document.querySelectorAll('#dockLayerGrid .dock-key-ch')].map(el => el.textContent.trim()).join(',');
    const segs = document.querySelectorAll('#dockSegMeter > i').length;
    const hasGuard = Boolean(document.querySelector('#dockEmergencyClear.dawn-guard-btn .dawn-guard-lid'));
    return ids === ${JSON.stringify(expectedOrder)} && chs === '01,02,03,04,05,06,07,08,09' && segs === 9 && hasGuard;
  })()`));
  const tickerBeforeDock = (await state()).settings.modules.ticker.visible;
  await dock.click('#dockLayerGrid [data-dock-layer="ticker"]');
  await saved((value) => value.settings.modules.ticker.visible === !tickerBeforeDock, 'dock single-click toggles ticker');
  // OBS 停靠面板「字幕关 | 仅歌词 | 仅主持」三态互斥字幕胶囊校验
  await dock.click('#dockCaptionSwitch [data-dock-cap="speech"]');
  await saved((value) => value.settings.modules.lyrics.visible === false && value.settings.modules.speech.visible === true, 'dock exclusive caption -> speech only');
  await dock.click('#dockCaptionSwitch [data-dock-cap="lyrics"]');
  await saved((value) => value.settings.modules.lyrics.visible === true && value.settings.modules.speech.visible === false, 'dock exclusive caption -> lyrics only');
  await dock.click('#dockCaptionSwitch [data-dock-cap="off"]');
  await saved((value) => value.settings.modules.lyrics.visible === false && value.settings.modules.speech.visible === false, 'dock exclusive caption -> off');
  check('OBS dock exclusive caption switch toggles lyrics/speech/off cleanly', await dock.evaluate(`document.getElementById('dockCaptionSwitch')?.dataset.capState === 'off' && Boolean(document.querySelector('#dockLyricSrc.dawn-seg-ready .dawn-seg-pill'))`));
  await dock.click('#dockSubTabCountdown');
  await dock.wait(`!document.getElementById('dockSubPaneCountdown').hidden`, 'dock countdown subtab active');
  await dock.click('[data-cd-plus="5"]');
  await dock.wait(`document.getElementById('dockCdClock')?.textContent?.startsWith('04:') || document.getElementById('dockCdClock')?.textContent?.startsWith('05:')`, 'dock +5m countdown synced');
  await dock.click('#dockSubTabTicker');
  await dock.evaluate(`(() => { localStorage.setItem('yzb-theme', 'dark'); document.documentElement.dataset.theme = 'dark'; document.documentElement.style.colorScheme = 'dark'; const m = document.querySelector('.dock-main'); if (m) m.scrollTop = 0; const t = document.getElementById('dockToast'); if (t) t.hidden = true; })()`);
  await dock.settle();
  await dock.screenshot(path.join(output, 'dock-dark-340.png'));
  await dock.click('#dockThemeBtn');
  await dock.wait(`document.documentElement.dataset.theme === 'light'`, 'dock theme button switches to light');
  await dock.evaluate(`(() => { const m = document.querySelector('.dock-main'); if (m) m.scrollTop = 0; const t = document.getElementById('dockToast'); if (t) t.hidden = true; })()`);
  await dock.settle();
  await dock.screenshot(path.join(output, 'dock-light-340.png'));
  await dock.evaluate(`(() => { localStorage.setItem('yzb-theme', 'dark'); document.documentElement.dataset.theme = 'dark'; document.documentElement.style.colorScheme = 'dark'; })()`);
  await dock.click('#dockTabTune');
  await dock.wait(`!document.getElementById('dockPaneTune').hidden && document.getElementById('dockPaneLive').hidden`, 'dock tune tab active');
  await dock.settle();
  await dock.screenshot(path.join(output, 'dock-tune-340.png'));
  await dock.click('#dockTabLive');
  await dock.resize(280, 720);
  const narrowOverflow = await dock.evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  await dock.resize(640, 720);
  await dock.settle();
  const wideOverflow = await dock.evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  await dock.screenshot(path.join(output, 'dock-dark-640.png'));
  check(`OBS dock renders cleanly across narrow (${narrowOverflow}px) and wide (${wideOverflow}px) viewports`, narrowOverflow <= 2 && wideOverflow <= 2);

  // 刷新控制页时（Logo 为节拍线样式）不得闪现“中山市烟洲中学”文字台标或“未连接/重连后同步”提示
  await patch('logo', { visible: true, variant: 'rhythm', title: 'YZBTVS', subtitle: '' });
  const staticControlHtml = await (await fetch(`${base}/control.html`)).text();
  check('control.html static markup does not hardcode old school logo title', !staticControlHtml.includes('中山市烟洲中学'));
  const reloadedControl = await page('control.html', {
    initScript: `(() => {
      window.__flashedSchoolLogo = false;
      window.__flashedOffline = false;
      const checkNode = () => {
        const summary = document.getElementById('summaryTitle')?.textContent || '';
        const visibleSchool = [...document.querySelectorAll('.logo-body')].some((el) => !el.hidden && !el.closest('.module-layer')?.hidden);
        if (summary.includes('中山市烟洲中学') || visibleSchool) window.__flashedSchoolLogo = true;
        const offlineBanner = document.getElementById('previewOffline');
        const connText = document.getElementById('connectionText')?.textContent || '';
        const stageOffline = [...document.querySelectorAll('.stage-source')].some((el) => el.classList.contains('is-offline') || el.textContent.includes('断线'));
        if ((offlineBanner && !offlineBanner.hidden) || connText.includes('连接中') || connText.includes('断线') || stageOffline) {
          window.__flashedOffline = true;
        }
      };
      new MutationObserver(checkNode).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
      document.addEventListener('DOMContentLoaded', checkNode);
    })();`,
  });
  await reloadedControl.wait(`document.getElementById('summaryTitle')?.textContent === 'YZBTVS 节拍线' && !document.body.classList.contains('is-hydrating') && !document.body.classList.contains('is-connect-grace')`, 'reloaded control with rhythm logo');
  const flashed = await reloadedControl.evaluate(`Boolean(window.__flashedSchoolLogo)`);
  const flashedOffline = await reloadedControl.evaluate(`Boolean(window.__flashedOffline)`);
  check('reloading control.html with rhythm logo never flashes school text logo', !flashed);
  check('loading control.html within grace window never flashes offline or connecting banner', !flashedOffline);

  const pageErrors = [control, reloadedControl, overlay, lyrics, dock].flatMap((client) => client.errors);
  check(`browser pages have no runtime or resource errors${pageErrors.length ? `: ${pageErrors.join('; ')}` : ''}`, !pageErrors.length);
  console.log(`All ${checks} UI checks passed. Diagnostic screenshot: tools/.tmp/ui-final.png`);
}).catch((error) => { console.error(error); process.exitCode = 1; });
