const assert = require('node:assert/strict');
const path = require('node:path');
const { runBrowserTask, waitFor } = require('./browser-fixture.cjs');

runBrowserTask('ui-smoke', async ({ page, state, patch, command, modules, output }) => {
  let checks = 0;
  const check = (name, value) => { assert.ok(value, name); checks += 1; console.log(`PASS ${name}`); };
  const saved = (predicate, label) => waitFor(async () => { const current = await state(); return predicate(current) && current; }, label);
  const control = await page('control.html');
  const overlay = await page('overlay.html', { transparent: true });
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
  check('lyrics desk loads the fixture library', await lyrics.evaluate(`document.getElementById('current-song').textContent === '青春的回响' && document.querySelectorAll('#timeline-list > li').length === 8`));
  const before = (await state()).settings.modules.lyrics.manual.current;
  await lyrics.click('#next');
  await saved((value) => value.settings.modules.lyrics.manual.current !== before, 'manual next line');
  await overlay.wait(`document.querySelector('.lyrics-main')?.textContent.includes('在烟洲遇见每一束光')`, 'manual lyric output');
  check('manual lyric advance reaches output', true);

  await lyrics.click('#open-import');
  await lyrics.fill('#lrc-input', '[00:00.00]新的舞台\n[00:06.00]新的回响');
  await lyrics.click('#parse');
  await lyrics.fill('#song-title', '界面检查导入曲');
  await lyrics.wait(`!document.getElementById('load').disabled`, 'parsed import ready');
  await lyrics.click('#load');
  await lyrics.wait(`!document.getElementById('import-dialog').open && document.getElementById('current-song').textContent === '界面检查导入曲'`, 'import saved and loaded');
  check('LRC import saves to the temporary library and loads', true);
  await lyrics.click('#manual-list .lyric-row');
  await lyrics.click('[data-push="manual"]');
  await overlay.wait(`document.querySelector('.lyrics-main')?.textContent.includes('新的舞台')`, 'imported lyric output');
  check('imported lyrics can be pushed', true);

  await control.click('[data-module-button="logo"]');
  const position = (await state()).settings.modules.logo;
  await control.evaluate(`document.getElementById('previewStage').focus()`);
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await saved((value) => value.settings.modules.logo.x === position.x + 1, 'preview keyboard nudge');
  check('preview arrow key moves the selected module by one pixel', true);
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

  // 底部导播条点击激活热键防误触与双页切换过渡检查
  check('live deck has nine tally buttons', await control.evaluate(`document.querySelectorAll('#liveDeck .deck-tally').length === 9`));
  const cdBefore = (await state()).settings.modules.countdown.visible;
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '7', code: 'Digit7', text: '7' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '7', code: 'Digit7' });
  await new Promise((r) => setTimeout(r, 200));
  check('unarmed deck hotkey 7 is ignored', (await state()).settings.modules.countdown.visible === cdBefore);
  await control.send('Page.bringToFront');
  await control.evaluate(`document.querySelector('.deck-hotkey-pad').focus()`);
  await control.wait(`document.querySelector('.live-deck').classList.contains('is-hotkeys-active')`, 'deck hotkeys armed');
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '7', code: 'Digit7', text: '7' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '7', code: 'Digit7' });
  await saved((value) => value.settings.modules.countdown.visible === !cdBefore, 'armed deck hotkey toggles countdown');
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '7', code: 'Digit7', text: '7' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '7', code: 'Digit7' });
  await saved((value) => value.settings.modules.countdown.visible === cdBefore, 'countdown restored via hotkey');
  await control.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await control.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await control.wait(`!document.querySelector('.live-deck').classList.contains('is-hotkeys-active')`, 'escape disarms deck hotkeys');
  check('deck click-to-activate hotkey lifecycle works', true);

  // 顶部导航切换过渡（主控台 ↔ 歌词台）
  await control.click('.page-nav a[href="/lyrics.html"]');
  await control.wait(`location.pathname === '/lyrics.html' && !!document.querySelector('.lyric-workspace') && document.querySelectorAll('#live-deck .deck-tally').length === 9`, 'navigated to lyrics');
  await control.click('.page-nav a[href="/control.html"]');
  await control.wait(`location.pathname === '/control.html' && !!document.querySelector('.app-shell') && !document.getElementById('emergencyClear')?.disabled && document.querySelectorAll('#liveDeck .deck-tally').length === 9`, 'navigated back to control');
  check('control and lyrics page transition works cleanly', true);

  const beforeClear = (await state()).settings.modules;
  await control.click('#emergencyClear');
  await saved((value) => ['hosts', 'program', 'lyrics', 'speech', 'ticker', 'scoreboard'].every((id) => !value.settings.modules[id].visible), 'emergency clear');
  const cleared = (await state()).settings.modules;
  check('emergency clear removes temporary modules and preserves corner marks', ['logo', 'eventMark', 'countdown'].every((id) => cleared[id].visible === beforeClear[id].visible));
  check('browser pages have no runtime or resource errors', [control, overlay, lyrics].every((client) => !client.errors.length));
  console.log(`All ${checks} UI checks passed. Diagnostic screenshot: tools/.tmp/ui-final.png`);
}).catch((error) => { console.error(error); process.exitCode = 1; });
